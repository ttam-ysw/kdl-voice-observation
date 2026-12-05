import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranscriptionClient, TransportError } from '../frontend-pilot/src/services/transcription-client.ts';

const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
test('TS ASR client preserves six API paths, exact metadata/body and ephemeral same-origin authority', async () => {
  const requests = [], connected = { ok: true, ready: true, instanceId: 'fictional-instance', grantId: 'fictional-grant', pageNonce: 'fictional-page', sessionId: 'fictional-session' };
  const job = { ticket: 'fictional-ticket', state: 'unknown' }, metadata = { version: 'kdl.asr.v1', asrJobId: 'fictional-job' }, bytes = new Uint8Array([1, 2, 3]);
  const client = createTranscriptionClient({ fetcher: async (path, init) => { requests.push({ path, init }); return json(path.endsWith('/connect') ? connected : { ok: true, job }); } });
  assert.deepEqual(await client.connect('fictional-session', null), connected);
  for (const run of [() => client.reserve(metadata), () => client.upload(job.ticket, bytes, 'audio/webm'), () => client.query(job.ticket), () => client.recover(job.ticket, metadata), () => client.cancel(job.ticket)]) assert.deepEqual(await run(), job);
  assert.deepEqual(requests.map(row => [row.path, row.init.method]), [
    ['/api/m014/connect', 'POST'], ['/api/v1/asr/jobs', 'POST'], ['/api/v1/asr/jobs/fictional-ticket/audio', 'PUT'],
    ['/api/v1/asr/jobs/fictional-ticket', 'GET'], ['/api/m014/recover', 'POST'], ['/api/v1/asr/jobs/fictional-ticket', 'DELETE'],
  ]);
  for (const { init } of requests) { assert.equal(init.credentials, 'same-origin'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'error'); assert.equal(init.headers['x-kdl-request'], '1'); }
  assert.equal(requests[0].init.headers['x-kdl-page'], undefined); assert.ok(requests.slice(1).every(row => row.init.headers['x-kdl-page'] === connected.pageNonce));
  assert.deepEqual(JSON.parse(requests[0].init.body), { sessionId: 'fictional-session', createdAt: null });
  assert.deepEqual(JSON.parse(requests[1].init.body), metadata); assert.equal(requests[2].init.body, bytes);
  assert.equal(new Headers(requests[2].init.headers).get('Content-Type'), 'audio/webm'); assert.deepEqual(JSON.parse(requests[4].init.body), { ticket: job.ticket, metadata });
});

test('TS disabled reconnect clears page authority without creating reserve or upload requests', async () => {
  const requests = []; let enabled = true;
  const client = createTranscriptionClient({ fetcher: async (path, init) => { requests.push({ path, headers: init.headers });
    if (path.endsWith('/connect')) return json(enabled ? { ok: true, ready: true, instanceId: 'i', grantId: 'g', pageNonce: 'nonce' } : { ok: true, ready: false });
    return json({ ok: true, job: { state: 'unknown' } }); } });
  await client.connect('fictional-session', '2026-10-16T00:00:00Z'); enabled = false; await client.connect('fictional-session', null); await client.recover('old-ticket', {});
  assert.equal(requests.at(-1).headers['x-kdl-page'], undefined); assert.equal(requests.length, 3);
  assert.ok(!requests.some(row => row.path === '/api/v1/asr/jobs' || row.path.endsWith('/audio')));
});

for (const mode of ['error', 'bad-json', 'bad-utf8', 'declared-size', 'stream-size']) test('TS ' + mode + ' response preserves uncertainty and performs no automatic retry', async () => {
  let calls = 0;
  const client = createTranscriptionClient({ fetcher: async () => {
    calls++;
    if (mode === 'error') return json({ ok: false, error: { code: 'RESULT_UNKNOWN', outcome: 'unknown' } }, 409);
    if (mode === 'bad-json') return new Response('{');
    if (mode === 'bad-utf8') return new Response(new Uint8Array([255, 254]));
    if (mode === 'declared-size') return json({ ok: true, job: {} }, 200, { 'content-length': '270001' });
    return new Response(' '.repeat(270001));
  } });
  await assert.rejects(client.upload('fictional-ticket', new Uint8Array([1]), 'audio/webm'), error => error instanceof TransportError && error.outcome === 'unknown'); assert.equal(calls, 1);
});

test('TS timeout aborts its one request and never retries potentially charged audio', async () => {
  let calls = 0, aborted = 0;
  const client = createTranscriptionClient({ timeoutMs: 5, fetcher: async (_path, { signal }) => { calls++; return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { aborted++; reject(Error('fictional timeout')); }, { once: true })); } });
  await assert.rejects(client.upload('fictional-ticket', new Uint8Array([1]), 'audio/webm'), { code: 'CONNECTION_UNKNOWN', outcome: 'unknown' }); assert.equal(calls, 1); assert.equal(aborted, 1);
});

test('TS malformed bootstrap authority is rejected before any paid endpoint is requested', async () => {
  for (const value of [{ ok: true, ready: 'true' }, { ok: true, ready: true, instanceId: 'i', grantId: 'g' }, { ok: true, ready: true, instanceId: 'i', grantId: 'g', pageNonce: '' }]) {
    let calls = 0; const client = createTranscriptionClient({ fetcher: async () => { calls++; return json(value); } });
    await assert.rejects(client.connect('fictional-session', null), { code: 'INVALID_RESPONSE' }); assert.equal(calls, 1);
  }
});

test('a late old reconnect cannot replace a newer ephemeral ASR page authority', async () => {
  let late, connects = 0; const calls = [];
  const client = createTranscriptionClient({ fetcher: async (path, init) => {
    calls.push({ path, init });
    if (path.endsWith('/connect')) { if (++connects === 1) return new Promise(resolve => { late = resolve; }); return json({ ok: true, ready: true, instanceId: 'new-instance', grantId: 'new-grant', pageNonce: 'new-page' }); }
    return json({ ok: true, job: { state: 'unknown' } });
  } });
  const old = client.connect('fictional-session', null), rejected = assert.rejects(old, { code: 'CONNECTION_UNKNOWN' });
  await client.connect('fictional-session', null); late(json({ ok: true, ready: true, instanceId: 'old-instance', grantId: 'old-grant', pageNonce: 'old-page' })); await rejected;
  await client.query('original-ticket'); assert.equal(calls.at(-1).init.headers['x-kdl-page'], 'new-page');
  assert.equal(calls.length, 3); assert(!calls.some(row => row.path.endsWith('/audio') || row.path === '/api/v1/asr/jobs'));
});
