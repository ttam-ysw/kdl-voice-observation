import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';
import { createFirstTextServerConfirmation } from '../frontend-pilot/src/services/first-text-server-confirmation.ts';
import { memoryStore } from './helpers/m017-memory.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const bytes = new Uint8Array(128).fill(7), text = '  虚构完成的原始首文😀。\n';
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
async function fixture() {
  const sessionId = randomUUID(), classId = 'class-' + randomUUID(), memberId = 'fictional-alice', materialId = randomUUID();
  const data = createObservationService(memoryStore(), { schemaVersion: '1.4' });
  await data.create(sessionId, { observer: '虚构观察员', observationTarget: '虚构学生' }, randomUUID());
  const execute = (type, extra = {}) => data.execute(sessionId, { type, operationId: randomUUID(), ...extra });
  const startOperationId = randomUUID(); await data.execute(sessionId, { type: 'start', operationId: startOperationId });
  const ref = (await execute('beginCapture')).result;
  await execute('stageCapturedAudio', { ...ref, bytes, metadata: { mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' } });
  await execute('verifyAudio', ref);
  const taskId = randomUUID(), metadata = { version: 'kdl.asr.v1', instanceId: randomUUID(), sessionId, draftId: ref.draftId,
    sourceAttemptId: ref.attemptId, asrJobId: taskId, retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: sha(bytes),
    mimeType: 'audio/webm', durationMs: 1200, byteLength: bytes.length, captureState: 'saved-valid', stopReason: 'user-release' };
  const command = { type: 'asrResult', operationId: 'result-' + taskId, ...ref, expectedAsrGeneration: 0, text };
  await data.execute(sessionId, command);
  const task = { id: taskId, draftId: ref.draftId, attemptId: ref.attemptId, generation: 0, retryNumber: 0, state: 'completed', ticket: randomUUID(), metadata, command };
  let row = { sessionId, revision: 1, tasks: [structuredClone(task)] }, onWrite = async () => {};
  const tasks = { async read() { return structuredClone(row); }, async write(next, expected) {
    if (row.revision !== expected) return false; row = structuredClone(next); await onWrite(row); return true;
  } };
  const requests = [], settings = { current: true, response: 'success', receiptPatch: {} };
  const responseFor = input => ({ schema: 'kdl.asr.first-text-ack.v1', scope: 'server-material-saved', browserLocalSaved: false,
    operationId: input.operationId, owner: memberId, ticket: input.ticket, materialId: input.materialId, classId,
    metadataSha256: sha(JSON.stringify(metadata)), resultSha256: '1'.repeat(64), textSha256: sha(text),
    sourceSha256: metadata.sourceSha256, sourceBytes: bytes.length, mimeType: metadata.mimeType,
    materialSourceSha256: '2'.repeat(64), firstTranscriptSha256: '3'.repeat(64), materialVersion: 2,
    acknowledgedAt: '2026-10-17T00:00:00.000Z', ...settings.receiptPatch });
  const fetcher = async (path, init) => {
    const input = JSON.parse(init.body); requests.push({ path, init, input });
    assert.equal(row.tasks[0].serverConfirmationIntent.operationId, input.operationId, 'Intent must commit before transport');
    if (settings.response === 'lost') throw Error('Fictional ACK response lost');
    if (settings.response === 'old-server') return json({ ok: false, error: { code: 'NOT_FOUND' } }, 404);
    return json({ ok: true, ack: responseFor(input) });
  };
  const options = { tasks, data, sessionId, classId, memberId, fetcher, isCurrent: () => settings.current };
  return { options, data, tasks, task, materialId, requests, settings, startOperationId, row: () => row,
    replaceTask(patch) { Object.assign(row.tasks[0], patch); Object.assign(task, patch); },
    onWrite(fn) { onWrite = fn; }, helper: () => createFirstTextServerConfirmation(options) };
}

test('local operation, snapshot and audio are read back before one stable ACK request and its receipt is journaled', async () => {
  const f = await fixture(), before = await f.data.read(f.options.sessionId), value = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.equal(value.status, 'confirmed'); assert.equal(value.receipt.scope, 'server-material-saved'); assert.equal(value.receipt.browserLocalSaved, false);
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].path, '/api/m014/ack'); assert.equal(f.requests[0].init.method, 'POST');
  for (const [name, expected] of [['credentials', 'same-origin'], ['cache', 'no-store'], ['redirect', 'error']]) assert.equal(f.requests[0].init[name], expected);
  assert.equal(f.requests[0].init.headers['x-kdl-request'], '1'); assert.deepEqual(f.row().tasks[0].serverConfirmationReceipt, value.receipt);
  assert.deepEqual(await f.data.read(f.options.sessionId), before); assert.equal(f.row().tasks[0].state, 'completed');
});

test('lost ACK response and new helper instance retain the original intent and operation without any ASR admission', async () => {
  const f = await fixture(); f.settings.response = 'lost';
  const first = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(first.status, 'unconfirmed');
  const intent = structuredClone(f.row().tasks[0].serverConfirmationIntent); assert.equal(f.row().tasks[0].serverConfirmationReceipt, undefined);
  f.settings.response = 'success'; const second = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(second.status, 'confirmed');
  assert.equal(first.operationId, second.operationId); assert.deepEqual(f.row().tasks[0].serverConfirmationIntent, intent);
  assert.deepEqual(f.requests[0].input, f.requests[1].input); assert.ok(f.requests.every(item => item.path === '/api/m014/ack'));
});

test('old server404 is explicitly unconfirmed, preserves intent and resolves without breaking original material synchronization', async () => {
  const f = await fixture(); f.settings.response = 'old-server';
  const value = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.equal(value.status, 'unconfirmed'); assert.equal(value.code, 'SERVER_CONFIRMATION_UNSUPPORTED');
  assert.ok(f.row().tasks[0].serverConfirmationIntent); assert.equal(f.row().tasks[0].serverConfirmationReceipt, undefined);
  assert.equal(f.row().tasks[0].state, 'completed'); assert.equal(f.requests.length, 1);
});

for (const mode of ['missing-operation', 'wrong-original-text', 'wrong-audio', 'partial-metadata', 'manual-command']) test(mode + ' cannot send a server confirmation', async () => {
  const f = await fixture(), overrides = { ...f.data };
  if (mode === 'missing-operation') overrides.readOperation = async () => null;
  if (mode === 'wrong-original-text') overrides.readCaptures = async (...args) => { const value = await f.data.readCaptures(...args); value.snapshot.records[0].rawText = 'different'; return value; };
  if (mode === 'wrong-audio') overrides.readAttemptAudio = async (...args) => { const value = await f.data.readAttemptAudio(...args); value.bytes.fill(0); return value; };
  if (mode === 'partial-metadata') { const metadata = { ...f.task.metadata }; delete metadata.sourceSha256; f.replaceTask({ metadata }); }
  if (mode === 'manual-command') f.replaceTask({ command: { ...f.task.command, type: 'manualText' } });
  const value = await createFirstTextServerConfirmation({ ...f.options, data: overrides }).confirm({ task: f.task, materialId: f.materialId });
  assert.equal(value.status, 'unconfirmed'); assert.equal(f.requests.length, 0); assert.equal(f.row().tasks[0].serverConfirmationIntent, undefined);
});

test('uncertain intent write stops network and a later explicit read reuses its committed original operation', async () => {
  const f = await fixture(); let lost = true;
  f.onWrite(async () => { if (lost) { lost = false; throw Error('Fictional intent transaction response lost'); } });
  const first = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(first.status, 'unconfirmed'); assert.equal(f.requests.length, 0);
  const intent = structuredClone(f.row().tasks[0].serverConfirmationIntent);
  const second = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(second.status, 'confirmed');
  assert.equal(second.operationId, intent.operationId); assert.equal(f.requests.length, 1);
});

test('uncertain receipt write retains the same intent and never creates another request generation', async () => {
  const f = await fixture(); let lost = true;
  f.onWrite(async row => { if (lost && row.tasks[0].serverConfirmationReceipt) { lost = false; throw Error('Fictional receipt transaction response lost'); } });
  const first = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(first.status, 'unconfirmed');
  const second = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(second.status, 'confirmed');
  assert.equal(first.operationId, second.operationId); assert.equal(f.requests.length, 1, 'Committed receipt is read back without another HTTP request');
});

test('existing original local result and operation name cannot bypass the original command fingerprint', async () => {
  const f = await fixture();
  f.replaceTask({ command: { ...f.task.command, operationId: f.startOperationId } });
  const value = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.equal(value.status, 'unconfirmed'); assert.equal(value.code, 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT');
  assert.equal(f.requests.length, 0); assert.equal(f.row().tasks[0].serverConfirmationIntent, undefined);
});

test('stored matching confirmation receipt is validated and returned without another write or HTTP request', async () => {
  const f = await fixture(), first = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.equal(first.status, 'confirmed'); const revision = f.row().revision;
  f.settings.response = 'lost';
  const again = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.deepEqual(again, first); assert.equal(f.requests.length, 1); assert.equal(f.row().revision, revision);
});

for (const mode of ['receipt', 'intent', 'missing-intent']) test('cached ' + mode + ' corruption cannot be accepted or trigger a replacement HTTP request', async () => {
  const f = await fixture(); assert.equal((await f.helper().confirm({ task: f.task, materialId: f.materialId })).status, 'confirmed');
  if (mode === 'receipt') f.row().tasks[0].serverConfirmationReceipt.textSha256 = '0'.repeat(64);
  if (mode === 'intent') f.row().tasks[0].serverConfirmationIntent.requestSha256 = '0'.repeat(64);
  if (mode === 'missing-intent') delete f.row().tasks[0].serverConfirmationIntent;
  const value = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.equal(value.status, 'unconfirmed'); assert.equal(f.requests.length, 1);
});

for (const patch of [{ owner: 'different' }, { ticket: randomUUID() }, { textSha256: '0'.repeat(64) }, { scope: 'browser-local-saved' },
  { browserLocalSaved: true }, { pageNonce: 'must-never-enter-journal' }]) test('wrong or overclaiming receipt is rejected: ' + Object.keys(patch)[0], async () => {
  const f = await fixture(); f.settings.receiptPatch = patch;
  const value = await f.helper().confirm({ task: f.task, materialId: f.materialId }); assert.equal(value.status, 'unconfirmed');
  assert.equal(value.code, 'SERVER_CONFIRMATION_RECEIPT_MISMATCH'); assert.equal(f.row().tasks[0].serverConfirmationReceipt, undefined); assert.equal(f.requests.length, 1);
});

test('account change after intent persistence prevents sending from the previous account', async () => {
  const f = await fixture(); f.onWrite(async () => { f.settings.current = false; });
  const value = await f.helper().confirm({ task: f.task, materialId: f.materialId });
  assert.equal(value.status, 'unconfirmed'); assert.equal(value.code, 'SERVER_CONFIRMATION_SCOPE_CHANGED'); assert.equal(f.requests.length, 0);
});
