import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTranscriptionCoordinator } from '../frontend-pilot/src/services/transcription-coordinator.ts';
import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';
import { memoryStore } from './helpers/m017-memory.mjs';

// Run the established domain/drain cases directly against the independent TS
// coordinator. Source substitutions are exact and fail if the baseline changes.
for (const name of ['m014-integration.test.mjs', 'm028-transcription-drain.test.mjs']) {
  const url = new URL(name, import.meta.url); let source = await readFile(url, 'utf8');
  const legacyImport = "import { createTranscriptionCoordinator } from '../transcription/coordinator.mjs';";
  assert.ok(source.includes(legacyImport), 'TRANSCRIPTION_BASELINE_IMPORT_CHANGED:' + name);
  source = source.replace(legacyImport, "import { createTranscriptionCoordinator } from '../frontend-pilot/src/services/transcription-coordinator.ts';");
  const legacyService = "import { createObservationService } from '../data/observation-service.mjs';";
  assert.ok(source.includes(legacyService), 'TRANSCRIPTION_SERVICE_BASELINE_IMPORT_CHANGED:' + name);
  source = source.replace(legacyService, "import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';");
  if (name === 'm014-integration.test.mjs') {
    // The old fixture predates read-only cross-instance recovery. Keep its
    // memory-only restart behavior (410), while supplying the real client port.
    const cancellation = 'async cancel(ticket) { const j = jobs.get(ticket);';
    assert.ok(source.includes(cancellation), 'TRANSCRIPTION_RECOVERY_FIXTURE_CHANGED');
    source = source.replace(cancellation, "async recover(ticket) { const j=jobs.get(ticket); if (!j) throw Object.assign(new Error('JOB_UNKNOWN_OR_EXPIRED'), { code: 'JOB_UNKNOWN_OR_EXPIRED' }); return structuredClone(j); },\n    " + cancellation);
  }
  source = source.replace("import test from 'node:test';", "import {test as registerTest} from 'node:test'; const test=(name,fn)=>registerTest('TS transcription / '+name,fn);");
  if (name === 'm028-transcription-drain.test.mjs') {
    const construction = 'createM021RealController({ data, tasks: memoryTasks(), sessionId, context: {}, exports: {}, recorder, client })';
    assert.ok(source.includes(construction), 'TRANSCRIPTION_CONTROLLER_BASELINE_CHANGED');
    source = source.replace(construction, 'createM021RealController({ data, tasks: memoryTasks(), sessionId, context: {}, exports: {}, recorder, client, createTranscriptionCoordinator })');
  }
  source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, _quote, path) => 'from ' + JSON.stringify(new URL(path, url).href));
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

