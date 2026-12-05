import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const baseline = JSON.parse(readFileSync(new URL('./confirmed.local.json', import.meta.url), 'utf8'));

// All names, observations, dates, delivery receipts and audio metadata below are
// fictitious scenarios. No microphone, audio decoding or file delivery occurred.
export const confirmedLocal = () => structuredClone(baseline);

const emptyDelivery = () => ({ deliveryStatus: 'not_started', fileName: null, contains: [], createdAt: null, deliveredAt: null });
const noConfirmation = () => ({ status: 'not_confirmed', exportSetId: null, confirmedAt: null, confirmationMethod: null });

export function awaitingConfirmationLocal() {
  const value = confirmedLocal();
  value.retentionRuntime.exportConfirmation = noConfirmation();
  value.retentionRuntime.cleanupReminderAt = null;
  value.retentionRuntime.cleanupReminderStatus = 'not_scheduled';
  value.exportRuntime.history[0].userConfirmedAt = null;
  return value;
}

export function unexportedLocal() {
  const value = awaitingConfirmationLocal();
  value.exportManifest = null;
  value.exportRuntime = { localOnly: true, exportSetId: null, status: 'not_started', ledger: emptyDelivery(), audio: emptyDelivery(), history: [] };
  return value;
}

export function notStartedLocal() {
  const value = unexportedLocal();
  value.records = [];
  value.audioAssets = [];
  Object.assign(value.session, { sessionStatus: 'not_started', recorderReadinessStatus: 'not_checked',
    startedAt: null, endedAt: null, contextLockedAt: null,
    endEligibility: { canEnd: false, pendingItems: [{ kind: 'not_started' }] } });
  return value;
}

export function activeAndPending() {
  const value = unexportedLocal();
  const sid = value.session.sessionId;
  value.records = value.records.slice(0, 1);
  value.audioAssets = value.audioAssets.slice(0, 1);
  const attempt = (order, phase = 'completed', n = 1) => ({
    attemptId: `${sid}-capture-${String(order).padStart(3, '0')}-${String(n).padStart(2, '0')}`,
    attemptSequence: n,
    phase,
    startedAt: `2026-09-03T10:${String(25 + order).padStart(2, '0')}:00+08:00`,
    lastChunkPersistedAt: phase === 'recording' ? null : `2026-09-03T10:${String(25 + order).padStart(2, '0')}:02+08:00`,
    persistedChunkCount: phase === 'recording' ? 0 : 1,
    temporaryAudioKey: `temp/${sid}/capture-${String(order).padStart(3, '0')}-${String(n).padStart(2, '0')}`,
    audioIntegrity: phase === 'recording' ? 'unchecked' : phase === 'awaiting_user_choice' ? 'partial' : 'complete',
    storageStatus: phase === 'recording' ? 'saving' : 'saved',
    fallbackReason: phase === 'awaiting_user_choice' ? 'capture_interrupted' : null
  });
  value.session.pendingCaptures = [2, 3].map(order => {
    const selected = attempt(order);
    return {
      draftId: `${sid}-draft-${String(order).padStart(3, '0')}`,
      finalizeId: `${sid}-finalize-${String(order).padStart(3, '0')}`,
      captureOrder: order,
      phase: order === 2 ? 'asr_processing' : 'ready_to_archive',
      selectedAttemptId: selected.attemptId,
      attempts: [selected],
      audioStorageStatus: 'saved',
      transcriptionStatus: order === 2 ? 'processing' : 'completed',
      rawText: order === 2 ? null : '虚构测试：后来的识别先完成，仍等待前一条。',
      textSource: order === 2 ? null : 'asr',
      errorCode: null,
      activeIssues: [],
      errorHistory: []
    };
  });
  const attempts = [attempt(4, 'awaiting_user_choice'), attempt(4, 'recording', 2)];
  const previousAttemptIssue = { issueId: `${sid}-issue-draft-004-01`, code: 'INPUT_POINTER_CANCELLED',
    occurredAt: '2026-09-03T10:29:02+08:00', scope: 'record', severity: 'warning' };
  value.session.activeCapture = { draftId: `${sid}-draft-004`, finalizeId: `${sid}-finalize-004`, captureOrder: 4,
    phase: 'recording', currentAttemptId: attempts[1].attemptId, attempts,
    errorCode: previousAttemptIssue.code, activeIssues: [previousAttemptIssue],
    errorHistory: [{ ...previousAttemptIssue, eventId: `${sid}-error-draft-004-01`, eventType: 'raised',
      phase: 'capture', attemptId: attempts[0].attemptId }] };
  value.session.sessionStatus = 'observing';
  value.session.endedAt = null;
  value.session.endEligibility = { canEnd: false, pendingItems: [
    { kind: 'transcription', draftId: `${sid}-draft-002` },
    { kind: 'archive_order', draftId: `${sid}-draft-003` },
    { kind: 'recording', draftId: `${sid}-draft-004` }
  ] };
  return value;
}

