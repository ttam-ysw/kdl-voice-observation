import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { initializeOnlineAdmin } from '../scripts/initialize-online-admin.mjs';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-online-fictional-'));
  for (const actor of ['admin', 'alice', 'bob', 'late']) changeMember(directory, 'create', actor);
  const members = openMembers(directory), clock = { value: Date.parse('2026-10-11T01:00:00Z') };
  const options = { directory, members, now: () => clock.value };
  const stores = [];
  const open = () => { const store = openOnlineClassroomStore(options); stores.push(store); return store; };
  const store = open(); t.after(() => { for (const instance of stores) { try { instance.close(); } catch {} } });
  const command = (actor, name, payload, extra = {}) => store.execute(actor, {
    operationId: randomUUID(), expectedRevision: store.workspace(actor).revision, command: name, payload, ...extra,
  });
  const initialize = () => store.initializeAdmin('admin');
  const roster = () => command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构一班',
    students: [{ name: '虚构学生甲', number: '01' }, { name: '虚构学生乙', number: '2' }] }).result;
  const classroom = (visibility = 'public') => {
    const value = roster(); return command('admin', 'createClass', { title: '虚构足球课', rosterId: value.id,
      studentIds: value.students.map(item => item.id), plannedStartAt: '2026-10-11T02:00:00Z', plannedEndAt: '2026-10-11T02:40:00Z',
      indicatorIds: ['U001', 'U035'], visibility }).result;
  };
  return { directory, members, clock, store, open, command, initialize, roster, classroom };
}
const rejects = (operation, code) => assert.throws(operation, error => error.code === code);

test('existing accounts default to observer; explicit first administrator, last admin protection and immediate revocation', t => {
  const f = fixture(t);
  assert.equal(f.store.workspace('alice').member.role, 'observer');
  assert.ok(f.members.list().every(item => Object.keys(item).join(',') === 'id'));
  rejects(() => f.command('alice', 'saveRoster', { schoolName: '校', className: '班', students: [{ name: '甲', number: 1 }] }), 'ONLINE_FORBIDDEN');
  f.initialize(); rejects(() => f.store.initializeAdmin('alice'), 'ONLINE_CONFLICT');
  rejects(() => f.command('admin', 'setRole', { memberId: 'admin', role: 'observer' }), 'ONLINE_LAST_ADMIN');
  f.command('admin', 'setRole', { memberId: 'alice', role: 'admin', displayName: '虚构管理员' });
  f.command('alice', 'setRole', { memberId: 'admin', role: 'observer' });
  assert.equal(f.store.workspace('admin').member.role, 'observer');
  rejects(() => f.roster(), 'ONLINE_FORBIDDEN');
  assert.equal(f.store.auditLog('alice').filter(item => item.command === 'setRole').length, 2);
  changeMember(f.directory, 'revoke', 'alice'); rejects(() => f.store.workspace('alice'), 'UNAUTHORIZED');
});

test('roster numbers are unique; stable ids and class snapshots survive later roster correction', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom();
  const original = f.store.workspace('admin').rosters[0];
  rejects(() => f.command('admin', 'saveRoster', { schoolName: '别校', className: '别班', students: [
    { name: '甲', number: '01' }, { name: '乙', number: 1 }] }), 'ONLINE_INVALID');
  const updated = f.command('admin', 'saveRoster', { ...Object.fromEntries(['schoolName', 'className'].map(key => [key, original[key]])),
    rosterId: original.id, students: original.students.map(item => ({ ...item, name: item.name + '更正' })) }).result;
  assert.equal(updated.version, 2); assert.equal(updated.students[0].id, original.students[0].id);
  const snapshot = f.store.classDetails('admin', c.id).classroom;
  assert.equal(snapshot.rosterVersion, 1); assert.equal(snapshot.students[0].name, original.students[0].name);
  assert.equal(snapshot.students[0].number, '1');
  assert.ok(!JSON.stringify(f.store.workspace('alice')).includes('虚构学生'));
});

