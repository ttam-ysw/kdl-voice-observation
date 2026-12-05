import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createPinia, setActivePinia } from 'pinia';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { executeOnlineClassroomRequest } from '../backend/core/online-classroom-service.mjs';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-command-reconcile-fictional-'));
  const accounts = new Set(['admin', 'alice', 'bob']);
  const members = { active(id) { if (!accounts.has(id)) throw Object.assign(Error('revoked'), { code: 'UNAUTHORIZED' }); }, list: () => [...accounts].map(id => ({ id })) };
  const opened = [], open = () => { const value = openOnlineClassroomStore({ directory, members, now: () => Date.parse('2026-10-18T00:00:00Z') }); opened.push(value); return value; };
  const store = open(); t.after(() => opened.forEach(value => { try { value.close(); } catch {} })); store.initializeAdmin('admin');
  const envelope = (command, payload, actor = 'alice') => ({ operationId: randomUUID(), expectedRevision: store.workspace(actor).revision, command, payload });
  const execute = (command, payload, actor = 'alice') => store.execute(actor, envelope(command, payload, actor)).result;
  const roster = execute('saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构学生', number: '1' }] }, 'admin');
  const classroom = execute('createClass', { title: '无收费恢复测试', rosterId: roster.id, studentIds: roster.students.map(row => row.id), plannedStartAt: '2026-10-18T01:00:00Z', plannedEndAt: '2026-10-18T02:00:00Z', indicatorIds: ['U001'], visibility: 'public' }, 'admin');
  execute('joinClass', { classId: classroom.id });
  const presence = (stage = 'P1') => envelope('reportPresence', { classId: classroom.id, deviceId: 'fictional-device', stage, recording: false });
  const stage = () => store.classDetails('alice', classroom.id).classroom.members.find(row => row.memberId === 'alice').stage;
  const hooks = [], ports = { store, capabilities: { sharedEvidence: false, interviews: false, guidance: false }, interviews: { refreshContext: id => hooks.push(['interview', id]) }, guidance: { schedule: (actor, id) => hooks.push(['guidance', actor, id]) } };
  const reconcile = input => executeOnlineClassroomRequest(ports, { target: '/api/online/commands/reconcile', method: 'POST', actor: 'alice', input });
  return { directory, accounts, store, open, envelope, execute, classroom, presence, stage, hooks, reconcile };
}
const response = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
async function client(f, journal, intercept = () => undefined) {
  setActivePinia(createPinia()); const writes = [], reads = [];
  const api = new ApiClient(async (path, init) => {
    const body = init.body && JSON.parse(init.body);
    if (path === '/api/online/commands') writes.push(body);
    if (path.endsWith('/reconcile')) reads.push(body);
    const supplied = await intercept(path, body); if (supplied) return supplied;
    if (path.endsWith('/session')) return response({ protocol: 'kdl.online.v1', csrfToken: 'fictional-csrf' });
    if (path.endsWith('/workspace')) return response(f.store.workspace('alice'));
    if (path.startsWith('/api/online/classes/')) return response(f.store.classDetails('alice', f.classroom.id));
    if (path.endsWith('/reconcile')) return response(f.reconcile(body));
    if (path.endsWith('/commands')) return response(f.store.execute('alice', body));
    throw Error('unexpected route');
  });
  const store = useClassroomStore(); store.configure(api, journal); await store.refresh(); return { store, writes, reads };
}
async function lostPresence(f, journal, committed = true) {
  const original = f.presence(); const first = await client(f, journal, (path, body) => {
    if (path.endsWith('/commands')) { if (committed) f.store.execute('alice', body); throw Error('fictional lost response'); }
  });
  await assert.rejects(first.store.command(original.command, original.payload)); return first.writes[0];
}
test('committed original receipt is read without applying it again or scheduling hooks', t => {
  const f = fixture(t), old = f.presence('P1'), receipt = f.store.execute('alice', old);
  f.store.execute('alice', f.presence('P3')); const revision = f.store.workspace('alice').revision;
  const found = f.reconcile(old); assert.equal(found.outcome, 'confirmed'); assert.deepEqual(found.response, receipt);
  assert.equal(f.stage(), 'P3'); assert.equal(f.store.workspace('alice').revision, revision); assert.deepEqual(f.hooks, []);
});
test('absent presence is fenced atomically, survives reopen and rejects delayed original and changed payload', t => {
  const f = fixture(t), old = f.presence(), stage = f.stage(), revision = f.store.workspace('alice').revision;
  assert.equal(f.reconcile(old).outcome, 'retired'); assert.equal(f.stage(), stage);
  assert.equal(f.store.workspace('alice').revision, revision); assert.deepEqual(f.hooks, []);
  const reopened = f.open(); assert.equal(reopened.reconcile('alice', old).outcome, 'retired');
  assert.throws(() => reopened.execute('alice', old), { code: 'ONLINE_CONFLICT' });
  assert.throws(() => reopened.reconcile('alice', { ...old, payload: { ...old.payload, stage: 'P3' } }), { code: 'ONLINE_CONFLICT' });
  f.store.execute('alice', f.presence('P3')); assert.throws(() => reopened.execute('alice', old), { code: 'ONLINE_CONFLICT' }); assert.equal(f.stage(), 'P3');
  const db = new DatabaseSync(f.store.path); t.after(() => db.close()); const state = JSON.parse(db.prepare('SELECT data FROM online_state').get().data);
  const fence = state.receipts.find(row => row.operationId === old.operationId);
  assert.equal(fence.retiredPresence, true); assert.equal(fence.response, undefined); assert.ok(fence.signature.startsWith('retired-presence-v1:'));
});
test('missing admission and ordinary commands remain unknown without changing business state', t => {
  const f = fixture(t); for (const [command, payload] of [['beginCapture', { classId: f.classroom.id, deviceId: 'd', captureId: 'c', studentIds: [] }], ['observationAction', { classId: f.classroom.id, action: 'start' }], ['joinClass', { classId: f.classroom.id }]]) {
    assert.equal(f.reconcile(f.envelope(command, payload)).outcome, 'unknown');
  }
  assert.equal(f.store.classDetails('alice', f.classroom.id).classroom.captureLeases.length, 0); assert.deepEqual(f.hooks, []);
});
test('wrong actor, changed payload, revoked account and invalid presence cannot acquire a usable proof', t => {
  const f = fixture(t), old = f.presence(); f.store.execute('alice', old);
  assert.throws(() => f.store.reconcile('bob', old), { code: 'ONLINE_FORBIDDEN' });
  assert.throws(() => f.reconcile({ ...old, payload: { ...old.payload, stage: 'P3' } }), { code: 'ONLINE_CONFLICT' });
  assert.throws(() => f.reconcile({ ...f.presence(), payload: { ...old.payload, stage: 'invalid' } }), { code: 'ONLINE_INVALID' });
  f.accounts.delete('alice'); assert.throws(() => f.reconcile(old), { code: 'UNAUTHORIZED' });
});
test('administrator receipt is not disclosed after role demotion', t => {
  const f = fixture(t); f.execute('setRole', { memberId: 'alice', role: 'admin' }, 'admin');
  const old = f.envelope('saveRoster', { schoolName: '私有', className: '虚构', students: [{ name: '甲', number: 1 }] }); f.store.execute('alice', old);
  f.execute('setRole', { memberId: 'alice', role: 'observer' }, 'admin'); assert.throws(() => f.reconcile(old), { code: 'ONLINE_FORBIDDEN' });
});
for (const committed of [true, false]) test(`Pinia reload resolves ${committed ? 'committed' : 'missing'} old presence before changed heartbeat and new phase`, async t => {
  const f = fixture(t), journal = createMemoryCommandJournal(), old = await lostPresence(f, journal, committed);
  const next = await client(f, createMemoryCommandJournal(journal.state));
  await next.store.command('reportPresence', { classId: f.classroom.id, deviceId: old.payload.deviceId, recording: false, pendingProcessing: 2 });
  await next.store.command('reportPresence', { ...old.payload, stage: 'P3' });
  assert.equal(next.reads.length, 1); assert.deepEqual(next.reads[0], old); assert.equal(next.writes.length, 2);
  assert.ok(next.writes.every(row => row.operationId !== old.operationId)); assert.equal(f.stage(), 'P3'); assert.equal((await next.store.pendingCommands()).length, 0);
  assert.equal([...journal.state.rows.values()][0].status, committed ? 'confirmed' : 'rejected'); assert.deepEqual(f.hooks, []);
});
test('manual read settles original journal without command re-execution', async t => {
  const f = fixture(t), journal = createMemoryCommandJournal(); await lostPresence(f, journal);
  const next = await client(f, journal); const [entry] = await next.store.pendingCommands();
  assert.equal((await next.store.readCommand(entry)).status, 'confirmed'); assert.equal(next.writes.length, 0); assert.equal((await next.store.pendingCommands()).length, 0);
});
for (const outcome of ['confirmed', 'rejected']) test(`failed durable ${outcome} confirmation cannot free the old slot`, async t => {
  const f = fixture(t), journal = createMemoryCommandJournal(), old = await lostPresence(f, journal, outcome === 'confirmed');
  journal.state.failCommit = status => status === outcome;
  const next = await client(f, journal); await assert.rejects(next.store.command('reportPresence', { ...old.payload, stage: 'P3' }));
  assert.equal(next.writes.length, 0); assert.equal((await next.store.pendingCommands()).length, 1);
  journal.state.failCommit = null; await next.store.command('reportPresence', { ...old.payload, stage: 'P3' }); assert.equal(f.stage(), 'P3'); assert.equal(next.writes.length, 1);
});
for (const fault of ['offline', 'wrong-id', 'unsupported']) test(`${fault} reconciliation preserves original pending request and dispatches nothing new`, async t => {
  const f = fixture(t), journal = createMemoryCommandJournal(), old = await lostPresence(f, journal);
  const next = await client(f, journal, (path, body) => {
    if (!path.endsWith('/reconcile')) return;
    if (fault === 'offline') throw Error('fictional offline');
    if (fault === 'unsupported') return new Response(JSON.stringify({ error: { code: 'ONLINE_UNAVAILABLE' } }), { status: 503 });
    return response({ ...f.reconcile(body), operationId: 'wrong-id' });
  });
  await assert.rejects(next.store.command('reportPresence', { ...old.payload, stage: 'P3' })); assert.equal(next.writes.length, 0);
  assert.deepEqual((await next.store.pendingCommands())[0].body, old);
});
test('account change while reconciliation is in flight cannot settle the former owner journal', async t => {
  const f = fixture(t), journal = createMemoryCommandJournal(), old = await lostPresence(f, journal);
  let release, arrived; const gate = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { arrived = resolve; });
  const next = await client(f, journal, async path => { if (path.endsWith('/reconcile')) { arrived(); await gate; } });
  const pending = next.store.command('reportPresence', { ...old.payload, stage: 'P3' }), rejected = assert.rejects(pending);
  await started; next.store.clear(); release(); await rejected; assert.equal(next.writes.length, 0); assert.equal([...journal.state.rows.values()][0].status, 'unknown');
});
test('a confirmed historical admission remains query-only and cannot start recording again', async t => {
  const f = fixture(t), journal = createMemoryCommandJournal(); f.execute('claimStudents', { classId: f.classroom.id, studentIds: f.classroom.students.map(row => row.id) });
  f.execute('observationAction', { classId: f.classroom.id, action: 'start' });
  const body = f.envelope('beginCapture', { classId: f.classroom.id, deviceId: 'd', captureId: 'capture-old', studentIds: f.classroom.students.map(row => row.id) });
  const first = await client(f, journal, (path, input) => { if (path.endsWith('/commands')) { f.store.execute('alice', input); throw Error('lost'); } });
  await assert.rejects(first.store.command(body.command, body.payload, { operationId: body.operationId }));
  f.execute('finishCapture', { classId: f.classroom.id, deviceId: 'd', captureId: 'capture-old' });
  const next = await client(f, journal); await next.store.readCommand((await next.store.pendingCommands())[0]);
  await assert.rejects(next.store.command(body.command, body.payload, { operationId: body.operationId }), { code: 'COMMAND_QUERY_ONLY' }); assert.equal(next.writes.length, 0);
  assert.equal(f.store.classDetails('alice', f.classroom.id).classroom.captureLeases[0].active, false);
});
