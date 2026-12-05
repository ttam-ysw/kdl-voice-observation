import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as facade from '../backend/asr/contract.mjs';
import * as contract from '../backend/core/asr-contract.mjs';
import { createJobManager } from '../backend/asr/jobs.mjs';
import { createJobManager as coreJobManager } from '../backend/core/asr-jobs.mjs';
import { createFairGate } from '../backend/asr/fair-gate.mjs';
import { createFairGate as coreFairGate } from '../backend/core/asr-fair-gate.mjs';
import { asrRoute, asrServiceRoute, dispatchAsrJobRequest } from '../backend/core/asr-api.mjs';
import { createAsrBrowserState, requireAsrGrant, executeAsrRequest } from '../backend/core/asr-service.mjs';
import { config, metadata, until } from './m013/helpers.mjs';

const now = Date.parse('2026-10-17T04:00:00Z');
const ticket = '11111111-2222-4333-8444-555555555555';
const bytes = Buffer.from('SYNTHETIC_ASR_SERVICE_AUDIO_BYTES');
const createdAt = new Date(now).toISOString();
const instanceId = 'fictional-service-instance';
const path = '/api/v1/asr/jobs/' + ticket;
const connect = (ports, input = { sessionId: 'fictional-session', createdAt }, actor = 'alice', extra = {}) =>
  executeAsrRequest(ports, { target: '/api/m014/connect', method: 'POST', actor, input, ...extra });
const expectCode = (fn, code, outcome) => assert.throws(fn, error => error.code === code && (outcome === undefined || error.outcome === outcome));
function portsFixture({ team = true } = {}) {
  const calls = [], state = createAsrBrowserState(now), settings = { remaining: 3, ready: true };
  const expected = metadata(instanceId, bytes), job = { ticket, state: 'reserved', automaticRetry: false, outcome: 'not_sent' };
  const manager = { instanceId, reserve(...args) { calls.push(['reserve', ...args]); return job; },
    submit(...args) { calls.push(['submit', ...args]); return job; }, query(...args) { calls.push(['query', ...args]); return job; },
    cancel(...args) { calls.push(['cancel', ...args]); return job; }, assertOwner(...args) { calls.push(['assertOwner', ...args]); },
    uploadMetadata(...args) { calls.push(['uploadMetadata', ...args]); return expected; } };
  const ports = { manager, state, team, now: () => now, ready: () => settings.ready, notReadyCode: () => 'ASR_DISABLED',
    authorization: { sessionCreatedAfter: now - 1000, remaining: () => settings.remaining,
      allow(...args) { calls.push(['allow', ...args]); } } };
  return { ports, calls, state, settings, expected, job };
}
function realManager(t, extra = {}) {
  const observed = { validates: 0, providers: 0 }, manager = createJobManager({ configuration: { ...config(), ready: true, code: null },
    validateAudio: async input => { observed.validates++; return { bytes: Buffer.from(input), format: 'webm', mimeType: 'audio/webm', evidence: { synthetic: true } }; },
    transcribe: async () => { observed.providers++; return { text: '虚构首次文字' }; }, ...extra });
  t.after(() => manager.close()); return { manager, observed };
}

test('legacy contract, gate and job entry points expose the one actual TS authority', () => {
  assert.deepEqual(Object.keys(facade), ['AsrError', 'CONTRACT_VERSION', 'MIME_TYPES', 'audioType', 'containsSecret', 'fail', 'generationKey', 'identity', 'safeError', 'sha256', 'ticketPattern', 'validateMetadata']);
  for (const key of Object.keys(facade)) assert.equal(facade[key], contract[key]);
  assert.equal(createJobManager, coreJobManager); assert.equal(createFairGate, coreFairGate);
});