test('private class directory does not disclose roster; invitations and public admission validate current server state', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom('private');
  assert.equal(f.store.workspace('alice').classes.length, 0);
  rejects(() => f.store.classDetails('alice', c.id), 'ONLINE_NOT_FOUND');
  rejects(() => f.command('alice', 'joinClass', { classId: c.id }), 'ONLINE_NOT_FOUND');
  const invite = f.command('admin', 'invite', { classId: c.id, memberId: 'alice' }).result;
  assert.equal(f.store.workspace('alice').classes.length, 1);
  assert.ok(!JSON.stringify(f.store.workspace('alice')).includes('虚构学生'));
  rejects(() => f.command('bob', 'respondInvitation', { invitationId: invite.id, action: 'accept' }), 'ONLINE_FORBIDDEN');
  f.command('alice', 'respondInvitation', { invitationId: invite.id, action: 'accept' });
  assert.equal(f.store.classDetails('alice', c.id).classroom.students.length, 2);
  const late = f.command('admin', 'invite', { classId: c.id, memberId: 'late' }).result;
  f.command('admin', 'closeClass', { classId: c.id, confirmation: 'END_CLASS' });
  rejects(() => f.command('late', 'respondInvitation', { invitationId: late.id, action: 'accept' }), 'ONLINE_CLOSED');
  assert.equal(f.store.classDetails('alice', c.id).classroom.members.length, 1);
});

test('plan times and indicators freeze at original planned start even for other administrators', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom();
  f.command('admin', 'setRole', { memberId: 'alice', role: 'admin' });
  f.command('alice', 'updateClass', { classId: c.id, indicatorIds: ['U003'] });
  f.clock.value = Date.parse(c.plannedStartAt);
  rejects(() => f.command('admin', 'updateClass', { classId: c.id, plannedStartAt: '2026-10-12T02:00:00Z', plannedEndAt: '2026-10-12T03:00:00Z' }), 'ONLINE_PLAN_FROZEN');
  rejects(() => f.command('alice', 'updateClass', { classId: c.id, indicatorIds: ['U001'] }), 'ONLINE_PLAN_FROZEN');
  f.command('alice', 'updateClass', { classId: c.id, title: '改正标题', visibility: 'private' });
  assert.deepEqual(f.store.classDetails('admin', c.id).classroom.indicatorIds, ['U003']);
});

test('atomic unique assignment, stale revision and two independent store instances cannot overwrite', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom();
  for (const actor of ['alice', 'bob']) f.command(actor, 'joinClass', { classId: c.id });
  const second = f.open(), revision = second.workspace('bob').revision;
  const payload = { classId: c.id, studentIds: [c.students[0].id] };
  f.command('alice', 'claimStudents', payload);
  rejects(() => second.execute('bob', { operationId: randomUUID(), expectedRevision: revision, command: 'claimStudents', payload }), 'ONLINE_CONFLICT');
  rejects(() => f.command('bob', 'claimStudents', { classId: c.id, studentIds: c.students.map(item => item.id) }), 'ONLINE_CONFLICT');
  const assignments = second.classDetails('bob', c.id).classroom.assignments;
  assert.equal(assignments.length, 1); assert.equal(assignments[0].memberId, 'alice');
  assert.ok(second.auditLog('admin').some(item => item.command === 'claimStudents'));
});

test('command idempotency preserves one mutation and rejects changed payload, including after restart', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom();
  const request = { operationId: 'join-alice-once', expectedRevision: f.store.workspace('alice').revision,
    command: 'joinClass', payload: { classId: c.id } };
  const response = f.store.execute('alice', request), revision = f.store.workspace('alice').revision;
  assert.deepEqual(f.store.execute('alice', request), response);
  assert.equal(f.store.workspace('alice').revision, revision);
  const second = f.open(); assert.deepEqual(second.execute('alice', request), response);
  rejects(() => second.execute('alice', { ...request, command: 'observationAction', payload: { classId: c.id, action: 'start' } }), 'ONLINE_CONFLICT');
  assert.equal(second.classDetails('alice', c.id).classroom.members.length, 1);
});

