import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Execute the actual TS registry with real Vue refs. Only its inert teleport
// target is stubbed; these tests do not simulate a browser or microphone.
const source = await readFile(new URL('../frontend-pilot/src/services/capture-surfaces.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
const exports = {};
new Function('require', 'exports', compiled.outputText)(createRequire(import.meta.url), exports);

function fixture(t) {
  const documentBefore = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: tag => ({ tagName: tag.toUpperCase(), dataset: {}, className: '' }) } });
  t.after(() => { if (documentBefore) Object.defineProperty(globalThis, 'document', documentBefore); else delete globalThis.document; });
  const listeners = new Set(); let stopped = 0, changes = 0;
  const controller = {
    snapshot: () => ({ records: [] }),
    subscribe(callback) { listeners.add(callback); callback(this.snapshot()); return () => listeners.delete(callback); },
    capture: { async interrupt() { stopped++; } },
  };
  const registry = exports.createCaptureSurfaces();
  t.after(() => registry.destroy());
  const create = () => registry.create({ controller, analysisController: controller, host: {}, onRecordDetail() {}, onStateChanged() { changes++; } });
  return { registry, create, listeners, emit: value => { for (const callback of listeners) callback(value); }, stopped: () => stopped, changes: () => changes };
}
function recordingApi({ fail = false } = {}) {
  let interrupted = 0, prepared = 0;
  const locks = [];
  return { locks, interrupted: () => interrupted, prepared: () => prepared,
    api: { getState: () => ({ phase: 'recording' }), async interrupt() { interrupted++; if (fail) throw Error('FIXTURE_STOP_FAILED'); },
      setLocked(value, options = {}) { locks.push({ value, preparationLocked: options.preparationLocked ?? value }); }, setPrepared() { prepared++; } },
  };
}

test('manager close stops every bound capture and releases all controller subscriptions', async t => {
  const f = fixture(t), first = f.create(), second = f.create(), a = recordingApi(), b = recordingApi({ fail: true });
  const [entryA, entryB] = f.registry.entries.value; entryA.bind(a.api); entryB.bind(b.api);
  assert.equal(f.listeners.size, 2); assert.equal(first.recorder.getState().phase, 'recording');
  f.registry.destroy(); await Promise.resolve();
  assert.equal(a.interrupted(), 1); assert.equal(b.interrupted(), 1);
  assert.equal(f.listeners.size, 0); assert.deepEqual(f.registry.entries.value, []);
  f.registry.destroy(); first.destroy(); second.destroy();
  assert.equal(a.interrupted(), 1); assert.equal(b.interrupted(), 1);
  assert.throws(() => f.create(), /CAPTURE_SURFACES_CLOSED/);
});

test('a late mounted portal is interrupted and cannot reactivate its destroyed owner', async t => {
  const f = fixture(t), handle = f.create(), entry = f.registry.entries.value[0], late = recordingApi();
  handle.recorder.setLocked(true, { preparationLocked: false }); handle.recorder.setPrepared();
  handle.destroy(); entry.bind(late.api); entry.changed(); await Promise.resolve();
  assert.equal(late.interrupted(), 1); assert.deepEqual(late.locks, []); assert.equal(late.prepared(), 0);
  assert.equal(handle.recorder.getState().phase, 'unprepared'); assert.equal(f.listeners.size, 0); assert.equal(f.changes(), 0);
});

test('locks and an adopted microphone survive mounting, while records update through the live Vue ref', t => {
  const f = fixture(t), handle = f.create(), entry = f.registry.entries.value[0], view = recordingApi();
  handle.recorder.setLocked(true, { preparationLocked: false }); handle.recorder.setPrepared(); entry.bind(view.api);
  assert.deepEqual(view.locks, [{ value: true, preparationLocked: false }]); assert.equal(view.prepared(), 1);
  const records = [{ id: 'fictional-source', rawText: '虚构首文' }]; f.emit({ records }); assert.strictEqual(entry.records.value, records);
  entry.changed(); assert.equal(f.changes(), 1);
  handle.recorder.setLocked(false); assert.deepEqual(view.locks.at(-1), { value: false, preparationLocked: false });
  entry.bind(null); assert.equal(handle.recorder.getState().phase, 'unprepared');
  handle.destroy(); const other = f.create(); assert.equal(f.registry.entries.value.length, 1); other.destroy();
});

test('before a portal mounts, explicit suspension still reaches the actual capture controller', async t => {
  const f = fixture(t), handle = f.create(); await handle.recorder.interrupt();
  assert.equal(f.stopped(), 1); handle.destroy(); assert.equal(f.listeners.size, 0);
});
