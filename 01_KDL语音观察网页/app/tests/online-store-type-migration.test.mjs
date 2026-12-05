import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { executeSelectionStream } from '../backend/core/selection-stream.mjs';

// Exact source preserved before this classroom-store type migration. It is
// deliberately provided by the verification runner rather than duplicated as
// another maintained business implementation or coupled to private state paths.
const baselineSha256 = '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb';
const baselineSource = process.env.KDL_ONLINE_PRE_TYPES_SOURCE;
const baselineRequired = { skip: !baselineSource && 'Set KDL_ONLINE_PRE_TYPES_SOURCE to the verified pre-migration source snapshot.' };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function baselineFactory() {
  const bytes = readFileSync(baselineSource);
  assert.equal(digest(bytes), baselineSha256, 'The baseline must be the immutable pre-migration source snapshot.');
  const relativeImport = "'../fusion/guidance-catalog.mjs'";
  const source = bytes.toString('utf8');
  assert.equal(source.split(relativeImport).length, 2, 'Only the one relative guidance import may be resolved.');
  const resolved = source.replace(relativeImport, JSON.stringify(new URL('../fusion/guidance-catalog.mjs', import.meta.url).href));
  return (await import('data:text/javascript;base64,' + Buffer.from(resolved).toString('base64'))).openOnlineClassroomStore;
}

function persisted(directory) {
  const database = new DatabaseSync(join(directory, 'online-classrooms.sqlite'), { readOnly: true });
  try {
    return {
      tables: database.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      row: database.prepare('SELECT revision,data FROM online_state WHERE id=1').get(),
    };
  } finally { database.close(); }
}

async function fixture(t) {
  const originalFactory = await baselineFactory();
  const originalDirectory = mkdtempSync(join(tmpdir(), 'kdl-online-before-types-'));
  const accounts = ['admin', 'alice', 'bob'];
  const members = {
    active(actor) {
      assert.ok(accounts.includes(actor), 'Only fictional test accounts are available.');
      return { id: actor };
    },
    list() { return accounts.map(id => ({ id })); },
  };
  const clock = { value: Date.parse('2026-10-14T09:00:00Z') };
  const stores = new Set();
  const open = (factory, directory) => {
    const store = factory({ directory, members, now: () => clock.value });
    stores.add(store); return store;
  };
  const close = store => { store.close(); stores.delete(store); };
  t.after(() => { for (const store of stores) store.close(); });
  const original = open(originalFactory, originalDirectory);
  const command = (store, actor, operationId, name, payload) => store.execute(actor, {
    operationId, expectedRevision: store.workspace(actor).revision, command: name, payload,
  });
  original.initializeAdmin('admin');
  const roster = command(original, 'admin', 'types-roster', 'saveRoster', {
    schoolName: '虚构兼容学校', className: '虚构兼容一班', students: [{ name: '虚构学生甲', number: '01' }],
  }).result;
  const classroom = command(original, 'admin', 'types-class', 'createClass', {
    title: '虚构迁移兼容课堂', rosterId: roster.id, studentIds: [roster.students[0].id],
    plannedStartAt: '2026-10-14T09:30:00Z', plannedEndAt: '2026-10-14T10:10:00Z',
    indicatorIds: ['U001', 'U035'], visibility: 'private',
  }).result;
  for (const actor of ['alice', 'bob']) {
    const invitation = command(original, 'admin', `types-invite-${actor}`, 'invite', { classId: classroom.id, memberId: actor }).result;
    command(original, actor, `types-accept-${actor}`, 'respondInvitation', { invitationId: invitation.id, action: 'accept' });
  }
  const studentIds = [roster.students[0].id];
  command(original, 'alice', 'types-claim', 'claimStudents', { classId: classroom.id, studentIds });
  command(original, 'alice', 'types-observe', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-local-session' });
  command(original, 'alice', 'types-presence', 'reportPresence', { classId: classroom.id, deviceId: 'fictional-phone', stage: 'P3', pendingUploads: 2 });
  const captureRequest = {
    operationId: 'types-capture', expectedRevision: original.workspace('alice').revision,
    command: 'beginCapture', payload: { classId: classroom.id, studentIds, deviceId: 'fictional-phone', captureId: 'fictional-capture' },
  };
  const captureResponse = original.execute('alice', captureRequest);
  const handoff = command(original, 'alice', 'types-handoff', 'sendHandoff', { classId: classroom.id, studentIds, toMemberId: 'bob' }).result;
  const projections = () => ({
    workspaces: accounts.map(actor => original.workspace(actor)),
    details: accounts.map(actor => original.classDetails(actor, classroom.id)),
    material: original.materialContext('alice', classroom.id),
    audit: original.auditLog('admin'),
  });
  const before = projections();
  close(original);
  const beforePersisted = persisted(originalDirectory);
  const modernDirectory = mkdtempSync(join(tmpdir(), 'kdl-online-after-types-'));
  copyFileSync(join(originalDirectory, 'online-classrooms.sqlite'), join(modernDirectory, 'online-classrooms.sqlite'));
  return {
    originalFactory, originalDirectory, modernDirectory, accounts, before, beforePersisted,
    command, open, close, clock, classId: classroom.id, studentIds, handoff, captureRequest, captureResponse,
  };
}

test('pre-migration SQLite opens with identical data, schema, public projections and successful receipts', baselineRequired, async t => {
  const f = await fixture(t);
  const originalBytes = digest(readFileSync(join(f.originalDirectory, 'online-classrooms.sqlite')));
  const store = f.open(openOnlineClassroomStore, f.modernDirectory);
  assert.deepEqual({
    workspaces: f.accounts.map(actor => store.workspace(actor)),
    details: f.accounts.map(actor => store.classDetails(actor, f.classId)),
    material: store.materialContext('alice', f.classId), audit: store.auditLog('admin'),
  }, f.before);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted, 'Opening and reading must not migrate or rewrite prior stored JSON.');
  const legacySnapshot = store.selectionSnapshot('alice', f.classId);
  assert.equal(legacySnapshot.calibration, 'legacy');
  assert.equal(store.selectionChanges('alice', f.classId, legacySnapshot.streamGeneration, 0).patches.length, 0);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted, 'The new snapshot and empty stream catch-up must not create auxiliary tables on GET.');
  const observer = store.classDetails('alice', f.classId).classroom.members.find(member => member.memberId === 'bob');
  assert.equal(observer.reportedState, null);
  assert.equal(observer.observation.localSessionId, null);
  assert.equal(store.materialContext('alice', f.classId).members.find(member => member.memberId === 'alice').reportedState.recording, undefined);
  assert.deepEqual(store.execute('alice', f.captureRequest), f.captureResponse);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted, 'A prior successful receipt must not rewrite state or increase revision.');
  f.close(store);
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted);
  const backupDirectory = mkdtempSync(join(tmpdir(), 'kdl-online-untracked-backup-'));
  const source = new DatabaseSync(join(f.modernDirectory, 'online-classrooms.sqlite'), { readOnly: true });
  try { await backup(source, join(backupDirectory, 'online-classrooms.sqlite')); } finally { source.close(); }
  const restored = f.open(openOnlineClassroomStore, backupDirectory);
  assert.deepEqual(restored.workspace('alice'), f.before.workspaces[1]);
  assert.equal(restored.selectionSnapshot('alice', f.classId).calibration, 'legacy');
  assert.deepEqual(persisted(backupDirectory), f.beforePersisted, 'A snapshot with no selection journal remains readable without activating a migration.');
  assert.equal(digest(readFileSync(join(f.originalDirectory, 'online-classrooms.sqlite'))), originalBytes, 'The original closed database stays untouched.');
});

