import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as compatible from '../backend/m028-online-store.mjs';
import * as core from '../backend/core/online-classroom-store.mjs';

// This is the retained, byte-verified implementation actually used before 4A.
// Loading it from its existing evidence archive avoids a second maintained core.
const baselineSha256 = '8bde6bb746db5f371c746cd9cdaaa699cb8e4dcc786993f4dd8747c212936e37';
async function baselineFactory() {
  const archive = JSON.parse(readFileSync(new URL('../evidence/nuxt-shells-3c-20261017/source-before.json', import.meta.url), 'utf8'));
  const row = archive.files.find(item => item.path === 'backend/m028-online-store.mjs');
  assert.ok(row, 'The retained source evidence must include the old classroom core.');
  const bytes = Buffer.from(row.base64, 'base64');
  assert.equal(row.sha256, baselineSha256);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), baselineSha256);
  const relativeImport = "'../fusion/guidance-catalog.mjs'", source = bytes.toString('utf8');
  assert.equal(source.split(relativeImport).length, 2, 'Only the existing pure catalog import needs relocation.');
  const resolved = source.replace(relativeImport, JSON.stringify(new URL('../fusion/guidance-catalog.mjs', import.meta.url).href));
  return (await import('data:text/javascript;base64,' + Buffer.from(resolved).toString('base64'))).openOnlineClassroomStore;
}

function persisted(directory) {
  const db = new DatabaseSync(join(directory, 'online-classrooms.sqlite'), { readOnly: true });
  try {
    return {
      schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      state: db.prepare('SELECT revision,data FROM online_state WHERE id=1').get(),
    };
  } finally { db.close(); }
}

