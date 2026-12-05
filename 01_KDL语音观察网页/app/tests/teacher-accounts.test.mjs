import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { dispatchOnlineRequest, onlineRoute } from '../backend/core/online-classroom-api.mjs';
import { executeOnlineClassroomRequest } from '../backend/core/online-classroom-service.mjs';
import { openWriterMaintenance, joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-teacher-account-fictional-'));
  const tokens = Object.fromEntries(['admin', 'observer', 'secondAdmin'].map(id => [id, changeMember(directory, 'create', id).token]));
  const original = readFileSync(join(directory, 'team-members.json'), 'utf8');
  const members = openMembers(directory), clock = { value: Date.parse('2026-10-20T10:00:00Z') }, stores = [];
  const open = () => { const store = openOnlineClassroomStore({ directory, members, now: () => clock.value }); stores.push(store); return store; };
  const store = open(); store.initializeAdmin('admin');
  t.after(() => { for (const instance of stores.reverse()) try { instance.close(); } catch {} });
  const command = (actor, name, payload) => store.execute(actor, { operationId: randomUUID(), expectedRevision: store.workspace(actor).revision, command: name, payload });
  const create = (extra = {}) => ({ operationId: randomUUID(), command: 'createTeacher', payload: { displayName: '虚构林老师', username: 'teacher.lin', password: 'Fictional-Password-42' }, ...extra });
  return { directory, original, tokens, members, clock, store, open, command, create };
}
const error = code => item => item.code === code;

test('new teacher commits one observer identity shared by classroom and TGMD without changing legacy member bytes', async t => {
  const f = fixture(t), request = f.create(), result = await f.store.accounts.execute('admin', request);
  assert.equal(result.protocol, 'kdl.accounts.v1'); assert.equal(result.account.role, 'observer');
  const id = result.account.id;
  assert.equal(f.store.workspace(id).member.displayName, '虚构林老师');
  assert.equal(f.store.tgmd.workspace(id).protocol, 'kdl.tgmd.v1');
  assert.ok(f.members.list().some(member => member.id === id));
  assert.equal(readFileSync(join(f.directory, 'team-members.json'), 'utf8'), f.original);
  const session = await f.store.accounts.login({ username: 'TEACHER.LIN', password: request.payload.password });
  assert.equal(f.members.authenticate(session.token), id);
  assert.throws(() => f.members.authenticateLegacy(session.token), error('UNAUTHORIZED'));
  const db = new DatabaseSync(f.store.path, { readOnly: true });
  try { const persisted = JSON.stringify(['teacher_accounts', 'teacher_account_sessions', 'teacher_account_operations'].map(table => db.prepare('SELECT * FROM ' + table).all()));
    assert.ok(!persisted.includes(request.payload.password)); assert.ok(!persisted.includes(session.token));
  } finally { db.close(); }
});

test('existing account credential binding retains id, role, records and disables its legacy link; reset invalidates old sessions', async t => {
  const f = fixture(t); f.command('admin', 'setRole', { memberId: 'observer', role: 'admin', displayName: '原老师' });
  const bind = { operationId: randomUUID(), command: 'setCredentials', payload: { memberId: 'observer', username: 'old.teacher', password: 'Initial-Password-1' } };
  const result = await f.store.accounts.execute('admin', bind); assert.equal(result.account.id, 'observer'); assert.equal(result.account.role, 'admin');
  assert.equal(f.store.profile('observer').displayName, '原老师');
  assert.throws(() => f.members.authenticate(f.tokens.observer), error('UNAUTHORIZED'));
  const oldSession = await f.store.accounts.login({ username: 'old.teacher', password: bind.payload.password });
  await f.store.accounts.execute('admin', { ...bind, operationId: randomUUID(), payload: { ...bind.payload, username: 'updated.teacher', password: 'Updated-Password-2' } });
  assert.throws(() => f.members.authenticate(oldSession.token), error('UNAUTHORIZED'));
  await assert.rejects(f.store.accounts.login({ username: 'old.teacher', password: bind.payload.password }), error('ONLINE_ACCOUNT_AUTH_FAILED'));
  const current = await f.store.accounts.login({ username: 'updated.teacher', password: 'Updated-Password-2' });
  assert.equal(f.members.authenticate(current.token), 'observer');
  assert.equal(readFileSync(join(f.directory, 'team-members.json'), 'utf8'), f.original);
  assert.equal(f.members.authenticate(f.tokens.admin), 'admin');
});

test('offline revocation cannot be resurrected by password directory, login, or an existing SQL session', async t => {
  const f = fixture(t); await f.store.accounts.execute('admin', { operationId: randomUUID(), command: 'setCredentials', payload: { memberId: 'observer', username: 'legacy.teacher', password: 'Fictional-Password-3' } });
  const session = await f.store.accounts.login({ username: 'legacy.teacher', password: 'Fictional-Password-3' });
  changeMember(f.directory, 'revoke', 'observer');
  assert.throws(() => f.members.authenticate(session.token), error('UNAUTHORIZED'));
  assert.throws(() => f.store.profile('observer'), error('UNAUTHORIZED'));
  assert.ok(!f.members.list().some(member => member.id === 'observer'));
  await assert.rejects(f.store.accounts.login({ username: 'legacy.teacher', password: 'Fictional-Password-3' }), error('ONLINE_ACCOUNT_AUTH_FAILED'));
});

