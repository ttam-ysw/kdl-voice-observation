import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createTeamServer } from '../backend/m025-server.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { createAsrServer } from '../backend/asr-server.mjs';
import { AsrError } from '../backend/asr/contract.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { appRoot } from '../scripts/files.mjs';
import { config, metadata, request as plainRequest, listen, close, until, KEY, TOKEN } from './m013/helpers.mjs';

const capabilities = ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd'];
const clockStart = Date.parse('2026-10-17T04:00:00Z');
const bytes = Buffer.from('SYNTHETIC_NITRO_ASR_AUDIO_ONLY');
const createdAt = new Date(clockStart).toISOString();
const jobPath = ticket => '/api/v1/asr/jobs/' + ticket;
let artifact, certificate;
before(async () => {
  artifact = await loadClassroomNitro(); assert.deepEqual(artifact.capabilities, capabilities);
  assert.equal(artifact.manifest.sourceModules.some(name => /(?:^|\/)asr-journal\.mjs$/.test(name)), false,
    'The durable journal belongs to the original host, never a second Nitro execution owner.');
  if (process.env.KDL_M023_CERT_CONFIG) certificate = await rehearsalCertificate();
  else {
    assert.equal(process.platform, 'win32', 'Supply isolated KDL_M023_CERT_CONFIG outside Windows.');
    const output = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    certificate = await rehearsalCertificate(JSON.parse(output.trim()).configPath);
  }
});
function call(runtime, target, { method = 'GET', body, raw, type, cookie = 'kdl_team=SYNTHETIC_MEMBER_ALICE', nonce, headers = {}, loseResponse = false } = {}) {
  const data = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  return new Promise((done, reject) => {
    const req = https.request(runtime.origin + target, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
        ...(nonce ? { 'x-kdl-page': nonce } : {}), ...(data ? { 'content-type': type ?? 'application/json', 'content-length': data.length } : {}), ...headers } }, res => {
      if (loseResponse) { req.destroy(Error('SYNTHETIC_ASR_RECEIPT_LOST')); return; }
      const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('error', reject); res.on('end', () => {
        const bytes = Buffer.concat(chunks), text = bytes.toString('utf8'); let value; try { value = JSON.parse(text); } catch {}
        done({ status: res.statusCode, headers: res.headers, bytes, text, value });
      });
    }); req.on('error', reject); req.setTimeout(7000, () => req.destroy(Error('SYNTHETIC_ASR_TEST_TIMEOUT'))); req.end(data);
  });
}
function fakeDependencies(control, observed) {
  return { validateAudio: async input => {
    observed.validations++; if (control.decode === 'hold') await new Promise(done => { control.releaseDecode = done; });
    return { bytes: Buffer.from(input), format: 'webm', mimeType: 'audio/webm', evidence: { synthetic: true } };
  }, transcribe: async (_audio, _signal, context) => {
    observed.providers++; observed.owners.push(context?.owner);
    if (control.mode === 'hold') await new Promise(done => { control.releaseProvider = done; });
    if (control.mode === 'unknown') throw new AsrError('UPSTREAM_NETWORK', 'unknown');
    return { text: control.text ?? '虚构首次转写文字', providerRequestId: 'fictional-provider-result' };
  } };
}
async function fixture(t, { nitro = true } = {}) {
  const calls = [], contexts = [], stacks = [], charges = new Map(), control = { remaining: 12, mode: 'success', decode: 'ready', revoked: new Set() };
  const observed = { providers: 0, validations: 0, owners: [], allowanceCalls: 0 }, clock = { value: clockStart };
  const configuration = { ...config(), ready: true, code: null }, assets = new Map([['/local-transcription.html', { bytes: Buffer.from('synthetic ASR fixture'), type: 'text/html' }]]);
  const members = { check: () => 2, list: () => [{ id: 'alice' }, { id: 'bob' }],
    active(actor) { if (!['alice', 'bob'].includes(actor) || control.revoked.has(actor)) throw new AsrError('UNAUTHORIZED'); },
    authenticate(token) { const actor = token === 'SYNTHETIC_MEMBER_ALICE' ? 'alice' : token === 'SYNTHETIC_MEMBER_BOB' ? 'bob' : '';
      members.active(actor); return actor; }, rate() {} };
  const authorization = { enabled: true, expiresAt: new Date(clockStart + 3600000).toISOString(), sessionCreatedAfter: clockStart - 1000,
    remaining: () => control.remaining,
    allow(ticket, input) { observed.allowanceCalls++; const fingerprint = JSON.stringify(input), old = charges.get(ticket);
      if (old !== undefined) { assert.equal(old, fingerprint); return; }
      if (control.remaining <= 0) throw new AsrError('ASR_DISABLED'); charges.set(ticket, fingerprint); control.remaining--;
    } };
  let runtime;
  async function start(port = 0) {
    runtime = await createTeamServer({ certificate, port, now: () => clock.value, configuration, assets, manifest: { sha256: 'synthetic-asr-fixture' },
      authorization, members, onlineClassrooms: {}, dependencies: fakeDependencies(control, observed),
      classroomNitro: nitro ? { ...artifact,
        listener(req, res) { calls.push({ target: req.url, method: req.method }); return artifact.listener(req, res); },
        invokeClassroomNitro(listener, req, res, context) { contexts.push(context); return artifact.invokeClassroomNitro(listener, req, res, context); } } : undefined });
    for (const name of ['reserve', 'submit', 'query', 'cancel']) { const original = runtime.inner.manager[name];
      runtime.inner.manager[name] = (...args) => { stacks.push({ name, stack: Error().stack }); return original(...args); };
    }
  }
  await start();
  t.after(async () => { control.releaseDecode?.(); control.releaseProvider?.(); await runtime.stop(); });
  return { get runtime() { return runtime; }, calls, contexts, stacks, charges, control, observed, configuration, clock,
    cookie: actor => 'kdl_team=SYNTHETIC_MEMBER_' + actor.toUpperCase(),
    async connect(actor = 'alice', sessionId = 'fictional-session', extra = {}) {
      const response = await call(runtime, '/api/m014/connect', { method: 'POST', cookie: 'kdl_team=SYNTHETIC_MEMBER_' + actor.toUpperCase(), body: { sessionId, createdAt }, ...extra });
      return { ...response, nonce: response.value?.pageNonce };
    },
    input(patch = {}) { return metadata(runtime.inner.manager.instanceId, bytes, patch); },
    reserve(nonce, input, extra = {}) { return call(runtime, '/api/v1/asr/jobs', { method: 'POST', nonce, body: input, ...extra }); },
    upload(nonce, ticket, extra = {}) { return call(runtime, jobPath(ticket) + '/audio', { method: 'PUT', nonce, raw: Buffer.from(bytes), type: 'audio/webm;codecs=opus', ...extra }); },
    recover(ticket, input, extra = {}) { return call(runtime, '/api/m014/recover', { method: 'POST', body: { ticket, metadata: input }, ...extra }); },
    async restart() { const port = runtime.server.address().port; await runtime.stop(); await start(port); },
  };
}

