import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import * as compatibility from '../backend/m028-shared-store.mjs';
import * as core from '../backend/core/shared-material-store.mjs';

const baselineSha256 = '26c3e954f47ac2c7aaad032e66da3d577fdb0f4f36506516649284779d873c5e';
const digest = value => createHash('sha256').update(value).digest('hex');
async function baselineFactory() {
  // These retained bytes are identical to the shared store in the final 4A
  // dependency manifest. The archive remains read only, without a second core.
  const archive = JSON.parse(readFileSync(new URL('../evidence/nuxt-shells-3c-20261017/source-before.json', import.meta.url), 'utf8'));
  const entry = archive.files.find(item => item.path === 'backend/m028-shared-store.mjs');
  assert.ok(entry);
  const bytes = Buffer.from(entry.base64, 'base64');
  assert.equal(entry.sha256, baselineSha256); assert.equal(digest(bytes), baselineSha256);
  const final4A = JSON.parse(readFileSync(new URL('../evidence/nuxt-classroom-4a-20261017/regression-final.json', import.meta.url), 'utf8'));
  assert.equal(final4A.before.dependencyFiles['backend/m028-shared-store.mjs'], baselineSha256);
  assert.equal(final4A.after.dependencyFiles['backend/m028-shared-store.mjs'], baselineSha256);
  let source = bytes.toString('utf8');
  for (const path of ['./asr/contract.mjs', './m028-shared-api.mjs']) {
    assert.equal(source.split(`'${path}'`).length, 2);
    source = source.replace(`'${path}'`, JSON.stringify(new URL('../backend/' + path.slice(2), import.meta.url).href));
  }
  return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).openSharedMaterialStore;
}

function stored(directory) {
  const db = new DatabaseSync(join(directory, 'shared-materials.sqlite'), { readOnly: true });
  try {
    return {
      schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      materials: db.prepare('SELECT * FROM shared_materials ORDER BY capture_id').all(),
      receipts: db.prepare('SELECT * FROM shared_revision_receipts ORDER BY capture_id,actor,operation_id').all(),
    };
  } finally { db.close(); }
}