test('handoff changes ownership only on acceptance; cancel/decline and replays preserve history', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom(), studentIds = [c.students[0].id];
  for (const actor of ['alice', 'bob']) f.command(actor, 'joinClass', { classId: c.id });
  f.command('alice', 'claimStudents', { classId: c.id, studentIds });
  const offer = () => f.command('alice', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'bob' }).result;
  const declined = offer(); f.command('bob', 'respondHandoff', { classId: c.id, handoffId: declined.id, action: 'decline' });
  const cancelled = offer(); f.command('alice', 'respondHandoff', { classId: c.id, handoffId: cancelled.id, action: 'cancel' });
  const pending = offer();
  assert.equal(f.store.classDetails('bob', c.id).classroom.assignments[0].memberId, 'alice');
  rejects(() => f.command('alice', 'respondHandoff', { classId: c.id, handoffId: pending.id, action: 'accept' }), 'ONLINE_FORBIDDEN');
  f.command('bob', 'respondHandoff', { classId: c.id, handoffId: pending.id, action: 'accept' });
  const detail = f.store.classDetails('alice', c.id).classroom;
  assert.equal(detail.assignments[0].memberId, 'bob'); assert.equal(detail.assignments[0].version, 2);
  assert.deepEqual(detail.assignmentHistory.map(item => item.memberId), ['alice', 'bob']);
  rejects(() => f.command('alice', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'late' }), 'ONLINE_FORBIDDEN');
});

test('capture ownership prevents second device and transfer until finish; old assignment cannot acquire again', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom(), studentIds = [c.students[0].id];
  for (const actor of ['alice', 'bob']) {
    f.command(actor, 'joinClass', { classId: c.id }); f.command(actor, 'observationAction', { classId: c.id, action: 'start' });
  }
  f.command('alice', 'claimStudents', { classId: c.id, studentIds });
  f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone-a', captureId: 'capture-1' });
  const recovered = f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone-a', captureId: 'capture-1' }).result;
  assert.equal(recovered.active, true);
  assert.equal(f.store.classDetails('alice', c.id).classroom.captureLeases.length, 1);
  rejects(() => f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone-b', captureId: 'capture-2' }), 'ONLINE_CONFLICT');
  const handoff = f.command('alice', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'bob' }).result;
  rejects(() => f.command('bob', 'respondHandoff', { classId: c.id, handoffId: handoff.id, action: 'accept' }), 'ONLINE_RECORDING');
  rejects(() => f.command('alice', 'finishCapture', { classId: c.id, captureId: 'capture-1', deviceId: 'phone-b' }), 'ONLINE_NOT_FOUND');
  f.command('alice', 'finishCapture', { classId: c.id, captureId: 'capture-1', deviceId: 'phone-a' });
  rejects(() => f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone-a', captureId: 'capture-1' }), 'ONLINE_CONFLICT');
  f.command('bob', 'respondHandoff', { classId: c.id, handoffId: handoff.id, action: 'accept' });
  rejects(() => f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone-a', captureId: 'capture-3' }), 'ONLINE_FORBIDDEN');
});

test('administrator handoff needs on-site stopped confirmation and recipient acceptance', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom(), studentIds = [c.students[0].id];
  for (const actor of ['alice', 'bob']) f.command(actor, 'joinClass', { classId: c.id });
  f.command('alice', 'claimStudents', { classId: c.id, studentIds });
  f.command('alice', 'observationAction', { classId: c.id, action: 'start' });
  f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'broken-phone', captureId: 'interrupted' });
  rejects(() => f.command('admin', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'bob' }), 'ONLINE_INVALID');
  const h = f.command('admin', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'bob', administratorConfirmedStopped: true }).result;
  assert.equal(f.store.classDetails('admin', c.id).classroom.assignments[0].memberId, 'alice');
  f.command('bob', 'respondHandoff', { classId: c.id, handoffId: h.id, action: 'accept' });
  const detail = f.store.classDetails('admin', c.id).classroom;
  assert.equal(detail.assignments[0].memberId, 'bob'); assert.equal(detail.captureLeases[0].active, false);
  assert.ok(detail.captureLeases[0].invalidatedAt);
});

