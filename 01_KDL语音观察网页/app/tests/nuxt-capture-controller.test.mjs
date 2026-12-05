import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCaptureMachine } from '../frontend-pilot/src/services/capture-machine.ts';
import { createCaptureController } from '../frontend-pilot/src/services/capture-controller.ts';
import { createObservationService } from '../data/observation-service.mjs';
import { memoryStore } from './helpers/m017-memory.mjs';
import { createTranscriptionCoordinator } from '../transcription/coordinator.mjs';
import { createMediaOwner } from '../frontend-pilot/src/services/media-ownership.ts';

// Reuse the real domain/service regression scenarios against the independent TS core.
// The legacy implementation is not called by createCaptureController.
const sourceFile = new URL('./m021-integration.test.mjs', import.meta.url);
let source = await readFile(sourceFile, 'utf8');
source = source.replace("import test from 'node:test';", "import {test as registerTest} from 'node:test'; const test=(name,fn)=>registerTest('TS core / '+name,fn);");
source = source.replace("{ createLocalCaptureController } from '../frontend/local-capture-controller.js'", "{ createCaptureController as createLocalCaptureController } from '../frontend-pilot/src/services/capture-controller.ts'");
source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, _quote, path) => 'from ' + JSON.stringify(new URL(path, sourceFile).href));
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
test('a cold press continues the same hold after preparation; early release, slide-out, interruption and a new lock do not start it', async () => {
  for (const gesture of ['hold', 'release', 'outside', 'lost', 'lock']) {
    const ready = deferred(), f = inputRig({ prepare: () => ready.promise });
    try {
      f.machine.setUnprepared();
      assert(f.machine.press(42));
      assert.equal(f.machine.getState().phase, 'preparing');
      assert.equal(f.machine.getState().held, 42);
      assert.deepEqual(f.calls, []);
      if (gesture === 'release') await f.machine.release(42);
      if (gesture === 'outside') f.machine.drag(42, true);
      if (gesture === 'lost') await f.machine.pointerCancel(42);
      if (gesture === 'lock') f.machine.setLocked(true);
      ready.resolve(); await flush();
      if (gesture === 'hold') {
        assert.equal(f.machine.getState().phase, 'recording');
        assert.equal(f.calls.filter(c => c[0] === 'begin').length, 1);
      } else {
        assert.deepEqual(f.calls, []);
        if (gesture === 'outside') {
          f.machine.drag(42,false); await flush();
          assert.equal(f.machine.getState().phase,'recording');
        }
      }
    } finally { ready.resolve(); f.machine.destroy(); }
  }
});
test('a press while automatic preparation is in flight uses that preparation only once', async () => {
  const ready = deferred(); let prepares = 0;
  const f = inputRig({ prepare: () => { prepares++; return ready.promise; } });
  try {
    f.machine.setUnprepared();
    const preparation = f.machine.prepare();
    assert(f.machine.press(9)); assert.equal(f.machine.getState().disabled, false);
    ready.resolve(); await preparation; await flush();
    assert.equal(prepares, 1); assert.equal(f.machine.getState().phase, 'recording');
  } finally { ready.resolve(); f.machine.destroy(); }
});
function inputRig(overrides = {}) {
  let now = 0; const calls = [];
  const machine = createCaptureMachine({ adapter: {
    prepare: async () => {}, begin: async token => { calls.push(['begin', token]); return { startedAt: now }; },
    cancel: async token => { calls.push(['cancel', token]); },
    finish: async (...args) => { calls.push(['finish', ...args]); }, interrupt: async () => { calls.push(['interrupt']); }, ...overrides,
  }, now: () => now });
  machine.setPrepared();
  return { machine, calls, time: value => { now = value; } };
}
test('TS input machine rejects second input, arms without ending, and moving back retains the same capture', async () => {
  const f = inputRig(); try {
    assert.equal(f.machine.press(11), true); await flush(); assert.equal(f.machine.press(12), false);
    assert.equal(f.machine.keyDown(' '), false); f.machine.drag(12, true); assert.equal(f.machine.getState().cancelArmed, false);
    f.machine.drag(11, true); assert.equal(f.machine.getState().phase, 'recording'); assert.equal(f.machine.getState().cancelArmed, true);
    f.machine.drag(11, false); f.time(1200); await f.machine.release(11);
    assert.deepEqual(f.calls.map(item => item[0]), ['begin', 'finish']); assert.equal(f.calls[1][3], 'save');
    assert.equal(f.machine.getState().phase, 'ready');
  } finally { f.machine.destroy(); }
});
for (const elapsed of [799, 800, 801, 25000]) test(`TS input machine applies ${elapsed}ms using native begin time`, async () => {
  const f = inputRig(); try {
    f.time(10000); f.machine.press(1); await flush(); f.time(10000 + elapsed); await f.machine.release(1);
    assert.equal(f.calls[1][0], elapsed < 800 ? 'cancel' : 'finish');
    if (elapsed >= 800) assert.equal(f.calls[1][3], elapsed === 25000 ? 'review' : 'save');
  } finally { f.machine.destroy(); }
});
test('TS input machine early release cancels an unresolved begin and ignores its late success', async () => {
  const pending = deferred(), f = inputRig({ begin: () => pending.promise });
  try { f.machine.press(4); await f.machine.release(4); assert.equal(f.machine.getState().phase, 'ready'); pending.resolve({ startedAt: 0 }); await flush(); assert.equal(f.machine.getState().phase, 'ready'); assert.equal(f.calls[0][0], 'cancel'); }
  finally { pending.resolve({ startedAt: 0 }); f.machine.destroy(); }
});
test('TS input machine keeps cancellation failure actionable and ignores repeated key ownership', async () => {
  let fail = true; const f = inputRig({ cancel: async () => { if (fail) throw Error('unknown cancellation'); } });
  try {
    assert(f.machine.keyDown('Enter')); assert(!f.machine.keyDown('Enter', true)); await flush(); f.time(200); await f.machine.keyUp('Enter');
    assert.equal(f.machine.getState().phase, 'cancel-error'); assert.match(f.machine.getState().notice, /不会提交识别/);
    fail = false; await f.machine.click(); assert.equal(f.machine.getState().phase, 'ready');
  } finally { f.machine.destroy(); }
});
test('TS input machine interruption waits for actual cleanup and permission-prompt blur keeps preparation alive', async () => {
  const prepared = deferred(), cleaned = deferred();
  const f = inputRig({ prepare: () => prepared.promise, cancel: () => cleaned.promise });
  try {
    f.machine.setUnprepared(); const preparing = f.machine.prepare(); f.machine.blur(); assert.equal(f.machine.getState().phase, 'preparing');
    let settled = false; const stop = f.machine.interrupt().then(() => { settled = true; }); await flush(); assert.equal(settled, false);
    prepared.resolve(); await preparing; assert.notEqual(f.machine.getState().phase, 'ready'); cleaned.resolve(); await stop;
    assert.equal(f.machine.getState().phase, 'unprepared');
  } finally { prepared.resolve(); cleaned.resolve(); f.machine.destroy(); }
});
test('TS input machine exposes a storage failure instead of a ready phase', async () => {
  const f = inputRig({ finish: async () => { throw Error('disk full'); } });
  try { f.machine.press(1); await flush(); f.time(1800); await f.machine.release(1); assert.equal(f.machine.getState().phase, 'failed'); assert.match(f.machine.getState().notice, /保存未完成/); }
  finally { f.machine.destroy(); }
});

