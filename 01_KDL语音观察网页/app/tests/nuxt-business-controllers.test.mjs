import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRecordRevisionController } from '../frontend-pilot/src/services/record-revision-controller.ts';
import { createLocalTranscriptionController } from '../frontend-pilot/src/services/local-transcription-controller.ts';
import { createM021RealController } from '../frontend-pilot/src/services/observation-controller.ts';
import { createFusionLiveController } from '../frontend-pilot/src/services/classroom-controller.ts';
import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';
import { createCaptureController } from '../frontend-pilot/src/services/capture-controller.ts';
import { memoryStore } from './helpers/m017-memory.mjs';

// The old controller oracle is immutable, byte-preserved before this batch.
// Current old-source files are not substituted for the before archive.
const archive = JSON.parse(await readFile(new URL('../evidence/nuxt-commands-3b-20261016/source-before.json', import.meta.url), 'utf8'));
const app = new URL('../', import.meta.url), expected = {
  'frontend/record-revision-controller.js': '9d8af48d9a1ce4de87836de1a47f84c5d27e66f237211846cba5449c67cf10eb',
  'frontend/local-transcription-controller.js': '1d7a4ea7ca53445893e8cdedaa7ee49205520ff1e52d0ca17c9b5c00afa7fea3',
  'frontend/m021-real-controller.js': '46c50c6b29064df3d7ad12c8a2d427c4a11e8e4b47d58bd9fe739bdd6b39827e',
  'frontend/fusion-live-controller.js': 'a11c5f4295c0d19b52e7fa654e55709d2dff56a2877e488731c8c64e5422c613',
};
const oldUrls = new Map();
function frozenModule(path) {
  if (oldUrls.has(path)) return oldUrls.get(path);
  const row = archive.files.find(item => item.path === path); assert.ok(row, 'missing frozen controller ' + path);
  const bytes = Buffer.from(row.base64, 'base64'); assert.equal(createHash('sha256').update(bytes).digest('hex'), expected[path]); assert.equal(row.sha256, expected[path]);
  const location = new URL(path, app);
  const source = bytes.toString('utf8').replace(/from (['"])(\.[^'"]+)\1/g, (_all, _quote, relative) => {
    const target = new URL(relative, location), local = decodeURIComponent(target.href.slice(app.href.length));
    return 'from ' + JSON.stringify(expected[local] ? frozenModule(local) : target.href);
  });
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'); oldUrls.set(path, url); return url;
}
const oldRevisions = (await import(frozenModule('frontend/record-revision-controller.js'))).createRecordRevisionController;
const oldClassroom = (await import(frozenModule('frontend/fusion-live-controller.js'))).createFusionLiveController;

// Reuse established behavior cases with every active business layer changed to
// the new implementation. These tests actually execute TS, including drain.
for (const name of ['m015-record-revision.test.mjs', 'm021-integration.test.mjs', 'm028-transcription-drain.test.mjs']) {
  const location = new URL(name, import.meta.url); let source = await readFile(location, 'utf8');
  const substitutions = [
    ["../frontend/record-revision-controller.js", "../frontend-pilot/src/services/record-revision-controller.ts"],
    ["../frontend/m021-real-controller.js", "../frontend-pilot/src/services/observation-controller.ts"],
    ["../frontend/local-capture-controller.js", "../frontend-pilot/src/services/capture-controller.ts"],
    ["../transcription/coordinator.mjs", "../frontend-pilot/src/services/transcription-coordinator.ts"],
    ["../data/observation-service.mjs", "../frontend-pilot/src/services/observation-service.ts"],
  ];
  for (const [before, after] of substitutions) source = source.replaceAll(before, after);
  source = source.replace('{ createLocalCaptureController }', '{ createCaptureController as createLocalCaptureController }');
  source = source.replace("import test from 'node:test';", "import {test as registerTest} from 'node:test'; const test=(name,fn)=>registerTest('TS business / '+name,fn);");
  source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, _quote, relative) => 'from ' + JSON.stringify(new URL(relative, location).href));
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
async function until(predicate) { for (let i = 0; i < 200; i++) { if (await predicate()) return; await nextTurn(); } throw Error('fictional state did not settle'); }
function tasksFor(sessionId) { let row = { sessionId, revision: 0, tasks: [] }; return { read: async () => structuredClone(row), async write(value, revision) { if (row.revision !== revision) return false; row = structuredClone(value); return true; } }; }
function locks() {
  const held = new Set();
  return { async request(name, options, callback) { if (held.has(name) && options?.ifAvailable) return callback(null); held.add(name); try { return await callback({ name }); } finally { held.delete(name); } } };
}
async function withLocks(action) { const old = Object.getOwnPropertyDescriptor(navigator, 'locks'); Object.defineProperty(navigator, 'locks', { configurable: true, value: locks() }); try { return await action(); } finally { if (old) Object.defineProperty(navigator, 'locks', old); else delete navigator.locks; } }
async function fixture() {
  const sessionId = crypto.randomUUID(), store = memoryStore(), data = createObservationService(store, { schemaVersion: '1.4' });
  await data.create(sessionId, { observer: '虚构观察员', observationTarget: '虚构蓝3' }, crypto.randomUUID());
  const run = (type, extra = {}) => data.execute(sessionId, { type, operationId: crypto.randomUUID(), ...extra }); await run('start');
  return { sessionId, store, data, run, tasks: tasksFor(sessionId) };
}
function disabledClient() { return { connect: async () => ({ ready: false }), reserve: async () => { throw Error('no provider'); }, upload: async () => { throw Error('no provider'); }, query: async () => { throw Error('no provider'); }, recover: async () => { throw Error('no provider'); }, cancel: async () => {} }; }
const metadata = { durationMs: 1200, endReason: 'released', audioIntegrity: 'complete', mimeType: 'audio/webm', fileExtension: 'webm' };
async function pending(f) { const ref = (await f.run('beginCapture')).result; await f.run('stageCapturedAudio', { ...ref, bytes: new Uint8Array([1, 2, 3, 4]), metadata }); await f.run('verifyAudio', ref); return ref; }
const exportsStub = () => ({ snapshot: () => ({}), recover: async () => {}, action: async () => true, prepareCleanup: () => false, destroy() {} });