test('only the six exact documented operations are admitted as Nitro routes', () => {
  for (const [target, method, kind] of [['/api/m014/connect', 'POST', 'connect'], ['/api/m014/recover', 'POST', 'recover'],
    ['/api/v1/asr/jobs', 'POST', 'reserve'], [path, 'GET', 'query'], [path, 'DELETE', 'cancel'], [path + '/audio', 'PUT', 'upload']])
    assert.deepEqual(asrRoute(target, method), kind === 'connect' || kind === 'recover' || kind === 'reserve' ? { kind } : { kind, ticket });
  for (const [target, method] of [[path + '?x=1', 'GET'], [path + '/', 'GET'], [path, 'HEAD'], ['/api/v1/asr/jobs', 'GET'],
    ['/api/m014/connect', 'GET'], ['/api/m014/recover?x=1', 'POST'], [path.toUpperCase(), 'GET'], ['/api/old/asr/jobs/' + ticket, 'GET'], [null, 'GET']])
    assert.equal(asrRoute(target, method), null);
});

test('old suffix aliases retain inline TS dispatch without widening canonical admission', () => {
  const f = portsFixture();
  for (const [target, method, kind] of [['/api/old/asr/jobs/' + ticket, 'GET', 'query'], ['/api/v1/asr/other/' + ticket, 'DELETE', 'cancel'],
    ['/api/old/asr/jobs/' + ticket + '/audio', 'PUT', 'upload']]) {
    assert.equal(asrRoute(target, method), null); assert.equal(asrServiceRoute(target, method).kind, kind);
    dispatchAsrJobRequest(f.ports.manager, { target, method, bytes });
  }
  assert.deepEqual(f.calls.map(row => row[0]), ['query', 'cancel', 'submit']);
  expectCode(() => dispatchAsrJobRequest(f.ports.manager, { target: '/api/m014/connect', method: 'POST' }), 'NOT_FOUND');
});

test('a disabled connection is read-only and cannot mint cookie, nonce or manager state', () => {
  const f = portsFixture({ team: false }); f.settings.ready = false;
  assert.deepEqual(connect(f.ports), { status: 200, body: { ok: true, ready: false, code: 'ASR_DISABLED' } });
  assert.equal(f.state.browserCookie, null); assert.equal(f.state.sessionGrants.size, 0); assert.equal(f.state.pageGrants.size, 0); assert.equal(f.calls.length, 0);
});

test('local connection keeps one browser cookie and original class grant at zero remaining calls', () => {
  const f = portsFixture({ team: false }), first = connect(f.ports, undefined, '');
  assert.match(first.headers['Set-Cookie'], /^kdl_m014=.+; HttpOnly; SameSite=Strict; Max-Age=3600; Path=\/$/);
  assert.equal(first.body.instanceId, instanceId); const cookie = f.state.browserCookie;
  f.settings.remaining = 0;
  assert.deepEqual(connect(f.ports, undefined, '', { cookie }).body, { ...first.body, remainingCalls: 0 });
  assert.deepEqual(connect(f.ports, undefined, '', { cookie }).headers, {});
  expectCode(() => connect(f.ports, undefined, ''), 'UNAUTHORIZED');
  expectCode(() => connect(f.ports, { sessionId: 'new-class', createdAt }, '', { cookie }), 'UNAUTHORIZED');
  expectCode(() => connect(f.ports, { sessionId: 'fictional-session', createdAt: new Date(now + 1).toISOString() }, '', { cookie }), 'UNAUTHORIZED');
  assert.equal(f.state.sessionGrants.size, 1); assert.equal(f.calls.length, 0);
});