test('all six real HTTPS ASR operations execute in the actual Nitro artifact with one original host manager', async t => {
  const [a, b] = await Promise.all([fixture(t), fixture(t)]);
  for (const f of [a, b]) {
    const connected = await f.connect(); assert.equal(connected.status, 200); assert.equal(connected.value.ready, true);
    const input = f.input(), reserved = await f.reserve(connected.nonce, input); assert.equal(reserved.status, 201); const ticket = reserved.value.job.ticket;
    assert.equal((await f.upload(connected.nonce, ticket)).status, 202);
    await until(() => f.runtime.inner.manager.query(ticket).state === 'succeeded');
    const query = await call(f.runtime, jobPath(ticket), { nonce: connected.nonce }); assert.equal(query.status, 200); assert.equal(query.value.job.result.text, '虚构首次转写文字');
    assert.equal((await f.recover(ticket, input)).status, 200);
    assert.equal((await call(f.runtime, jobPath(ticket), { method: 'DELETE', nonce: connected.nonce })).status, 200);
    assert.deepEqual(f.calls.map(row => [row.target, row.method]), [['/api/m014/connect', 'POST'], ['/api/v1/asr/jobs', 'POST'],
      [jobPath(ticket) + '/audio', 'PUT'], [jobPath(ticket), 'GET'], ['/api/m014/recover', 'POST'], [jobPath(ticket), 'DELETE']]);
    assert.equal(f.contexts.length, 6); assert.ok(f.contexts.every(context => context.kind === 'asr' && context.ports.manager === f.runtime.inner.manager));
    const state = f.contexts[0].ports.state; assert.ok(f.contexts.every(context => context.ports.state === state));
    assert.equal(state.sessionGrants.size, 1); assert.equal(state.pageGrants.size, 1); assert.equal(f.runtime.inner.manager.stats().retainedJobs, 1);
    for (const name of ['reserve', 'submit', 'query', 'cancel']) assert.ok(f.stacks.some(row => row.name === name && /dist-classroom-nitro[\\/]releases.*server[\\/]chunks/.test(row.stack)), name + ' must be executed by the built typed service');
    assert.equal(f.observed.providers, 1); assert.equal(f.observed.validations, 1); assert.equal(f.charges.size, 1); assert.deepEqual(f.observed.owners, ['alice']);
    assert.equal(query.headers['x-kdl-transport'], 'M025-team-HTTPS'); assert.equal(query.headers['x-frame-options'], 'DENY');
  }
  assert.notEqual(a.runtime.inner.manager.instanceId, b.runtime.inner.manager.instanceId); assert.notEqual(a.contexts[0].ports.state, b.contexts[0].ports.state);
  const old = a.contexts[1].request, ticket = a.runtime.inner.manager.reserve(old.input, 'alice').ticket;
  assert.equal((await call(b.runtime, jobPath(ticket), { nonce: b.contexts[0].ports.state.pageGrants.keys().next().value })).status, 410);
});