test('retired presence signature also rejects delayed writes in the actual retained pre-Nuxt runtime', async t => {
  const f = await fixture(t), current = f.open(core.openOnlineClassroomStore);
  const request = f.request(current, 'alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'fictional-device', stage: 'P1' });
  const before = current.classDetails('alice', f.classroom.id);
  assert.equal(current.reconcile('alice', request).outcome, 'retired');
  assert.throws(() => f.original.execute('alice', request), { code: 'ONLINE_CONFLICT' });
  assert.deepEqual(current.classDetails('alice', f.classroom.id), before);
  f.command(f.original, 'alice', 'reportPresence', { ...request.payload, stage: 'P4' });
  assert.equal(current.reconcile('alice', request).outcome, 'retired');
  assert.throws(() => f.original.execute('alice', request), { code: 'ONLINE_CONFLICT' });
  assert.equal(current.classDetails('alice', f.classroom.id).classroom.members.find(row => row.memberId === 'alice').stage, 'P4');
});

async function fixture(t) {
  const originalFactory = await baselineFactory(), directory = mkdtempSync(join(tmpdir(), 'kdl-core-before-4a-fictional-'));
  const clock = { value: Date.parse('2026-10-17T01:00:00Z') }, active = new Set(['admin', 'alice', 'bob', 'outsider']);
  const members = {
    active(actor) { if (!active.has(actor)) throw Object.assign(Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' }); },
    list() { return [...active].map(id => ({ id })); },
  };
  const live = new Set(), options = { members, now: () => clock.value };
  const open = (factory, location = directory) => {
    const store = factory({ ...options, directory: location }); live.add(store); return store;
  };
  const close = store => { store.close(); live.delete(store); };
  t.after(() => { for (const store of live) store.close(); });
  const request = (store, actor, command, payload, operationId = randomUUID()) => ({ operationId,
    expectedRevision: store.workspace(actor).revision, command, payload });
  const command = (store, actor, name, payload, operationId) => store.execute(actor, request(store, actor, name, payload, operationId));
  const original = open(originalFactory); original.initializeAdmin('admin');
  const roster = command(original, 'admin', 'saveRoster', { schoolName: '虚构迁移学校', className: '虚构4A班',
    students: [{ name: '虚构学生甲', number: '01' }, { name: '虚构学生乙', number: '02' }] }).result;
  const classroom = command(original, 'admin', 'createClass', { title: '虚构4A协作课堂', rosterId: roster.id,
    studentIds: roster.students.map(student => student.id), plannedStartAt: '2026-10-17T02:00:00Z',
    plannedEndAt: '2026-10-17T02:40:00Z', indicatorIds: ['U001', 'U035'], visibility: 'public' }).result;
  for (const actor of ['alice', 'bob']) command(original, actor, 'joinClass', { classId: classroom.id });
  const studentIds = [roster.students[0].id];
  command(original, 'alice', 'claimStudents', { classId: classroom.id, studentIds });
  command(original, 'alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-source-session' });
  command(original, 'alice', 'reportPresence', { classId: classroom.id, deviceId: 'fictional-device', stage: 'P3', pendingUploads: 2 });
  const admission = request(original, 'alice', 'beginCapture', { classId: classroom.id, studentIds,
    deviceId: 'fictional-device', captureId: 'fictional-original-capture' }, 'fictional-original-admission');
  const admissionResponse = original.execute('alice', admission);
  return { originalFactory, original, directory, clock, active, open, close, request, command,
    roster, classroom, studentIds, admission, admissionResponse };
}

const rejects = (operation, code) => assert.throws(operation, error => error.code === code);

test('capture access keeps original permissions and returned copies cannot change later authorization', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  const expected = { ...modern.materialContext('alice', f.classroom.id), classroom: modern.classDetails('alice', f.classroom.id).classroom };
  const first = modern.captureContext('alice', f.classroom.id);
  assert.deepEqual(first, expected);
  first.captureLeases[0].active = false;
  first.classroom.assignments[0].memberId = 'outsider';
  first.members.length = 0;
  assert.deepEqual(modern.captureContext('alice', f.classroom.id), expected);
  rejects(() => modern.captureContext('outsider', f.classroom.id), 'ONLINE_NOT_FOUND');
  f.command(modern, 'alice', 'finishCapture', { classId: f.classroom.id, deviceId: 'fictional-device', captureId: 'fictional-original-capture' });
  assert.equal(modern.captureContext('alice', f.classroom.id).captureLeases[0].active, false);
});

test('capture access notices same-connection presence writes without a public revision change', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  modern.captureContext('alice', f.classroom.id);
  const revision = modern.workspace('alice').revision;
  f.command(modern, 'alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'fictional-device', stage: 'P5', pendingProcessing: 7 });
  assert.equal(modern.workspace('alice').revision, revision);
  const member = modern.captureContext('alice', f.classroom.id).classroom.members.find(row => row.memberId === 'alice');
  assert.equal(member.stage, 'P5');
  assert.equal(member.reportedState.pendingProcessing, 7);
});

test('capture access notices other SQLite writers including revision-neutral presence and finished capture', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  modern.captureContext('alice', f.classroom.id);
  const revision = modern.workspace('alice').revision;
  f.command(f.original, 'alice', 'reportPresence', { classId: f.classroom.id, deviceId: 'fictional-device', stage: 'P4', pendingProcessing: 9 });
  assert.equal(modern.workspace('alice').revision, revision);
  assert.equal(modern.captureContext('alice', f.classroom.id).classroom.members.find(row => row.memberId === 'alice').reportedState.pendingProcessing, 9);
  f.command(f.original, 'alice', 'finishCapture', { classId: f.classroom.id, deviceId: 'fictional-device', captureId: 'fictional-original-capture' });
  assert.equal(modern.captureContext('alice', f.classroom.id).captureLeases[0].active, false);
});

test('capture access rechecks account revocation even when classroom SQLite has not changed', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  modern.captureContext('alice', f.classroom.id);
  f.active.delete('alice');
  rejects(() => modern.captureContext('alice', f.classroom.id), 'UNAUTHORIZED');
});

test('legacy entry and generated TS core expose the same factory, error class and protocol', () => {
  assert.deepEqual(Object.keys(compatible).sort(), ['ONLINE_PROTOCOL', 'OnlineClassroomError', 'openOnlineClassroomStore']);
  assert.equal(compatible.openOnlineClassroomStore, core.openOnlineClassroomStore);
  assert.equal(compatible.OnlineClassroomError, core.OnlineClassroomError);
  assert.equal(compatible.ONLINE_PROTOCOL, 'kdl.online.v1');
});

