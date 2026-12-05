import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { openSharedMaterialStore } from '../backend/core/shared-material-store.mjs';
import * as compatibility from '../backend/m028-evidence-store.mjs';
import * as core from '../backend/core/evidence-store.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
async function oldFactory() {
  const bytes = readFileSync(new URL('../evidence/nuxt-interview-4c-20261017/selected-source-final.json', import.meta.url));
  assert.equal(digest(bytes), '42e599348315292c44b02b56ab600f8204bd141e1f73295e298e9b14f76a9710');
  const files = new Map(JSON.parse(bytes).files.map(row => [row.path, row])), urls = new Map();
  const url = path => {
    if (urls.has(path)) return urls.get(path);
    const row = files.get(path), bytes = Buffer.from(row.base64, 'base64'); assert.equal(digest(bytes), row.sha256);
    if (path === 'backend/m028-evidence-store.mjs') assert.equal(row.sha256, '515923adf0e89b0f024dc08f2ef80e230244f17e2755a3077235096a27869950');
    let source = bytes.toString('utf8');
    const imports = path === 'backend/m028-evidence-store.mjs' ? [
      ['../fusion/online-evidence.mjs', 'fusion/online-evidence.mjs'], ['../fusion/guidance-catalog.mjs', 'fusion/guidance-catalog.mjs'],
      ['./m028-evidence-api.mjs', 'backend/m028-evidence-api.mjs']] : [];
    for (const [relative, target] of imports) {
      assert.equal(source.split(`'${relative}'`).length, 2); source = source.replace(`'${relative}'`, JSON.stringify(url(target)));
    }
    const result = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64'); urls.set(path, result); return result;
  };
  return (await import(url('backend/m028-evidence-store.mjs'))).openEvidenceStore;
}
function persisted(directory) {
  const db = new DatabaseSync(join(directory, 'online-evidence.sqlite'), { readOnly: true });
  try {
    return { schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      rows: Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
        .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()])) };
  } finally { db.close(); }
}
const rejects = (fn, code, status) => assert.throws(fn, error => error.code === code && (status === undefined || error.status === status));
const model = { provider: 'deepseek', actualModel: 'fictional-offline-model', usage: { prompt_tokens: 1, completion_tokens: 1 } };
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail('fictional worker did not settle'); }
async function fixture(t, { factory = core.openEvidenceStore, classifier = null } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-4d-evidence-fictional-')), active = new Set(['admin', 'alice', 'bob']);
  const clock = { value: Date.parse('2026-10-17T01:00:00Z') }, members = {
    active(actor) { if (!active.has(actor)) throw Object.assign(Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' }); },
    list() { return [...active].map(id => ({ id })); },
  };
  const online = openOnlineClassroomStore({ directory, members, now: () => clock.value }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构4D校', className: '虚构4D班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构4D证据课', rosterId: roster.id, studentIds: roster.students.map(row => row.id),
    plannedStartAt: '2026-10-17T02:00:00Z', plannedEndAt: '2026-10-17T03:00:00Z', indicatorIds: ['U001'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-local' });
  const materialId = 'fictional-capture', bytes = Buffer.from('fictional 4D evidence original audio');
  command('alice', 'beginCapture', { classId: classroom.id, captureId: materialId, deviceId: 'fictional-phone', studentIds: classroom.students.map(row => row.id) });
  command('alice', 'finishCapture', { classId: classroom.id, captureId: materialId, deviceId: 'fictional-phone' });
  const materials = openSharedMaterialStore({ directory, onlineClassrooms: online, now: () => clock.value });
  materials.registerSource('alice', materialId, { classId: classroom.id, deviceId: 'fictional-phone', source: {
    localSessionId: 'fictional-local', draftId: 'fictional-draft', attemptId: 'fictional-attempt', finalizeId: 'fictional-finalize', sequence: 1,
    capturedAt: new Date(clock.value).toISOString(), durationMs: 3000, audio: { byteLength: bytes.length, sha256: digest(bytes), mimeType: 'audio/webm' } } });
  materials.putAudio('alice', materialId, bytes, 'audio/webm'); materials.putTranscript('alice', materialId, { text: '虚构甲🏀提醒同伴回追。', textSource: 'asr' });
  const stores = new Set(), open = (make = core.openEvidenceStore, target = directory, service = classifier) => {
    const store = make({ directory: target, onlineClassrooms: online, onlineMaterials: materials, classifier: service, now: () => clock.value }); stores.add(store); return store;
  }, close = store => { store.close(); stores.delete(store); }, store = open(factory);
  t.after(() => { for (const store of stores) store.close(); materials.close(); online.close(); });
  const source = () => { const row = materials.material('alice', materialId); return { materialId, version: row.version, text: row.effectiveText, sha256: digest(row.effectiveText) }; };
  const unit = (origin = 'human', original = source()) => ({ id: 'fictional-unit', subjectIds: classroom.students.map(row => row.id), indicatorIds: ['U001'],
    sourceType: 'observer_description', source_refs: [makeSourceRef(original, 0, [...original.text].length)], audio: null, status: origin === 'human' ? 'human_modified' : 'candidate' });
  const request = (extra = {}, target = store) => ({ operationId: randomUUID(), expectedSourceVersion: source().version,
    expectedRevision: target.read('alice', materialId).revision, ...extra });
  return { directory, clock, active, online, materials, classroom, command, materialId, bytes, store, open, close, source, unit, request };
}

test('evidence compatibility and actual TS core expose the same single worker factory', () => {
  assert.deepEqual(Object.keys(compatibility), ['openEvidenceStore']); assert.equal(compatibility.openEvidenceStore, core.openEvidenceStore);
});

test('all four frozen evidence tables retain batches, head, receipt and task bytes without altering original material', async t => {
  let f; const factory = await oldFactory(); f = await fixture(t, { factory, classifier: { available: true, async classify({ source }) { return { units: [f.unit('model', source)], model }; } } });
  f.store.schedule('alice', f.materialId); await f.store.idle(); f.store.revise('alice', f.materialId, f.request({ units: [f.unit()], reason: '虚构人工核对' }));
  f.close(f.store); const old = f.open(factory, f.directory, null), projection = old.read('alice', f.materialId); f.close(old);
  const before = persisted(f.directory), originalBytes = readFileSync(join(f.directory, 'online-evidence.sqlite'));
  assert.equal(Object.keys(before.rows).length, 4); for (const [table, rows] of Object.entries(before.rows)) assert.ok(rows.length, table);
  const target = mkdtempSync(join(tmpdir(), 'kdl-4d-evidence-copy-fictional-')); copyFileSync(join(f.directory, 'online-evidence.sqlite'), join(target, 'online-evidence.sqlite'));
  const current = f.open(core.openEvidenceStore, target, null);
  assert.deepEqual(current.read('alice', f.materialId), projection); assert.deepEqual(persisted(target), before);
  await current.idle(); f.close(current); assert.deepEqual(persisted(target), before);
  assert.deepEqual(readFileSync(join(f.directory, 'online-evidence.sqlite')), originalBytes);
  assert.deepEqual(f.materials.audio('bob', f.materialId).bytes, f.bytes); assert.equal(f.materials.material('bob', f.materialId).firstTranscript.text, '虚构甲🏀提醒同伴回追。');
});

test('old and TS evidence receipt replay returns the latest bundle and keeps exact source/version payloads', async t => {
  const f = await fixture(t, { factory: await oldFactory() }), current = f.open();
  const first = f.request({ units: [f.unit()], operationId: 'fictional-lost-evidence' }); current.revise('alice', f.materialId, first);
  const latest = f.store.revise('alice', f.materialId, f.request({ units: [], reason: '保留原文，撤下关联' }));
  const before = persisted(f.directory);
  assert.deepEqual(current.revise('alice', f.materialId, first), latest); assert.deepEqual(f.store.revise('alice', f.materialId, first), latest);
  rejects(() => current.revise('alice', f.materialId, { ...first, reason: 'changed' }), 'ONLINE_EVIDENCE_CONFLICT', 409);
  assert.deepEqual(persisted(f.directory), before);
});

test('evidence write lock and receipt failure roll back head, batch, job and signature before original-ID recovery', async t => {
  const f = await fixture(t, { factory: await oldFactory() }), current = f.open(), db = new DatabaseSync(join(f.directory, 'online-evidence.sqlite'));
  const request = f.request({ units: [f.unit()], operationId: 'fictional-transaction-tail' });
  try {
    const before = persisted(f.directory); db.exec('BEGIN IMMEDIATE');
    try { rejects(() => current.revise('alice', f.materialId, request), 'ONLINE_EVIDENCE_BUSY', 429); } finally { db.exec('ROLLBACK'); }
    assert.deepEqual(persisted(f.directory), before);
    db.exec("CREATE TRIGGER fictional_reject_evidence_receipt BEFORE INSERT ON evidence_receipts BEGIN SELECT RAISE(ABORT,'fictional_receipt_failure'); END;");
    const withTrigger = persisted(f.directory); assert.throws(() => current.revise('alice', f.materialId, request), /fictional_receipt_failure/);
    assert.deepEqual(persisted(f.directory), withTrigger); db.exec('DROP TRIGGER fictional_reject_evidence_receipt');
  } finally { db.close(); }
  const accepted = current.revise('alice', f.materialId, request); assert.equal(accepted.revision, 1); assert.equal(accepted.history.length, 1);
  assert.deepEqual(f.store.revise('alice', f.materialId, request), accepted);
});

test('damaged historical evidence JSON retains the original explicit parse failure and is not silently rewritten', async t => {
  const f = await fixture(t, { factory: await oldFactory() }); f.store.revise('alice', f.materialId, f.request({ units: [f.unit()] }));
  const current = f.open(), db = new DatabaseSync(join(f.directory, 'online-evidence.sqlite'));
  try { db.prepare('UPDATE evidence_batches SET payload=?').run('{fictional-invalid-json'); } finally { db.close(); }
  const before = persisted(f.directory);
  for (const store of [f.store, current]) assert.throws(() => store.read('alice', f.materialId), SyntaxError);
  assert.deepEqual(persisted(f.directory), before);
});

test('evidence receipt replay rechecks demoted administrators and revoked original authors', async t => {
  const f = await fixture(t, { factory: await oldFactory() }), current = f.open();
  f.command('admin', 'joinClass', { classId: f.classroom.id }); const request = f.request({ units: [f.unit()], operationId: 'fictional-admin-receipt' });
  current.revise('admin', f.materialId, request); f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' }); f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  const before = persisted(f.directory);
  for (const store of [f.store, current]) rejects(() => store.revise('admin', f.materialId, request), 'ONLINE_EVIDENCE_FORBIDDEN', 403);
  f.active.delete('alice'); for (const store of [f.store, current]) rejects(() => store.revise('alice', f.materialId, request), 'UNAUTHORIZED');
  assert.deepEqual(persisted(f.directory), before);
});

test('facade and core evidence connections neither recover nor close the other live paid worker', async t => {
  let calls = 0, release; const f = await fixture(t, { factory: compatibility.openEvidenceStore, classifier: { available: true,
    async classify() { calls++; await new Promise(resolve => { release = resolve; }); return { units: [], model }; } } });
  f.store.schedule('alice', f.materialId); await until(() => calls === 1); const second = f.open();
  assert.equal(second.read('alice', f.materialId).jobs[0].status, 'running'); second.schedule('alice', f.materialId); await second.idle(); f.close(second);
  assert.equal(f.store.read('alice', f.materialId).jobs[0].status, 'running');
  release(); await f.store.idle(); assert.equal(calls, 1); assert.equal(f.store.read('alice', f.materialId).status, 'complete');
});

test('unknown evidence jobs survive close/reopen and reject retries while late provider results stay unpublished', async t => {
  let calls = 0, release; const f = await fixture(t, { classifier: { available: true,
    async classify() { calls++; await new Promise(resolve => { release = resolve; }); return { units: [], model }; } } });
  f.store.schedule('alice', f.materialId); await until(() => calls === 1); f.close(f.store); const restored = f.open(); release(); await tick();
  assert.equal(restored.read('alice', f.materialId).status, 'unknown'); assert.equal(restored.read('alice', f.materialId).jobs[0].status, 'outcome_unknown');
  rejects(() => restored.classify('alice', f.materialId, f.request({ retry: true }, restored)), 'ONLINE_EVIDENCE_OUTCOME_UNKNOWN', 409);
  assert.equal(restored.schedule('alice', f.materialId), false); await restored.idle(); assert.equal(calls, 1); assert.equal(restored.read('alice', f.materialId).history.length, 0);
});

test('late evidence model results append immutable history without selecting over a newer human batch', async t => {
  let release; const f = await fixture(t, { classifier: { available: true,
    async classify({ source }) { await new Promise(resolve => { release = resolve; }); return { units: [f.unit('model', source)], model }; } } });
  f.store.schedule('alice', f.materialId); await until(() => release);
  const manual = f.store.revise('alice', f.materialId, f.request({ units: [], reason: '人工核对无当前关联' }));
  release(); await f.store.idle(); const result = f.store.read('alice', f.materialId);
  assert.equal(result.current.id, manual.current.id); assert.equal(result.history.length, 2); assert.equal(result.history[1].origin, 'model');
  assert.equal(result.history[1].stale, true); assert.equal(result.jobs[0].status, 'superseded');
});

test('evidence opens resume only durable queued work, and classification receipt still rechecks service availability', async t => {
  let enabled = true, calls = 0; const factory = await oldFactory();
  const classifier = { available: () => enabled, async classify() { calls++; return { units: [], model }; } };
  const f = await fixture(t, { factory, classifier });
  const request = f.request({ operationId: 'fictional-queued-operation' }); f.store.classify('alice', f.materialId, request); enabled = false; await f.store.idle();
  assert.equal(calls, 0); assert.equal(persisted(f.directory).rows.evidence_jobs[0].status, 'queued'); f.close(f.store);
  enabled = true; const restored = f.open(); await restored.idle(); assert.equal(calls, 1); assert.equal(restored.read('alice', f.materialId).status, 'complete');
  enabled = false;
  rejects(() => restored.classify('alice', f.materialId, request), 'ONLINE_EVIDENCE_UNAVAILABLE', 503);
  const old = f.open(factory); rejects(() => old.classify('alice', f.materialId, request), 'ONLINE_EVIDENCE_UNAVAILABLE', 503);
  restored.read('alice', f.materialId); old.read('alice', f.materialId); assert.equal(calls, 1);
});