test('original operation replay has one account and does not reapply a later-reset credential', async t => {
  const f = fixture(t), request = f.create(), first = await f.store.accounts.execute('admin', request);
  await f.store.accounts.execute('admin', { operationId: randomUUID(), command: 'setCredentials', payload: { memberId: first.account.id, username: 'new.login', password: 'New-Password-987' } });
  assert.deepEqual(await f.store.accounts.execute('admin', request), first);
  assert.equal(f.store.accounts.list('admin').accounts.filter(member => member.id === first.account.id).length, 1);
  assert.deepEqual(f.store.accounts.resolve('admin', request.operationId), { ...first, outcome: 'confirmed' });
  await assert.rejects(f.store.accounts.execute('admin', { ...request, payload: { ...request.payload, password: 'Different-Password-99' } }), error('ONLINE_CONFLICT'));
  await assert.rejects(f.store.accounts.login({ username: request.payload.username, password: request.payload.password }), error('ONLINE_ACCOUNT_AUTH_FAILED'));
  assert.equal((await f.store.accounts.login({ username: 'new.login', password: 'New-Password-987' })).memberId, first.account.id);
});

test('concurrent same-operation calls across original store instances return one receipt and account', async t => {
  const f = fixture(t), second = f.open(), request = f.create();
  const [a, b] = await Promise.all([f.store.accounts.execute('admin', request), second.accounts.execute('admin', structuredClone(request))]);
  assert.deepEqual(a, b); assert.equal(f.store.accounts.list('admin').accounts.filter(member => member.username === request.payload.username).length, 1);
  second.close(); const session = await f.store.accounts.login({ username: request.payload.username, password: request.payload.password });
  assert.equal(f.members.authenticate(session.token), a.account.id);
});

test('username uniqueness is canonical and two parallel creates cannot overwrite an account', async t => {
  const f = fixture(t), first = f.create(), second = f.create({ payload: { ...first.payload, username: 'TEACHER.LIN', displayName: '另一个同名老师' } });
  const results = await Promise.allSettled([f.store.accounts.execute('admin', first), f.store.accounts.execute('admin', second)]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.find(item => item.status === 'rejected').reason.code, 'ONLINE_ACCOUNT_EXISTS');
  assert.equal(f.store.accounts.list('admin').accounts.filter(member => member.username === 'teacher.lin').length, 1);
});

test('observer cannot list/create/reset/reconcile accounts and admin privilege is rechecked after password derivation', async t => {
  const f = fixture(t);
  assert.throws(() => f.store.accounts.list('observer'), error('ONLINE_FORBIDDEN'));
  assert.throws(() => f.store.accounts.resolve('observer', 'missing'), error('ONLINE_FORBIDDEN'));
  await assert.rejects(f.store.accounts.execute('observer', f.create()), error('ONLINE_FORBIDDEN'));
  f.command('admin', 'setRole', { memberId: 'secondAdmin', role: 'admin' });
  const request = f.create(), pending = f.store.accounts.execute('admin', request);
  f.command('secondAdmin', 'setRole', { memberId: 'admin', role: 'observer' });
  await assert.rejects(pending, error('ONLINE_FORBIDDEN'));
  assert.equal(f.store.accounts.list('secondAdmin').accounts.some(member => member.username === request.payload.username), false);
});

