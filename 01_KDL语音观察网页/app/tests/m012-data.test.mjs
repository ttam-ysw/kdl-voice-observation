import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationService } from '../data/observation-service.mjs';
import { checkSnapshot } from '../data/contract.mjs';

// Contract tests only; real storage recovery is exercised separately in Chrome.
function memoryStore() {
  let envelope = null;
  const blobs = new Map();
  return {
    async read() { return structuredClone({ envelope, blobs }); },
    async commit(sid, version, next, additions = []) {
      if ((envelope?.version ?? 0) !== version) return false;
      checkSnapshot(next.snapshot, envelope?.snapshot);
      for (const row of additions) assert(!blobs.has(row.key));
      for (const row of additions) blobs.set(row.key, structuredClone(row));
      envelope = structuredClone(next); return true;
    },
  };
}
const bytes = new Uint8Array([1, 2, 3, 4]); // Explicitly synthetic, not playable media.
for (const scenario of ['short', 'interrupted', 'maximum', 'unplayable', 'normal']) test(`M012 capture-only ${scenario}: immutable bytes and correct recovery/choice`, async () => {
  const store = memoryStore(), data = createObservationService(store), id = `m012-${scenario}`;
  await data.create(id, { observer: '虚构甲', observationTarget: '虚构黄2' }, 'create');
  await data.execute(id, { type: 'start', operationId: 'start' });
  const ref = (await data.execute(id, { type: 'beginCapture', operationId: 'begin' })).result;
  const metadata = { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: scenario === 'short' ? 420 : scenario === 'maximum' ? 25019 : 1240,
    endReason: scenario === 'interrupted' ? 'page_hidden' : scenario === 'maximum' ? 'max_duration_reached' : 'released',
    audioIntegrity: scenario === 'unplayable' ? 'unplayable' : scenario === 'interrupted' ? 'partial' : 'complete' };
  const command = { type: 'stageCapturedAudio', operationId: 'stage', ...ref, bytes, metadata };
  await data.execute(id, command);
  await assert.rejects(data.readAttemptAudio(id, ref.draftId, ref.attemptId), /AUDIO_NOT_AVAILABLE/);
  await data.execute(id, { type: 'recover', operationId: 'recover' });
  const first = await data.read(id), original = (await data.readAttemptAudio(id, ref.draftId, ref.attemptId)).bytes;
  assert.deepEqual(original, bytes); original[0] = 99;
  assert.deepEqual((await data.readAttemptAudio(id, ref.draftId, ref.attemptId)).bytes, bytes);
  assert.equal((await data.execute(id, command)).replayed, true);
  assert.deepEqual((await data.readOperation(id, 'begin')).result, ref);
  assert.equal(first.records.length, 0); assert.equal(first.session.endEligibility.canEnd, false);
  await assert.rejects(data.execute(id, { type: 'endEmpty', operationId: 'end' }), /UNFINISHED_OBSERVATIONS/);
  if (scenario === 'normal') {
    assert.equal(first.session.activeCapture, null); assert.equal(first.session.pendingCaptures[0].rawText, null);
    assert.equal(first.session.pendingCaptures[0].phase, 'queued_for_asr');
  } else {
    assert.equal(first.session.activeCapture.phase, 'awaiting_user_choice'); assert.equal(first.session.pendingCaptures.length, 0);
    const next = (await data.execute(id, { type: 'rerecord', operationId: 'rerecord', ...ref })).result;
    const second = await data.read(id);
    assert.equal(second.session.activeCapture.captureOrder, first.session.activeCapture.captureOrder);
    assert.equal(second.session.activeCapture.capturedAt, first.session.activeCapture.capturedAt);
    assert.notEqual(next.attemptId, ref.attemptId);
    assert.deepEqual(second.session.activeCapture.attempts[0], first.session.activeCapture.attempts[0]);
    assert.deepEqual((await data.readAttemptAudio(id, ref.draftId, ref.attemptId)).bytes, bytes);
  }
});