test('pre-migration recording and handoff continue with equivalent state and cannot revive a completed capture', baselineRequired, async t => {
  const f = await fixture(t);
  const original = f.open(f.originalFactory, f.originalDirectory);
  const modern = f.open(openOnlineClassroomStore, f.modernDirectory);
  for (const store of [original, modern]) {
    assert.throws(() => f.command(store, 'bob', 'types-premature-accept', 'respondHandoff', {
      classId: f.classId, handoffId: f.handoff.id, action: 'accept',
    }), error => error.code === 'ONLINE_RECORDING');
  }
  f.clock.value += 60_000;
  const finish = store => f.command(store, 'alice', 'types-finish', 'finishCapture', {
    classId: f.classId, deviceId: 'fictional-phone', captureId: 'fictional-capture',
  });
  assert.deepEqual(finish(modern), finish(original));
  for (const store of [original, modern]) {
    assert.throws(() => store.execute('alice', f.captureRequest), error => error.code === 'ONLINE_CONFLICT');
  }
  const accept = store => f.command(store, 'bob', 'types-handoff-accept', 'respondHandoff', {
    classId: f.classId, handoffId: f.handoff.id, action: 'accept',
  });
  assert.deepEqual(accept(modern), accept(original));
  for (const store of [original, modern]) {
    assert.throws(() => store.execute('alice', f.captureRequest), error => error.code === 'ONLINE_FORBIDDEN');
  }
  for (const actor of f.accounts) {
    assert.deepEqual(modern.workspace(actor), original.workspace(actor));
    assert.deepEqual(modern.classDetails(actor, f.classId), original.classDetails(actor, f.classId));
  }
  const detail = modern.classDetails('bob', f.classId).classroom;
  assert.equal(detail.assignments[0].memberId, 'bob');
  assert.equal(detail.assignments[0].version, 2);
  assert.deepEqual(detail.assignmentHistory.map(item => item.memberId), ['alice', 'bob']);
  assert.equal(detail.captureLeases[0].active, false);
  assert.equal(detail.captureLeases[0].stageAtCapture, 'P3');
  const oldStored = persisted(f.originalDirectory), newStored = persisted(f.modernDirectory);
  const auxiliary = ['online_selection_heads', 'online_selection_events'];
  assert.deepEqual(newStored.tables.filter(row => !auxiliary.includes(row.tbl_name)), oldStored.tables);
  assert.deepEqual(newStored.tables.filter(row => auxiliary.includes(row.tbl_name)).map(row => ({type:row.type,name:row.name,tbl_name:row.tbl_name})), [
    { type:'index',name:'sqlite_autoindex_online_selection_events_1',tbl_name:'online_selection_events' },
    { type:'index',name:'sqlite_autoindex_online_selection_heads_1',tbl_name:'online_selection_heads' },
    { type:'table',name:'online_selection_events',tbl_name:'online_selection_events' },
    { type:'table',name:'online_selection_heads',tbl_name:'online_selection_heads' },
  ], 'Only the explicitly authorized two auxiliary tables and their primary-key indexes may be added by a real committed write.');
  assert.equal(newStored.tables.find(row => row.name === 'online_selection_events').sql.replace(/\s+/g,' ').trim(), 'CREATE TABLE online_selection_events ( class_id TEXT NOT NULL, cursor INTEGER NOT NULL, generation TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(class_id,cursor))');
  assert.equal(newStored.tables.find(row => row.name === 'online_selection_heads').sql.replace(/\s+/g,' ').trim(), 'CREATE TABLE online_selection_heads ( class_id TEXT PRIMARY KEY, generation TEXT NOT NULL, cursor INTEGER NOT NULL, revision INTEGER NOT NULL, view TEXT NOT NULL)');
  assert.equal(newStored.row.revision, oldStored.row.revision);
  const oldState = JSON.parse(oldStored.row.data), newState = JSON.parse(newStored.row.data);
  // The two independent executions create fresh random audit IDs. Compare
  // everything else, preserving every pre-migration audit ID verbatim.
  const existingAuditIds = new Set(JSON.parse(f.beforePersisted.row.data).audit.map(item => item.id));
  const normalize = state => ({ ...state, audit: state.audit.map(item => existingAuditIds.has(item.id) ? item : { ...item, id: '<new audit id>' }) });
  assert.deepEqual(normalize(newState), normalize(oldState));
});

