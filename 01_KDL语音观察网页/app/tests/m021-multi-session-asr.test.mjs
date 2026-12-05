import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM020Authorization } from '../backend/m020-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { request, listen, close, metadata, KEY, TOKEN } from './m013/helpers.mjs';

async function setup(authorization = { enabled: true, remaining: () => 200, allow() {} }) {
  let calls = 0;
  const runtime = createM014Server({ port: 0, assets: new Map(), manifest: { sha256: 'test-only' }, authorization,
    configuration: { ...asrConfiguration(), ready: true, enabled: true, code: null, apiKey: KEY, clientToken: TOKEN },
    dependencies: { validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }),
      transcribe: async () => { calls++; return { text: '虚构连续开课测试' }; } } });
  const port = await listen(runtime.server), origin = `http://127.0.0.1:${port}`;
  const headers = { origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' };
  let browserCookie;
  const started = new Map();
  async function connect(sessionId, extra = {}) {
    if (!started.has(sessionId)) started.set(sessionId, new Date().toISOString());
    const result = await request(port, '/api/m014/connect', { auth: false, method: 'POST',
      body: { sessionId, createdAt: started.get(sessionId), ...extra.body },
      headers: { ...headers, ...(browserCookie ? { cookie: browserCookie } : {}), ...extra.headers } });
    if (result.headers['set-cookie']) browserCookie = result.headers['set-cookie'][0].split(';')[0];
    return { ...result, headersForJobs: { ...headers, cookie: browserCookie, 'x-kdl-page': result.data?.pageNonce ?? '' } };
  }
  return { ...runtime, port, connect, get calls() { return calls; } };
}

test('second and third new classrooms connect without replacing the first grant or browser cookie', async () => {
  const r = await setup();
  try {
    const first = await r.connect('first-class'), second = await r.connect('second-class'), third = await r.connect('third-class');
    for (const response of [first, second, third]) { assert.equal(response.status, 200); assert.equal(response.data.ready, true); }
    assert.equal(second.headersForJobs.cookie, first.headersForJobs.cookie);
    assert.equal(third.headersForJobs.cookie, first.headersForJobs.cookie);
    assert.equal(new Set([first, second, third].map(v => v.data.grantId)).size, 3);
    assert.equal(new Set([first, second, third].map(v => v.data.pageNonce)).size, 3);
    const reopened = await r.connect('first-class');
    assert.equal(reopened.data.grantId, first.data.grantId); assert.equal(reopened.data.pageNonce, first.data.pageNonce);
    assert.equal(r.calls, 0);
  } finally { await close(r.server); }
});

test('each classroom keeps its own upload, query and cancel authority after another class connects', async () => {
  const r = await setup(), bytes = Buffer.alloc(128);
  try {
    const first = await r.connect('first-class');
    const m1 = metadata(r.manager.instanceId, bytes, { sessionId: 'first-class' });
    const reserved1 = await request(r.port, '/api/v1/asr/jobs', { auth: false, method: 'POST', body: m1, headers: first.headersForJobs });
    assert.equal(reserved1.status, 201);
    const second = await r.connect('second-class'); assert.equal(second.status, 200);
    const path1 = `/api/v1/asr/jobs/${reserved1.data.job.ticket}`;
    for (const [method, path, body] of [['GET', path1], ['DELETE', path1], ['PUT', path1 + '/audio', bytes]]) {
      assert.equal((await request(r.port, path, { auth: false, method, body, headers: second.headersForJobs })).status, 401);
    }
    assert.equal((await request(r.port, '/api/v1/asr/jobs', { auth: false, method: 'POST', body: m1, headers: second.headersForJobs })).status, 401);
    assert.equal((await request(r.port, path1 + '/audio', { auth: false, method: 'PUT', body: bytes, headers: first.headersForJobs })).status, 202);
    const m2 = metadata(r.manager.instanceId, bytes, { sessionId: 'second-class' });
    const reserved2 = await request(r.port, '/api/v1/asr/jobs', { auth: false, method: 'POST', body: m2, headers: second.headersForJobs });
    assert.equal(reserved2.status, 201);
    const path2 = `/api/v1/asr/jobs/${reserved2.data.job.ticket}`;
    assert.equal((await request(r.port, path2 + '/audio', { auth: false, method: 'PUT', body: bytes, headers: second.headersForJobs })).status, 202);
    for (const [path, access] of [[path1, first], [path2, second]]) {
      const response = await request(r.port, path, { auth: false, headers: access.headersForJobs });
      assert.equal(response.status, 200); assert.equal(response.data.job.result.text, '虚构连续开课测试');
    }
    assert.equal(r.calls, 2);
  } finally { await close(r.server); }
});

test('new-class support still rejects missing cookies, cross-site, historical/future classrooms and altered identity', async () => {
  const r = await setup();
  try {
    await r.connect('first-class');
    for (const extra of [{ headers: { cookie: '' } }, { headers: { cookie: 'kdl_m014=wrong' } },
      { body: { createdAt: '2000-01-01T00:00:00Z' } }, { body: { createdAt: new Date(Date.now() + 60000).toISOString() } }]) {
      assert.equal((await r.connect('next-class', extra)).status, 401);
    }
    assert.equal((await r.connect('next-class', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await r.connect('first-class', { body: { createdAt: '2000-01-01T00:00:00Z' } })).status, 401);
    assert.equal((await r.connect('next-class')).data.ready, true);
    assert.equal(r.calls, 0);
  } finally { await close(r.server); }
});

test('successive classrooms share the same persistent 200-call budget without resets or free retries', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'm021-multiclass-budget-test-'));
  const authorization = openM020Authorization(directory);
  const bytes = Buffer.alloc(128);
  // This is an isolated synthetic journal. No real authorization is touched.
  for (let i = 0; i < 198; i++) authorization.allow(randomUUID(), { sourceSha256: 'a'.repeat(64), durationMs: 1200 });
  const r = await setup(authorization);
  try {
    const first = await r.connect('first-class'), second = await r.connect('second-class'), third = await r.connect('third-class');
    for (const [sessionId, access] of [['first-class', first], ['second-class', second]]) {
      assert.equal(access.status, 200);
      const m = metadata(r.manager.instanceId, bytes, { sessionId });
      const reserved = await request(r.port, '/api/v1/asr/jobs', { auth: false, method: 'POST', body: m, headers: access.headersForJobs });
      assert.equal(reserved.status, 201);
      const uploaded = await request(r.port, `/api/v1/asr/jobs/${reserved.data.job.ticket}/audio`, { auth: false, method: 'PUT', body: bytes, headers: access.headersForJobs });
      assert.equal(uploaded.status, 202);
    }
    assert.equal(authorization.remaining(), 0); assert.equal(openM020Authorization(directory).remaining(), 0);
    const exhausted = await request(r.port, '/api/v1/asr/jobs', { auth: false, method: 'POST',
      body: metadata(r.manager.instanceId, bytes, { sessionId: 'third-class' }), headers: third.headersForJobs });
    assert.equal(exhausted.status, 503); assert.equal(exhausted.data.error.code, 'ASR_DISABLED');
    assert.equal((await r.connect('fourth-class')).status, 401); assert.equal(r.calls, 2);
  } finally { await close(r.server); }
});