test('independent TS revision controller matches frozen result-unknown, conflict and same-command retry semantics', async () => {
  async function journey(factory) {
    const calls = []; let count = 0, receipt = null;
    const controller = factory({ data: { execute: async (_id, command) => { calls.push(structuredClone(command)); if (!count++) throw Error('fictional lost write'); }, readOperation: async () => receipt }, sessionId: 'fictional', makeId: () => 'same-original-operation', refresh: async () => {} });
    const views = [await controller.edit({ recordId: 'r', expectedRevisionCount: 2, text: '原文😀' }), controller.snapshot()];
    views.push(await controller.queryOriginal('r'), controller.snapshot(), await controller.retryOriginal('r'), controller.snapshot());
    assert.deepEqual(calls[1], calls[0]); controller.destroy(); return views;
  }
  assert.deepEqual(await journey(createRecordRevisionController), await journey(oldRevisions));
});

test('selectedAttemptId-only pending capture survives TS recovery without inserting historical fields or submitting ASR', () => withLocks(async () => {
  const f = await fixture(), ref = await pending(f), before = await f.data.read(f.sessionId);
  assert.equal(Object.hasOwn(before.session.pendingCaptures[0], 'currentAttemptId'), false);
  const controller = createLocalTranscriptionController({ ...f, client: disabledClient() });
  try { await controller.recover(); await controller.idle(); assert.equal(controller.snapshot().captures[0].id, ref.draftId); assert.equal(controller.snapshot().captures[0].transcription.state, 'disabled');
    const after = await f.data.read(f.sessionId); assert.deepEqual(after, before); assert.equal((await f.tasks.read(f.sessionId)).tasks.length, 0); }
  finally { await controller.drain(); controller.destroy(); }
}));

test('TS capture renderer retains missing historical attempt fields and the source index bytes unchanged', () => withLocks(async () => {
  const f = await fixture(), ref = await pending(f); await f.run('asrResult', { ...ref, text: '虚构原文😀', expectedAsrGeneration: 0 });
  const saved = f.store.testEnvelopes.get(f.sessionId), original = saved.localCaptureIndex[0];
  // Simulate the original schema-compatible formal-history fallback: no v1
  // capture index, so the service returns its known partial attempt history.
  delete saved.localCaptureIndex; const before = structuredClone(saved), read = await f.data.readCaptures(f.sessionId), attempt = read.captures[0].attempts[0];
  assert.equal(Object.hasOwn(attempt, 'startedAt'), false); assert.equal(Object.hasOwn(attempt, 'phase'), false);
  const controller = createLocalTranscriptionController({ ...f, client: disabledClient() });
  try { await controller.recover(); await controller.idle(); const view = controller.snapshot(), shown = view.captures[0].attempts[0];
    assert.equal(view.records[0].rawText, '虚构原文😀'); assert.equal(shown.id, original.attempts[0].attemptId); assert.ok(Number.isNaN(shown.startedAt)); assert.equal(shown.reason, attempt.endReason);
    assert.deepEqual(f.store.envelopeFor(f.sessionId), before); assert.deepEqual((await f.data.readCaptures(f.sessionId)).captures, read.captures); }
  finally { await controller.drain(); controller.destroy(); }
}));