test('team class grants stay distinct across actors and classrooms and share the host maps', () => {
  const f = portsFixture(), a = connect(f.ports), b = connect(f.ports, undefined, 'bob'), c = connect(f.ports, { sessionId: 'second-class', createdAt });
  assert.equal(f.state.browserCookie, null); assert.equal(f.state.sessionGrants.size, 3); assert.equal(f.state.pageGrants.size, 3);
  assert.notEqual(a.body.pageNonce, b.body.pageNonce); assert.notEqual(a.body.pageNonce, c.body.pageNonce);
  assert.equal(requireAsrGrant(f.ports, a.body.pageNonce, 'alice', 'ignored'), f.state.sessionGrants.get(JSON.stringify(['alice', 'fictional-session'])));
  expectCode(() => requireAsrGrant(f.ports, a.body.pageNonce, 'bob', null), 'UNAUTHORIZED');
  expectCode(() => requireAsrGrant(f.ports, 'unknown', 'alice', null), 'UNAUTHORIZED');
});

test('connection retains original unknown JSON, numeric identifier coercion and timestamp bounds', () => {
  const f = portsFixture(); assert.equal(connect(f.ports, { sessionId: 123, createdAt }).body.sessionId, 123);
  assert.throws(() => connect(f.ports, null), TypeError);
  for (const input of [{ sessionId: '', createdAt }, { sessionId: [], createdAt }, { sessionId: 'a', createdAt: now },
    { sessionId: 'a', createdAt, extra: 1 }, { sessionId: 'a', createdAt: new Date(now - 2000).toISOString() },
    { sessionId: 'a', createdAt: new Date(now + 2001).toISOString() }]) expectCode(() => connect(f.ports, input), input.createdAt === createdAt || input.createdAt === now ? 'INVALID_REQUEST' : 'UNAUTHORIZED');
});

test('grant capacity is per owner and local capability requires its original HttpOnly identity', () => {
  const f = portsFixture(); for (let i = 0; i < 200; i++) connect(f.ports, { sessionId: 'class-' + i, createdAt });
  expectCode(() => connect(f.ports, { sessionId: 'over-capacity', createdAt }), 'CAPACITY_REACHED');
  assert.equal(connect(f.ports, undefined, 'bob').status, 200);
  const local = portsFixture({ team: false }), response = connect(local.ports, undefined, '');
  assert.equal(requireAsrGrant(local.ports, response.body.pageNonce, '', local.state.browserCookie).nonce, response.body.pageNonce);
  expectCode(() => requireAsrGrant(local.ports, response.body.pageNonce, '', 'wrong-cookie'), 'UNAUTHORIZED');
});

test('reservation validates the full 14-field identity before one owner-scoped manager call', () => {
  const f = portsFixture(), grant = { sessionId: f.expected.sessionId };
  const request = { target: '/api/v1/asr/jobs', method: 'POST', actor: 'alice', input: f.expected, grant };
  assert.deepEqual(executeAsrRequest(f.ports, request), { status: 201, body: { ok: true, job: f.job } });
  assert.deepEqual(f.calls, [['reserve', f.expected, 'alice']]); assert.equal(Object.keys(f.calls[0][1]).length, 14); assert.equal(Object.isFrozen(f.calls[0][1]), true);
  expectCode(() => executeAsrRequest(f.ports, { ...request, input: { ...f.expected, extra: true } }), 'INVALID_REQUEST');
  expectCode(() => executeAsrRequest(f.ports, { ...request, grant: { sessionId: 'another' } }), 'UNAUTHORIZED');
  f.settings.remaining = 0; expectCode(() => executeAsrRequest(f.ports, request), 'ASR_DISABLED'); assert.equal(f.calls.length, 1);
});

test('upload marks original ticket allowance before submit and preserves the same bytes and outcome', () => {
  const f = portsFixture(), request = { target: path + '/audio', method: 'PUT', actor: 'alice', metadata: f.expected, bytes };
  assert.equal(executeAsrRequest(f.ports, request).status, 202);
  assert.deepEqual(f.calls, [['allow', ticket, f.expected], ['submit', ticket, bytes]]);
  f.calls.length = 0; f.ports.authorization.allow = () => { throw new contract.AsrError('ASR_DISABLED'); };
  expectCode(() => executeAsrRequest(f.ports, request), 'ASR_DISABLED', 'not_sent'); assert.equal(f.calls.length, 0);
});

