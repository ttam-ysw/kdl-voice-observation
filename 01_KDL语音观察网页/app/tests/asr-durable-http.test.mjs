import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { executeAsrRequest, createAsrBrowserState } from '../backend/core/asr-service.mjs';
import { AsrError, sha256 } from '../backend/asr/contract.mjs';
import { config, metadata, listen, close, until } from './m013/helpers.mjs';
import { createTranscriptionClient } from '../frontend-pilot/src/services/transcription-client.ts';
import { createTranscriptionCoordinator } from '../frontend-pilot/src/services/transcription-coordinator.ts';
import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';
import { memoryStore } from './helpers/m017-memory.mjs';

const audioBytes = Buffer.from('FICTIONAL_PRIVATE_ASR_RESTART_AUDIO_BYTES_ONLY');
const target = ticket => '/api/v1/asr/jobs/' + ticket;
function call(runtime, path, { method = 'GET', body, raw, type, nonce, owner = 'alice', headers = {} } = {}) {
  const bytes = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body))), port = runtime.server.address().port;
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port, path, method, agent: false,
      headers: { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', 'x-test-owner': owner,
        ...(nonce ? { 'x-kdl-page': nonce } : {}), ...(bytes ? { 'content-type': type ?? 'application/json', 'content-length': bytes.length } : {}), ...headers } }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject); response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8'); let value; try { value = JSON.parse(text); } catch {}
        resolve({ status: response.statusCode, value, text, headers: response.headers });
      });
    });
    request.on('error', reject); request.setTimeout(6000, () => request.destroy(Error('FICTIONAL_DURABLE_HTTP_TIMEOUT'))); request.end(bytes);
  });
}
async function fixture(t, { mode = 'success' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-asr-durable-http-')), wall = { value: Date.now() };
  const settings = { remaining: 8, mode, ready: true }, charges = new Map(), calls = { allow: 0, provider: 0, decoder: 0 }, runtimes = [];
  let runtime, journal;
  const authorization = { enabled: true, sessionCreatedAfter: wall.value - 1000, remaining: () => settings.remaining,
    allow(ticket, input) {
      calls.allow++; const fingerprint = JSON.stringify(input), previous = charges.get(ticket);
      if (previous !== undefined) { assert.equal(previous, fingerprint); return; }
      if (settings.remaining <= 0) throw new AsrError('ASR_DISABLED'); charges.set(ticket, fingerprint); settings.remaining--;
    } };
  const configuration = { ...config(), ready: true, code: null };
  const dependencies = {
    validateAudio: async (bytes, input) => {
      calls.decoder++; return { bytes: Buffer.from(bytes), format: 'webm', mimeType: 'audio/webm', evidence: {
        sourceSha256: input.sourceSha256, sourceBytes: input.byteLength, sourceMimeType: input.mimeType, codec: 'opus',
        measuredDurationMs: input.durationMs, durationDeltaMs: 0, durationToleranceMs: 250, converted: false,
        uploadSha256: sha256(bytes), uploadBytes: bytes.length, uploadFormat: 'webm' } };
    },
    transcribe: async () => { calls.provider++; if (settings.mode === 'unknown') throw new AsrError('UPSTREAM_NETWORK', 'unknown');
      return { text: '  虚构重启前安全保存的首次文字😀。\n', providerRequestId: 'fictional-asr-request' }; },
    team: true, wallNow: () => wall.value,
  };
  async function start() {
    journal = await openAsrJournal({ directory });
    runtime = createM014Server({ assets: new Map(), manifest: { sha256: 'f'.repeat(64) }, authorization, now: () => wall.value,
      configuration: { ...configuration, ready: settings.ready }, dependencies: { ...dependencies, journal },
      identifyMember(req) { const owner = req.headers['x-test-owner']; if (!['alice', 'bob'].includes(owner)) throw new AsrError('UNAUTHORIZED'); return owner; } });
    runtimes.push({ runtime, journal }); await listen(runtime.server);
  }
  await start();
  t.after(async () => {
    for (const value of runtimes) {
      if (value.runtime.server.listening) await close(value.runtime.server);
      value.runtime.manager.close(); value.journal.close();
    }
  });
  return {
    get runtime() { return runtime; }, get journal() { return journal; }, directory, wall, settings, charges, calls,
    async connect(sessionId = 'fictional-session', extra = {}) {
      const response = await call(runtime, '/api/m014/connect', { method: 'POST', body: { sessionId, createdAt: new Date(wall.value).toISOString() }, ...extra });
      return { ...response, nonce: response.value?.pageNonce };
    },
    input(patch = {}) { return metadata(runtime.manager.instanceId, audioBytes, patch); },
    reserve(nonce, input, extra = {}) { return call(runtime, '/api/v1/asr/jobs', { method: 'POST', nonce, body: input, ...extra }); },
    upload(nonce, ticket, extra = {}) { return call(runtime, target(ticket) + '/audio', { method: 'PUT', nonce, raw: Buffer.from(audioBytes), type: 'audio/webm;codecs=opus', ...extra }); },
    recover(ticket, input, extra = {}) { return call(runtime, '/api/m014/recover', { method: 'POST', body: { ticket, metadata: input }, ...extra }); },
    async restart() {
      await runtime.manager.drain({ timeoutMs: 1000 }); await close(runtime.server); journal.close(); wall.value++; await start();
    },
  };
}
async function completed(f) {
  const connected = await f.connect(); assert.equal(connected.status, 200); const input = f.input();
  const reserved = await f.reserve(connected.nonce, input); assert.equal(reserved.status, 201); const ticket = reserved.value.job.ticket;
  assert.equal((await f.upload(connected.nonce, ticket)).status, 202);
  await until(() => ['succeeded', 'failed'].includes(f.runtime.manager.query(ticket).state));
  await f.runtime.manager.flushPersistence(); return { connected, input, ticket };
}

test('real M014 restart recovers the saved original result without nonce, new allowance or provider execution', async t => {
  const f = await fixture(t), old = await completed(f), saved = f.runtime.manager.query(old.ticket), originalBoot = f.runtime.manager.instanceId;
  assert.equal(saved.state, 'succeeded'); assert.equal(f.charges.size, 1); await f.restart();
  assert.notEqual(f.runtime.manager.instanceId, originalBoot); f.settings.remaining = 0;
  const result = await f.recover(old.ticket, old.input);
  assert.equal(result.status, 200); assert.equal(result.value.job.instanceId, originalBoot); assert.equal(result.value.job.ticket, old.ticket);
  assert.equal(result.value.job.result.text, saved.result.text); assert.equal(result.value.job.automaticRetry, false);
  assert.equal(result.headers['cache-control'], 'no-store'); assert.equal(result.headers['x-frame-options'], 'DENY');
  assert.deepEqual(f.calls, { allow: 1, provider: 1, decoder: 1 }); assert.equal(f.charges.size, 1);
  assert.equal((await call(f.runtime, target(old.ticket), { nonce: old.connected.nonce })).status, 401);
});

test('persisted terminal unknown recovers its original identity without creating another dispatch', async t => {
  const f = await fixture(t, { mode: 'unknown' }), old = await completed(f); await f.restart();
  const result = await f.recover(old.ticket, old.input); assert.equal(result.status, 200);
  assert.equal(result.value.job.state, 'failed'); assert.equal(result.value.job.outcome, 'unknown');
  assert.equal(result.value.job.error.code, 'UPSTREAM_NETWORK'); assert.equal(result.value.job.result, undefined);
  assert.equal(result.value.job.instanceId, old.input.instanceId); assert.equal(f.calls.provider, 1); assert.equal(f.calls.allow, 1);
});

test('recovery is available with ASR disabled and zero quota, while new browser admission remains closed', async t => {
  const f = await fixture(t), old = await completed(f); f.settings.ready = false; f.settings.remaining = 0; await f.restart();
  const connected = await f.connect(); assert.equal(connected.status, 200); assert.equal(connected.value.ready, false);
  const result = await f.recover(old.ticket, old.input); assert.equal(result.status, 200); assert.equal(result.value.job.state, 'succeeded');
  assert.deepEqual(f.calls, { allow: 1, provider: 1, decoder: 1 }); assert.equal(f.runtime.manager.stats().retainedJobs, 1);
});

test('owner admission occurs before retained metadata reads and wrong owners cannot recover saved text', async t => {
  const f = await fixture(t), old = await completed(f); await f.restart(); const calls = [];
  for (const name of ['assertOwner', 'uploadMetadata', 'query']) {
    const original = f.runtime.manager[name]; f.runtime.manager[name] = (...args) => { calls.push(name); return original(...args); };
  }
  assert.equal((await f.recover(old.ticket, old.input, { owner: 'bob' })).status, 401); assert.deepEqual(calls, ['assertOwner']); calls.length = 0;
  assert.equal((await f.recover(old.ticket, old.input)).status, 200); assert.deepEqual(calls, ['assertOwner', 'uploadMetadata', 'query']);
  assert.equal((await f.recover(old.ticket, old.input, { owner: 'revoked' })).status, 401); assert.equal(f.calls.provider, 1);
});

test('all fourteen original metadata fields remain bound to the retained ticket after restart', async t => {
  const f = await fixture(t), old = await completed(f); await f.restart();
  const patches = { version: 'kdl.asr.invalid', instanceId: f.runtime.manager.instanceId, sessionId: 'another-session', draftId: randomUUID(),
    sourceAttemptId: randomUUID(), asrJobId: randomUUID(), retryNumber: 1, expectedAsrGeneration: 1,
    sourceSha256: 'a'.repeat(64), mimeType: 'audio/ogg', durationMs: 1300, byteLength: audioBytes.length + 1,
    captureState: 'unsaved', stopReason: 'timeout' };
  assert.equal(Object.keys(patches).length, 14);
  for (const [key, value] of Object.entries(patches)) {
    const response = await f.recover(old.ticket, { ...old.input, [key]: value });
    assert.ok(response.status >= 400, key); assert.equal(response.value.ok, false, key); assert.equal(response.value.job, undefined, key);
  }
  assert.equal((await f.recover(old.ticket, { ...old.input, extra: true })).status, 400);
  const partial = { ...old.input }; delete partial.sourceSha256; assert.equal((await f.recover(old.ticket, partial)).status, 400);
  assert.equal((await f.recover(old.ticket, old.input)).status, 200); assert.deepEqual(f.calls, { allow: 1, provider: 1, decoder: 1 });
});

test('unknown opaque tickets and raw recovery boundary failures never create a journal job or consume quota', async t => {
  const f = await fixture(t), old = await completed(f); await f.restart(); const before = f.runtime.manager.stats().retainedJobs;
  const unknown = await f.recover(randomUUID(), old.input); assert.equal(unknown.status, 410); assert.equal(unknown.value.error.outcome, 'unknown');
  assert.equal((await f.recover(old.ticket, old.input, { headers: { origin: 'http://outside.invalid' } })).status, 403);
  assert.equal((await call(f.runtime, '/api/m014/recover', { method: 'GET' })).status, 400);
  assert.equal((await f.recover(old.ticket, old.input, { type: 'application/json; charset=utf-8' })).status, 400);
  assert.equal((await call(f.runtime, '/api/m014/recover', { method: 'POST', raw: Buffer.alloc(5000, 32) })).status, 413);
  assert.equal(f.runtime.manager.stats().retainedJobs, before); assert.deepEqual(f.calls, { allow: 1, provider: 1, decoder: 1 });
});

test('stopping admission rejects uploads before allowance and preserves read-only query and recovery', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  f.runtime.manager.beginDrain(); const before = f.runtime.manager.drainStatus(); assert.equal(before.accepting, false);
  const upload = await f.upload(connected.nonce, ticket); assert.equal(upload.status, 503); assert.equal(upload.value.error.code, 'ASR_DISABLED');
  assert.equal((await f.reserve(connected.nonce, f.input())).status, 503);
  assert.equal((await call(f.runtime, target(ticket), { nonce: connected.nonce })).status, 200);
  const recovered = await f.recover(ticket, input); assert.equal(recovered.status, 200); assert.equal(recovered.value.job.outcome, 'not_sent');
  assert.deepEqual(f.calls, { allow: 0, provider: 0, decoder: 0 }); assert.equal(f.charges.size, 0);
});