const uuid = () => crypto.randomUUID(), nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));
const metadata = { mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' };
function taskStore() {
  let row; const events = []; let before = async () => {}, after = async () => {};
  return {
    events, before(fn) { before = fn; }, after(fn) { after = fn; },
    read: async sessionId => structuredClone(row ?? { sessionId, revision: 0, tasks: [] }),
    async write(value, expected) {
      await before(value); if ((row?.revision ?? 0) !== expected) return false;
      row = structuredClone(value); events.push(structuredClone(row)); await after(value); return true;
    },
    seed(value) { row = structuredClone(value); },
  };
}
function clientFixture() {
  const instanceId = uuid(), grantId = uuid(), jobs = new Map(), counts = { connect: 0, reserve: 0, upload: 0, query: 0, recover: 0, provider: 0, cancel: 0 };
  let lostReservation = false, lostUpload = false, failure = false;
  const result = job => ({ ...structuredClone(job), state: failure && !job.retryNumber ? 'failed' : 'succeeded', outcome: 'responded',
    ...(failure && !job.retryNumber ? { error: { code: 'UPSTREAM_ERROR' } } : { result: { text: '  虚构首次文字😀。\n' } }) });
  return {
    counts, jobs, instanceId, grantId,
    loseReservation() { lostReservation = true; }, loseUpload() { lostUpload = true; }, failFirst() { failure = true; },
    connect: async sessionId => { counts.connect++; return { ready: true, instanceId, grantId, sessionId }; },
    async reserve(input) {
      counts.reserve++; let job = [...jobs.values()].find(value => value.asrJobId === input.asrJobId);
      if (job) assert.deepEqual(Object.fromEntries(Object.entries(job).filter(([key]) => !['ticket', 'state', 'outcome'].includes(key))), input);
      else { job = { ...structuredClone(input), ticket: uuid(), state: 'reserved', outcome: 'not_sent' }; jobs.set(job.ticket, job); }
      if (lostReservation) { lostReservation = false; throw Error('fictional reservation response lost'); }
      return structuredClone(job);
    },
    async upload(ticket) { counts.upload++; const job = jobs.get(ticket); assert.ok(job); if (job.state === 'reserved') counts.provider++;
      job.state = 'processing'; if (lostUpload) { lostUpload = false; throw Error('fictional upload response lost'); } return structuredClone(job); },
    async query(ticket) { counts.query++; const job = jobs.get(ticket); assert.ok(job); return job.state === 'reserved' ? structuredClone(job) : result(job); },
    async recover(ticket) { counts.recover++; const job = jobs.get(ticket); assert.ok(job); return job.state === 'reserved' ? structuredClone(job) : result(job); },
    async cancel() { counts.cancel++; },
  };
}
async function fixture() {
  const original = createObservationService(memoryStore(), { schemaVersion: '1.4' }), tasks = taskStore(), client = clientFixture(), sessionId = uuid();
  const data = { ...original }, run = (type, rest = {}) => data.execute(sessionId, { type, operationId: uuid(), ...rest });
  await data.create(sessionId, { observer: '虚构观察员', observationTarget: '虚构学生' }, uuid()); await run('start');
  const options = { data, tasks, client, sessionId, pollMs: 1, pollLimit: 2 }, engine = createTranscriptionCoordinator(options); await engine.start();
  return { original, data, tasks, client, sessionId, run, options, engine };
}
async function capture(f, observe = true) {
  const value = await f.run('beginCapture'); if (observe) await f.engine.observe(value.snapshot);
  await f.run('stageCapturedAudio', { ...value.result, bytes: new Uint8Array(128).fill(7), metadata });
  await f.run('verifyAudio', value.result); if (observe) await f.engine.observe(await f.data.read(f.sessionId)); return value.result;
}
async function settle(engine) { for (let index = 0; index < 6; index++) { await engine.idle(); await nextTurn(); } }
async function reopen(f) { f.engine.destroy(); const engine = createTranscriptionCoordinator(f.options); await engine.start(); return engine; }

test('TS reservation response loss reuses one exact job identity and dispatches only one paid request', async () => {
  const f = await fixture(); let reopened;
  try {
    f.client.loseReservation(); await capture(f); await settle(f.engine);
    const before = (await f.tasks.read(f.sessionId)).tasks[0]; assert.equal(f.client.counts.upload, 0); assert.equal(f.client.jobs.size, 1);
    reopened = await reopen(f); await settle(reopened);
    const after = (await f.tasks.read(f.sessionId)).tasks[0];
    assert.equal(after.id, before.id); assert.equal(after.metadata.asrJobId, before.metadata.asrJobId);
    assert.equal(f.client.counts.reserve, 2); assert.equal(f.client.counts.upload, 1); assert.equal(f.client.counts.provider, 1); assert.equal(f.client.jobs.size, 1);
    assert.equal((await f.data.read(f.sessionId)).records[0].rawText, '  虚构首次文字😀。\n');
  } finally { f.engine.destroy(); reopened?.destroy(); }
});

test('TS durable send intent with lost acknowledgement never uploads again and only reconciles its original ticket', async () => {
  const f = await fixture(); let reopened, dropped = false;
  try {
    f.tasks.after(async row => { if (!dropped && row.tasks.some(task => task.state === 'uploading')) { dropped = true; throw Error('fictional committed send intent lost acknowledgement'); } });
    await capture(f); await settle(f.engine); const before = (await f.tasks.read(f.sessionId)).tasks[0];
    assert.ok(before.ticket); assert.equal(f.client.counts.upload, 0); assert.equal(f.client.counts.provider, 0);
    reopened = await reopen(f); await settle(reopened); const after = (await f.tasks.read(f.sessionId)).tasks[0];
    assert.equal(after.id, before.id); assert.equal(after.ticket, before.ticket); assert.equal(f.client.counts.reserve, 1);
    assert.equal(f.client.counts.upload, 0); assert.equal(f.client.counts.provider, 0); assert.ok(f.client.counts.query + f.client.counts.recover >= 1);
  } finally { f.engine.destroy(); reopened?.destroy(); }
});

for (const committed of [false, true]) test('TS first-text ' + (committed ? 'committed' : 'uncommitted') + ' lost receipt replays the exact command without ASR', async () => {
  const f = await fixture(); let reopened, dropped = false, blindRead = false; const commands = [];
  f.data.execute = async (sessionId, command) => {
    if (command.type === 'asrResult') {
      commands.push(structuredClone(command));
      if (!dropped) { dropped = true; if (committed) await f.original.execute(sessionId, command); blindRead = true; throw Error('fictional text receipt lost'); }
    }
    return f.original.execute(sessionId, command);
  };
  f.data.readOperation = async (...args) => { if (blindRead) { blindRead = false; throw Error('fictional first receipt probe unavailable'); } return f.original.readOperation(...args); };
  try {
    await capture(f); await settle(f.engine); const task = (await f.tasks.read(f.sessionId)).tasks[0]; assert.ok(task.command);
    reopened = await reopen(f); await settle(reopened);
    const saved = await f.data.read(f.sessionId); assert.equal(saved.records.length, 1); assert.equal(saved.records[0].rawText, '  虚构首次文字😀。\n');
    assert.ok(commands.every(command => JSON.stringify(command) === JSON.stringify(task.command)));
    assert.equal(f.client.counts.provider, 1); assert.equal(f.client.counts.upload, 1); assert.equal(f.client.counts.reserve, 1);
    assert.equal(saved.records[0].revisionHistory.length, 0);
  } finally { f.engine.destroy(); reopened?.destroy(); }
});

test('TS failure-command recovery reuses the original operation even after the ledger already committed it', async () => {
  const f = await fixture(); let reopened; const ref = await capture(f, false), command = { type: 'asrFailure', operationId: uuid(), ...ref, expectedAsrGeneration: 0, errorCode: 'ASR_REQUEST_FAILED' };
  try {
    await f.data.execute(f.sessionId, command); const before = await f.data.read(f.sessionId);
    f.tasks.seed({ sessionId: f.sessionId, revision: 1, tasks: [{ id: uuid(), ...ref, generation: 0, retryNumber: 0, grantId: f.client.grantId, state: 'failure-received', failureCommand: command }] });
    reopened = await reopen(f); await settle(reopened);
    assert.deepEqual(await f.data.read(f.sessionId), before); assert.equal((await f.tasks.read(f.sessionId)).tasks[0].state, 'failed');
    assert.equal(f.client.counts.reserve, 0); assert.equal(f.client.counts.upload, 0); assert.equal(f.client.counts.provider, 0);
  } finally { f.engine.destroy(); reopened?.destroy(); }
});

test('TS unknown upload recovery is query-only and never reserves or dispatches another job', async () => {
  const f = await fixture(); let reopened;
  try {
    f.client.loseUpload(); await capture(f); await settle(f.engine); const counts = { ...f.client.counts }, before = (await f.tasks.read(f.sessionId)).tasks[0];
    assert.equal(before.state, 'unknown'); reopened = await reopen(f); await settle(reopened);
    assert.equal(f.client.counts.reserve, counts.reserve); assert.equal(f.client.counts.upload, counts.upload); assert.equal(f.client.counts.provider, counts.provider);
    assert.ok(f.client.counts.query > counts.query); assert.equal((await f.tasks.read(f.sessionId)).tasks[0].ticket, before.ticket);
    assert.equal((await f.data.read(f.sessionId)).records.length, 1);
  } finally { f.engine.destroy(); reopened?.destroy(); }
});

for (const action of ['retry', 'manual', 'retry/manual']) test('TS simultaneous ' + action + ' operations create one durable intent', async () => {
  const f = await fixture(); f.client.failFirst();
  try {
    const ref = await capture(f); await settle(f.engine); const originalTaskCount = (await f.tasks.read(f.sessionId)).tasks.length;
    const retry = () => f.engine.retry(ref.draftId), manual = () => f.engine.manual(ref.draftId, '虚构手工首次文字', false);
    const first = action === 'manual' ? manual : retry, second = action === 'retry' ? retry : manual;
    const results = await Promise.allSettled([Promise.resolve().then(first), Promise.resolve().then(second)]); await settle(f.engine);
    assert.ok(results.some(result => result.status === 'fulfilled'));
    assert.equal((await f.tasks.read(f.sessionId)).tasks.length, originalTaskCount + 1);
    assert.equal((await f.data.read(f.sessionId)).records.length, 1); assert.ok(f.client.counts.provider <= 2);
    assert.equal(f.client.counts.upload, f.client.counts.provider);
  } finally { f.engine.destroy(); }
});

test('TS partial historical task metadata is preserved but cannot be completed into a fresh paid request', async () => {
  const f = await fixture(); let reopened; const ref = await capture(f, false);
  const old = { id: uuid(), ...ref, generation: 0, retryNumber: 0, grantId: f.client.grantId, state: 'eligible',
    metadata: { version: 'kdl.asr.v1', instanceId: f.client.instanceId, sessionId: f.sessionId, draftId: ref.draftId, sourceAttemptId: ref.attemptId, asrJobId: 'historical-job' } };
  old.metadata.asrJobId = old.id;
  f.tasks.seed({ sessionId: f.sessionId, revision: 1, tasks: [old] });
  try {
    try { reopened = await reopen(f); await settle(reopened); } catch { /* Invalid legacy rows must fail closed without network mutation. */ }
    const saved = await f.tasks.read(f.sessionId); assert.equal(saved.tasks[0].id, old.id); assert.deepEqual(saved.tasks[0].metadata, old.metadata);
    assert.equal(f.client.counts.reserve, 0); assert.equal(f.client.counts.upload, 0); assert.equal(f.client.counts.provider, 0);
    assert.equal((await f.data.read(f.sessionId)).records.length, 0);
  } finally { f.engine.destroy(); reopened?.destroy(); }
});

test('TS simultaneous start and reconnect share one bootstrap without duplicating pending work', async () => {
  const f = await fixture();
  try {
    const before = f.client.counts.connect;
    await Promise.all([f.engine.start(), f.engine.start(), f.engine.reconnect()]);
    assert.equal(f.client.counts.connect, before + 1); assert.equal(f.client.counts.reserve, 0);
  } finally { f.engine.destroy(); }
});

for (const gate of ['audio-readback', 'reservation']) test('TS owner loss after ' + gate + ' prevents a late paid upload', async () => {
  const f = await fixture(); f.engine.destroy(); let owner = true;
  f.engine = createTranscriptionCoordinator({ ...f.options, isOwner: () => owner }); await f.engine.start();
  if (gate === 'audio-readback') f.data.readAttemptAudio = async (...args) => { const saved = await f.original.readAttemptAudio(...args); owner = false; return saved; };
  else {
    const reserve = f.client.reserve;
    f.client.reserve = async (...args) => { const response = await reserve(...args); owner = false; return response; };
  }
  try {
    await capture(f); await settle(f.engine);
    assert.equal(f.client.counts.upload, 0); assert.equal(f.client.counts.provider, 0);
    assert.equal(f.client.counts.reserve, gate === 'audio-readback' ? 0 : 1); assert.equal((await f.data.read(f.sessionId)).records.length, 0);
  } finally { f.engine.destroy(); }
});

test('TS an unknown outcome requires explicit confirmation before a new retry generation can incur another dispatch', async () => {
  const f = await fixture();
  try {
    f.client.loseUpload(); const ref = await capture(f); await settle(f.engine);
    const before = (await f.tasks.read(f.sessionId)).tasks[0]; assert.equal(before.state, 'unknown');
    await assert.rejects(f.engine.retry(ref.draftId), { code: 'RETRY_CONFIRMATION_REQUIRED' });
    assert.equal(f.client.counts.provider, 1); assert.equal((await f.tasks.read(f.sessionId)).tasks.length, 1);
    await f.engine.retry(ref.draftId, true); await settle(f.engine);
    const tasks = (await f.tasks.read(f.sessionId)).tasks; assert.equal(tasks.length, 2); assert.equal(tasks[0].state, 'obsolete');
    assert.notEqual(tasks[1].id, before.id); assert.notEqual(tasks[1].ticket, before.ticket); assert.equal(tasks[1].retryNumber, 1);
    assert.equal(f.client.counts.provider, 2); assert.equal(f.client.counts.upload, 2); assert.equal(f.client.counts.reserve, 2);
    await f.engine.start(); await settle(f.engine); assert.equal(f.client.counts.provider, 2);
    assert.equal((await f.data.readAttemptAudio(f.sessionId, ref.draftId, ref.attemptId)).bytes.length, 128);
  } finally { f.engine.destroy(); }
});

const corruptCommands = [
  ['asr wrong draft', 'responded', command => ({ ...command, draftId: 'other' })],
  ['asr wrong attempt', 'responded', command => ({ ...command, attemptId: 'other' })],
  ['asr wrong generation', 'responded', command => ({ ...command, expectedAsrGeneration: 1 })],
  ['manual wrong draft', 'manual-received', command => ({ ...command, draftId: 'other' })],
  ['manual wrong attempt', 'manual-received', command => ({ ...command, attemptId: 'other' })],
  ['manual unconfirmed', 'manual-received', command => ({ ...command, confirmed: false })],
  ['manual missing confirmation', 'manual-received', command => { const next = { ...command }; delete next.confirmed; return next; }],
  ['manual missing audio confirmation', 'manual-received', command => { const next = { ...command }; delete next.confirmedAudioMissing; return next; }],
  ['failure wrong draft', 'failure-received', command => ({ ...command, draftId: 'other' })],
  ['failure wrong attempt', 'failure-received', command => ({ ...command, attemptId: 'other' })],
  ['failure wrong generation', 'failure-received', command => ({ ...command, expectedAsrGeneration: 1 })],
  ['failure wrong type', 'failure-received', command => ({ ...command, type: 'asrResult', text: '不应写入的跨任务文字' })],
];
for (const [label, state, corrupt] of corruptCommands) test('TS restored ' + label + ' cannot execute a foreign command or rewrite its journal', async () => {
  const f = await fixture(); f.engine.destroy(); let restored;
  try {
    const a = await capture(f, false), b = await capture(f, false), taskId = uuid(), source = await f.data.readAttemptAudio(f.sessionId, a.draftId, a.attemptId);
    const validCommand = { type: state === 'manual-received' ? 'manualText' : state === 'failure-received' ? 'asrFailure' : 'asrResult',
      operationId: uuid(), ...a,
      ...(state === 'manual-received' ? { text: '不应写入的跨任务文字', confirmed: true, confirmedAudioMissing: false }
        : { expectedAsrGeneration: 0, ...(state === 'failure-received' ? { errorCode: 'ASR_REQUEST_FAILED' } : { text: '不应写入的跨任务文字' }) }),
    };
    const command = corrupt(validCommand); if (command.draftId === 'other') command.draftId = b.draftId; if (command.attemptId === 'other') command.attemptId = b.attemptId;
    const row = { sessionId: f.sessionId, revision: 1, tasks: [{ id: taskId, ...a, generation: 0, retryNumber: 0, grantId: f.client.grantId, state,
      ticket: uuid(), metadata: { version: 'kdl.asr.v1', instanceId: f.client.instanceId, sessionId: f.sessionId, draftId: a.draftId, sourceAttemptId: a.attemptId,
        asrJobId: taskId, retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: source.attempt.checksum.value, mimeType: metadata.mimeType, durationMs: 1200, byteLength: 128, captureState: 'saved-valid', stopReason: 'user-release' },
      [state === 'failure-received' ? 'failureCommand' : 'command']: command,
    }] };
    f.tasks.seed(row); const before = await f.data.read(f.sessionId); let refused = false;
    restored = createTranscriptionCoordinator(f.options);
    try { await restored.start(); } catch { refused = true; }
    await settle(restored);
    assert.ok(refused || restored.view.fault, 'corrupt task must visibly fail closed');
    assert.deepEqual(await f.data.read(f.sessionId), before); assert.deepEqual(await f.tasks.read(f.sessionId), row);
    assert.equal(f.client.counts.reserve, 0); assert.equal(f.client.counts.upload, 0); assert.equal(f.client.counts.provider, 0);
  } finally { f.engine.destroy(); restored?.destroy(); }
});

test('TS a received ASR original awaiting its ledger receipt blocks manual retry and rerecord until the same command is reconciled', async () => {
  const f = await fixture(); let unavailable = true;
  f.data.execute = async (sessionId, command) => { if (command.type === 'asrResult' && unavailable) throw Error('fictional ledger unavailable'); return f.original.execute(sessionId, command); };
  try {
    const ref = await capture(f); await settle(f.engine); const before = await f.tasks.read(f.sessionId), task = before.tasks[0]; assert.equal(task.state, 'save-text-unknown');
    await assert.rejects(f.engine.manual(ref.draftId, '不能替换已收到的首次原文', false), { code: 'FIRST_TEXT_SAVE_PENDING' });
    await assert.rejects(f.engine.retry(ref.draftId, true), { code: 'FIRST_TEXT_SAVE_PENDING' });
    await assert.rejects(f.engine.stopOld(ref.draftId), { code: 'FIRST_TEXT_SAVE_PENDING' });
    assert.deepEqual(await f.tasks.read(f.sessionId), before); assert.equal(f.client.counts.upload, 1); assert.equal(f.client.counts.provider, 1);
    unavailable = false; f.engine.query(ref.draftId); await settle(f.engine);
    const saved = await f.data.read(f.sessionId); assert.equal(saved.records[0].rawText, task.command.text); assert.equal(saved.records[0].textSource, 'asr');
    assert.equal((await f.tasks.read(f.sessionId)).tasks.length, 1); assert.equal(f.client.counts.upload, 1);
  } finally { f.engine.destroy(); }
});

test('TS an unacknowledged manual first-text intent permits only its exact original text and operation', async () => {
  const f = await fixture(); f.client.failFirst(); let unavailable = true;
  f.data.execute = async (sessionId, command) => { if (command.type === 'manualText' && unavailable) throw Error('fictional manual ledger unavailable'); return f.original.execute(sessionId, command); };
  try {
    const ref = await capture(f); await settle(f.engine); await assert.rejects(f.engine.manual(ref.draftId, '明确确认的原始手工文字', false));
    const before = await f.tasks.read(f.sessionId), task = before.tasks.at(-1); assert.equal(task.state, 'manual-received');
    await assert.rejects(f.engine.manual(ref.draftId, '不同的手工文字', false), { code: 'MANUAL_CONFIRMATION_PENDING' });
    await assert.rejects(f.engine.retry(ref.draftId, true), { code: 'FIRST_TEXT_SAVE_PENDING' });
    await assert.rejects(f.engine.stopOld(ref.draftId), { code: 'FIRST_TEXT_SAVE_PENDING' });
    assert.deepEqual(await f.tasks.read(f.sessionId), before);
    unavailable = false; await f.engine.manual(ref.draftId, '明确确认的原始手工文字', false); await settle(f.engine);
    const after = await f.tasks.read(f.sessionId); assert.equal(after.tasks.length, before.tasks.length); assert.deepEqual(after.tasks.at(-1).command, task.command);
    assert.equal((await f.data.read(f.sessionId)).records[0].rawText, task.command.text); assert.equal(f.client.counts.upload, 1); assert.equal(f.client.counts.provider, 1);
  } finally { f.engine.destroy(); }
});

test('TS an existing operation receipt with a different input cannot falsely complete or replace a received original text', async () => {
  const f = await fixture(); let collided = false, restored;
  f.data.execute = async (sessionId, command) => {
    if (command.type === 'asrResult' && !collided) { collided = true; await f.original.execute(sessionId, { type: 'asrProgress', operationId: command.operationId,
      draftId: command.draftId, attemptId: command.attemptId, expectedAsrGeneration: command.expectedAsrGeneration, status: 'processing' }); }
    return f.original.execute(sessionId, command);
  };
  try {
    await capture(f); await settle(f.engine); const before = await f.tasks.read(f.sessionId), task = before.tasks[0];
    assert.equal(task.state, 'save-text-unknown'); assert.equal(task.command.type, 'asrResult'); assert.equal((await f.data.read(f.sessionId)).records.length, 0);
    restored = await reopen(f); await settle(restored);
    const after = await f.tasks.read(f.sessionId); assert.notEqual(after.tasks[0].state, 'completed'); assert.deepEqual(after.tasks[0].command, task.command);
    assert.equal(after.tasks.length, 1); assert.equal((await f.data.read(f.sessionId)).records.length, 0);
    assert.equal(f.client.counts.reserve, 1); assert.equal(f.client.counts.upload, 1); assert.equal(f.client.counts.provider, 1);
  } finally { f.engine.destroy(); restored?.destroy(); }
});

test('TS a received failure awaiting ledger persistence blocks new intents and reconciles only the original failure command', async () => {
  const f = await fixture(); f.client.failFirst(); let unavailable = true; const commands = [];
  f.data.execute = async (sessionId, command) => {
    if (command.type === 'asrFailure') { commands.push(structuredClone(command)); if (unavailable) throw Error('fictional failure ledger unavailable'); }
    return f.original.execute(sessionId, command);
  };
  try {
    const ref = await capture(f); await settle(f.engine); const before = await f.tasks.read(f.sessionId), task = before.tasks[0]; assert.equal(task.state, 'failure-received');
    await assert.rejects(f.engine.manual(ref.draftId, '不能替换尚待入账的失败', false), { code: 'FIRST_TEXT_SAVE_PENDING' });
    await assert.rejects(f.engine.retry(ref.draftId, true), { code: 'FIRST_TEXT_SAVE_PENDING' });
    await assert.rejects(f.engine.stopOld(ref.draftId), { code: 'FIRST_TEXT_SAVE_PENDING' });
    assert.deepEqual(await f.tasks.read(f.sessionId), before); assert.equal(f.client.counts.provider, 1); assert.equal(f.client.counts.upload, 1);
    unavailable = false; f.engine.query(ref.draftId); await settle(f.engine);
    const after = await f.tasks.read(f.sessionId); assert.equal(after.tasks.length, 1); assert.equal(after.tasks[0].state, 'failed'); assert.deepEqual(after.tasks[0].failureCommand, task.failureCommand);
    assert.ok(commands.every(command => JSON.stringify(command) === JSON.stringify(task.failureCommand)));
    assert.equal(f.client.counts.reserve, 1); assert.equal(f.client.counts.upload, 1); assert.equal(f.client.counts.provider, 1);
    const saved = await f.data.read(f.sessionId); assert.equal(saved.records.length, 0); assert.ok(saved.session.pendingCaptures[0].errorHistory.some(error => error.code === 'ASR_REQUEST_FAILED'));
  } finally { f.engine.destroy(); }
});
