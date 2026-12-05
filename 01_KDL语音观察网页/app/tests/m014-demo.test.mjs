import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockTranscriptionController } from '../frontend/mock-transcription-controller.js';
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) { for (let i = 0; i < 200; i++) { if (fn()) return; await pause(10); } assert.fail('Mock state did not settle'); }
const one = c => c.snapshot().captures[0];
test('mock unknown-result query never creates a new submitted job', async t => {
  const c = createMockTranscriptionController({ scenario: 'unknown', delay: 1 }); t.after(() => c.destroy());
  assert.equal(c.queryResult(one(c).id), true); assert.equal(c.queryResult(one(c).id), false);
  await until(() => one(c).transcription.state === 'archived');
  assert.equal(c.snapshot().stats.submissions, 0); assert.equal(c.snapshot().stats.queries, 1); assert.equal(c.snapshot().recordCount, 1);
});
test('mock unknown retry needs a separate confirmation; cancellation preserves it', t => {
  const c = createMockTranscriptionController({ scenario: 'expired' }); t.after(() => c.destroy());
  const before = one(c); assert.equal(c.retryRecognition(before.id), false); assert.deepEqual(one(c), before);
  assert.equal(c.retryRecognition(before.id, true), true); assert.equal(c.retryRecognition(before.id, true), false);
});
test('mock manual missing audio requires acknowledgement, stores exact text once, and ignores late ASR', async t => {
  const c = createMockTranscriptionController({ scenario: 'missing', delay: 1 }); t.after(() => c.destroy());
  const id = one(c).id, text = '  蓝三没有传球。\n不是黄三。  ';
  assert.equal(c.submitManual(id, text, false), false); assert.equal(c.submitManual(id, '   ', true), false);
  assert.equal(c.submitManual(id, text, true), true); assert.equal(c.submitManual(id, text, true), false);
  await until(() => one(c).transcription.state === 'archived');
  assert.equal(one(c).transcription.rawText, text); assert.equal(one(c).transcription.missingAudio, true);
  assert.equal(one(c).attempts[0].hasAudio, false); c.simulateLate(); assert.equal(one(c).transcription.rawText, text);
  assert.equal(c.snapshot().recordCount, 1); assert.equal(c.snapshot().stats.submissions, 0);
});
test('mock late first result releases second text in original capture order', async t => {
  const c = createMockTranscriptionController({ scenario: 'out-of-order', delay: 1 }); t.after(() => c.destroy());
  assert.equal(c.snapshot().recordCount, 0); c.advanceFixture();
  await until(() => c.snapshot().recordCount === 2);
  assert.deepEqual(c.snapshot().captures.map(c => c.transcription.sequence), [1, 2]);
  const texts = c.snapshot().captures.map(c => c.transcription.rawText); c.simulateLate();
  assert.deepEqual(c.snapshot().captures.map(c => c.transcription.rawText), texts);
});
test('mock re-opening queries original work and keeps archived records', async t => {
  const c = createMockTranscriptionController({ scenario: 'recovery', delay: 1 }); t.after(() => c.destroy());
  const original = one(c).transcription.rawText; await c.recover(); await until(() => c.snapshot().recordCount === 2);
  assert.equal(one(c).transcription.rawText, original); assert.equal(c.snapshot().stats.submissions, 0); assert.equal(c.snapshot().readiness, 'not_checked');
});
test('mock unauthorized and invalid-audio scenes never auto-submit', async t => {
  for (const scenario of ['disabled', 'old-session', 'short', 'interrupted', 'max-duration', 'missing', 'unplayable']) {
    const c = createMockTranscriptionController({ scenario, delay: 1 }); t.after(() => c.destroy());
    c.advanceFixture(); await pause(5); assert.equal(c.snapshot().stats.submissions, 0, scenario); assert.ok(c.endReason(), scenario);
  }
});
test('mock ownership prevents writing, reading results or ending', async t => {
  const c = createMockTranscriptionController({ scenario: 'other-page', delay: 1 }); t.after(() => c.destroy());
  assert.equal(c.canBegin(), false); assert.ok(c.endReason()); await c.prepare(); assert.equal(c.snapshot().readiness, 'not_checked');
  await c.releaseOwner(); await c.prepare(); assert.equal(c.canBegin(), true);
});
test('mock unknown local text commit is checked without sending audio again', async t => {
  const c = createMockTranscriptionController({ scenario: 'save-text-unknown', delay: 1 }); t.after(() => c.destroy());
  const original = one(c).transcription.rawText; c.queryResult(one(c).id); await until(() => c.snapshot().recordCount === 1);
  assert.equal(one(c).transcription.rawText, original); assert.equal(c.snapshot().stats.submissions, 0);
});
