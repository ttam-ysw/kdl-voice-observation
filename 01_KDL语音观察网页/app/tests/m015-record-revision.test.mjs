import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecordRevisionController } from '../frontend/record-revision-controller.js';

function setup({ execute, readOperation } = {}) {
  const commands = []; let refreshes = 0, changes = 0, sequence = 0;
  const data = {
    async execute(_sessionId, command) { commands.push(structuredClone(command)); return execute ? execute(command, commands.length) : { snapshot: {} }; },
    async readOperation(_sessionId, operationId) { return readOperation ? readOperation(operationId) : null; },
  };
  const controller = createRecordRevisionController({ data, sessionId: 'fictional-session', makeId: () => `operation-${++sequence}`,
    refresh: async () => { refreshes++; }, onChange: () => { changes++; } });
  return { controller, commands, counts: () => ({ refreshes, changes }) };
}

test('M015 formal edit uses one stable operation and refreshes only after commit', async () => {
  const h = setup();
  const result = await h.controller.edit({ recordId: 'record-1', expectedRevisionCount: 2, text: '虚构修订文字' });
  assert.equal(result.status, 'saved');
  assert.deepEqual(h.commands, [{ type: 'edit', operationId: 'operation-1', recordId: 'record-1', expectedRevisionCount: 2, text: '虚构修订文字' }]);
  assert.equal(h.counts().refreshes, 1);
  assert.equal(h.controller.snapshot().issue, null);
});

test('M015 stale write stays uncommitted until the user loads latest data', async () => {
  const error = Object.assign(new Error('stale'), { code: 'STALE_RECORD_REVISION' });
  const h = setup({ execute: async () => { throw error; } });
  const result = await h.controller.revoke({ recordId: 'record-1', expectedRevisionCount: 0 });
  assert.equal(result.status, 'conflict'); assert.equal(h.counts().refreshes, 0);
  assert.deepEqual(h.controller.snapshot().issue, { recordId: 'record-1', type: 'revoke', status: 'conflict', code: 'STALE_RECORD_REVISION' });
  assert.equal((await h.controller.loadLatest('record-1')).status, 'loaded'); assert.equal(h.counts().refreshes, 1);
});

test('M015 unknown result is queried and a committed receipt is never resubmitted', async () => {
  const unavailable = Object.assign(new Error('connection closed'), { code: 'DATABASE_CONNECTION_CLOSED' });
  const h = setup({ execute: async () => { throw unavailable; }, readOperation: async id => ({ operationId: id, snapshot: {} }) });
  assert.equal((await h.controller.edit({ recordId: 'record-1', expectedRevisionCount: 0, text: '虚构文字' })).status, 'result-unknown');
  assert.equal((await h.controller.queryOriginal('record-1')).status, 'saved');
  assert.equal(h.commands.length, 1); assert.equal(h.counts().refreshes, 1); assert.equal(h.controller.snapshot().issue, null);
});

test('M015 absent receipt allows only the exact original command to retry', async () => {
  const unavailable = Object.assign(new Error('connection closed'), { code: 'DATABASE_CONNECTION_CLOSED' });
  const h = setup({ execute: async (_command, count) => { if (count === 1) throw unavailable; }, readOperation: async () => null });
  assert.equal((await h.controller.restore({ recordId: 'record-1', expectedRevisionCount: 3 })).status, 'result-unknown');
  assert.equal((await h.controller.queryOriginal('record-1')).status, 'retry-ready');
  assert.equal((await h.controller.retryOriginal('record-1')).status, 'saved');
  assert.equal(h.commands.length, 2); assert.deepEqual(h.commands[1], h.commands[0]);
  assert.equal(h.commands[0].operationId, 'operation-1'); assert.equal(h.counts().refreshes, 1);
});

test('M015 definite domain rejection never becomes an unknown-result retry', async () => {
  const ended = Object.assign(new Error('ended'), { code: 'SESSION_NOT_EDITABLE' });
  const h = setup({ execute: async () => { throw ended; } });
  const result = await h.controller.edit({ recordId: 'record-1', expectedRevisionCount: 0, text: '不应保存' });
  assert.deepEqual({ status: result.status, code: result.code }, { status: 'failed', code: 'SESSION_NOT_EDITABLE' });
  assert.equal(h.controller.snapshot().issue, null); assert.equal(h.counts().refreshes, 0);
});