test('segmented interview submission requires durable capability while original short observation remains compatible', () => {
  const f = portsFixture(), segmented = { ...f.expected, stopReason: 'segment-boundary', mimeType: 'audio/wav' };
  const reserve = { target: '/api/v1/asr/jobs', method: 'POST', actor: 'alice', input: segmented, grant: { sessionId: segmented.sessionId } };
  const upload = { target: path + '/audio', method: 'PUT', actor: 'alice', metadata: segmented, bytes };
  assert.equal(connect(f.ports).body.durable, false);
  expectCode(() => executeAsrRequest(f.ports, reserve), 'ASR_DISABLED');
  expectCode(() => executeAsrRequest(f.ports, upload), 'ASR_DISABLED');
  assert.deepEqual(f.calls, []);
  f.ports.manager.drainStatus = () => ({ durable: false, accepting: true });
  expectCode(() => executeAsrRequest(f.ports, reserve), 'ASR_DISABLED');
  expectCode(() => executeAsrRequest(f.ports, upload), 'ASR_DISABLED');
  assert.equal(executeAsrRequest(f.ports, { ...reserve, input: f.expected }).status, 201);
  assert.equal(executeAsrRequest(f.ports, { ...upload, metadata: f.expected }).status, 202);
  assert.deepEqual(f.calls.map(row => row[0]), ['reserve', 'allow', 'submit']); f.calls.length = 0;
  f.ports.manager.drainStatus = () => ({ durable: true, accepting: true });
  assert.equal(connect(f.ports).body.durable, true);
  assert.equal(executeAsrRequest(f.ports, reserve).status, 201);
  assert.equal(executeAsrRequest(f.ports, upload).status, 202);
  assert.deepEqual(f.calls.map(row => row[0]), ['reserve', 'allow', 'submit']);
});

test('query and cancellation call the original manager once and never consume allowance', () => {
  const f = portsFixture(); f.settings.remaining = 0;
  for (const method of ['GET', 'DELETE']) assert.equal(executeAsrRequest(f.ports, { target: path, method, actor: 'alice' }).status, 200);
  assert.deepEqual(f.calls, [['query', ticket], ['cancel', ticket]]);
});

test('read-only recovery uses the existing ticket and all metadata without grant, readiness or quota', () => {
  const f = portsFixture(); f.settings.remaining = 0; f.settings.ready = false;
  const request = { target: '/api/m014/recover', method: 'POST', actor: 'alice', input: { ticket, metadata: f.expected } };
  assert.deepEqual(executeAsrRequest(f.ports, request), { status: 200, body: { ok: true, job: f.job } });
  assert.deepEqual(f.calls, [['assertOwner', ticket, 'alice'], ['uploadMetadata', ticket], ['query', ticket]]);
  assert.equal(f.state.sessionGrants.size, 0); assert.equal(f.state.pageGrants.size, 0);
});

test('recovery cannot alter identity, ignore owner or turn an unknown ticket into another job', () => {
  const f = portsFixture(), request = { target: '/api/m014/recover', method: 'POST', actor: 'alice', input: { ticket, metadata: f.expected } };
  for (const patch of [{ durationMs: 1300 }, { sourceSha256: 'a'.repeat(64) }, { mimeType: 'audio/ogg' }])
    expectCode(() => executeAsrRequest(f.ports, { ...request, input: { ticket, metadata: { ...f.expected, ...patch } } }), 'UNAUTHORIZED');
  expectCode(() => executeAsrRequest(f.ports, { ...request, input: { ticket, metadata: { ...f.expected, instanceId: 'new-instance' } } }), 'INSTANCE_CHANGED');
  expectCode(() => executeAsrRequest(f.ports, { ...request, input: { ...request.input, extra: 1 } }), 'INVALID_REQUEST');
  f.ports.manager.assertOwner = () => { throw new contract.AsrError('UNAUTHORIZED'); }; expectCode(() => executeAsrRequest(f.ports, request), 'UNAUTHORIZED');
  assert.equal(f.calls.some(row => row[0] === 'reserve' || row[0] === 'allow' || row[0] === 'submit'), false);
});