test('the first admitted journal write is atomic and an already connected legacy stream resets before exposing its new generation', baselineRequired, async t => {
  const f = await fixture(t), store = f.open(openOnlineClassroomStore, f.modernDirectory), reader = f.open(openOnlineClassroomStore, f.modernDirectory);
  const legacy = reader.selectionSnapshot('alice', f.classId), events = []; let cancel;
  const running = executeSelectionStream(reader, { target:`/api/online/classes/${f.classId}/selection-sync/events?generation=${legacy.streamGeneration}&after=0`, method:'GET', actor:'alice' },
    { begin(){},write(event,value){events.push({event,value});return true;},end(){},assertAdmitted(){},onClose(fn){cancel=fn;return()=>{};} });
  t.after(async()=>{cancel?.();await running;});
  assert.deepEqual(persisted(f.modernDirectory), f.beforePersisted, 'Opening the actual SSE path may not create a table.');
  const database = new DatabaseSync(store.path); t.after(()=>database.close());
  // A deliberately incompatible object makes the first journal preparation
  // fail after CREATE heads, exercising SQLite DDL rollback in the real Store.
  database.exec('CREATE VIEW online_selection_events AS SELECT 1 AS fictional_block');
  const original = persisted(f.modernDirectory), input = { operationId:'first-tracked-profile',expectedRevision:store.workspace('admin').revision,
    command:'setRole',payload:{memberId:'alice',role:'observer',displayName:'虚构首写姓名'} };
  assert.throws(()=>store.execute('admin',input), /view|table|schema/i);
  assert.deepEqual(persisted(f.modernDirectory), original, 'The original state, receipt and newly created table must all roll back.');
  database.exec('DROP VIEW online_selection_events');
  const receipt=store.execute('admin',input);assert.deepEqual(store.execute('admin',input),receipt);
  let timer; try { await Promise.race([running,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('legacy stream did not reset after admitted initialization')),2500);})]); } finally { clearTimeout(timer); }
  assert.equal(events.at(-1).event,'reset-required');assert.equal(events.at(-1).value.reason,'generation');
  assert.equal(events.filter(row=>row.event==='selection.patch').length,0);
  const initial=reader.selectionSnapshot('alice',f.classId);
  assert.equal(initial.calibration,'journal');assert.notEqual(initial.streamGeneration,legacy.streamGeneration);
  assert.equal(initial.view.profiles.find(row=>row.id==='alice').displayName,'虚构首写姓名');
  assert.equal(initial.cursor,0);assert.equal(database.prepare('SELECT count(*) AS n FROM online_selection_events').get().n,0);
  f.command(store,'admin','first-real-delta','setRole',{memberId:'alice',role:'observer',displayName:'虚构次写姓名'});
  const changes=reader.selectionChanges('alice',f.classId,initial.streamGeneration,initial.cursor);
  assert.equal(changes.patches.length,1);assert.equal(changes.patches[0].cursor,1);
  assert.equal(changes.patches[0].changes.profiles.upsert.find(row=>row.id==='alice').displayName,'虚构次写姓名');
});
