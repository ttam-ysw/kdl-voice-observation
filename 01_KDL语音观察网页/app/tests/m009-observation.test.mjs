import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationModel } from '../frontend/observation-model.js';

function fixture() {
  let clock = 0;
  const model = createObservationModel({ observer: 'demo', target: '蓝3' }, () => clock);
  return { model, advance(ms) { clock += ms; } };
}
function capture(f) { const key = f.model.begin(); f.advance(1100); f.model.stop(); return key; }

test('M009 begins empty with an immutable detached context snapshot', () => {
  const { model } = fixture();
  const snapshot = model.snapshot(); snapshot.context.target = 'changed'; snapshot.records.push({});
  assert.deepEqual(model.snapshot().records, []);
  assert.equal(model.snapshot().context.target, '蓝3');
  assert.equal(model.canEnd(), true);
});
test('M009 stops immediately; saving blocks the next recording, recognition does not', () => {
  const f = fixture(); const first = capture(f);
  assert.equal(f.model.snapshot().activeCapture.status, 'saving');
  assert.equal(f.model.begin(), null);
  assert.equal(f.model.canEnd(), false);
  assert.equal(f.model.saved(first), true);
  assert.ok(f.model.begin());
  assert.equal(f.model.snapshot().pendingCaptures.length, 1);
});
test('M009 archives by capture order even when recognition finishes out of order', () => {
  const f = fixture(); const first = capture(f); f.model.saved(first);
  const second = capture(f); f.model.saved(second);
  f.model.recognize(second, '第二次采集');
  assert.equal(f.model.snapshot().records.length, 0);
  assert.equal(f.model.canEnd(), false);
  f.model.recognize(first, '第一次采集');
  assert.deepEqual(f.model.snapshot().records.map(item => item.rawText), ['第一次采集', '第二次采集']);
  assert.deepEqual(f.model.snapshot().records.map(item => item.id), [1, 2]);
  assert.equal(f.model.recognize(first, '迟到文字'), false);
  assert.equal(f.model.canEnd(), true);
});
test('M009 short and interrupted captures never auto-archive and require resolution', () => {
  const f = fixture(); const key = f.model.begin(); f.advance(400); f.model.stop();
  assert.equal(f.model.snapshot().activeCapture.status, 'short');
  assert.equal(f.model.saved(key), false);
  assert.equal(f.model.recognize(key), false);
  assert.equal(f.model.canEnd(), false);
  assert.equal(f.model.manual(key, '手打原文'), true);
  assert.equal(f.model.snapshot().records[0].textSource, 'manual');
  assert.equal(f.model.snapshot().records[0].manualEntryReason, 'short');
});
test('M009 missing audio requires explicit acknowledgement and never fabricates audio reference', () => {
  const { model } = fixture(); model.setScenario('missing-audio');
  const key = model.snapshot().activeCapture.key;
  assert.equal(model.manual(key, '手动原文'), false);
  assert.equal(model.canEnd(), false);
  assert.equal(model.manual(key, '手动原文', true), true);
  const record = model.snapshot().records[0];
  assert.equal(record.audioFile, null);
  assert.equal(record.demoAudioAvailable, false);
  assert.equal(record.audioEvidenceStatus, 'missing');
  assert.deepEqual(record.reviewReasons, ['audio_evidence_missing']);
});
test('M009 rerecord retains capture order without creating an extra record', () => {
  const f = fixture(); f.model.setScenario('interrupted');
  const original = f.model.snapshot().activeCapture;
  assert.equal(f.model.rerecord(original.key), true);
  assert.equal(f.model.resumeRecording(), original.key);
  f.advance(1200); f.model.stop(); f.model.saved(original.key); f.model.recognize(original.key, '重录文字');
  assert.equal(f.model.snapshot().records.length, 1);
  assert.equal(f.model.snapshot().records[0].captureOrder, original.captureOrder);
  assert.equal(f.model.snapshot().records[0].captureAttemptHistory[0].outcome, 'interrupted');
});
test('M009 revision, revoke and restore preserve raw text and append history', () => {
  const { model } = fixture(); model.setScenario('filled');
  const raw = model.snapshot().records[0].rawText;
  model.edit(1, '<img src=x onerror=alert(1)>'); model.revoke(1); model.revoke(1, false);
  const record = model.snapshot().records[0];
  assert.equal(record.rawText, raw);
  assert.equal(record.editedText, '<img src=x onerror=alert(1)>');
  assert.equal(record.revoked, false);
  assert.deepEqual(record.revisionHistory.map(item => item.type), ['edit', 'revoke', 'restore']);
  assert.equal(model.end(), true);
  assert.equal(model.edit(1, '结束后修改'), false);
  assert.equal(model.revoke(1), false);
  assert.equal(model.begin(), null);
});
test('M009 every unresolved scenario blocks ending; no fixture creates real audio', () => {
  const { model } = fixture();
  for (const name of ['recording', 'saving', 'pending', 'error', 'interrupted', 'short', 'missing-audio', 'storage-error']) {
    model.setScenario(name);
    assert.equal(model.canEnd(), false, name);
    assert.equal(model.end(), false, name);
    assert.equal(model.snapshot().records.length, 0, name);
  }
  model.setScenario('filled');
  assert.equal(model.canEnd(), true);
  assert.ok(model.snapshot().records.every(item => item.audioFile === null && item.demo));
});
test('M009 max duration remains a technical review reason after successful archive', () => {
  const f = fixture(); const key = f.model.begin(); f.advance(26000); f.model.stop('max-duration');
  f.model.saved(key); f.model.recognize(key);
  const record = f.model.snapshot().records[0];
  assert.equal(record.durationMs, 25000);
  assert.deepEqual(record.reviewReasons, ['max_duration_reached']);
});