async function domain() {
  const data = createObservationService(memoryStore(), { schemaVersion: '1.4' }), sessionId = 'fictional-ts-capture';
  await data.create(sessionId, { observer: 'fictional-observer', observationTarget: 'fictional-student' }, 'create');
  await data.execute(sessionId, { type: 'start', operationId: 'start' });
  return { data, sessionId };
}
const metadata = { mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' };
function memoryJournal({ quota = false } = {}) {
  const entries = new Map(), chunks = new Map(), log = []; let fail = quota;
  const key = b => b.attemptId, clone = structuredClone;
  const get = b => { const value = entries.get(key(b)); assert(value); return value; };
  const journal = {
    async create(binding) { if (entries.has(key(binding))) { assert.deepEqual(get(binding).binding, binding); return clone(get(binding)); } const entry = { key: key(binding), binding: clone(binding), status: 'recording', restored: false, chunkCount: 0, byteLength: 0, lastElapsedMs: 0, mimeType: '', terminal: null, saveIntent: null }; entries.set(key(binding), entry); chunks.set(key(binding), []); return clone(entry); },
    async claimWriter(binding, writerId) { get(binding).writerId = writerId; },
    async appendChunk(binding, chunk, writerId) { assert.equal(get(binding).writerId, writerId); if (fail) throw Object.assign(Error('quota'), { code: 'JOURNAL_TRANSACTION_ABORTED' }); const list = chunks.get(key(binding)); if (list[chunk.sequence]) return; assert.equal(chunk.sequence, list.length); list.push(clone(chunk)); Object.assign(get(binding), { chunkCount: list.length, byteLength: list.reduce((n, c) => n + c.bytes.length, 0), lastElapsedMs: chunk.elapsedMs, mimeType: chunk.mimeType }); },
    async seal(binding, terminal) { log.push('seal'); get(binding).terminal = clone(terminal); if (get(binding).status === 'recording') get(binding).status = 'sealed'; },
    async freezeSaveIntent(binding, intent) { log.push('intent'); get(binding).saveIntent = clone(intent); get(binding).status = 'save-intent'; },
    async markRestoreIntent(binding) { get(binding).restored = true; },
    async requestCancel(binding) { log.push('cancel-intent'); get(binding).status = 'cancel-intent'; },
    async markCancelled(binding, formal) { assert(await formal.readOperation(binding.sessionId, binding.cancelOperationId)); get(binding).status = 'cancelled'; log.push('cancelled'); },
    async markPromoted(binding, formal) { assert(await formal.readOperation(binding.sessionId, binding.stageOperationId)); assert(await formal.readOperation(binding.sessionId, binding.verifyOperationId)); await formal.readAttemptAudio(binding.sessionId, binding.draftId, binding.attemptId); get(binding).status = 'promoted'; log.push('promoted'); },
    async readCandidate(binding) { const entry = clone(get(binding)), bytes = new Uint8Array(chunks.get(key(binding)).flatMap(chunk => [...chunk.bytes])); const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'); return { entry, bytes, sha256, tailUnknown: !entry.terminal?.nativeStopObserved, cancelled: ['cancel-intent','cancelled'].includes(entry.status), promoted: entry.status === 'promoted' }; },
    async list(scope) { return [...entries.values()].filter(entry => ['ownerId','classId','sessionId'].every(k => entry.binding[k] === scope[k])).map(value => clone(value)); },
    async exportPrivate(binding) { const value = await this.readCandidate(binding); return new Blob([JSON.stringify({ entry: value.entry, durable: [...value.bytes] })], { type: 'application/json' }); }, close() {},
  };
  return { journal, entries, chunks, log, permit: () => { fail = false; } };
}
async function journalRig({ quota = false, mediaOwner, playbackLock, captureLock } = {}) {
  const base = await domain(), f = memoryJournal({ quota }); let time = 0, options, stopped = 0, prefixSent = false;
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const recorder = { prepare: async () => ({}), open: async () => ({}), closeStream() {}, cancelPreparation() {},
    start(_stream, opts) { options = opts; prefixSent = false; const start = time; let done; const native = { active: true, startedAt: Date.now(), monotonicStartedAt: start, ready: Promise.resolve(), duration: () => time - start, elapsed: () => time - start, terminal: null,
      stop(reason) { if (!done) { stopped++; native.active = false; if (!prefixSent) { prefixSent = true; opts.onChunk({ sequence: 0, blob: new Blob([bytes.slice(0,2)]), mimeType: metadata.mimeType, elapsedMs: 1000 }); } opts.onChunk({ sequence: 1, blob: new Blob([bytes.slice(2)]), mimeType: metadata.mimeType, elapsedMs: time-start }); native.terminal = { nativeStopObserved: true, chunkCount: 2, endReason: reason, elapsedMs: time-start, mimeType: metadata.mimeType }; done = Promise.resolve({ bytes, metadata: { ...metadata, durationMs: time-start, endReason: reason }, playable: true }); } return done; } }; return native; } };
  const lock = captureLock ?? { held: false, async acquire() { this.held = true; return true; }, async release() { this.held = false; } };
  const scope = { ownerId: 'fictional-owner', classId: 'fictional-class', sessionId: base.sessionId };
  const c = createCaptureController({ ...base, scope, recorder, lock, playbackLock: playbackLock ?? lock, journal: f.journal, policy: { instantCancel: true }, mediaOwner });
  await c.recover(); await c.prepare();
  return { ...base, ...f, c, lock, scope, bytes, time: value => { time = value; }, options: () => options, stopped: () => stopped,
    prefix() { prefixSent = true; options.onChunk({ sequence: 0, blob: new Blob([bytes.slice(0,2)]), mimeType: metadata.mimeType, elapsedMs: 1000 }); } };
}
function mediaOwners() {
  const held = new Set(), locks = { async request(name, _options, callback) {
    if (held.has(name)) return callback(null); held.add(name);
    try { return await callback({ name }); } finally { held.delete(name); }
  } };
  return { recording: createMediaOwner({ kind: 'observation', locks }), peer: createMediaOwner({ kind: 'interview', locks }) };
}
test('capture owns the device through original-audio readback and releases it after the exact save confirms', async () => {
  const owners = mediaOwners(), f = await journalRig({ mediaOwner: owners.recording });
  try {
    await f.c.beginReady(); assert(owners.recording.held);
    await assert.rejects(owners.peer.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' });
    f.time(1200); await f.c.finishCurrent(); assert(!owners.recording.held);
    await owners.peer.acquire(); assert(owners.peer.held);
  } finally { await owners.peer.release(); f.c.destroy(); await f.c.idle(); }
});
test('a failed save cannot yield live capture ownership; interrupt releases the stopped device while preserving the data writer', async () => {
  // Production uses separate capture and playback lock handles (or read-only
  // proxies). An idle playback handle must not unlock the capture writer.
  const playbackLock = { held: false, async acquire() { return true; }, async release() {} };
  const owners = mediaOwners(), f = await journalRig({ quota: true, mediaOwner: owners.recording, playbackLock });
  try {
    await f.c.beginReady(); f.time(1200); await assert.rejects(f.c.finishCurrent());
    assert(owners.recording.held); assert(f.lock.held);
    await assert.rejects(owners.peer.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' });
    await f.c.interrupt(); assert(!owners.recording.held); assert(f.lock.held);
    await owners.peer.acquire(); f.permit(); await f.c.retry([...f.entries.values()][0].binding.draftId);
    assert(!f.c.snapshot().captureUnconfirmed); assert(owners.peer.held); assert(!f.lock.held);
  } finally { await owners.peer.release(); f.c.destroy(); await f.c.idle(); }
});
test('unsupported cross-page media coordination prevents preparation and capture before any new encoder runs', async () => {
  const f = await journalRig({ mediaOwner: createMediaOwner({ kind: 'observation', locks: null }) });
  try { assert.equal(f.c.snapshot().readiness, 'MEDIA_LOCKS_UNAVAILABLE'); await assert.rejects(f.c.beginReady()); assert.equal(f.stopped(), 0); assert.equal((await f.data.read(f.sessionId)).session.activeCapture, null); }
  finally { f.c.destroy(); await f.c.idle(); }
});
test('TS controller quota retains the complete native result for private rescue and reuses stage/verify IDs after retry', async () => {
  const f = await journalRig({ quota: true });
  try {
    await f.c.beginReady(); f.time(1200); await assert.rejects(f.c.finishCurrent());
    assert.equal(f.c.snapshot().captureUnconfirmed, true); assert.equal(f.lock.held, true); assert.equal(f.c.canBegin(), false);
    assert.equal((await f.data.read(f.sessionId)).session.activeCapture.phase, 'recording');
    const candidate = f.c.snapshot().recoveryCandidates[0], rescue = JSON.parse(await (await f.c.exportRecovery(candidate.key)).text());
    assert.equal(rescue.retainedMemory.base64, Buffer.from(f.bytes).toString('base64')); assert.equal(rescue.retainedMemory.byteLength, 4);
    const binding = [...f.entries.values()][0].binding; f.permit(); await f.c.retry(binding.draftId);
    assert.equal(f.c.snapshot().captureUnconfirmed, false); assert.equal(f.lock.held, false);
    assert(await f.data.readOperation(f.sessionId, binding.stageOperationId)); assert(await f.data.readOperation(f.sessionId, binding.verifyOperationId));
    assert.deepEqual((await f.data.readAttemptAudio(f.sessionId, binding.draftId, binding.attemptId)).bytes, f.bytes);
    assert.equal(f.c.canSubmit(binding), false); assert.equal([...f.entries.values()][0].restored, true); assert.equal([...f.entries.values()][0].status, 'promoted');
  } finally { f.c.destroy(); }
});
test('TS controller journals cancellation intent before the original formal cancellation and preserves that ID', async () => {
  const f = await journalRig(); const execute = f.data.execute;
  f.data.execute = async (id, command) => { if (command.type === 'cancelCapture') assert.equal(f.log.at(-1), 'cancel-intent'); return execute(id, command); };
  try {
    await f.c.beginReady(); f.time(600); await f.c.cancelCurrent(); const entry = [...f.entries.values()][0];
    assert.equal(entry.status, 'cancelled'); assert(await f.data.readOperation(f.sessionId, entry.binding.cancelOperationId));
    assert.equal((await f.data.read(f.sessionId)).session.activeCapture, null); assert.equal(f.c.snapshot().recoveryCandidates.length, 0);
  } finally { f.c.destroy(); }
});
test('TS restore runs before generic recover, keeps an unknown prefix unplayable, and persists the ASR block across a new controller', async () => {
  const f = await journalRig();
  try {
    const begin = await f.data.execute(f.sessionId, { type: 'beginCapture', operationId: 'abandoned-begin' });
    const binding = { ...f.scope, ...begin.result, beginOperationId: 'abandoned-begin', stageOperationId: 'abandoned-stage', verifyOperationId: 'abandoned-verify', cancelOperationId: 'abandoned-cancel' };
    await f.journal.create(binding); await f.journal.claimWriter(binding, 'dead-writer');
    await f.journal.appendChunk(binding, { sequence: 0, bytes: f.bytes, sha256: 'fixture', mimeType: 'audio/webm', elapsedMs: 1200 }, 'dead-writer');
    await f.c.recover(); assert.equal((await f.data.read(f.sessionId)).session.activeCapture.phase, 'recording');
    assert.equal(f.c.snapshot().recoveryCandidates[0].tailUnknown, true); await f.c.restoreCapture(binding.attemptId);
    const saved = await f.data.readAttemptAudio(f.sessionId, binding.draftId, binding.attemptId);
    assert.equal(saved.attempt.audioIntegrity, 'unplayable'); assert.equal(saved.attempt.endReason, 'unclean_shutdown_detected');
    assert.equal(f.c.canSubmit(binding), false); assert.equal(f.entries.get(binding.attemptId).restored, true);
    const reopened = createCaptureController({ data: f.data, sessionId: f.sessionId, scope: f.scope, lock: f.lock, playbackLock: f.lock, journal: f.journal });
    try { await reopened.recover(); assert.equal(reopened.canSubmit(binding), false); } finally { reopened.destroy(); }
  } finally { f.c.destroy(); }
});
test('coordinator blocks newly dispatched ASR per attempt while retaining unknown-ticket reconciliation', async () => {
  const { data, sessionId } = await domain();
  const ref = (await data.execute(sessionId, { type: 'beginCapture', operationId: 'begin' })).result;
  await data.execute(sessionId, { type: 'stageCapturedAudio', operationId: 'stage', ...ref, bytes: new Uint8Array([1,2]), metadata });
  await data.execute(sessionId, { type: 'verifyAudio', operationId: 'verify', ...ref });
  const saved = await data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId), instanceId = 'fictional-instance', grantId = 'fictional-grant', ticket = crypto.randomUUID();
  const metadataRef = { version: 'kdl.asr.v1', instanceId, sessionId, draftId: ref.draftId, sourceAttemptId: ref.attemptId, asrJobId: 'known-task', retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: saved.attempt.checksum.value };
  let row = { sessionId, revision: 0, tasks: [{ id: 'blocked-new', ...ref, generation: 0, retryNumber: 0, grantId, state: 'eligible' }, { id: 'known-task', ...ref, generation: 0, retryNumber: 0, grantId, state: 'unknown', ticket, metadata: metadataRef }] }, reserves = 0, queries = 0;
  const tasks = { read: async () => structuredClone(row), write: async (next, version) => { if (version !== row.revision) return false; row = structuredClone(next); return true; } };
  const engine = createTranscriptionCoordinator({ data, tasks, sessionId, canSubmit: () => false, client: { connect: async () => ({ ready: true, instanceId, grantId }), reserve: async () => { reserves++; throw Error('must not reserve'); }, query: async () => { queries++; return { ...metadataRef, ticket, state: 'succeeded', result: { text: '此前已请求的虚构首文' } }; } } });
  try { await engine.start(); await engine.idle(); assert.equal(reserves, 0); assert.equal(queries, 1); assert.equal((await data.read(sessionId)).records[0].rawText, '此前已请求的虚构首文'); }
  finally { engine.destroy(); }
});
test('journal cancellation failure stops the native encoder immediately, retains intent, and retries the original cancellation', async () => {
  const f = await journalRig(), requestCancel = f.journal.requestCancel; let blocked = true;
  f.journal.requestCancel = async binding => { if (blocked) throw Error('disk unavailable'); return requestCancel(binding); };
  try {
    await f.c.beginReady(); f.time(1200); await assert.rejects(f.c.cancelCurrent());
    assert.equal(f.stopped(), 1); const entry = [...f.entries.values()][0];
    assert.equal(f.c.canSubmit(entry.binding), false); assert.equal(f.c.snapshot().recoveryCandidates[0].cancelPending, true);
    blocked = false; await f.c.cancelRecovery(entry.key); assert.equal(entry.status, 'cancelled');
    assert.equal((await f.data.read(f.sessionId)).session.activeCapture, null);
  } finally { f.c.destroy(); }
});
test('an asynchronous journal chunk failure stops capture and retains the final native bytes before retry', async () => {
  const f = await journalRig({ quota: true });
  try {
    await f.c.beginReady(); f.time(1200); f.prefix();
    for (let i = 0; i < 50 && !f.stopped(); i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.stopped(), 1); await f.c.idle();
    assert.equal(f.c.snapshot().captureUnconfirmed, true); assert.equal(f.c.canBegin(), false);
    const rescue = JSON.parse(await (await f.c.exportRecovery(f.c.snapshot().recoveryCandidates[0].key)).text());
    assert.equal(rescue.retainedMemory.base64, Buffer.from(f.bytes).toString('base64'));
    f.permit(); await f.c.restoreCapture(f.c.snapshot().recoveryCandidates[0].key);
    const entry = [...f.entries.values()][0], saved = await f.data.readAttemptAudio(f.sessionId, entry.binding.draftId, entry.binding.attemptId);
    assert.equal(saved.attempt.endReason, 'recorder_error'); assert.deepEqual(saved.bytes, f.bytes);
  } finally { f.c.destroy(); }
});
test('an unreadable journal fails closed for new ASR while recovery errors remain visible', async () => {
  const f = await journalRig(); f.journal.list = async () => { throw Error('database unreadable'); };
  try { await f.c.recover(); assert.equal(f.c.snapshot().storageFault, true); assert.equal(f.c.canSubmit({ draftId: 'existing', attemptId: 'existing' }), false); }
  finally { f.c.destroy(); }
});
test('an attempt denied while reservation awaits keeps the original ticket without uploading or replacing the task', async () => {
  const { data, sessionId } = await domain(), reservation = deferred(), entered = deferred(); let allowed = true, row, uploads = 0;
  const tasks = { read: async () => structuredClone(row ?? { sessionId, revision: 0, tasks: [] }), write: async (next, version) => { if (version !== (row?.revision ?? 0)) return false; row = structuredClone(next); return true; } };
  let metadataRef;
  const engine = createTranscriptionCoordinator({ data, tasks, sessionId, canSubmit: () => allowed,
    client: { connect: async () => ({ ready: true, instanceId: 'instance', grantId: 'grant' }), reserve: async value => { metadataRef = value; entered.resolve(); return reservation.promise; }, upload: async () => { uploads++; throw Error('must not upload'); } } });
  try {
    await engine.start(); const ref = (await data.execute(sessionId, { type: 'beginCapture', operationId: 'begin' })).result;
    await engine.observe(await data.read(sessionId));
    await data.execute(sessionId, { type: 'stageCapturedAudio', operationId: 'stage', ...ref, bytes: new Uint8Array([1,2]), metadata });
    await data.execute(sessionId, { type: 'verifyAudio', operationId: 'verify', ...ref }); await engine.observe(await data.read(sessionId)); await entered.promise;
    allowed = false; const ticket = crypto.randomUUID(); reservation.resolve({ ...metadataRef, ticket, state: 'reserved' }); await engine.idle();
    assert.equal(uploads, 0); assert.equal(row.tasks.length, 1); assert.equal(row.tasks[0].ticket, ticket); assert.equal(row.tasks[0].state, 'uploading');
  } finally { reservation.resolve({}); engine.destroy(); }
});
test('cancellation waits for retained tail blocks and quota failure keeps the same cancellation bundle available for rescue', async () => {
  const f = await journalRig({ quota: true });
  try {
    await f.c.beginReady(); f.time(1200); await assert.rejects(f.c.cancelCurrent());
    const entry = [...f.entries.values()][0]; assert.equal(entry.status, 'cancel-intent'); assert.equal(f.c.snapshot().cancelPending, true);
    assert.equal((await f.data.read(f.sessionId)).session.activeCapture.phase, 'recording');
    const rescue = JSON.parse(await (await f.c.exportRecovery(f.c.snapshot().recoveryCandidates[0].key)).text());
    assert.equal(rescue.retainedMemory.base64, Buffer.from(f.bytes).toString('base64')); assert.equal(rescue.retainedChunks.length, 2);
    f.permit(); await f.c.cancelRecovery(f.c.snapshot().recoveryCandidates[0].key);
    assert.equal(entry.status, 'cancelled'); assert.equal(f.chunks.get(entry.key).length, 2);
    assert(await f.data.readOperation(f.sessionId, entry.binding.cancelOperationId)); assert.equal((await f.data.read(f.sessionId)).session.activeCapture, null);
  } finally { f.c.destroy(); }
});
test('a committed journal create with lost acknowledgement preserves the exact binding and remains explicitly cancellable', async () => {
  const f = await journalRig(), create = f.journal.create; let lost = true;
  f.journal.create = async binding => { const result = await create(binding); if (lost) { lost = false; throw Error('lost create acknowledgement'); } return result; };
  try {
    await assert.rejects(f.c.beginReady()); const entry = [...f.entries.values()][0], before = structuredClone(entry.binding);
    assert.equal((await f.data.read(f.sessionId)).session.activeCapture.phase, 'recording');
    assert.equal(f.c.snapshot().recoveryCandidates[0].chunkCount, 0); assert.equal(f.c.canBegin(), false);
    await f.c.cancelRecovery(f.c.snapshot().recoveryCandidates[0].key);
    assert.deepEqual(entry.binding, before); assert.equal(entry.status, 'cancelled');
    assert(await f.data.readOperation(f.sessionId, before.cancelOperationId)); assert.equal((await f.data.read(f.sessionId)).session.activeCapture, null);
  } finally { f.c.destroy(); }
});
test('a later cancellation-intent write failure preserves the retained native result and original cancellation for retry', async () => {
  const f = await journalRig(), requestCancel = f.journal.requestCancel; let calls = 0, rejectTail = true;
  f.journal.requestCancel = async binding => { calls++; if (calls > 1 && rejectTail) throw Error('lost later cancel-intent acknowledgement'); return requestCancel(binding); };
  try {
    await f.c.beginReady(); f.time(1200); await assert.rejects(f.c.cancelCurrent());
    assert.equal(f.c.snapshot().cancelPending, true); const key = f.c.snapshot().recoveryCandidates[0].key;
    const rescue = JSON.parse(await (await f.c.exportRecovery(key)).text()); assert.equal(rescue.retainedMemory.base64, Buffer.from(f.bytes).toString('base64'));
    rejectTail = false; await f.c.cancelRecovery(key); const entry = [...f.entries.values()][0];
    assert.equal(entry.status, 'cancelled'); assert(await f.data.readOperation(f.sessionId, entry.binding.cancelOperationId));
  } finally { f.c.destroy(); }
});

class PlaybackAudio extends EventTarget {
  static players = []; static failNext = false;
  paused = true; ended = false; currentTime = 0; duration = 1.2;
  constructor(src) { super(); this.src = src; PlaybackAudio.players.push(this); }
  async play() { if (PlaybackAudio.failNext) { PlaybackAudio.failNext=false; throw Error('fictional playback failure'); } this.paused=false; this.dispatchEvent(new Event('play')); }
  pause() { if (!this.paused) { this.paused=true; queueMicrotask(()=>this.dispatchEvent(new Event('pause'))); } }
  removeAttribute() { this.src=''; } load() {}
  end() { this.paused=true; this.ended=true; this.dispatchEvent(new Event('ended')); this.onended?.(); }
}

test('playback pause releases both locks before preparation, preserves position, and reacquires on resume', async () => {
  const oldAudio=globalThis.Audio, oldLocks=Object.getOwnPropertyDescriptor(navigator,'locks');
  const held=new Set(), locks={async request(name,options,callback){if(held.has(name))return callback(null);held.add(name);try{return await callback({name});}finally{held.delete(name);}}};
  Object.defineProperty(navigator,'locks',{configurable:true,value:locks}); globalThis.Audio=PlaybackAudio;
  let classOwner=null, releaseGate=null, acquisitions=0;
  const lease=()=>({held:false,async acquire(){if(classOwner&&classOwner!==this)return false;classOwner=this;this.held=true;return true;},async release(){if(!this.held)return;if(releaseGate)await releaseGate.promise;if(classOwner===this)classOwner=null;this.held=false;}});
  const captureLock=lease(), playbackLock=lease(), acquire=playbackLock.acquire;
  playbackLock.acquire=async function(){acquisitions++;return acquire.call(this);};
  const f=await journalRig({captureLock,playbackLock,mediaOwner:createMediaOwner({kind:'observation',locks})});
  try {
    await f.c.beginReady(); f.time(1200); await f.c.finishCurrent();
    const draft=f.c.snapshot().captures[0], attempt=draft.attempts[0], original=await f.data.readAttemptAudio(f.sessionId,draft.id,attempt.id);
    await f.c.play(draft.id,attempt.id); const player=PlaybackAudio.players.at(-1); player.currentTime=.4;
    assert.equal(f.c.snapshot().playbackBusy,true); assert.equal(f.c.canBegin(),false);
    releaseGate=deferred(); const pausing=f.c.play(draft.id,attempt.id); await flush();
    assert.equal(f.c.snapshot().playbackBusy,true,'pending release still blocks preparation');
    releaseGate.resolve(); releaseGate=null; await pausing;
    assert.equal(classOwner,null); assert.equal(f.c.snapshot().playbackBusy,false); assert.equal(held.size,0);
    await f.c.prepare(); assert.equal(f.c.snapshot().readiness,'ready'); assert.equal(player.currentTime,.4); assert(player.src);
    await f.c.play(draft.id,attempt.id); assert.equal(acquisitions,2); assert.equal(PlaybackAudio.players.at(-1),player); assert.equal(f.c.snapshot().playbackBusy,true);
    player.end(); await new Promise(resolve=>setImmediate(resolve));
    assert.equal(f.c.snapshot().playbackBusy,false); assert.equal(classOwner,null); assert.equal(held.size,0);
    await f.c.prepare(); await f.c.beginReady(); f.time(2500); await f.c.finishCurrent();
    assert.equal(f.c.snapshot().captures.length,2); assert.deepEqual(await f.data.readAttemptAudio(f.sessionId,draft.id,attempt.id),original);
    PlaybackAudio.failNext=true; await f.c.play(draft.id,attempt.id); await new Promise(resolve=>setImmediate(resolve));
    assert.equal(f.c.snapshot().playback?.status,'failed'); assert.equal(f.c.snapshot().playbackBusy,false); assert.equal(classOwner,null); assert.equal(held.size,0);
    await f.c.prepare(); assert.equal(f.c.canBegin(),true);
  } finally {
    releaseGate?.resolve(); await f.c.interrupt(); f.c.destroy(); await f.c.idle(); globalThis.Audio=oldAudio;
    if(oldLocks)Object.defineProperty(navigator,'locks',oldLocks);else delete navigator.locks;
  }
});
