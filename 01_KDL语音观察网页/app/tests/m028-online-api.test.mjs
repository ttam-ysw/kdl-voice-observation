import test from 'node:test';
import assert from 'node:assert/strict';
import { onlineRoute, parseOnlineJson, dispatchOnlineRequest, onlineErrorResponse } from '../backend/m028-online-api.mjs';

test('online API allowlist permits only supported same-site paths and methods', () => {
  assert.equal(onlineRoute('/api/online/session', 'GET'), 'session');
  assert.equal(onlineRoute('/api/online/workspace', 'GET'), 'workspace');
  assert.equal(onlineRoute('/api/online/classes/class-123', 'GET'), 'class');
  assert.equal(onlineRoute('/api/online/commands', 'POST'), 'command');
  for (const path of ['/api/online/classes/../secret', '/api/online/classes/%2e', '/api/online/workspace?actor=admin', '/api/online/initialize-admin'])
    assert.equal(onlineRoute(path, 'GET'), null);
  assert.equal(onlineRoute('/api/online/commands', 'GET'), null);
  assert.equal(onlineRoute('/api/online/classes/class-1', 'DELETE'), null);
});

test('nested roster JSON allows repeated student fields but rejects duplicate keys, pollution and invalid UTF8', () => {
  const value = { command: 'saveRoster', payload: { students: [{ name: '甲', number: 1 }, { name: '乙', number: 2 }] } };
  assert.deepEqual(parseOnlineJson(Buffer.from(JSON.stringify(value))), value);
  for (const raw of ['{"payload":{"name":"a","name":"b"}}', '{"payload":{},"payload":{}}',
    '{"__proto__":{}}', '{"payload":{"constructor":{}}}', '{"name":'])
    assert.throws(() => parseOnlineJson(Buffer.from(raw)), error => error.code === 'ONLINE_INVALID');
  assert.throws(() => parseOnlineJson(Buffer.from([0xff])), error => error.code === 'ONLINE_INVALID');
});

test('dispatcher takes authenticated actor from transport, not caller payload, and session returns same CSRF channel', () => {
  const calls = [], store = {
    profile(actor) { calls.push(['profile', actor]); return { id: actor, role: 'observer', displayName: actor }; },
    workspace(actor) { calls.push(['workspace', actor]); return { revision: 4 }; },
    classDetails(actor, classroom) { calls.push(['class', actor, classroom]); return { revision: 4 }; },
    execute(actor, input) { calls.push(['execute', actor, input]); return { revision: 5 }; },
  };
  const session = dispatchOnlineRequest(store, { target: '/api/online/session', method: 'GET', actor: 'alice', csrfToken: 'fictional-csrf' });
  assert.equal(session.member.id, 'alice'); assert.equal(session.csrfToken, 'fictional-csrf');
  dispatchOnlineRequest(store, { target: '/api/online/workspace', method: 'GET', actor: 'alice' });
  dispatchOnlineRequest(store, { target: '/api/online/classes/class-1', method: 'GET', actor: 'alice' });
  dispatchOnlineRequest(store, { target: '/api/online/commands', method: 'POST', actor: 'alice', input: { actor: 'admin' } });
  assert.deepEqual(calls.at(-1), ['execute', 'alice', { actor: 'admin' }]);
  assert.equal(onlineErrorResponse(Error('secret database path')), null);
  assert.deepEqual(onlineErrorResponse({ code: 'ONLINE_CONFLICT', message: '刷新', status: 409 }),
    { status: 409, body: { ok: false, error: { code: 'ONLINE_CONFLICT', message: '刷新', automaticRetry: false } } });
});