async function fixture(t, { registered = true, audio = true, transcript = true, revision = true } = {}) {
  const originalFactory = await baselineFactory(), directory = mkdtempSync(join(tmpdir(), 'kdl-4b-shared-fictional-'));
  const clock = { value: Date.parse('2026-10-17T01:00:00Z') }, active = new Set(['admin', 'alice', 'bob', 'outsider']);
  const members = {
    active(actor) { if (!active.has(actor)) throw Object.assign(Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' }); },
    list() { return [...active].map(id => ({ id })); },
  };
  const online = openOnlineClassroomStore({ directory, members, now: () => clock.value }), live = new Set();
  const open = (factory, path = directory) => {
    const store = factory({ directory: path, onlineClassrooms: online, now: () => clock.value }); live.add(store); return store;
  };
  const close = store => { store.close(); live.delete(store); };
  t.after(() => { for (const store of live) store.close(); online.close(); });
  const command = (actor, name, payload) => online.execute(actor, { operationId: randomUUID(),
    expectedRevision: online.workspace(actor).revision, command: name, payload }).result;
  online.initializeAdmin('admin');
  const roster = command('admin', 'saveRoster', { schoolName: '虚构4B学校', className: '虚构4B班', students: [{ name: '虚构学生甲', number: '01' }] });
  const classroom = command('admin', 'createClass', { title: '虚构4B资料课堂', rosterId: roster.id,
    studentIds: roster.students.map(row => row.id), plannedStartAt: '2026-10-17T02:00:00Z',
    plannedEndAt: '2026-10-17T02:40:00Z', indicatorIds: ['U001', 'U035'], visibility: 'public' });
  for (const actor of ['alice', 'bob']) command(actor, 'joinClass', { classId: classroom.id });
  const studentIds = classroom.students.map(row => row.id);
  command('alice', 'claimStudents', { classId: classroom.id, studentIds });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-original-session' });
  command('alice', 'reportPresence', { classId: classroom.id, deviceId: 'fictional-original-device', stage: 'P3' });
  const captureId = 'fictional-original-capture', bytes = Buffer.from('fictional-original-audio-that-must-not-change');
  const capture = id => {
    command('alice', 'beginCapture', { classId: classroom.id, captureId: id, deviceId: 'fictional-original-device', studentIds });
    command('alice', 'finishCapture', { classId: classroom.id, captureId: id, deviceId: 'fictional-original-device' });
  };
  capture(captureId);
  const input = { classId: classroom.id, deviceId: 'fictional-original-device', source: {
    localSessionId: 'fictional-original-session', draftId: 'fictional-original-draft', attemptId: 'fictional-original-attempt',
    finalizeId: 'fictional-original-finalize', sequence: 1, capturedAt: new Date(clock.value).toISOString(), durationMs: 1550,
    audio: { sha256: digest(bytes), byteLength: bytes.length, mimeType: 'audio/webm;codecs=opus' },
  } };
  const first = { text: '虚构学生甲把球传给同伴。', textSource: 'asr', recordId: 'fictional-original-record' };
  const priorRevision = { operationId: 'fictional-original-revision', expectedVersion: 2,
    text: '虚构学生甲向同伴传球。', reason: '虚构表达修订' };
  const original = open(originalFactory);
  if (registered) {
    original.registerSource('alice', captureId, input);
    if (audio) original.putAudio('alice', captureId, bytes, input.source.audio.mimeType);
    if (transcript) original.putTranscript('alice', captureId, first);
    if (transcript && revision) original.revise('alice', captureId, priorRevision);
  }
  return { directory, clock, active, online, original, originalFactory, open, close, command,
    capture, captureId, bytes, input, first, priorRevision, classroom, studentIds };
}
const rejects = (action, code, status) => assert.throws(action, error => error.code === code && (status === undefined || error.status === status));

test('the old shared-store entry exposes exactly the generated TypeScript factory', () => {
  assert.deepEqual(Object.keys(compatibility), ['openSharedMaterialStore']);
  assert.equal(compatibility.openSharedMaterialStore, core.openSharedMaterialStore);
});

test('the final 4A SQLite BLOB, first transcript, revision history and receipts open without rewriting', async t => {
  const f = await fixture(t), beforeProjection = { list: f.original.list('bob', f.classroom.id),
    material: f.original.material('bob', f.captureId), audio: f.original.audio('bob', f.captureId) };
  f.close(f.original);
  const before = stored(f.directory), originalBytes = readFileSync(join(f.directory, 'shared-materials.sqlite'));
  const target = mkdtempSync(join(tmpdir(), 'kdl-4b-shared-copy-fictional-'));
  copyFileSync(join(f.directory, 'shared-materials.sqlite'), join(target, 'shared-materials.sqlite'));
  const modern = f.open(core.openSharedMaterialStore, target);
  assert.deepEqual({ list: modern.list('bob', f.classroom.id), material: modern.material('bob', f.captureId),
    audio: modern.audio('bob', f.captureId) }, beforeProjection);
  assert.deepEqual(modern.revise('alice', f.captureId, f.priorRevision), beforeProjection.material);
  assert.deepEqual(stored(target), before);
  f.close(modern); assert.deepEqual(stored(target), before);
  assert.deepEqual(readFileSync(join(f.directory, 'shared-materials.sqlite')), originalBytes);
});

test('old and TS connections recover accepted source, audio, first text and revision by their original identities', async t => {
  const f = await fixture(t), modern = f.open(core.openSharedMaterialStore), before = stored(f.directory);
  assert.deepEqual(modern.registerSource('alice', f.captureId, f.input), f.original.material('alice', f.captureId));
  assert.deepEqual(modern.putAudio('alice', f.captureId, f.bytes, f.input.source.audio.mimeType), f.original.material('alice', f.captureId));
  assert.deepEqual(modern.putTranscript('alice', f.captureId, f.first), f.original.material('alice', f.captureId));
  assert.deepEqual(stored(f.directory), before);
  const next = { operationId: 'fictional-response-lost-revision', expectedVersion: 3, text: '虚构学生甲把球传给前方同伴。' };
  const accepted = modern.revise('alice', f.captureId, next);
  assert.deepEqual(f.original.revise('alice', f.captureId, next), accepted);
  assert.deepEqual(f.original.revise('alice', f.captureId, f.priorRevision), accepted, 'An old receipt returns the latest material.');
  rejects(() => modern.revise('alice', f.captureId, { ...next, expectedVersion: 4 }), 'ONLINE_MATERIAL_CONFLICT');
  rejects(() => modern.putTranscript('alice', f.captureId, { ...f.first, text: '不能替换首次文字。' }), 'ONLINE_MATERIAL_CONFLICT');
  f.capture('fictional-duplicate-attempt-capture');
  rejects(() => modern.registerSource('alice', 'fictional-duplicate-attempt-capture', f.input), 'ONLINE_MATERIAL_CONFLICT');
  const after = stored(f.directory);
  assert.equal(after.materials.length, 1);
  assert.equal(after.receipts.filter(row => row.operation_id === next.operationId).length, 1);
  assert.deepEqual(modern.material('bob', f.captureId).firstTranscript, f.first);
  assert.deepEqual(modern.audio('bob', f.captureId).bytes, f.bytes);
});

test('original inactive lease can upload after handoff and full closure, including first text before audio', async t => {
  const f = await fixture(t, { registered: false }), modern = f.open(core.openSharedMaterialStore);
  const handoff = f.command('alice', 'sendHandoff', { classId: f.classroom.id, studentIds: f.studentIds, toMemberId: 'bob' });
  f.command('bob', 'respondHandoff', { classId: f.classroom.id, handoffId: handoff.id, action: 'accept' });
  f.command('admin', 'closeClass', { classId: f.classroom.id, confirmation: 'END_CLASS' });
  f.command('alice', 'observationAction', { classId: f.classroom.id, action: 'complete' });
  assert.equal(f.online.classDetails('alice', f.classroom.id).classroom.status, 'closed');
  const registered = modern.registerSource('alice', f.captureId, f.input);
  assert.equal(registered.stageAtCapture, 'P3'); assert.deepEqual(registered.studentIds, f.studentIds);
  assert.equal(registered.authorId, 'alice');
  const textOnly = modern.putTranscript('alice', f.captureId, f.first);
  assert.equal(textOnly.audioReady, false); assert.equal(textOnly.version, 2);
  assert.equal(f.original.material('bob', f.captureId).effectiveText, f.first.text);
  modern.putAudio('alice', f.captureId, f.bytes, f.input.source.audio.mimeType);
  assert.deepEqual(f.original.audio('bob', f.captureId).bytes, f.bytes);
  rejects(() => modern.material('admin', f.captureId), 'ONLINE_NOT_FOUND');
});

test('corrupt original audio remains a 503 and re-upload cannot silently replace it', async t => {
  const f = await fixture(t), modern = f.open(core.openSharedMaterialStore);
  const db = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  try { db.prepare('UPDATE shared_materials SET audio=? WHERE capture_id=?').run(Buffer.from('fictional-corruption'), f.captureId); }
  finally { db.close(); }
  const before = stored(f.directory);
  rejects(() => modern.audio('bob', f.captureId), 'ONLINE_MATERIAL_CORRUPT', 503);
  rejects(() => f.original.audio('bob', f.captureId), 'ONLINE_MATERIAL_CORRUPT', 503);
  rejects(() => modern.putAudio('alice', f.captureId, f.bytes, f.input.source.audio.mimeType), 'ONLINE_MATERIAL_CORRUPT', 503);
  assert.deepEqual(stored(f.directory), before);
});

test('audio readback failure rolls back both the BLOB and ready metadata before original bytes can retry', async t => {
  const f = await fixture(t, { audio: false, transcript: false, revision: false }), modern = f.open(core.openSharedMaterialStore);
  const db = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  try {
    db.exec("CREATE TRIGGER fictional_damage_audio AFTER UPDATE OF audio ON shared_materials BEGIN UPDATE shared_materials SET audio=X'00' WHERE capture_id=NEW.capture_id; END;");
    const before = stored(f.directory);
    rejects(() => modern.putAudio('alice', f.captureId, f.bytes, f.input.source.audio.mimeType), 'ONLINE_MATERIAL_CORRUPT', 503);
    assert.deepEqual(stored(f.directory), before);
    assert.equal(f.original.material('bob', f.captureId).audioReady, false);
    db.exec('DROP TRIGGER fictional_damage_audio');
  } finally { db.close(); }
  modern.putAudio('alice', f.captureId, f.bytes, f.input.source.audio.mimeType);
  assert.deepEqual(f.original.audio('bob', f.captureId).bytes, f.bytes);
});

test('SQLite busy rejects without partial text writes and the same first transcript succeeds after release', async t => {
  const f = await fixture(t, { audio: false, transcript: false, revision: false }), modern = f.open(core.openSharedMaterialStore);
  const before = stored(f.directory), blocker = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  try {
    blocker.exec('BEGIN IMMEDIATE');
    try { rejects(() => modern.putTranscript('alice', f.captureId, f.first), 'ONLINE_MATERIAL_BUSY', 429); }
    finally { blocker.exec('ROLLBACK'); }
  } finally { blocker.close(); }
  assert.deepEqual(stored(f.directory), before);
  const accepted = modern.putTranscript('alice', f.captureId, f.first);
  assert.equal(accepted.version, 2); assert.deepEqual(f.original.putTranscript('alice', f.captureId, f.first), accepted);
});

test('a receipt-insert failure rolls back append-only metadata and preserves the original revision operation', async t => {
  const f = await fixture(t), modern = f.open(core.openSharedMaterialStore);
  const request = { operationId: 'fictional-transaction-tail', expectedVersion: 3, text: '虚构事务原号修订。' };
  const db = new DatabaseSync(join(f.directory, 'shared-materials.sqlite'));
  try {
    db.exec("CREATE TRIGGER fictional_reject_receipt BEFORE INSERT ON shared_revision_receipts BEGIN SELECT RAISE(ABORT,'fictional_receipt_failure'); END;");
    const before = stored(f.directory);
    assert.throws(() => modern.revise('alice', f.captureId, request), /fictional_receipt_failure/);
    assert.deepEqual(stored(f.directory), before);
    db.exec('DROP TRIGGER fictional_reject_receipt');
  } finally { db.close(); }
  const accepted = modern.revise('alice', f.captureId, request);
  assert.equal(accepted.version, 4); assert.equal(accepted.revisions.length, 2);
  assert.deepEqual(f.original.revise('alice', f.captureId, request), accepted);
});

test('demoted administrators and revoked authors cannot replay formerly accepted material writes', async t => {
  const f = await fixture(t), modern = f.open(core.openSharedMaterialStore);
  f.command('admin', 'joinClass', { classId: f.classroom.id });
  const request = { operationId: 'fictional-admin-revision', expectedVersion: 3, text: '虚构管理员修订。' };
  modern.revise('admin', f.captureId, request);
  f.command('admin', 'setRole', { memberId: 'bob', role: 'admin' });
  f.command('bob', 'setRole', { memberId: 'admin', role: 'observer' });
  const before = stored(f.directory);
  rejects(() => modern.revise('admin', f.captureId, request), 'ONLINE_MATERIAL_FORBIDDEN');
  rejects(() => f.original.revise('admin', f.captureId, request), 'ONLINE_MATERIAL_FORBIDDEN');
  f.active.delete('alice');
  for (const operation of [() => modern.registerSource('alice', f.captureId, f.input),
    () => modern.putAudio('alice', f.captureId, f.bytes, f.input.source.audio.mimeType),
    () => modern.putTranscript('alice', f.captureId, f.first), () => modern.revise('alice', f.captureId, f.priorRevision),
    () => modern.audio('alice', f.captureId)]) rejects(operation, 'UNAUTHORIZED');
  assert.deepEqual(stored(f.directory), before);
});
