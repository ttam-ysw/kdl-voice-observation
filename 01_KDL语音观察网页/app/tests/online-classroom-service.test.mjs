import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as api from '../backend/core/online-classroom-api.mjs';
import * as compatibility from '../backend/m028-online-api.mjs';
import { executeOnlineClassroomRequest } from '../backend/core/online-classroom-service.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';

const capabilities = { sharedEvidence: true, interviews: true, guidance: false };
const commandRequest = (input, actor = 'alice') => ({ target: '/api/online/commands', method: 'POST', actor, input });

function fixture() {
  const calls = [];
  const result = { protocol: 'kdl.online.v1', revision: 7, result: {} };
  const ports = {
    store: {
      profile(actor) { calls.push(['profile', actor]); return { id: actor, displayName: actor, role: 'observer' }; },
      workspace(actor) { calls.push(['workspace', actor]); return { revision: 7, capabilities: { classroomManagement: true, sharedEvidence: false, futureFlag: true } }; },
      classDetails(actor, classId) { calls.push(['class', actor, classId]); return { revision: 7, classroom: { id: classId } }; },
      execute(actor, input) { calls.push(['execute', actor, input]); return result; },
    },
    interviews: { refreshContext(classId) { calls.push(['interviews', classId]); } },
    guidance: { schedule(actor, classId) { calls.push(['guidance', actor, classId]); } },
    capabilities,
  };
  return { calls, result, ports };
}

test('legacy API entry exports the exact generated parser, router, dispatcher and error functions', () => {
  assert.deepEqual(Object.keys(compatibility).sort(), ['dispatchOnlineRequest', 'onlineErrorResponse', 'onlineRoute', 'parseOnlineJson']);
  for (const key of Object.keys(compatibility)) assert.equal(compatibility[key], api[key]);
});

test('only exact original routes and methods are accepted, including original ID bounds', () => {
  const routes = [['/api/online/session', 'GET', 'session'], ['/api/online/workspace', 'GET', 'workspace'],
    ['/api/online/classes/' + 'a'.repeat(160), 'GET', 'class'], ['/api/online/commands', 'POST', 'command']];
  for (const [target, method, route] of routes) assert.equal(api.onlineRoute(target, method), route);
  for (const target of ['/app/api/online/session', '/api/online/session/', '/api/online/session?actor=admin',
    '/api/online/classes/' + 'a'.repeat(161), '/api/online/classes/_hidden', '/api/online/classes/%61',
    '/api/online/classes/../private', '/api/online/initialize-admin']) assert.equal(api.onlineRoute(target, 'GET'), null);
  for (const method of ['get', 'HEAD', 'POST', 'DELETE', 'OPTIONS']) assert.equal(api.onlineRoute('/api/online/session', method), null);
});

test('JSON lexer permits sibling roster keys and scalar JSON, rejecting decoded duplicates and deep input', () => {
  const valid = '{"students":[{"name":"甲"},{"name":"乙"}],"text":"{ name: ignored }"}';
  assert.deepEqual(api.parseOnlineJson(Buffer.from(valid)), JSON.parse(valid));
  for (const raw of ['null', 'false', '3', '"manual text"']) assert.deepEqual(api.parseOnlineJson(Buffer.from(raw)), JSON.parse(raw));
  assert.doesNotThrow(() => api.parseOnlineJson(Buffer.from('['.repeat(32) + '0' + ']'.repeat(32))));
  for (const raw of ['{"a":1,"\\u0061":2}', '{"nested":{"constructor":0}}', '{"__proto__":{}}',
    '{"prototype":0}', '['.repeat(33) + '0' + ']'.repeat(33), '{"value":NaN}', '{"unfinished":']) {
    assert.throws(() => api.parseOnlineJson(Buffer.from(raw)), { code: 'ONLINE_INVALID', status: 400 });
  }
  assert.throws(() => api.parseOnlineJson(new Uint8Array([0xff])), { code: 'ONLINE_INVALID', status: 400 });
});

test('session and classroom readbacks use only trusted actor and original CSRF channel', () => {
  const { calls, ports } = fixture();
  const session = executeOnlineClassroomRequest(ports, {
    target: '/api/online/session', method: 'GET', actor: 'alice', csrfToken: 'original-csrf', input: { actor: 'admin' },
  });
  assert.deepEqual(session, { protocol: 'kdl.online.v1', member: { id: 'alice', displayName: 'alice', role: 'observer' }, csrfToken: 'original-csrf' });
  executeOnlineClassroomRequest(ports, { target: '/api/online/classes/class-1', method: 'GET', actor: 'bob' });
  assert.deepEqual(calls, [['profile', 'alice'], ['class', 'bob', 'class-1']]);
});

test('workspace projects configured capabilities without removing future store flags', () => {
  const { ports, calls } = fixture();
  const value = executeOnlineClassroomRequest(ports, { target: '/api/online/workspace', method: 'GET', actor: 'alice' });
  assert.deepEqual(value.capabilities, { classroomManagement: true, sharedEvidence: true, futureFlag: true, interviews: true, guidance: false });
  assert.deepEqual(calls, [['workspace', 'alice']]);
});