test('retained 3C database and receipts keep exact original SQL/JSON through open, read and prior receipt replay', async t => {
  const f = await fixture(t), baseline = {
    workspace: f.original.workspace('alice'), classroom: f.original.classDetails('alice', f.classroom.id),
    material: f.original.materialContext('alice', f.classroom.id), audit: f.original.auditLog('admin'),
  };
  f.close(f.original);
  const before = persisted(f.directory), originalBytes = readFileSync(join(f.directory, 'online-classrooms.sqlite'));
  const target = mkdtempSync(join(tmpdir(), 'kdl-core-after-4a-fictional-'));
  copyFileSync(join(f.directory, 'online-classrooms.sqlite'), join(target, 'online-classrooms.sqlite'));
  const modern = f.open(core.openOnlineClassroomStore, target);
  // Teacher accounts were added after the retained 3C snapshot. The current
  // core creates only these empty authentication tables when opening it.
  const opened = persisted(target), accountTables = ['teacher_accounts', 'teacher_account_sessions', 'teacher_account_operations'];
  assert.deepEqual(opened.schema.filter(row => !accountTables.includes(row.tbl_name)), before.schema);
  const accountDb = new DatabaseSync(join(target, 'online-classrooms.sqlite'), { readOnly: true });
  try { for (const name of accountTables) assert.equal(accountDb.prepare(`SELECT count(*) AS n FROM ${name}`).get().n, 0); }
  finally { accountDb.close(); }
  const expected = { ...before, schema: opened.schema };
  assert.deepEqual({ workspace: modern.workspace('alice'), classroom: modern.classDetails('alice', f.classroom.id),
    material: modern.materialContext('alice', f.classroom.id), audit: modern.auditLog('admin') }, baseline);
  assert.deepEqual(modern.execute('alice', f.admission), f.admissionResponse);
  assert.deepEqual(persisted(target), expected, 'Opening, reading and successful receipt replay preserve every original table/index SQL, business JSON and revision.');
  const snapshot = modern.selectionSnapshot('alice', f.classroom.id);
  assert.equal(snapshot.calibration, 'legacy');
  assert.equal(modern.selectionChanges('alice', f.classroom.id, snapshot.streamGeneration, 0).patches.length, 0);
  assert.deepEqual(persisted(target), expected, 'The initial selection snapshot and catch-up must not create synchronization tables on a retained read-only business history.');
  assert.deepEqual(readFileSync(join(f.directory, 'online-classrooms.sqlite')), originalBytes, 'The retained source database stays untouched.');
  rejects(() => modern.materialContext('admin', f.classroom.id), 'ONLINE_NOT_FOUND');
});

test('old and TS connections share one command receipt, preserve conflict checks and recover lost responses', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  const body = f.request(f.original, 'bob', 'claimStudents', { classId: f.classroom.id, studentIds: [f.roster.students[1].id] }, 'fictional-response-lost');
  const committed = modern.execute('bob', body), revision = modern.workspace('bob').revision;
  assert.deepEqual(f.original.execute('bob', body), committed, 'An old caller recovers the committed response by the original operation id.');
  assert.deepEqual(modern.execute('bob', { ...body, expectedRevision: 0 }), committed);
  assert.equal(f.original.workspace('bob').revision, revision);
  rejects(() => f.original.execute('bob', { ...body, payload: { classId: f.classroom.id, studentIds: f.studentIds } }), 'ONLINE_CONFLICT');
  rejects(() => modern.execute('bob', { ...body, operationId: 'fictional-stale-new-command' }), 'ONLINE_CONFLICT');
  const state = JSON.parse(persisted(f.directory).state.data);
  assert.equal(state.receipts.filter(row => row.actor === 'bob' && row.operationId === body.operationId).length, 1);
  assert.equal(state.audit.filter(row => row.command === 'claimStudents' && row.actor === 'bob').length, 1);
  f.close(modern);
  const reopened = f.open(compatible.openOnlineClassroomStore);
  assert.deepEqual(reopened.execute('bob', body), committed);
  f.active.delete('bob'); rejects(() => reopened.execute('bob', body), 'UNAUTHORIZED');
});

