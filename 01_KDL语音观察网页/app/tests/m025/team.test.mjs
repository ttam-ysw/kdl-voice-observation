import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { openMembers, changeMember } from '../../backend/m025-members.mjs';
import { config, metadata, delay, until } from '../m013/helpers.mjs';
import { randomUUID } from 'node:crypto';
import { openM024Authorization } from '../../backend/m024-authorization.mjs';

const certificate = await rehearsalCertificate();
function call(runtime, path, { body, method, cookie, page, localAddress } = {}) {
  const bytes = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return new Promise((done, reject) => {
    const req = https.request(runtime.origin + path, { method: method ?? (bytes ? 'POST' : 'GET'), ca: certificate.ca, servername: 'localhost', agent: false, localAddress,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
        ...(page ? { 'x-kdl-page': page } : {}), ...(bytes ? { 'content-type': Buffer.isBuffer(body) ? 'audio/webm;codecs=opus' : 'application/json', 'content-length': bytes.length } : {}) } }, res => {
      const chunks = []; res.on('data', b => chunks.push(b)); res.on('end', () => {
        const text = Buffer.concat(chunks).toString(); let value; try { value = JSON.parse(text); } catch {}
        done({ status: res.statusCode, headers: res.headers, value, text });
      });
    }); req.on('error', reject); req.end(bytes);
  });
}
test('expired team batch restarts in local-view-only mode without renewing authority', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kdl-m025-expired-')), now = Date.now();
  const credential = changeMember(dir, 'create', 'expired');
  await writeFile(join(dir, 'authorization.json'), JSON.stringify({version:'kdl.m024.authorization.v1',authorized:true,
    batchId:randomUUID(),scope:'kdl-team-classroom-trial',unlimited:true,maxCalls:null,maxDurationMs:25000,
    issuedAt:new Date(now-60000).toISOString(),expiresAt:new Date(now-1000).toISOString()}));
  const authorization=openM024Authorization(dir,{allowTeam:true}); assert.equal(authorization.remaining(),0);
  const runtime=await createTeamServer({certificate,assets:new Map([['/local-transcription.html',{bytes:Buffer.from('local records'),type:'text/html'}]]),
    manifest:{sha256:'test'},configuration:{...config(),ready:true},authorization,members:openMembers(dir)});
  try {
    assert.equal((await call(runtime,'/local-transcription.html')).status,200);
    assert.equal((await call(runtime,'/readyz')).status,503);
    assert.equal((await call(runtime,'/m025-connect',{body:{token:credential.token}})).value.error.code,'ASR_DISABLED');
  }finally{await runtime.stop();}
});
test('10 independent HTTPS members: bounded concurrent jobs, ownership, reconnect, revoke and restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kdl-m025-'));
  const credentials = Array.from({ length: 10 }, (_, i) => changeMember(dir, 'create', `observer${i}`));
  assert.ok(!String(await readFile(join(dir, 'team-members.json'))).includes(credentials[0].token));
  const members = openMembers(dir), started = Date.now(), expiresAt = new Date(started + 3600000).toISOString();
  let calls = 0, active = 0, peak = 0, peakQueue = 0;
  const completion = [], metrics = [], authorization = { enabled: true, expiresAt, sessionCreatedAfter: started - 1000, remaining: () => Infinity, allow() {} };
  const start = port => createTeamServer({ port, certificate, assets: new Map([['/local-transcription.html', { bytes: Buffer.from('local ledger remains accessible'), type: 'text/html' }]]),
    manifest: { sha256: 'test' }, configuration: { ...config(), ready: true, code: null }, authorization, members,
    dependencies: { onProgress: event => { if (event.stage === 'succeeded') metrics.push(event); }, validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: { converted: false } }),
      transcribe: async audio => { calls++; active++; peak = Math.max(peak, active); const n = audio.bytes[0];
        await delay(n === 0 ? 500 : 80); active--; completion.push(n); return { text: `虚构${n}号传球。` }; } } });
  let runtime = await start(0);
  const clients = [];
  try {
    await Promise.all(credentials.map(async (credential, index) => {
      const pair = await call(runtime, '/m025-connect', { body: { token: credential.token }, localAddress: index % 2 ? '127.0.0.2' : '127.0.0.1' });
      assert.equal(pair.status, 200); const cookie = pair.headers['set-cookie'][0].split(';')[0];
      const classroom = { sessionId: 'same-id-isolated-by-member', createdAt: new Date().toISOString() };
      const connected = await call(runtime, '/api/m014/connect', { cookie, body: classroom });
      assert.equal(connected.status, 200); assert.equal(connected.value.ready, true);
      clients[index] = { cookie, classroom, page: connected.value.pageNonce, instanceId: connected.value.instanceId };
    }));
    const sample = setInterval(() => { peakQueue = Math.max(peakQueue, runtime.inner.manager.stats().queued); }, 5);
    try {
      await Promise.all(clients.map(async (client, index) => {
        const bytes = Buffer.alloc(32, index), input = metadata(client.instanceId, bytes, { sessionId: client.classroom.sessionId });
        const reserved = await call(runtime, '/api/v1/asr/jobs', { ...client, body: input });
        assert.equal(reserved.status, 201, JSON.stringify(reserved.value)); client.ticket = reserved.value.job.ticket; client.metadata = input;
        const uploaded = await call(runtime, `/api/v1/asr/jobs/${client.ticket}/audio`, { ...client, method: 'PUT', body: bytes });
        assert.equal(uploaded.status, 202, JSON.stringify(uploaded.value));
      }));
      await until(() => runtime.inner.manager.stats().active === 0 && runtime.inner.manager.stats().queued === 0);
    } finally { clearInterval(sample); }
    assert.equal(calls, 10); assert.ok(peak > 2 && peak <= 20); assert.ok(peakQueue <= 40);
    for (const [index, client] of clients.entries()) {
      const result = await call(runtime, `/api/v1/asr/jobs/${client.ticket}`, client);
      assert.equal(result.value.job.result.text, `虚构${index}号传球。`);
    }
    assert.notDeepEqual(completion, [0,1,2,3,4,5,6,7,8,9]);
    const a = clients[0], b = clients[1];
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const path = `/api/v1/asr/jobs/${a.ticket}` + (method === 'PUT' ? '/audio' : '');
      assert.equal((await call(runtime, path, { ...b, method, ...(method === 'PUT' ? { body: Buffer.alloc(32) } : {}) })).status, 401);
    }
    assert.equal((await call(runtime, '/api/m014/recover', { ...b, body: { ticket: a.ticket, metadata: a.metadata } })).status, 401);
    assert.equal((await call(runtime, '/api/v1/asr/jobs', { ...b, page: a.page, body: a.metadata })).status, 401);
    const flood = [];
    for (let i = 0; i < 4; i++) flood.push(await call(runtime, '/api/v1/asr/jobs', { ...a, body: metadata(a.instanceId, Buffer.alloc(32), { sessionId: a.classroom.sessionId }) }));
    assert.deepEqual(flood.map(v => v.status), [201,201,201,429]);
    assert.equal((await call(runtime, '/api/m014/connect', { ...b, body: b.classroom, localAddress: '127.0.0.2' })).status, 200);
    changeMember(dir, 'revoke', credentials[0].id);
    assert.equal((await call(runtime, `/api/v1/asr/jobs/${a.ticket}`, a)).status, 401);
    assert.equal((await call(runtime, `/api/v1/asr/jobs/${b.ticket}`, b)).status, 200);
    const port = runtime.server.address().port; await runtime.stop(); runtime = await start(port);
    assert.equal((await call(runtime, '/api/m014/connect', { ...b, body: b.classroom })).status, 200);
    assert.equal((await call(runtime, '/m025-connect', { body: { token: credentials[0].token } })).status, 401);
    assert.equal((await call(runtime, '/local-transcription.html')).status, 200);
    await mkdir('evidence/m025', { recursive: true });
    await writeFile('evidence/m025/team-concurrency.json', JSON.stringify({ clients: 10, simulated: true, cloudCalls: 0, providerCalls: calls,
      peakConcurrency: peak, peakQueue, failureCount: 0, elapsedMs: Date.now() - started, completionOrder: completion, metrics,
      ownership: 'passed', sameAndDifferentLoopbackIps: 'passed', revocationAndRestart: 'passed', perMemberFlood: 'passed' }, null, 2));
  } finally { await runtime.stop(); }
});