test('a new page grant cannot charge an old reserved ticket after restart', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  assert.equal(reserved.status, 201); await f.restart(); const current = await f.connect(); assert.equal(current.status, 200);
  assert.notEqual(current.nonce, connected.nonce); assert.notEqual(current.value.instanceId, input.instanceId);
  const upload = await f.upload(current.nonce, ticket); assert.equal(upload.status, 409); assert.equal(upload.value.error.code, 'INSTANCE_CHANGED');
  const recovery = await f.recover(ticket, input); assert.equal(recovery.status, 200); assert.equal(recovery.value.job.outcome, 'not_sent');
  assert.deepEqual(f.calls, { allow: 0, provider: 0, decoder: 0 }); assert.equal(f.charges.size, 0);
});

test('service drain guard precedes every allowance but preserves old manager ports without drainStatus', () => {
  const calls = [], ticket = randomUUID(), input = metadata(randomUUID(), audioBytes), state = createAsrBrowserState(Date.now());
  const manager = { instanceId: input.instanceId, drainStatus: () => ({ accepting: false }), submit() { calls.push('submit'); return {}; } };
  const ports = { manager, state, team: false, now: Date.now, ready: () => true, notReadyCode: () => 'ASR_DISABLED',
    authorization: { remaining: () => 1, allow() { calls.push('allow'); } } };
  const request = { target: target(ticket) + '/audio', method: 'PUT', actor: '', metadata: input, bytes: audioBytes };
  assert.throws(() => executeAsrRequest(ports, request), { code: 'ASR_DISABLED' }); assert.deepEqual(calls, []);
  delete manager.drainStatus;
  assert.equal(executeAsrRequest(ports, request).status, 202); assert.deepEqual(calls, ['allow', 'submit']);
});