test('presence remains revision-neutral and prior capture receipts cannot revive finished or transferred leases', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  const revision = modern.workspace('alice').revision, auditBefore = modern.auditLog('admin').length;
  modern.execute('alice', { operationId: 'fictional-heartbeat', expectedRevision: 0, command: 'reportPresence',
    payload: { classId: f.classroom.id, deviceId: 'fictional-device', pendingProcessing: 3 } });
  assert.equal(f.original.workspace('alice').revision, revision);
  assert.equal(modern.auditLog('admin').length, auditBefore);
  assert.equal(f.original.classDetails('alice', f.classroom.id).classroom.members.find(row => row.memberId === 'alice').reportedState.pendingProcessing, 3);
  f.command(modern, 'alice', 'finishCapture', { classId: f.classroom.id, deviceId: 'fictional-device', captureId: 'fictional-original-capture' });
  rejects(() => f.original.execute('alice', f.admission), 'ONLINE_CONFLICT');
  rejects(() => modern.execute('alice', f.admission), 'ONLINE_CONFLICT');
  const handoff = f.command(f.original, 'alice', 'sendHandoff', { classId: f.classroom.id, studentIds: f.studentIds, toMemberId: 'bob' }).result;
  f.command(modern, 'bob', 'respondHandoff', { classId: f.classroom.id, handoffId: handoff.id, action: 'accept' });
  rejects(() => f.original.execute('alice', f.admission), 'ONLINE_FORBIDDEN');
  rejects(() => modern.execute('alice', f.admission), 'ONLINE_FORBIDDEN');
  const detail = modern.classDetails('bob', f.classroom.id).classroom;
  assert.equal(detail.assignments[0].version, 2);
  assert.equal(detail.assignments[0].memberId, 'bob');
  assert.equal(detail.captureLeases[0].active, false);
  assert.equal(detail.captureLeases[0].stageAtCapture, 'P3');
});

test('replayed privileged receipts recheck role and rejected transactions leave original state unchanged', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  const body = f.request(f.original, 'admin', 'updateClass', { classId: f.classroom.id, title: '虚构更正标题' }, 'fictional-admin-receipt');
  f.original.execute('admin', body);
  f.command(modern, 'admin', 'setRole', { memberId: 'bob', role: 'admin' });
  f.command(f.original, 'bob', 'setRole', { memberId: 'admin', role: 'observer' });
  const before = persisted(f.directory);
  rejects(() => modern.execute('admin', body), 'ONLINE_FORBIDDEN');
  rejects(() => f.original.execute('admin', body), 'ONLINE_FORBIDDEN');
  rejects(() => f.command(modern, 'bob', 'setRole', { memberId: 'bob', role: 'observer' }), 'ONLINE_LAST_ADMIN');
  assert.deepEqual(persisted(f.directory), before, 'Denied replays and transactions cannot save receipts, audit or revisions.');
});

test('an old SQLite writer maps to ONLINE_BUSY and the original operation can commit after release', async t => {
  const f = await fixture(t), modern = f.open(core.openOnlineClassroomStore);
  const body = f.request(modern, 'bob', 'claimStudents', { classId: f.classroom.id, studentIds: [f.roster.students[1].id] }, 'fictional-locked-command');
  const before = persisted(f.directory), blocker = new DatabaseSync(join(f.directory, 'online-classrooms.sqlite'));
  try {
    blocker.exec('BEGIN IMMEDIATE');
    try {
      assert.throws(() => modern.execute('bob', body), error => error.code === 'ONLINE_BUSY' && error.status === 429);
    } finally { blocker.exec('ROLLBACK'); }
  } finally { blocker.close(); }
  assert.deepEqual(persisted(f.directory), before, 'A busy database cannot reserve a new receipt or lose prior data.');
  const committed = modern.execute('bob', body);
  assert.deepEqual(f.original.execute('bob', body), committed);
  assert.equal(committed.revision, before.state.revision + 1);
});
