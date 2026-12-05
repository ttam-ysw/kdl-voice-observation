import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { createJobManager } from '../backend/core/asr-jobs.mjs';
import { openAsrFirstTextAck, canonicalAsrAck } from '../backend/core/asr-first-text-ack.mjs';
import { executeAsrRequest, createAsrBrowserState } from '../backend/core/asr-service.mjs';
import { asrRoute, dispatchAsrJobRequest } from '../backend/core/asr-api.mjs';
import { sha256 } from '../backend/core/asr-contract.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { config, metadata, listen, close } from './m013/helpers.mjs';

const audio = Buffer.from('FICTIONAL_ACK_ORIGINAL_AUDIO_BYTES_ONLY');
const text = '  虚构原始首文😀，保留空格。\n';
const result = { text, providerRequestId: 'fictional-ack-original-provider', usageDurationSeconds: 1.2, upstreamLatencyMs: 1 };
async function until(check) { for (let i = 0; i < 600; i++) { if (check()) return; await new Promise(done => setTimeout(done, 5)); } assert.fail('Fictional ASR ACK setup did not settle'); }
const rejectCode = (fn, expected) => assert.throws(fn, error => error.code === expected);
async function fixture(t, { firstText = text, textSource = 'asr', seedMaterial = true, failSuccessCommit = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-asr-ack-fictional-'));
  for (const actor of ['admin', 'alice', 'bob']) changeMember(directory, 'create', actor);
  const members = openMembers(directory), online = openOnlineClassroomStore({ directory, members }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构确认学校', className: '虚构确认班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构首文确认课堂', rosterId: roster.id, studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'],
    visibility: 'public', plannedStartAt: new Date().toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-session' });
  const materialId = randomUUID(), deviceId = 'fictional-ack-device';
  command('alice', 'beginCapture', { classId: classroom.id, captureId: materialId, deviceId, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'finishCapture', { classId: classroom.id, captureId: materialId, deviceId });
  const materials = openSharedMaterialStore({ directory, onlineClassrooms: online }), journal = await openAsrJournal({ directory });
  const observed = { providers: 0, allowance: 0, reserves: 0, uploads: 0 };
  const manager = createJobManager({ configuration: { ...config(), ready: true, code: null }, journal,
    validateAudio: async (bytes, meta) => ({ bytes: Buffer.from(bytes), mimeType: meta.mimeType, format: 'webm', evidence: {
      sourceSha256: meta.sourceSha256, sourceBytes: meta.byteLength, sourceMimeType: meta.mimeType, codec: 'opus',
      measuredDurationMs: 1200, durationDeltaMs: 0, durationToleranceMs: 150, converted: false,
      uploadSha256: sha256(bytes), uploadBytes: bytes.length, uploadFormat: 'webm' } }),
    transcribe: async () => { observed.providers++; return structuredClone(result); } });
  const meta = metadata(manager.instanceId, audio), ticket = manager.reserve(meta, 'alice').ticket;
  let faultDatabase;
  if (failSuccessCommit) { faultDatabase = new DatabaseSync(journal.path); faultDatabase.exec("CREATE TRIGGER fictional_ack_pending BEFORE UPDATE ON asr_jobs WHEN json_extract(NEW.payload,'$.state')='succeeded' BEGIN SELECT RAISE(ABORT,'fictional pending first text'); END"); }
  manager.submit(ticket, audio); await until(() => manager.stats().active === 0);
  if (seedMaterial) {
    materials.registerSource('alice', materialId, { classId: classroom.id, deviceId, source: { localSessionId: meta.sessionId,
      draftId: meta.draftId, attemptId: meta.sourceAttemptId, finalizeId: randomUUID(), sequence: 1, capturedAt: new Date().toISOString(),
      durationMs: meta.durationMs, audio: { byteLength: audio.length, sha256: sha256(audio), mimeType: meta.mimeType } } });
    materials.putAudio('alice', materialId, audio, meta.mimeType); materials.putTranscript('alice', materialId, { text: firstText, textSource, recordId: randomUUID() });
  }
  const ack = await openAsrFirstTextAck({ directory, journal, materials });
  const request = { operationId: 'ack-' + randomUUID(), ticket, metadata: meta, materialId };
  const ports = { manager, firstTextAck: ack, state: createAsrBrowserState(Date.now()), team: true, now: Date.now,
    ready: () => false, notReadyCode: () => 'ASR_DISABLED', authorization: {
      remaining() { assert.fail('ACK never checks new spending allowance'); }, allow() { observed.allowance++; assert.fail('ACK never reserves another dispatch'); } } };
  t.after(() => { if (faultDatabase?.isOpen) { faultDatabase.exec('DROP TRIGGER IF EXISTS fictional_ack_pending'); faultDatabase.close(); manager.flushPersistence(); }
    ack.close(); manager.close(); materials.close(); online.close(); });
  return { directory, materials, online, journal, manager, ack, request, ports, observed, faultDatabase, materialId, command, classroom };
}
const ackRequest = (f, patch = {}, actor = 'alice') => executeAsrRequest(f.ports, { target: '/api/m014/ack', method: 'POST', actor, input: { ...f.request, ...patch } });
const rows = f => { const database = new DatabaseSync(f.ack.path, { readOnly: true }); try { return database.prepare('SELECT * FROM asr_first_text_acks').all(); } finally { database.close(); } };

test('additive exact ACK route binds the ASR service while pure job dispatch cannot treat it as a cancellation', () => {
  assert.deepEqual(asrRoute('/api/m014/ack', 'POST'), { kind: 'ack' });
  for (const [target, method] of [['/api/m014/ack', 'GET'], ['/api/m014/ack?x=1', 'POST'], ['/api/m014/ack/', 'POST']]) assert.equal(asrRoute(target, method), null);
  rejectCode(() => dispatchAsrJobRequest({}, { target: '/api/m014/ack', method: 'POST' }), 'NOT_FOUND');
});

test('real ASR journal, original shared text and audio BLOB are independently verified before a server-only receipt', async t => {
  const f = await fixture(t); assert.equal(f.ack.pending().pendingTickets.length, 1);
  const response = ackRequest(f), receipt = response.body.ack;
  assert.equal(response.status, 200); assert.equal(receipt.scope, 'server-material-saved'); assert.equal(receipt.browserLocalSaved, false);
  assert.equal(receipt.metadataSha256, f.journal.readJob(f.request.ticket).fingerprint); assert.equal(receipt.textSha256, sha256(text));
  assert.equal(receipt.sourceSha256, sha256(audio)); assert.equal(receipt.resultSha256, sha256(canonicalAsrAck(result)));
  assert.deepEqual(f.ack.pending(), { scope: 'server-material-saved', browserLocalSaved: false, totalSucceeded: 1, acknowledged: 1, pendingTickets: [] });
  assert.equal(rows(f).length, 1); assert.equal(f.observed.providers, 1); assert.equal(f.observed.allowance, 0);
  assert.deepEqual(f.materials.audio('alice', f.materialId).bytes, audio); assert.equal(f.manager.query(f.request.ticket).result.text, text);
});

test('same operation returns its original durable receipt after a later revision without confusing effective text and first text', async t => {
  const f = await fixture(t), first = ackRequest(f).body.ack;
  const material = f.materials.material('alice', f.materialId);
  f.materials.revise('alice', f.materialId, { operationId: randomUUID(), expectedVersion: material.version, text: '虚构后续教师修订' });
  assert.deepEqual(ackRequest(f).body.ack, first); assert.equal(rows(f).length, 1); assert.equal(f.observed.providers, 1);
  rejectCode(() => ackRequest(f, { materialId: randomUUID() }), 'UNAUTHORIZED');
  rejectCode(() => ackRequest(f, { operationId: 'different-' + randomUUID() }), 'IDENTITY_CONFLICT');
});

test('ACK receipt survives closing and reopening its independent ledger without altering the 6A job format', async t => {
  const f = await fixture(t), first = ackRequest(f).body.ack; f.ack.close();
  const reopened = await openAsrFirstTextAck({ directory: f.directory, journal: f.journal, materials: f.materials }); t.after(() => reopened.close());
  assert.deepEqual(reopened.acknowledge('alice', f.request), first);
  const database = new DatabaseSync(f.journal.path, { readOnly: true });
  try { assert.equal(database.prepare('PRAGMA user_version').get().user_version, 1);
    assert.deepEqual(database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(row => row.name), ['asr_jobs']); }
  finally { database.close(); }
});

test('another joined member, administrator and changed original metadata cannot acknowledge somebody else’s result', async t => {
  const f = await fixture(t);
  for (const actor of ['bob', 'admin']) rejectCode(() => ackRequest(f, {}, actor), 'UNAUTHORIZED');
  rejectCode(() => ackRequest(f, { metadata: { ...f.request.metadata, draftId: randomUUID() } }), 'UNAUTHORIZED');
  rejectCode(() => ackRequest(f, { metadata: { ...f.request.metadata, instanceId: randomUUID() } }), 'INSTANCE_CHANGED');
  assert.equal(rows(f).length, 0); assert.equal(f.observed.providers, 1);
});

test('client saved booleans or hashes cannot substitute for server cross-read and local-only sources stay unconfirmed', async t => {
  const f = await fixture(t, { seedMaterial: false });
  rejectCode(() => ackRequest(f, { saved: true }), 'INVALID_REQUEST');
  rejectCode(() => ackRequest(f, { textSha256: sha256(text) }), 'INVALID_REQUEST');
  rejectCode(() => ackRequest(f), 'UNAUTHORIZED'); assert.equal(rows(f).length, 0); assert.equal(f.ack.pending().pendingTickets.length, 1);
  rejectCode(() => executeAsrRequest({ ...f.ports, team: false }, { target: '/api/m014/ack', method: 'POST', actor: 'alice', input: f.request }), 'ASR_DISABLED');
});

for (const [label, firstText, textSource] of [['trimmed text', text.trim(), 'asr'], ['manual source label', text, 'manual']]) test(`${label} cannot confirm the original ASR text`, async t => {
  const f = await fixture(t, { firstText, textSource }); rejectCode(() => ackRequest(f), 'IDENTITY_CONFLICT');
  assert.equal(rows(f).length, 0); assert.equal(f.manager.query(f.request.ticket).result.text, text);
});

for (const field of ['localSessionId', 'draftId', 'attemptId', 'durationMs', 'sha256', 'byteLength', 'mimeType']) test(`server source ${field} must match the original job`, async t => {
  const f = await fixture(t), path = join(f.directory, 'shared-materials.sqlite'), database = new DatabaseSync(path);
  const row = database.prepare('SELECT metadata FROM shared_materials WHERE capture_id=?').get(f.materialId), material = JSON.parse(row.metadata);
  if (['sha256', 'byteLength', 'mimeType'].includes(field)) material.source.audio[field] = field === 'sha256' ? '0'.repeat(64) : field === 'byteLength' ? audio.length + 1 : 'audio/ogg';
  else material.source[field] = field === 'durationMs' ? 1300 : 'different-' + randomUUID();
  database.prepare('UPDATE shared_materials SET metadata=? WHERE capture_id=?').run(JSON.stringify(material), f.materialId); database.close();
  rejectCode(() => ackRequest(f), 'IDENTITY_CONFLICT'); assert.equal(rows(f).length, 0); assert.equal(f.observed.providers, 1);
});

test('actual corrupted BLOB is rejected even when saved metadata and first text claim the correct source hash', async t => {
  const f = await fixture(t), database = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  database.prepare('UPDATE shared_materials SET audio=? WHERE capture_id=?').run(Buffer.alloc(audio.length, 0), f.materialId); database.close();
  rejectCode(() => ackRequest(f), 'IDENTITY_CONFLICT'); assert.equal(rows(f).length, 0); assert.equal(f.ack.pending().pendingTickets.length, 1);
});

test('an uncommitted success cannot be ACKed from pending manager memory; repairing only the original local commit makes it eligible', async t => {
  const f = await fixture(t, { failSuccessCommit: true }); assert.equal(f.manager.drainStatus().pendingPersistence, 1);
  rejectCode(() => ackRequest(f), 'BUSY'); assert.equal(rows(f).length, 0);
  f.faultDatabase.exec('DROP TRIGGER fictional_ack_pending'); f.faultDatabase.close(); f.manager.flushPersistence();
  assert.equal(ackRequest(f).body.ack.textSha256, sha256(text)); assert.equal(f.observed.providers, 1); assert.equal(f.observed.allowance, 0);
});

test('lost or failed ACK persistence never loses the result and retrying the original operation inserts one receipt', async t => {
  const f = await fixture(t), database = new DatabaseSync(f.ack.path);
  database.exec("CREATE TRIGGER fictional_ack_failure BEFORE INSERT ON asr_first_text_acks BEGIN SELECT RAISE(ABORT,'fictional ACK storage failure'); END");
  rejectCode(() => ackRequest(f), 'ASR_DISABLED'); assert.equal(rows(f).length, 0); assert.equal(f.manager.query(f.request.ticket).state, 'succeeded');
  database.exec('DROP TRIGGER fictional_ack_failure'); database.close();
  assert.deepEqual(ackRequest(f).body.ack, ackRequest(f).body.ack); assert.equal(rows(f).length, 1); assert.equal(f.observed.providers, 1);
});

test('successful receipt replay still rechecks current author permission after revocation', async t => {
  const f = await fixture(t); ackRequest(f); changeMember(f.directory, 'revoke', 'alice');
  rejectCode(() => ackRequest(f), 'UNAUTHORIZED'); assert.equal(rows(f).length, 1); assert.equal(f.observed.providers, 1);
});

test('real M014 HTTP ACK uses the authenticated original owner without a nonce or new quota, and rejects overclaims and foreign origins', async t => {
  const f = await fixture(t), runtime = createM014Server({ assets: new Map(), manifest: { sha256: 'f'.repeat(64) }, firstTextAck: f.ack,
    configuration: { ...config(), ready: false, code: 'ASR_DISABLED' }, authorization: {
      enabled: false, remaining() { assert.fail('ACK must not inspect a new allowance'); }, allow() { assert.fail('ACK must not create a new charge'); } },
    dependencies: { transcribe: async () => assert.fail('ACK must not invoke another provider') },
    identifyMember: request => request.headers['x-test-owner'] === 'bob' ? 'bob' : 'alice' });
  await listen(runtime.server); t.after(async () => { await close(runtime.server); runtime.manager.close(); });
  const port = runtime.server.address().port;
  function call(body = f.request, headers = {}) {
    const bytes = Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const request = http.request({ hostname: '127.0.0.1', port, path: '/api/m014/ack', method: 'POST', agent: false,
        headers: { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
          'content-type': 'application/json', 'content-length': bytes.length, ...headers } }, response => {
        const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
      });
      request.on('error', reject); request.setTimeout(6000, () => request.destroy(Error('Fictional ACK HTTP timeout'))); request.end(bytes);
    });
  }
  const first = await call(); assert.equal(first.status, 200); assert.equal(first.value.ack.scope, 'server-material-saved');
  assert.equal(first.headers['cache-control'], 'no-store'); assert.equal(first.headers['x-frame-options'], 'DENY');
  assert.deepEqual((await call()).value.ack, first.value.ack); assert.equal(rows(f).length, 1);
  assert.equal((await call(f.request, { 'x-test-owner': 'bob' })).status, 401);
  assert.equal((await call({ ...f.request, saved: true })).status, 400);
  assert.equal((await call(f.request, { origin: 'https://fictional-other-origin.invalid' })).status, 403);
  assert.equal(f.observed.providers, 1); assert.equal(f.observed.allowance, 0); assert.equal(runtime.manager.stats().retainedJobs, 0);
});