test('lost reserve/upload receipts and terminal unknown reuse original IDs without another provider call', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input();
  await assert.rejects(f.reserve(connected.nonce, input, { loseResponse: true }), /SYNTHETIC_ASR_RECEIPT_LOST/);
  assert.equal(f.runtime.inner.manager.stats().retainedJobs, 1);
  const reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  f.control.mode = 'unknown'; await assert.rejects(f.upload(connected.nonce, ticket, { loseResponse: true }), /SYNTHETIC_ASR_RECEIPT_LOST/);
  await until(() => f.runtime.inner.manager.query(ticket).state === 'failed');
  const recovered = await f.recover(ticket, input); assert.equal(recovered.value.job.outcome, 'unknown'); assert.equal(recovered.value.job.automaticRetry, false);
  assert.equal((await f.upload(connected.nonce, ticket)).value.job.ticket, ticket);
  assert.equal((await f.reserve(connected.nonce, input)).value.job.ticket, ticket);
  assert.equal(f.observed.providers, 1); assert.equal(f.observed.validations, 1); assert.equal(f.charges.size, 1); assert.equal(f.observed.allowanceCalls, 2);
});

test('restart leaves old opaque tickets unknown and cannot silently reconstruct an in-memory task', async t => {
  const f = await fixture(t), first = await f.connect(), input = f.input(), reserved = await f.reserve(first.nonce, input), ticket = reserved.value.job.ticket;
  f.control.mode = 'unknown'; await f.upload(first.nonce, ticket); await until(() => f.runtime.inner.manager.query(ticket).state === 'failed');
  const oldInstance = f.runtime.inner.manager.instanceId; await f.restart(); const current = await f.connect();
  assert.notEqual(current.value.instanceId, oldInstance); assert.equal(f.runtime.inner.manager.stats().retainedJobs, 0);
  const recovered = await f.recover(ticket, input); assert.equal(recovered.status, 410); assert.equal(recovered.value.error.outcome, 'unknown');
  assert.equal((await f.reserve(current.nonce, input)).status, 409); assert.equal(f.runtime.inner.manager.stats().retainedJobs, 0);
  assert.equal(f.observed.providers, 1); assert.equal(f.charges.size, 1);
});

