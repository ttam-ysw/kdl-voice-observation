import { requireState as need, same } from './value.mjs';
import { refreshEligibility } from './domain.mjs';
import { checkSnapshot } from './contract.mjs';

// A narrow transition exception for an explicit, unsaved M021 gesture. Never
// accepts a caller-supplied replacement snapshot or removes recorded bytes.
export function captureCancellationBaseline(envelope, command) {
  const before = envelope.snapshot, d = before.session.activeCapture, a = d?.attempts.at(-1);
  need(before.session.sessionStatus === 'observing' && d?.draftId === command.draftId
    && d.currentAttemptId === command.attemptId && a?.attemptId === command.attemptId, 'STALE_CAPTURE');
  need(d.phase === 'recording' && a.phase === 'recording' && a.storageStatus === 'not_started'
    && !a.temporaryAudioKey && a.persistedChunkCount === 0, 'SAVED_CAPTURE_CANNOT_BE_CANCELLED');
  const rollback = envelope.captureRollback;
  need(rollback?.attemptId === a.attemptId, 'CAPTURE_CANCEL_UNAVAILABLE');
  const baseline = structuredClone(before); baseline.session.activeCapture = null;
  if (rollback.draft) {
    need(rollback.draft.draftId === d.draftId && same(rollback.draft.attempts, d.attempts.slice(0,-1)), 'CAPTURE_CANCEL_CONFLICT');
    if (rollback.pending) baseline.session.pendingCaptures.push(structuredClone(rollback.draft));
    else baseline.session.activeCapture = structuredClone(rollback.draft);
  }
  baseline.session.pendingCaptures.sort((a,b) => a.captureOrder-b.captureOrder);
  refreshEligibility(baseline); checkSnapshot(baseline);
  return baseline;
}
