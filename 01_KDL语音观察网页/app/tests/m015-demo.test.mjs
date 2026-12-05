import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationModel } from '../frontend/observation-model.js';

const model = () => createObservationModel({ observer: '虚构观察员', target: '虚构蓝3' }, (() => { let now = 1000; return () => now += 1000; })());

test('M015 edited fixture preserves first text and appends edits', () => {
  const value = model(); value.setScenario('m015-edited');
  const first = value.snapshot().records[0];
  assert.equal(first.rawText, '虚构蓝3接到球后，先看了一眼队友，再向左侧传球。');
  assert.notEqual(first.editedText, first.rawText);
  assert.deepEqual(first.revisionHistory.map(item => item.type), ['edit']);
});

test('M015 revoked fixture retains record identity, text and audio evidence', () => {
  const value = model(); value.setScenario('m015-revoked');
  const before = value.snapshot().records[1];
  assert.equal(before.revoked, true);
  assert.equal(before.demoAudioAvailable, true);
  assert.equal(value.revoke(before.id, false), true);
  const after = value.snapshot().records[1];
  assert.equal(after.rawText, before.rawText);
  assert.equal(after.captureOrder, before.captureOrder);
  assert.deepEqual(after.revisionHistory.map(item => item.type), ['edit', 'revoke', 'restore']);
});

test('M015 complete history replays to current text and state', () => {
  const value = model(); value.setScenario('m015-history');
  const record = value.snapshot().records[0];
  assert.equal(record.revoked, false);
  assert.equal(record.editedText, '蓝3接球后先观察，再向左侧传球。');
  assert.deepEqual(record.revisionHistory.map(item => item.type), ['edit', 'edit', 'revoke', 'restore']);
});

test('M015 conflict fixtures do not mutate until the latest record is loaded', () => {
  for (const [scenario, issue] of [['m015-conflict-edit', 'conflict-edit'], ['m015-conflict-revoke', 'conflict-revoke'], ['m015-conflict-restore', 'conflict-restore']]) {
    const value = model(); value.setScenario(scenario);
    const before = value.snapshot().records[0];
    assert.equal(before.demoWriteIssue, issue);
    assert.equal(value.resolveDemoIssue(1), true);
    const after = value.snapshot().records[0];
    assert.equal(after.demoWriteIssue, undefined);
    assert.equal(after.revisionHistory.length, before.revisionHistory.length + 1);
  }
});

test('M015 unknown result resolves the original edit once', () => {
  const value = model(); value.setScenario('m015-result-unknown');
  const raw = value.snapshot().records[0].rawText;
  assert.equal(value.resolveDemoIssue(1, '虚构待确认修订'), true);
  assert.equal(value.resolveDemoIssue(1, '虚构重复修订'), false);
  const record = value.snapshot().records[0];
  assert.equal(record.rawText, raw);
  assert.equal(record.editedText, '虚构待确认修订');
  assert.deepEqual(record.revisionHistory.map(item => item.type), ['edit']);
});

test('M015 ended fixture rejects every record mutation', () => {
  const value = model(); value.setScenario('m015-ended');
  const before = value.snapshot();
  assert.equal(value.edit(1, '结束后修改'), false);
  assert.equal(value.revoke(1), false);
  assert.deepEqual(value.snapshot(), before);
});

test('M015 many-record fixture keeps all 24 records and stable numbering', () => {
  const value = model(); value.setScenario('m015-many-records');
  const records = value.snapshot().records;
  assert.equal(records.length, 24);
  assert.deepEqual(records.map(item => item.id), Array.from({ length: 24 }, (_, index) => index + 1));
  assert.equal(records.filter(item => item.revoked).length, 6);
});