test('owner, page nonce and classroom checks precede Nitro while existing grants recover with zero quota', async t => {
  const f = await fixture(t), alice = await f.connect(), bob = await f.connect('bob'), another = await f.connect('alice', 'another-class');
  const input = f.input(), reserved = await f.reserve(alice.nonce, input), ticket = reserved.value.job.ticket, before = f.calls.length;
  assert.equal((await call(f.runtime, jobPath(ticket), { cookie: f.cookie('bob'), nonce: bob.nonce })).status, 401);
  assert.equal((await call(f.runtime, jobPath(ticket), { nonce: another.nonce })).status, 401);
  assert.equal((await call(f.runtime, jobPath(ticket), { nonce: 'wrong' })).status, 401); assert.equal(f.calls.length, before);
  f.control.remaining = 0; const existing = await f.connect(); assert.equal(existing.value.pageNonce, alice.nonce); assert.equal(existing.value.remainingCalls, 0);
  assert.equal((await f.connect('alice', 'new-after-empty')).status, 401);
  assert.equal((await f.reserve(alice.nonce, input)).status, 503);
  assert.equal((await call(f.runtime, jobPath(ticket), { nonce: alice.nonce })).status, 200); assert.equal((await f.recover(ticket, input)).status, 200);
  assert.equal(f.charges.size, 0); assert.equal(f.observed.providers, 0);
});

test('raw HTTPS origin, methods, body limits, unknown JSON and MIME errors retain the original edge and envelope', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  const before = f.calls.length;
  const cases = [
    ['/api/m014/connect', { method: 'POST', body: { sessionId: 'a', createdAt }, type: 'application/json; charset=utf-8' }, 400],
    ['/api/m014/connect', { method: 'POST', raw: Buffer.alloc(1025, 32) }, 413],
    ['/api/m014/connect', { method: 'POST', raw: Buffer.from([255]) }, 400],
    ['/api/m014/connect', { method: 'POST', raw: Buffer.from('{"sessionId":"a","sessionId":"b","createdAt":"' + createdAt + '"}') }, 400],
    ['/api/v1/asr/jobs', { method: 'POST', nonce: connected.nonce, raw: Buffer.alloc(4197, 32) }, 413],
    [jobPath(ticket) + '?x=1', { nonce: connected.nonce }, 400],
    [jobPath(ticket), { method: 'HEAD', nonce: connected.nonce }, 405],
    [jobPath(ticket), { nonce: connected.nonce, headers: { origin: 'https://outside.invalid' } }, 403],
    [jobPath(ticket), { nonce: connected.nonce, raw: Buffer.from('x') }, 400],
    [jobPath(ticket) + '/audio', { method: 'PUT', nonce: connected.nonce, raw: Buffer.from(bytes), type: 'audio/ogg' }, 400],
  ];
  for (const [target, options, status] of cases) {
    const result = await call(f.runtime, target, options); assert.equal(result.status, status, target + ' ' + options.method);
    if (options.method !== 'HEAD') { assert.equal(result.value.error.automaticRetry, false); assert.equal(result.value.version, undefined); assert.equal(result.text.endsWith('\n'), false); }
    assert.equal(result.text.includes(KEY), false); assert.equal(result.text.includes(TOKEN), false);
  }
  assert.equal(f.calls.length, before); assert.equal(f.observed.providers, 0); assert.equal(f.charges.size, 0);
});