test('failed receipt persistence rolls back new identity and role together', async t => {
  const f = fixture(t), db = new DatabaseSync(f.store.path);
  try { db.exec("CREATE TRIGGER fictional_reject_account BEFORE INSERT ON teacher_account_operations BEGIN SELECT RAISE(ABORT,'FICTIONAL_RECEIPT_FAILURE'); END");
    await assert.rejects(f.store.accounts.execute('admin', f.create()), /FICTIONAL_RECEIPT_FAILURE/);
    assert.equal(f.store.accounts.list('admin').accounts.length, 3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM teacher_accounts').get().n, 0);
    assert.equal(JSON.parse(db.prepare('SELECT data FROM online_state').get().data).roles.filter(member => member.memberId.startsWith('teacher-')).length, 0);
  } finally { db.close(); }
});

test('revoked caller session cannot commit an account request admitted before asynchronous password work', async t => {
  const f = fixture(t), request = f.create(); let allowed = true;
  const pending = f.store.accounts.execute('admin', request, () => { if (!allowed) throw Object.assign(Error('caller-session-revoked'), { code: 'UNAUTHORIZED' }); });
  allowed = false; await assert.rejects(pending, error('UNAUTHORIZED'));
  assert.equal(f.store.accounts.resolve('admin', request.operationId).outcome, 'not_found');
  assert.equal(f.store.accounts.list('admin').accounts.some(account => account.username === request.payload.username), false);
});

test('session expiration and logout are server enforced; role/display name edits preserve login identity', async t => {
  const f = fixture(t), request = f.create(), account = (await f.store.accounts.execute('admin', request)).account;
  const login = () => f.store.accounts.login({ username: request.payload.username, password: request.payload.password });
  const first = await login(); f.command('admin', 'setRole', { memberId: account.id, role: 'admin', displayName: '改名老师' });
  assert.equal(f.members.authenticate(first.token), account.id); assert.equal(f.store.profile(account.id).displayName, '改名老师');
  f.store.accounts.logout(first.token); assert.throws(() => f.members.authenticate(first.token), error('UNAUTHORIZED'));
  const next = await login(); f.clock.value += 7 * 86400000;
  assert.throws(() => f.members.authenticate(next.token), error('UNAUTHORIZED'));
  assert.equal((await login()).memberId, account.id);
});

test('standalone identity checks and cold reopened stores recognize password users without enabling old links or writing auth state', async t => {
  const f = fixture(t), request = f.create(), result = await f.store.accounts.execute('admin', request);
  const session = await f.store.accounts.login({ username: request.payload.username, password: request.payload.password });
  await f.store.accounts.execute('admin', { operationId: randomUUID(), command: 'setCredentials', payload: { memberId: 'observer', username: 'bound.legacy', password: 'Bound-Legacy-111' } });
  const unbound = openMembers(f.directory, { now: () => f.clock.value }), db = new DatabaseSync(f.store.path, { readOnly: true });
  try {
    const logical = () => JSON.stringify(['teacher_accounts', 'teacher_account_sessions', 'teacher_account_operations'].map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()));
    const before = logical();
    unbound.active(result.account.id); assert.equal(unbound.authenticate(session.token), result.account.id);
    assert.ok(unbound.list().some(member => member.id === result.account.id));
    assert.throws(() => unbound.authenticateLegacy(f.tokens.observer), error('UNAUTHORIZED'));
    assert.throws(() => unbound.authenticateLegacy(session.token), error('UNAUTHORIZED'));
    assert.equal(logical(), before);
  } finally { db.close(); }
  f.store.close(); assert.equal(unbound.authenticate(session.token), result.account.id);
  const reopened = f.open(); assert.equal(reopened.profile(result.account.id).role, 'observer');
  assert.equal(f.members.authenticate(session.token), result.account.id);
});

test('new routes use the original actor, preserve synchronous old routes and do not run derived hooks', async t => {
  const f = fixture(t), request = f.create(), calls = [];
  assert.equal(onlineRoute('/api/online/accounts', 'GET'), 'accounts');
  assert.equal(onlineRoute('/api/online/accounts/commands', 'POST'), 'accountCommand');
  assert.equal(onlineRoute('/api/online/accounts/operations/x-1', 'GET'), 'accountOperation');
  assert.equal(onlineRoute('/api/online/accounts?actor=admin', 'GET'), null);
  const response = await executeOnlineClassroomRequest({ store: f.store, capabilities: {}, interviews: { refreshContext() { calls.push('interviews'); } }, guidance: { schedule() { calls.push('guidance'); } } }, { target: '/api/online/accounts/commands', method: 'POST', actor: 'admin', input: request });
  assert.equal(response.account.username, request.payload.username); assert.deepEqual(calls, []);
  assert.equal(dispatchOnlineRequest(f.store, { target: '/api/online/session', method: 'GET', actor: 'admin' }).protocol, 'kdl.online.v1');
  assert.equal(dispatchOnlineRequest(f.store, { target: '/api/online/accounts/operations/not-found', method: 'GET', actor: 'admin' }).outcome, 'not_found');
});

test('safe-stop blocks all credential/session writers including in-flight scrypt without blocking read-only verification', async t => {
  const f = fixture(t), request = f.create(), account = (await f.store.accounts.execute('admin', request)).account;
  const session = await f.store.accounts.login({ username: request.payload.username, password: request.payload.password });
  const runtime = openWriterMaintenance({ inventory: { stateDirectory: f.directory }, dataNamespace: 'fictional-accounts', origin: 'https://127.0.0.1:9443' });
  const participant = joinCollectionWriters(f.directory, 'https-host'); participant.bind({ freezeAdmission() {}, async settle() {} });
  t.after(() => runtime.close());
  const pending = f.store.accounts.execute('admin', f.create({ payload: { ...request.payload, username: 'late.teacher' } }));
  const proof = await runtime.freeze({ operationId: 'account-safe-stop' });
  await assert.rejects(pending, error('COLLECTION_MAINTENANCE_BUSY'));
  assert.equal(f.members.authenticate(session.token), account.id);
  assert.equal(f.store.accounts.resolve('admin', request.operationId).outcome, 'confirmed');
  assert.throws(() => f.store.accounts.logout(session.token), error('COLLECTION_MAINTENANCE_BUSY'));
  await assert.rejects(f.store.accounts.login({ username: request.payload.username, password: request.payload.password }), error('COLLECTION_MAINTENANCE_BUSY'));
  runtime.release(proof);
});
