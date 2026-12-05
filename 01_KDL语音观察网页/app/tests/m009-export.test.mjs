import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportDemoState, reduceExportDemoState } from '../frontend/export-page.js';

const step = (state, ...events) => events.reduce(reduceExportDemoState, state);

test('export UI cannot deliver audio or confirm before the ledger is handed off', () => {
  const initial = createExportDemoState();
  for (const event of ['audio-start', 'audio-success', 'confirm', 'open-cleanup', 'delete-audio', 'confirm-delete-all']) {
    assert.deepEqual(reduceExportDemoState(initial, event), initial);
  }
  const ready = step(initial, 'ledger-start', 'ledger-success');
  assert.equal(ready.ledger, 'handed-off');
  assert.equal(ready.audio, 'ready');
  assert.equal(reduceExportDemoState(ready, 'confirm').confirmed, false);
});

test('second-stage failure and retry keep the first handoff and do not assume confirmation', () => {
  const failed = step(createExportDemoState(), 'ledger-start', 'ledger-success', 'audio-start', 'audio-error');
  assert.equal(failed.ledger, 'handed-off');
  assert.equal(failed.audio, 'error');
  const complete = step(failed, 'audio-start', 'audio-success');
  assert.equal(complete.ledger, 'handed-off');
  assert.equal(complete.audio, 'handed-off');
  assert.equal(complete.confirmed, false);
  assert.equal(complete.cleanupDue, false);
  assert.equal(reduceExportDemoState(complete, 'delete-audio').audioDeleted, false);
});

test('closing and reopening a completed or failed export retains the current steps', () => {
  for (const scenario of ['audio-error', 'ledger-busy', 'audio-busy', 'delivered', 'confirmed', 'cleanup-due']) {
    const state = createExportDemoState(scenario);
    const closed = reduceExportDemoState(state, 'close-panel');
    assert.equal(closed.panelOpen, false);
    assert.deepEqual(reduceExportDemoState(closed, 'open-panel'), state);
  }
});

test('cleanup reminder cannot delete audio; confirmed cleanup preserves the delivery facts', () => {
  const due = createExportDemoState('cleanup-due');
  assert.equal(due.audioDeleted, false);
  const cleaned = step(due, 'open-cleanup', 'delete-audio');
  assert.equal(cleaned.audioDeleted, true);
  assert.equal(cleaned.sessionDeleted, false);
  assert.equal(cleaned.ledger, 'handed-off');
  assert.equal(cleaned.audio, 'handed-off');
  assert.equal(cleaned.confirmed, true);
  assert.equal(cleaned.cleanupDue, false);
  assert.equal(reduceExportDemoState(cleaned, 'audio-start').audio, 'handed-off');
});

test('deleting a session needs explicit second confirmation and can be cancelled', () => {
  const confirmed = createExportDemoState('confirmed');
  assert.equal(step(confirmed, 'open-cleanup', 'confirm-delete-all').sessionDeleted, false);
  const first = step(confirmed, 'open-cleanup', 'request-delete-all');
  assert.equal(first.sessionDeleted, false);
  const cancelled = step(first, 'cancel-delete-all', 'confirm-delete-all');
  assert.equal(cancelled.sessionDeleted, false);
  const deleted = reduceExportDemoState(first, 'confirm-delete-all');
  assert.equal(deleted.sessionDeleted, true);
  assert.equal(deleted.panelOpen, false);
  assert.deepEqual(reduceExportDemoState(deleted, 'open-panel'), deleted);
});

test('duplicate or stale operation completions cannot advance the wrong step', () => {
  const idle = createExportDemoState();
  assert.deepEqual(reduceExportDemoState(idle, 'ledger-success'), idle);
  const complete = createExportDemoState('delivered');
  for (const event of ['ledger-start', 'ledger-success', 'ledger-error', 'audio-start', 'audio-success', 'audio-error']) {
    assert.deepEqual(reduceExportDemoState(complete, event), complete);
  }
  assert.throws(() => createExportDemoState('invented-state'), RangeError);
});