test('original non-documentary suffix aliases use the same TS service but never enter canonical Nitro', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  const before = f.calls.length, alias = '/api/old/asr/jobs/' + ticket;
  assert.equal((await call(f.runtime, alias + '/audio', { method: 'PUT', nonce: connected.nonce, raw: Buffer.from(bytes), type: input.mimeType })).status, 202);
  await until(() => f.runtime.inner.manager.query(ticket).state === 'succeeded');
  assert.equal((await call(f.runtime, alias, { nonce: connected.nonce })).status, 200);
  assert.equal((await call(f.runtime, alias, { method: 'DELETE', nonce: connected.nonce })).status, 200);
  assert.equal(f.calls.length, before); assert.equal(f.observed.providers, 1); assert.equal(f.charges.size, 1);
  assert.ok(f.stacks.some(row => row.name === 'submit' && /backend[\\/]core[\\/]asr-api\.mjs/.test(row.stack)));
});

test('plain Bearer entry keeps its JSON charset, suffix aliases, error version and newline without Nitro', async t => {
  const control = { mode: 'success', decode: 'ready' }, observed = { providers: 0, validations: 0, owners: [] };
  const runtime = createAsrServer({ port: 0, configuration: { ...config(), ready: true, code: null }, dependencies: fakeDependencies(control, observed) });
  const port = await listen(runtime.server); t.after(() => close(runtime.server));
  const denied = await plainRequest(port, '/api/v1/asr/jobs', { method: 'POST', body: {}, auth: false });
  assert.equal(denied.status, 401); assert.equal(denied.data.version, 'kdl.asr.v1'); assert.equal(denied.text.endsWith('\n'), true); assert.equal(denied.data.error.automaticRetry, false);
  const input = metadata(runtime.manager.instanceId, bytes), reserved = await plainRequest(port, '/api/v1/asr/jobs', { method: 'POST', body: input, headers: { 'content-type': 'application/json; charset=utf-8' } });
  assert.equal(reserved.status, 201); const ticket = reserved.data.job.ticket;
  assert.equal((await plainRequest(port, '/api/v1/asr/old/' + ticket)).status, 200);
  assert.equal((await plainRequest(port, '/api/old/asr/jobs/' + ticket)).status, 404);
  assert.equal((await plainRequest(port, jobPath(ticket) + '/audio', { method: 'PUT', body: bytes, headers: { 'content-type': 'audio/ogg' } })).status, 415);
  assert.equal((await plainRequest(port, jobPath(ticket) + '/audio', { method: 'PUT', body: Buffer.from(bytes) })).status, 202);
  await until(() => runtime.manager.query(ticket).state === 'succeeded'); assert.equal(observed.providers, 1);
});

test('default HTTPS compatibility mode uses the actual TS core without requiring a Nitro artifact', async t => {
  const f = await fixture(t, { nitro: false }), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input);
  assert.equal(connected.value.ready, true); assert.equal(reserved.status, 201); const ticket = reserved.value.job.ticket;
  assert.equal((await f.upload(connected.nonce, ticket)).status, 202); await until(() => f.runtime.inner.manager.query(ticket).state === 'succeeded');
  assert.equal((await f.recover(ticket, input)).status, 200); assert.equal(f.calls.length, 0); assert.equal(f.observed.providers, 1); assert.equal(f.charges.size, 1);
});