function derived(binding = null) { return { readBinding: async () => binding, putBinding: async () => true, setEnabled: async () => binding, acknowledged: async () => new Set(), acknowledge: async () => {}, close() {} }; }
test('unbound TS classroom keeps ended records visible, blocks new capture, and matches frozen projections', () => withLocks(async () => {
  const f = await fixture(), ref = await pending(f); await f.run('asrResult', { ...ref, text: '虚构原文😀', expectedAsrGeneration: 0 }); await f.run('end');
  const options = { classroom: { id: f.sessionId, title: '虚构本地课堂', observer: '虚构观察员', selected: ['蓝3'] }, runtime: f, exportServices: {}, derived: derived(), api: {}, client: disabledClient(), endSession: async () => true, createExportController: exportsStub };
  const modern = await createFusionLiveController(options); let old;
  try { const actual = modern.snapshot(); assert.equal(actual.ended, true); assert.equal(actual.records.length, 1); assert.equal(modern.observation.snapshot().ended, false); assert.equal(modern.observation.snapshot().recordingBlocked, true);
    modern.destroy(); await nextTurn(); old = await oldClassroom(options); assert.deepEqual(actual, old.snapshot()); }
  finally { modern.destroy(); old?.destroy(); }
}));

test('TS classroom generation guard discards old source results arriving after a local revision', () => withLocks(async () => {
  const f = await fixture(), ref = await pending(f); await f.run('asrResult', { ...ref, text: '虚构原文😀', expectedAsrGeneration: 0 });
  const sourceRecord = (await f.data.read(f.sessionId)).records[0], binding = { enabled: true, classId: 'fictional-class', localSessionId: f.sessionId, contextVersion: 'v1', ruleHash: 'a'.repeat(64), dataClass: 'fictional' };
  const gate = deferred(); let reading = false, wait = false, listener, sourceVersion = 0;
  const result = () => ({ record_id: sourceRecord.recordId, event_id: 'old-event', source_revision: 1, judgments: [], history_complete: true, analysis_state: 'awaiting_model_route', source: { capture_order: 1, captured_at: '2026-10-16T00:00:00Z', effective_text: '虚构原文😀' } });
  const api = { config: async () => ({ ruleHash: binding.ruleHash, supportedIndicators: ['U031'], modelRoute: 'disabled' }), classDetails: async () => ({ role: 'teacher', localSessionId: f.sessionId }),
    changes: async () => ({ changes: [{ record_id: sourceRecord.recordId }], next_cursor: 1, has_more: false }),
    record: async () => { if (wait) { reading = true; await gate.promise; } return result(); }, postRecordEvents: async () => {}, split: async () => { throw Error('no automatic preparation'); } };
  const controller = await createFusionLiveController({ classroom: { id: f.sessionId, title: '虚构课', observer: '虚构观察员', selected: ['蓝3'] }, runtime: f, exportServices: {}, derived: derived(binding), api, endSession: async () => true,
    createExportController: exportsStub, createSync: () => ({ flush: async () => {}, currentSource: async () => [{ record_id: sourceRecord.recordId, event_id: sourceVersion ? 'new-event' : 'old-event' }] }) });
  try { controller.observation.subscribe(value => { listener = value; }); assert.equal(controller.snapshot().records[0].eventId, 'old-event');
    wait = true; const refresh = controller.refresh(); await until(() => reading);
    sourceVersion = 1; assert.equal(await controller.edit(sourceRecord.recordId, '虚构修订😀', 0), true); assert.equal(listener.records[0].version, 1);
    gate.resolve(); await refresh; assert.equal(controller.snapshot().records[0].eventId, undefined); assert.equal(controller.snapshot().records[0].editedText, '虚构修订😀'); }
  finally { gate.resolve(); controller.destroy(); }
}));

test('four TS business controllers contain no imports of old business implementations', async () => {
  for (const name of ['record-revision-controller', 'local-transcription-controller', 'observation-controller', 'classroom-controller']) {
    const source = await readFile(new URL('../frontend-pilot/src/services/' + name + '.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from\s+['"][^'"]*frontend\/(?:record-revision-controller|local-transcription-controller|m021-real-controller|fusion-live-controller)\.js['"]/);
  }
});

for (const condition of ['binding-read-failed', 'scope-invalidated']) test(`TS classroom construction ${condition} releases its acquired owner before retry`, () => withLocks(async () => {
  const f = await fixture();
  const options = { classroom: { id: f.sessionId, title: '虚构课', observer: '虚构观察员', selected: ['蓝3'] }, runtime: f, exportServices: {}, api: {}, endSession: async () => true, createExportController: exportsStub };
  await assert.rejects(createFusionLiveController({ ...options, derived: { ...derived(), readBinding: async () => { if (condition === 'binding-read-failed') throw Error('fictional binding unavailable'); return null; } }, isCurrent: () => condition !== 'scope-invalidated' }), condition === 'binding-read-failed' ? /fictional binding unavailable/ : { code: 'FUSION_SCOPE_CHANGED' });
  await nextTurn();
  const recovered = await createFusionLiveController({ ...options, derived: derived() });
  try { assert.equal(recovered.observation.snapshot().captureOwned, true); assert.equal(recovered.observation.snapshot().busy, false); }
  finally { recovered.destroy(); }
}));