test('administrator closing brakes admission without stopping recordings, unfinished observation or paused resume', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom(), studentIds = [c.students[0].id];
  for (const actor of ['alice', 'bob', 'late']) f.command(actor, 'joinClass', { classId: c.id });
  for (const actor of ['alice', 'bob']) f.command(actor, 'observationAction', { classId: c.id, action: 'start', localSessionId: `${actor}-session` });
  f.command('bob', 'observationAction', { classId: c.id, action: 'pause' });
  f.command('alice', 'claimStudents', { classId: c.id, studentIds });
  f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone', captureId: 'spans-closing' });
  rejects(() => f.command('alice', 'closeClass', { classId: c.id, confirmation: 'END_CLASS' }), 'ONLINE_FORBIDDEN');
  const closing = f.command('admin', 'closeClass', { classId: c.id, confirmation: 'END_CLASS' }).result;
  assert.equal(closing.status, 'closing'); assert.equal(closing.captureLeases[0].active, true);
  assert.equal(closing.members.find(item => item.memberId === 'late').reportedState, null);
  rejects(() => f.command('alice', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'late' }), 'ONLINE_CLOSED');
  rejects(() => f.command('late', 'observationAction', { classId: c.id, action: 'start' }), 'ONLINE_CLOSED');
  rejects(() => f.command('admin', 'joinClass', { classId: c.id }), 'ONLINE_CLOSED');
  f.command('bob', 'observationAction', { classId: c.id, action: 'start' });
  f.command('alice', 'finishCapture', { classId: c.id, deviceId: 'phone', captureId: 'spans-closing' });
  f.command('alice', 'beginCapture', { classId: c.id, studentIds, deviceId: 'phone', captureId: 'after-closing' });
  f.command('alice', 'finishCapture', { classId: c.id, deviceId: 'phone', captureId: 'after-closing' });
  f.command('alice', 'observationAction', { classId: c.id, action: 'complete' });
  f.command('bob', 'observationAction', { classId: c.id, action: 'complete' });
  assert.equal(f.store.classDetails('alice', c.id).classroom.status, 'closed');
  rejects(() => f.command('alice', 'observationAction', { classId: c.id, action: 'start' }), 'ONLINE_CLOSED');
  rejects(() => f.command('admin', 'updateClass', { classId: c.id, visibility: 'public' }), 'ONLINE_CLOSED');
});

test('presence is unknown until reported; pauses preserve responsibility and intervals survive reopen', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom(), studentIds = [c.students[0].id];
  f.command('alice', 'joinClass', { classId: c.id }); f.command('alice', 'claimStudents', { classId: c.id, studentIds });
  f.command('alice', 'observationAction', { classId: c.id, action: 'start', localSessionId: 'local-a' });
  f.clock.value += 60000; f.command('alice', 'observationAction', { classId: c.id, action: 'pause' });
  f.clock.value += 60000; f.command('alice', 'observationAction', { classId: c.id, action: 'start', localSessionId: 'local-a' });
  const beforePresence = f.store.workspace('alice').revision;
  f.command('alice', 'reportPresence', { classId: c.id, deviceId: 'phone', stage: 'P3', pendingUploads: 2 }, { expectedRevision: 0 });
  assert.equal(f.store.workspace('alice').revision, beforePresence);
  const detail = f.open().classDetails('alice', c.id).classroom, observer = detail.members[0];
  assert.equal(detail.assignments[0].memberId, 'alice'); assert.equal(observer.observation.intervals.length, 2);
  assert.notEqual(observer.observation.intervals[0].endAt, observer.observation.intervals[1].startAt);
  assert.equal(observer.reportedState.pendingUploads, 2); assert.equal(observer.reportedState.recording, undefined);
  assert.equal(observer.stage, 'P3');
  rejects(() => f.command('alice', 'observationAction', { classId: c.id, action: 'start', localSessionId: 'other-session' }), 'ONLINE_CONFLICT');
});