export function reconfirmedLocal() {
  const value = confirmedLocal();
  const exportSetId = `${value.session.sessionId}-export-002`;
  const ledgerSnapshotId = `${value.session.sessionId}-ledger-snapshot-002`;
  const ledgerDeliveredAt = '2026-09-04T11:01:00+08:00';
  const audioDeliveredAt = '2026-09-04T11:02:00+08:00';
  const userConfirmedAt = '2026-09-04T11:05:00+08:00';
  Object.assign(value.exportManifest, { exportSetId, ledgerSnapshotId, snapshotCreatedAt: '2026-09-04T11:00:00+08:00' });
  value.exportRuntime.exportSetId = exportSetId;
  Object.assign(value.exportRuntime.ledger, { fileName: `KDL-${exportSetId}-账本.zip`, createdAt: '2026-09-04T11:00:00+08:00', deliveredAt: ledgerDeliveredAt });
  Object.assign(value.exportRuntime.audio, { fileName: `KDL-${exportSetId}-原音.zip`, createdAt: audioDeliveredAt, deliveredAt: audioDeliveredAt });
  value.exportRuntime.history.push({ exportSetId, ledgerSnapshotId, ledgerDeliveredAt, audioDeliveredAt, userConfirmedAt });
  value.retentionRuntime.exportConfirmation.exportSetId = exportSetId;
  value.retentionRuntime.exportConfirmation.confirmedAt = userConfirmedAt;
  value.retentionRuntime.cleanupReminderAt = '2026-09-11T11:05:00+08:00';
  value.session.updatedAt = userConfirmedAt;
  return value;
}

export function syntheticBytesForAsset(asset) {
  // Deliberately non-playable bytes, generated in memory and never saved as audio.
  const bytes = Buffer.alloc(asset.byteLength, 0x4d);
  Buffer.from(`M006 SYNTHETIC NON-AUDIO ${asset.audioId}`, 'utf8').copy(bytes);
  return bytes;
}

export function deletedLocal() {
  const value = confirmedLocal();
  const deletedAt = '2026-09-10T11:00:00+08:00';
  for (const asset of value.audioAssets) {
    asset.checksum = { algorithm: 'sha256', value: createHash('sha256').update(syntheticBytesForAsset(asset)).digest('hex') };
    asset.localAvailability = 'deleted';
    asset.deletedAt = deletedAt;
    asset.deletionReason = 'user_deleted_after_confirmed_export';
  }
  for (const record of value.records) {
    if (record.audioId === null) continue;
    record.audioStorageStatus = 'deleted';
    record.audioEvidenceStatus = 'deleted_locally_after_export';
  }
  value.session.updatedAt = deletedAt;
  value.retentionRuntime.cleanupReminderStatus = 'not_applicable';
  value.retentionRuntime.localAudioDeletionStatus = 'deleted';
  value.retentionRuntime.audioDeletionHistory = [{
    deletionId: `${value.session.sessionId}-delete-001`, deletedAt, method: 'user_delete_local_audio',
    exportSetId: value.retentionRuntime.exportConfirmation.exportSetId, userConfirmed: true,
    audioIds: value.audioAssets.map(asset => asset.audioId)
  }];
  return value;
}