test('actual manager deduplicates fingerprint and generation through both legacy and core factories', t => {
  const { manager } = realManager(t), input = metadata(manager.instanceId, bytes), first = manager.reserve(input, 'alice');
  assert.equal(manager.reserve({ ...input }, 'alice').ticket, first.ticket);
  expectCode(() => manager.reserve({ ...input, durationMs: 1300 }, 'alice'), 'IDENTITY_CONFLICT');
  expectCode(() => manager.reserve({ ...input, asrJobId: randomUUID() }, 'alice'), 'IDENTITY_CONFLICT');
  const bob = manager.reserve(input, 'bob'); assert.notEqual(first.ticket, bob.ticket); assert.equal(manager.stats().retainedJobs, 2);
  expectCode(() => manager.assertOwner(first.ticket, 'bob'), 'UNAUTHORIZED'); manager.assertOwner(first.ticket, 'alice');
});

test('actual repeated uploads and original-operation recovery cannot repeat an unknown provider submission', async t => {
  const { manager, observed } = realManager(t, { transcribe: async () => { observed.providers++; throw new contract.AsrError('UPSTREAM_NETWORK', 'unknown'); } });
  const input = metadata(manager.instanceId, bytes), first = manager.reserve(input, 'alice'); manager.submit(first.ticket, bytes);
  await until(() => manager.query(first.ticket).state === 'failed');
  const failed = manager.query(first.ticket); assert.equal(failed.outcome, 'unknown'); assert.equal(failed.automaticRetry, false);
  assert.deepEqual(manager.submit(first.ticket, bytes), failed); assert.equal(manager.reserve(input, 'alice').ticket, first.ticket);
  const f = portsFixture(); f.ports.manager = manager;
  assert.equal(executeAsrRequest(f.ports, { target: '/api/m014/recover', method: 'POST', actor: 'alice', input: { ticket: first.ticket, metadata: input } }).body.job.ticket, first.ticket);
  assert.equal(observed.validates, 1); assert.equal(observed.providers, 1);
});

test('processing cancellation remains unknown and discards a late fake result without replay', async t => {
  let release; const { manager, observed } = realManager(t, { transcribe: async () => { observed.providers++; await new Promise(done => { release = done; }); return { text: '迟到的虚构文字' }; } });
  const input = metadata(manager.instanceId, bytes), job = manager.reserve(input); manager.submit(job.ticket, bytes); await until(() => release);
  assert.equal(manager.cancel(job.ticket).outcome, 'unknown'); release(); await until(() => manager.stats().active === 0);
  assert.equal(manager.query(job.ticket).state, 'cancelled'); assert.equal(manager.query(job.ticket).result, undefined);
  assert.equal(manager.submit(job.ticket, bytes).state, 'cancelled'); assert.equal(observed.providers, 1);
});

test('manager restart retains no invented durable receipt and old recovery cannot submit another task', t => {
  const a = realManager(t).manager, input = metadata(a.instanceId, bytes), old = a.reserve(input); a.close();
  const b = realManager(t).manager; assert.notEqual(b.instanceId, a.instanceId);
  expectCode(() => b.query(old.ticket), 'JOB_UNKNOWN_OR_EXPIRED', 'unknown');
  expectCode(() => b.reserve(input), 'INSTANCE_CHANGED');
  const f = portsFixture(); f.ports.manager = b;
  expectCode(() => executeAsrRequest(f.ports, { target: '/api/m014/recover', method: 'POST', actor: 'alice', input: { ticket: old.ticket, metadata: input } }), 'JOB_UNKNOWN_OR_EXPIRED', 'unknown');
  assert.equal(b.stats().retainedJobs, 0);
});