test('privileged idempotent response cannot be replayed after role demotion', t => {
  const f = fixture(t); f.initialize();
  f.command('admin', 'setRole', { memberId: 'alice', role: 'admin' });
  const request = { operationId: 'privileged-roster', expectedRevision: f.store.workspace('admin').revision,
    command: 'saveRoster', payload: { schoolName: '虚构校', className: '虚构班', students: [{ name: '虚构学生', number: 1 }] } };
  f.store.execute('admin', request); f.command('alice', 'setRole', { memberId: 'admin', role: 'observer' });
  rejects(() => f.store.execute('admin', request), 'ONLINE_FORBIDDEN');
});

test('offline initializer requires named existing member, grants once and leaves ASR credential bytes unchanged', async t => {
  const f = fixture(t), credentialsBefore = readFileSync(join(f.directory, 'team-members.json'));
  const initialized = await initializeOnlineAdmin({ directory: f.directory, memberId: 'admin' });
  assert.equal(initialized.member.id, 'admin'); assert.equal(initialized.member.role, 'admin');
  await assert.rejects(initializeOnlineAdmin({ directory: f.directory, memberId: 'alice' }), error => error.code === 'ONLINE_CONFLICT');
  assert.deepEqual(readFileSync(join(f.directory, 'team-members.json')), credentialsBefore);
  assert.equal(f.store.workspace('alice').member.role, 'observer');
});

test('online plans reuse actual 35 indicator ids and P0-P6 phases, rejecting guessed sequential ids', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom();
  const workspace = f.store.workspace('admin');
  assert.deepEqual(workspace.indicators.map(item => item.id), guidanceCatalog.indicators.map(item => item.id));
  assert.equal(workspace.indicators.length, 35); assert.ok(workspace.indicators.every(item => item.name && item.label === item.name));
  f.command('admin', 'updateClass', { classId: c.id, indicatorIds: ['U036', 'U037', 'U038'] });
  for (const invalid of ['U012', 'U016', 'U032', 'U039'])
    rejects(() => f.command('admin', 'updateClass', { classId: c.id, indicatorIds: [invalid] }), 'ONLINE_INVALID');
  f.command('alice', 'joinClass', { classId: c.id });
  assert.equal(f.store.classDetails('alice', c.id).classroom.members[0].stage, 'P0');
  rejects(() => f.command('alice', 'reportPresence', { classId: c.id, deviceId: 'phone', stage: 'game' }), 'ONLINE_INVALID');
  f.command('alice', 'reportPresence', { classId: c.id, deviceId: 'phone', stage: 'P4' });
  assert.equal(f.store.classDetails('alice', c.id).classroom.members[0].stage, 'P4');
});

test('store rejects symbolic-link ancestors before opening private database', t => {
  const f = fixture(t), target = join(f.directory, 'actual'), link = join(f.directory, 'linked');
  mkdirSync(target);
  // Windows directory junctions do not require developer-mode symbolic-link privileges.
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  rejects(() => openOnlineClassroomStore({ directory: join(link, 'nested'), members: f.members }), 'ONLINE_INVALID');
});

test('replayed capture admission cannot revive finished lease or bypass transferred ownership', t => {
  const f = fixture(t); f.initialize(); const c = f.classroom(), studentIds = [c.students[0].id];
  for (const actor of ['alice', 'bob']) f.command(actor, 'joinClass', { classId: c.id });
  f.command('alice', 'claimStudents', { classId: c.id, studentIds });
  f.command('alice', 'observationAction', { classId: c.id, action: 'start' });
  const request = { operationId: 'original-admission', expectedRevision: f.store.workspace('alice').revision,
    command: 'beginCapture', payload: { classId: c.id, studentIds, deviceId: 'phone', captureId: 'old-capture' } };
  f.store.execute('alice', request);
  assert.equal(f.store.execute('alice', request).result.active, true);
  f.command('alice', 'finishCapture', { classId: c.id, deviceId: 'phone', captureId: 'old-capture' });
  rejects(() => f.store.execute('alice', request), 'ONLINE_CONFLICT');
  const handoff = f.command('alice', 'sendHandoff', { classId: c.id, studentIds, toMemberId: 'bob' }).result;
  f.command('bob', 'respondHandoff', { classId: c.id, handoffId: handoff.id, action: 'accept' });
  rejects(() => f.store.execute('alice', request), 'ONLINE_FORBIDDEN');
});