test('local browser entry retains HttpOnly cookie and empty actor through the real ASR Nitro context', async t => {
  const calls = [], contexts = [], control = { mode: 'success', decode: 'ready' }, observed = { providers: 0, validations: 0, owners: [] };
  const runtime = createM014Server({ port: 0, assets: new Map(), manifest: { sha256: 'fictional-local' }, now: () => clockStart,
    configuration: { ...config(), ready: true, code: null }, dependencies: fakeDependencies(control, observed),
    authorization: { enabled: true, sessionCreatedAfter: clockStart - 1000, remaining: () => 3, allow() {} },
    classroomNitro: { ...artifact, listener(req, res) { calls.push(req.url); return artifact.listener(req, res); },
      invokeClassroomNitro(listener, req, res, context) { contexts.push(context); return artifact.invokeClassroomNitro(listener, req, res, context); } } });
  const port = await listen(runtime.server); t.after(() => close(runtime.server));
  const headers = { origin: 'http://127.0.0.1:' + port, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' };
  const connected = await plainRequest(port, '/api/m014/connect', { method: 'POST', auth: false, headers, body: { sessionId: 'fictional-session', createdAt } });
  assert.equal(connected.status, 200); const cookie = connected.headers['set-cookie'][0].split(';')[0], nonce = connected.data.pageNonce;
  const input = metadata(runtime.manager.instanceId, bytes);
  const reserved = await plainRequest(port, '/api/v1/asr/jobs', { method: 'POST', auth: false, headers: { ...headers, cookie, 'x-kdl-page': nonce }, body: input });
  assert.equal(reserved.status, 201); assert.ok(contexts.every(context => context.request.actor === '' && context.ports.manager === runtime.manager));
  assert.equal(calls.length, 2); assert.equal((await plainRequest(port, jobPath(reserved.data.job.ticket), { auth: false, headers: { ...headers, 'x-kdl-page': nonce } })).status, 401);
  assert.equal(calls.length, 2); assert.equal(observed.providers, 0);
});

test('processing cancellation preserves unknown and ignores a late fake provider response on HTTPS', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  f.control.mode = 'hold'; await f.upload(connected.nonce, ticket); await until(() => f.control.releaseProvider);
  const cancelled = await call(f.runtime, jobPath(ticket), { method: 'DELETE', nonce: connected.nonce }); assert.equal(cancelled.value.job.outcome, 'unknown');
  f.control.releaseProvider(); await until(() => f.runtime.inner.manager.stats().active === 0);
  const recovered = await f.recover(ticket, input); assert.equal(recovered.value.job.state, 'cancelled'); assert.equal(recovered.value.job.result, undefined);
  assert.equal((await f.upload(connected.nonce, ticket)).value.job.state, 'cancelled'); assert.equal(f.observed.providers, 1); assert.equal(f.charges.size, 1);
});

test('membership is checked again after decoding and cannot start a fake provider after revocation', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  f.control.decode = 'hold'; await f.upload(connected.nonce, ticket); await until(() => f.control.releaseDecode);
  f.control.revoked.add('alice'); f.control.releaseDecode(); await until(() => f.runtime.inner.manager.stats().active === 0);
  const failed = f.runtime.inner.manager.query(ticket); assert.equal(failed.state, 'failed'); assert.equal(failed.error.code, 'UNAUTHORIZED'); assert.equal(failed.outcome, 'not_sent');
  assert.equal((await f.recover(ticket, input)).status, 401); assert.equal(f.observed.providers, 0); assert.equal(f.charges.size, 1);
});

test('checked provider output cannot expose synthetic credential text through Nitro job snapshots', async t => {
  const f = await fixture(t), connected = await f.connect(), input = f.input(), reserved = await f.reserve(connected.nonce, input), ticket = reserved.value.job.ticket;
  f.control.text = KEY; await f.upload(connected.nonce, ticket); await until(() => f.runtime.inner.manager.query(ticket).state === 'failed');
  const recovered = await f.recover(ticket, input); assert.equal(recovered.value.job.error.code, 'SENSITIVE_RESPONSE'); assert.equal(recovered.value.job.outcome, 'responded');
  assert.equal(recovered.text.includes(KEY), false); assert.equal(recovered.text.includes(TOKEN), false); assert.equal(f.observed.providers, 1);
});
