import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTranscriptionCoordinator } from '../frontend-pilot/src/services/transcription-coordinator.ts';
import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';
import { memoryStore } from './helpers/m017-memory.mjs';

const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));
async function settle(engine) {
  for (let index = 0; index < 4; index++) { await engine.idle(); await nextTurn(); }
}
function taskStore() {
  let row;
  return {
    seed(value) { row = structuredClone(value); },
    read: async sessionId => structuredClone(row ?? { sessionId, revision: 0, tasks: [] }),
    async write(value, expected) {
      if ((row?.revision ?? 0) !== expected) return false;
      row = structuredClone(value); return true;
    },
  };
}
async function fixture(t, { state = 'unknown', jobPatch = {}, taskPatch = {}, recoverError } = {}) {
  const sessionId = randomUUID(), data = createObservationService(memoryStore(), { schemaVersion: '1.4' }), tasks = taskStore();
  await data.create(sessionId, { observer: '虚构恢复观察员', observationTarget: '虚构学生' }, randomUUID());
  const execute = (type, values = {}) => data.execute(sessionId, { type, operationId: randomUUID(), ...values });
  await execute('start'); const capture = await execute('beginCapture'), ref = capture.result;
  const bytes = new Uint8Array(128).fill(19);
  await execute('stageCapturedAudio', { ...ref, bytes, metadata: { mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' } });
  await execute('verifyAudio', ref);
  const source = await data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId), taskId = randomUUID(), ticket = randomUUID();
  const metadata = { version: 'kdl.asr.v1', instanceId: 'fictional-original-boot', sessionId, draftId: ref.draftId,
    sourceAttemptId: ref.attemptId, asrJobId: taskId, retryNumber: 0, expectedAsrGeneration: 0,
    sourceSha256: source.attempt.checksum.value, mimeType: source.attempt.mimeType, durationMs: source.attempt.durationMs,
    byteLength: source.bytes.length, captureState: 'saved-valid', stopReason: 'user-release' };
  const task = { id: taskId, ...ref, generation: 0, retryNumber: 0, grantId: 'fictional-old-grant', state, ticket, metadata, ...taskPatch };
  tasks.seed({ sessionId, revision: 1, tasks: [task] });
  const counts = { connect: 0, reserve: 0, upload: 0, query: 0, recover: 0, cancel: 0 }, recoveryInputs = [];
  const client = {
    async connect() { counts.connect++; return { ready: true, instanceId: 'fictional-new-boot', grantId: 'fictional-new-grant', pageNonce: 'fictional-new-page' }; },
    async recover(oldTicket, oldMetadata) {
      counts.recover++; recoveryInputs.push(structuredClone({ ticket: oldTicket, metadata: oldMetadata }));
      if (recoverError) throw Object.assign(new Error(recoverError), { code: recoverError });
      return { ...metadata, ticket, state: 'succeeded', outcome: 'responded', automaticRetry: false, result: { text: '  虚构重启前首次文字😀。\n' }, ...jobPatch };
    },
    async reserve() { counts.reserve++; throw Error('RECOVERY_MUST_NOT_RESERVE'); },
    async upload() { counts.upload++; throw Error('RECOVERY_MUST_NOT_UPLOAD'); },
    async query() { counts.query++; throw Error('NEW_NONCE_MUST_NOT_QUERY_OLD_TICKET'); },
    async cancel() { counts.cancel++; },
  };
  const options = { data, tasks, client, sessionId, pollMs: 1, pollLimit: 3 }, engines = [];
  const open = async () => { const engine = createTranscriptionCoordinator(options); engines.push(engine); await engine.start(); await settle(engine); return engine; };
  t.after(() => { for (const engine of engines) engine.destroy(); });
  return { sessionId, data, tasks, task, metadata, ticket, ref, bytes, client, counts, recoveryInputs, options, open };
}
function noDispatch(f) {
  assert.equal(f.counts.reserve, 0); assert.equal(f.counts.upload, 0); assert.equal(f.counts.query, 0); assert.equal(f.counts.cancel, 0);
}

test('new boot recovers the exact original ticket once and saves its original first text and audio', async t => {
  const f = await fixture(t); await f.open();
  assert.equal(f.counts.recover, 1); noDispatch(f);
  assert.deepEqual(f.recoveryInputs, [{ ticket: f.ticket, metadata: f.metadata }]);
  const task = (await f.tasks.read(f.sessionId)).tasks[0], snapshot = await f.data.read(f.sessionId);
  assert.equal(task.state, 'completed'); assert.equal(task.id, f.task.id); assert.equal(task.ticket, f.ticket); assert.deepEqual(task.metadata, f.metadata);
  assert.equal(task.command.operationId, `result-${f.task.id}`); assert.equal(task.command.expectedAsrGeneration, 0);
  assert.equal(snapshot.records.length, 1); assert.equal(snapshot.records[0].rawText, '  虚构重启前首次文字😀。\n');
  assert.deepEqual((await f.data.readAttemptAudio(f.sessionId, f.ref.draftId, f.ref.attemptId)).bytes, f.bytes);
});

for (const committed of [false, true]) test('recovered first text with ' + (committed ? 'committed' : 'uncommitted') + ' lost receipt reuses its original command without ASR', async t => {
  const f = await fixture(t), execute = f.data.execute.bind(f.data), readOperation = f.data.readOperation.bind(f.data), commands = [];
  let dropped = false, blind = false;
  f.data.execute = async (sessionId, command) => {
    if (command.type === 'asrResult') {
      commands.push(structuredClone(command));
      if (!dropped) { dropped = true; if (committed) await execute(sessionId, command); blind = true; throw Error('FICTIONAL_FIRST_TEXT_ACK_LOST'); }
    }
    return execute(sessionId, command);
  };
  f.data.readOperation = async (...args) => { if (blind) { blind = false; throw Error('FICTIONAL_RECEIPT_READ_UNAVAILABLE'); } return readOperation(...args); };
  const first = await f.open();
  const pending = (await f.tasks.read(f.sessionId)).tasks[0]; assert.equal(pending.state, 'save-text-unknown'); assert.ok(pending.command);
  await assert.rejects(first.manual(f.ref.draftId, '不能代替已收到的首文'), { code: 'FIRST_TEXT_SAVE_PENDING' });
  await assert.rejects(first.retry(f.ref.draftId, true), { code: 'FIRST_TEXT_SAVE_PENDING' });
  first.destroy(); await f.open();
  const snapshot = await f.data.read(f.sessionId), task = (await f.tasks.read(f.sessionId)).tasks[0];
  assert.equal(task.state, 'completed'); assert.equal(snapshot.records.length, 1); assert.equal(snapshot.records[0].rawText, pending.command.text);
  assert.equal(snapshot.records[0].revisionHistory.length, 0); assert.ok(commands.length >= 2);
  for (const command of commands) assert.deepEqual(command, pending.command);
  assert.equal(f.counts.recover, 1); noDispatch(f);
});

test('restored processing outcome remains unknown and needs explicit consent for any later charged retry', async t => {
  const f = await fixture(t, { state: 'processing', jobPatch: { state: 'failed', outcome: 'unknown', result: undefined, error: { code: 'RESULT_UNKNOWN' } } });
  const engine = await f.open(), task = (await f.tasks.read(f.sessionId)).tasks[0];
  assert.equal(task.state, 'unknown'); assert.equal(task.error, 'RESULT_UNKNOWN'); assert.equal(task.failureCommand, undefined);
  await assert.rejects(engine.retry(f.ref.draftId), { code: 'RETRY_CONFIRMATION_REQUIRED' });
  assert.equal(f.counts.recover, 1); noDispatch(f); assert.equal((await f.tasks.read(f.sessionId)).tasks.length, 1);
  assert.equal((await f.data.read(f.sessionId)).records.length, 0);
});

test('restored pre-dispatch failure is saved once without resubmitting source audio', async t => {
  const f = await fixture(t, { state: 'uploading', jobPatch: { state: 'failed', outcome: 'not_sent', result: undefined, error: { code: 'ASR_RESTARTED' } } });
  await f.open(); const task = (await f.tasks.read(f.sessionId)).tasks[0], snapshot = await f.data.read(f.sessionId);
  assert.equal(task.state, 'failed'); assert.equal(task.failureCommand.operationId, `failure-${f.task.id}`);
  assert.equal(task.failureCommand.expectedAsrGeneration, 0); assert.equal(snapshot.session.pendingCaptures[0].errorHistory.length, 1);
  assert.equal(f.counts.recover, 1); noDispatch(f); assert.equal(snapshot.records.length, 0);
});

for (const [label, taskPatch] of [
  ['missing ticket', { ticket: undefined }],
  ['missing metadata', { metadata: undefined }],
  ['partial historical metadata', { metadata: { version: 'kdl.asr.v1', instanceId: 'fictional-original-boot' } }],
]) test('new boot with ' + label + ' cannot invent a recovery or charged launch identity', async t => {
  const f = await fixture(t, { taskPatch }), engine = await f.open();
  engine.query(f.ref.draftId); await settle(engine);
  const task = (await f.tasks.read(f.sessionId)).tasks[0]; assert.equal(task.state, 'expired');
  assert.deepEqual(task.metadata, f.task.metadata); assert.equal(task.ticket, f.task.ticket);
  assert.equal(f.counts.recover, 0); noDispatch(f);
});

test('an explicitly checked expired task can recover its retained original result once', async t => {
  const f = await fixture(t, { state: 'expired' }), engine = await f.open();
  assert.equal(f.counts.recover, 0); engine.query(f.ref.draftId); await settle(engine);
  assert.equal(f.counts.recover, 1); noDispatch(f); assert.equal((await f.tasks.read(f.sessionId)).tasks[0].state, 'completed');
});

for (const [label, patch] of [
  ['instance', { instanceId: 'fictional-new-boot' }], ['ticket', { ticket: randomUUID() }],
  ['job', { asrJobId: randomUUID() }], ['source hash', { sourceSha256: 'a'.repeat(64) }],
]) test('a recovered response with changed ' + label + ' cannot save text or fall through to upload', async t => {
  const f = await fixture(t, { jobPatch: patch }); await f.open();
  const task = (await f.tasks.read(f.sessionId)).tasks[0];
  assert.equal(task.state, 'unknown'); assert.equal(task.error, 'ASR_IDENTITY_MISMATCH'); assert.equal(task.command, undefined);
  assert.equal(f.counts.recover, 1); noDispatch(f); assert.equal((await f.data.read(f.sessionId)).records.length, 0);
});

test('a retained but unavailable old ticket stays expired without reserve, upload or metadata replacement', async t => {
  const f = await fixture(t, { recoverError: 'JOB_UNKNOWN_OR_EXPIRED' }); await f.open();
  const task = (await f.tasks.read(f.sessionId)).tasks[0];
  assert.equal(task.state, 'expired'); assert.equal(task.error, 'JOB_UNKNOWN_OR_EXPIRED');
  assert.equal(task.id, f.task.id); assert.equal(task.ticket, f.ticket); assert.deepEqual(task.metadata, f.metadata);
  assert.equal(f.counts.recover, 1); noDispatch(f);
});

test('a nonterminal old recovery response is not polled or redispatched automatically', async t => {
  const f = await fixture(t, { jobPatch: { state: 'processing', outcome: 'unknown', result: undefined } }); await f.open();
  assert.equal((await f.tasks.read(f.sessionId)).tasks[0].state, 'unknown'); assert.equal(f.counts.recover, 1); noDispatch(f);
});