test('actual TS client and coordinator reconcile a restarted HTTP host into one original first-text receipt', async t => {
  const f = await fixture(t), data = createObservationService(memoryStore(), { schemaVersion: '1.4' }), sessionId = randomUUID();
  await data.create(sessionId, { observer: '虚构端到端观察员', observationTarget: '虚构学生' }, randomUUID());
  const execute = (type, values = {}) => data.execute(sessionId, { type, operationId: randomUUID(), ...values });
  await execute('start'); const ref = (await execute('beginCapture')).result;
  await execute('stageCapturedAudio', { ...ref, bytes: Uint8Array.from(audioBytes), metadata: {
    mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' } });
  await execute('verifyAudio', ref); const saved = await data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId);
  const connected = await f.connect(sessionId), taskId = randomUUID(), input = f.input({ sessionId, draftId: ref.draftId, sourceAttemptId: ref.attemptId, asrJobId: taskId });
  const reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  await f.upload(connected.nonce, ticket); await until(() => f.runtime.manager.query(ticket).state === 'succeeded');
  let row = { sessionId, revision: 1, tasks: [{ id: taskId, ...ref, generation: 0, retryNumber: 0,
    grantId: connected.value.grantId, ticket, metadata: input, state: 'uploading' }] };
  const tasks = { read: async () => structuredClone(row), async write(next, expected) {
    if (row.revision !== expected) return false; row = structuredClone(next); return true;
  } };
  await f.restart(); const requests = [], fetcher = (path, options) => {
    requests.push([options.method, path]); const origin = `http://127.0.0.1:${f.runtime.server.address().port}`;
    return fetch(new URL(path, origin), { ...options, headers: { ...options.headers, origin, 'sec-fetch-site': 'same-origin', 'x-test-owner': 'alice' } });
  };
  const client = createTranscriptionClient({ fetcher }), engine = createTranscriptionCoordinator({ data, tasks, client, sessionId, pollMs: 1, pollLimit: 2 });
  t.after(() => engine.destroy()); await engine.start(); await engine.idle();
  assert.deepEqual(requests, [['POST', '/api/m014/connect'], ['POST', '/api/m014/recover']]);
  const snapshot = await data.read(sessionId); assert.equal(snapshot.records.length, 1); assert.equal(row.tasks[0].state, 'completed');
  assert.equal(snapshot.records[0].rawText, '  虚构重启前安全保存的首次文字😀。\n');
  assert.equal(row.tasks[0].command.operationId, `result-${taskId}`); assert.equal(row.tasks[0].ticket, ticket); assert.deepEqual(row.tasks[0].metadata, input);
  assert.deepEqual((await data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId)).bytes, saved.bytes);
  assert.deepEqual(f.calls, { allow: 1, provider: 1, decoder: 1 }); assert.equal(f.charges.size, 1);
});