test('successful command dispatches once and preserves hook order, actor and original input identity', () => {
  const { ports, calls, result } = fixture();
  const input = { operationId: 'original-operation', command: 'reportPresence', actor: 'admin', payload: { classId: 'class-1' } };
  assert.equal(executeOnlineClassroomRequest(ports, commandRequest(input)), result);
  assert.deepEqual(calls, [['execute', 'alice', input], ['interviews', 'class-1'], ['guidance', 'alice', 'class-1']]);
  assert.equal(calls[0][2], input);
});

test('optional post-commit hooks fail independently without rejecting or retrying accepted command', () => {
  const { ports, calls, result } = fixture();
  ports.interviews.refreshContext = classId => { calls.push(['interviews-failed', classId]); throw Error('FICTIONAL_CONTEXT_FAILURE'); };
  ports.guidance.schedule = (actor, classId) => { calls.push(['guidance-failed', actor, classId]); throw Error('FICTIONAL_SCHEDULE_FAILURE'); };
  assert.equal(executeOnlineClassroomRequest(ports, commandRequest({ payload: { classId: 'class-1' } })), result);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.slice(1), [['interviews-failed', 'class-1'], ['guidance-failed', 'alice', 'class-1']]);
});

test('rejected unknown input propagates original error without any post-commit hook', () => {
  const { ports, calls } = fixture(), failure = Object.assign(Error('原冲突'), { code: 'ONLINE_CONFLICT', status: 409 });
  const input = { payload: { classId: 'class-1' } };
  ports.store.execute = (actor, value) => { calls.push(['rejected', actor, value]); throw failure; };
  assert.throws(() => executeOnlineClassroomRequest(ports, commandRequest(input)), error => error === failure);
  assert.deepEqual(calls, [['rejected', 'alice', input]]);
  assert.deepEqual(api.onlineErrorResponse(failure), { status: 409, body: { ok: false, error: { code: 'ONLINE_CONFLICT', message: '原冲突', automaticRetry: false } } });
});

test('global commands and absent optional services do not invent a class or derived call', () => {
  const { ports, calls, result } = fixture();
  assert.equal(executeOnlineClassroomRequest(ports, commandRequest({ command: 'saveRoster', payload: {} })), result);
  assert.deepEqual(calls, [['execute', 'alice', { command: 'saveRoster', payload: {} }]]);
  assert.equal(executeOnlineClassroomRequest({ store: ports.store, capabilities }, commandRequest({ payload: { classId: 'class-1' } })), result);
});

test('unknown route never touches store or hooks and unrelated errors are not exposed', () => {
  const { ports, calls } = fixture();
  assert.throws(() => executeOnlineClassroomRequest(ports, { target: '/api/online/commands', method: 'GET', actor: 'alice' }), /ONLINE_ROUTE_NOT_FOUND/);
  assert.deepEqual(calls, []);
  for (const error of [null, 3, 'ONLINE_INVALID', Error('private sqlite path'), { code: 'OTHER_INVALID', status: 400 },
    { code: 'ONLINE_INVALID', status: '400' }, { code: 'ONLINE_INVALID', status: 400.5 }]) assert.equal(api.onlineErrorResponse(error), null);
});

test('SQLite receipt replay preserves one transaction while retaining original accepted-command hooks', t => {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-online-application-fictional-'));
  const members = { active(id) { assert.equal(id, 'alice'); }, list() { return [{ id: 'alice' }]; } };
  const store = openOnlineClassroomStore({ directory, members, now: () => Date.parse('2026-10-17T00:00:00Z') });
  t.after(() => store.close());
  store.initializeAdmin('alice');
  const calls = [], ports = { store, capabilities,
    interviews: { refreshContext(classId) { calls.push(['interviews', classId]); } },
    guidance: { schedule(actor, classId) { calls.push(['guidance', actor, classId]); } },
  };
  const run = (operationId, command, payload) => executeOnlineClassroomRequest(ports, commandRequest({
    operationId, expectedRevision: store.workspace('alice').revision, command, payload,
  }));
  const roster = run('fictional-roster', 'saveRoster', { schoolName: '虚构测试校', className: '虚构测试班',
    students: [{ number: 1, name: '虚构学生甲' }] }).result;
  const classroom = run('fictional-classroom', 'createClass', { title: '虚构足球课', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), plannedStartAt: '2026-10-17T02:00:00Z',
    plannedEndAt: '2026-10-17T02:40:00Z', indicatorIds: ['U001'], visibility: 'public' }).result;
  assert.deepEqual(calls, []);
  const input = { operationId: 'fictional-update', expectedRevision: store.workspace('alice').revision,
    command: 'updateClass', payload: { classId: classroom.id, title: '虚构更正课名' } };
  const accepted = executeOnlineClassroomRequest(ports, commandRequest(input));
  const revision = store.workspace('alice').revision;
  assert.deepEqual(executeOnlineClassroomRequest(ports, commandRequest(input)), accepted);
  assert.equal(store.workspace('alice').revision, revision);
  assert.deepEqual(calls, [['interviews', classroom.id], ['guidance', 'alice', classroom.id],
    ['interviews', classroom.id], ['guidance', 'alice', classroom.id]]);
  assert.throws(() => executeOnlineClassroomRequest(ports, commandRequest({ ...input,
    payload: { ...input.payload, title: '改变同一操作内容' } })), { code: 'ONLINE_CONFLICT' });
  assert.equal(calls.length, 4);
});
