import { requireState as need, identifier, nonblank, same } from './value.mjs';

const cleanIssues = () => ({ errorCode: null, activeIssues: [], errorHistory: [] });
const drafts = s => [...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])];
const current = d => d.attempts.find(a => a.attemptId === (d.currentAttemptId ?? d.selectedAttemptId));
const isNormalEnd = reason => ['released', 'max_duration_reached'].includes(reason);
export function refreshEligibility(s) {
  const items = drafts(s).map(d => ({ kind: d.phase === 'recording' ? 'recording' : d.phase === 'saving' ? 'saving'
    : d.phase === 'ready_to_archive' ? 'archive_order' : d.phase === 'asr_failed_waiting_action' ? 'asr_failed'
      : d.selectedAttemptId ? 'transcription' : 'awaiting_user_choice', draftId: d.draftId }));
  for (const issue of s.session.activeIssues) items.push({ kind: 'active_issue', issueId: issue.issueId });
  if (s.session.sessionStatus === 'not_started') items.push({ kind: 'not_started' });
  s.session.endEligibility = { canEnd: items.length === 0, pendingItems: items };
}
export function createSnapshot(sessionId, context, time) {
  identifier(sessionId);
  need(context && Object.keys(context).sort().join(',') === 'observationTarget,observer', 'INVALID_CONTEXT');
  nonblank(context.observer); nonblank(context.observationTarget);
  const s = {
    schemaVersion: '1.3', errorCatalogVersion: '1.1', observationContext: structuredClone(context),
    configSnapshot: { configVersion: 'capture-policy-1.0', minValidDurationMs: 800, maxCaptureDurationMs: 25000, audioCleanupReminderDays: 7, autoDeleteLocalAudio: false },
    session: { sessionId, sessionStatus: 'not_started', recorderReadinessStatus: 'not_checked', contextLockedAt: null,
      startedAt: null, endedAt: null, updatedAt: time, endEligibility: { canEnd: false, pendingItems: [{ kind: 'not_started' }] },
      activeCapture: null, pendingCaptures: [], ...cleanIssues() },
    records: [], audioAssets: [], retentionRuntime: { localOnly: true,
      exportConfirmation: { status: 'not_confirmed', exportSetId: null, confirmedAt: null, confirmationMethod: null },
      cleanupReminderAt: null, cleanupReminderStatus: 'not_scheduled', cleanupReminderDelivery: 'in_app_on_next_open',
      localAudioDeletionStatus: 'not_deleted', audioDeletionHistory: [] }
  };
  return s;
}
function raise(owner, code, phase, scope, time, attemptId = undefined) {
  if (owner.activeIssues.some(i => i.code === code && i.attemptId === attemptId)) return;
  const issueId = `issue-${crypto.randomUUID()}`;
  const issue = { issueId, code, scope, severity: 'error', phase, occurredAt: time, ...(attemptId ? { attemptId } : {}) };
  owner.activeIssues.push(issue);
  owner.errorHistory.push({ ...issue, eventId: `error-${crypto.randomUUID()}`, eventType: 'raised' });
  selectError(owner);
}
function selectError(owner) {
  const priority = code => /^(AUDIO_(CORRUPTED|MISSING)|STORAGE_(INTEGRITY_MISMATCH|EXPECTED_DATA_MISSING_ON_RECOVERY))$/.test(code) ? 4
    : /^(ENV_|MIC_|INPUT_|LIFECYCLE_|RECORDER_|SESSION_|AUDIO_)/.test(code) ? 3 : /^STORAGE_/.test(code) ? 2 : /^ASR_/.test(code) ? 1 : 0;
  owner.errorCode = [...owner.activeIssues].sort((a,b) => priority(b.code)-priority(a.code))[0]?.code ?? null;
}
function resolveIssues(owner, time, resolution) {
  for (const issue of owner.activeIssues) owner.errorHistory.push({ ...issue, eventId: `error-${crypto.randomUUID()}`,
    eventType: 'resolved', occurredAt: time, severity: 'info', resolution });
  owner.activeIssues = []; owner.errorCode = null;
}
function newAttempt(sid, sequence, time) {
  return { attemptId: `${sid}-attempt-${crypto.randomUUID()}`, attemptSequence: sequence, phase: 'recording', startedAt: time,
    lastChunkPersistedAt: null, persistedChunkCount: 0, temporaryAudioKey: null, audioIntegrity: 'unchecked',
    storageStatus: 'not_started', fallbackReason: null, endReason: null };
}
function findDraft(s, id) { const d = drafts(s).find(d => d.draftId === id); need(d, 'DRAFT_NOT_FOUND'); return d; }
function checkAsrGeneration(d, command) {
  need(Number.isInteger(command.expectedAsrGeneration) && command.expectedAsrGeneration === d.errorHistory.length, 'STALE_ASR_GENERATION');
}
function activeFor(s, id, attemptId) {
  const d = s.session.activeCapture;
  need(d?.draftId === id && d.currentAttemptId === attemptId, 'STALE_CAPTURE');
  return d;
}
function verifySaved(s, d, time) {
  const a = current(d);
  need(d.phase === 'saving' && a.storageStatus === 'saving', 'NOT_AWAITING_SAVE_VERIFICATION');
  a.storageStatus = 'saved'; a.lastChunkPersistedAt = time; a.persistedChunkCount = 1;
  resolveIssues(d, time, 'storage_readback_verified');
  if (a.fallbackReason) {
    d.phase = a.phase = 'awaiting_user_choice';
    raise(d, a.audioIntegrity === 'unplayable' ? 'AUDIO_UNPLAYABLE' : a.endReason === 'max_duration_reached' ? 'RECORDER_MAX_DURATION_REACHED' : a.fallbackReason === 'audio_too_short' ? 'AUDIO_TOO_SHORT' : 'RECORDER_INTERRUPTED', 'capture', 'record', time, a.attemptId);
  } else {
    a.phase = 'completed';
    const pending = { draftId: d.draftId, finalizeId: d.finalizeId, captureOrder: d.captureOrder,
      phase: 'queued_for_asr', selectedAttemptId: a.attemptId, attempts: d.attempts, audioStorageStatus: 'saved',
      transcriptionStatus: 'queued', capturedAt: d.capturedAt, captureStatus: 'completed', endReason: a.endReason,
      audioIntegrity: a.audioIntegrity, rawText: null, textSource: null, errorCode: d.errorCode,
      activeIssues: d.activeIssues, errorHistory: d.errorHistory };
    s.session.pendingCaptures.push(pending); s.session.pendingCaptures.sort((x,y) => x.captureOrder-y.captureOrder);
    s.session.activeCapture = null;
  }
}
function archiveReady(s, blobs, additions) {
  while (true) {
    const d = drafts(s).sort((a,b) => a.captureOrder-b.captureOrder)[0];
    if (!d || d.phase !== 'ready_to_archive') break;
    const a = current(d), manual = d.textSource === 'manual';
    const missing = manual && d.manualEntryReason === 'audio_unavailable';
    const sid = s.session.sessionId, sequence = s.records.length + 1;
    const recordId = `${sid}-record-${sequence}`, audioId = missing ? null : `${sid}-audio-${sequence}`;
    const unplayable = manual && d.manualEntryReason === 'audio_unplayable';
    const reasons = [...(missing || unplayable ? ['audio_evidence_missing'] : []), ...(unplayable ? ['audio_unplayable'] : []), ...(a.endReason === 'max_duration_reached' ? ['max_duration_reached'] : [])];
    const record = { recordId, finalizeId: d.finalizeId, sourceAttemptId: a.attemptId, captureOrder: d.captureOrder,
      sequence, capturedAt: d.capturedAt, captureStatus: missing ? 'failed' : isNormalEnd(a.endReason) ? 'completed' : 'interrupted',
      endReason: a.endReason, audioIntegrity: missing ? 'missing' : a.audioIntegrity,
      captureResolution: manual ? 'manual_entry' : 'not_required', needsReview: reasons.length > 0, reviewReasons: reasons,
      recordStorageStatus: 'saved', audioStorageStatus: missing ? 'missing' : 'saved', audioEvidenceStatus: missing ? 'missing_from_capture' : unplayable ? 'present_unplayable' : 'present_local',
      transcriptionStatus: manual ? missing ? 'not_applicable' : 'skipped_by_user' : 'completed', audioId,
      rawText: d.rawText, textSource: d.textSource, manualEntryReason: manual ? d.manualEntryReason : null,
      editedText: null, revisionHistory: [], revoked: false, errorCode: null, activeIssues: [], errorHistory: d.errorHistory,
      captureAttemptHistory: d.attempts.map(item => ({ attemptId: item.attemptId, attemptSequence: item.attemptSequence,
        outcome: item === a ? missing ? 'selected_without_audio' : 'selected_as_source' : 'superseded_after_rerecord',
        temporaryAudioDisposition: item === a ? missing ? 'no_audio_created' : 'promoted_to_formal_audio' : item.temporaryAudioKey ? 'retained_pending_cleanup' : 'no_audio_created',
        endReason: item.endReason ?? 'unclean_shutdown_detected', audioIntegrity: item.audioIntegrity })) };
    if (!missing) {
      const bytes = blobs.get(a.temporaryAudioKey)?.bytes; need(bytes, 'AUDIO_BYTES_MISSING');
      const storageKey = `audio/${sid}/${audioId}`;
      additions.push({ key: storageKey, sessionId: sid, bytes, checksum: a.checksum });
      s.audioAssets.push({ audioId, recordId, sourceAttemptId: a.attemptId, storageKey, localAvailability: 'present',
        deletedAt: null, deletionReason: null, mimeType: a.mimeType, fileExtension: a.fileExtension,
        byteLength: a.byteLength, durationMs: a.durationMs, checksum: a.checksum });
    }
    s.records.push(record);
    if (s.session.activeCapture === d) s.session.activeCapture = null;
    else s.session.pendingCaptures = s.session.pendingCaptures.filter(p => p !== d);
  }
}

// Explicit commands are the only domain mutation surface. No generic snapshot setter.
export function reduce(before, command, { time, blobs, prepared = null, captureOrderFloor = 0 }) {
  const s = structuredClone(before), additions = [], type = command.type;
  let result = null;
  const observed = () => need(s.session.sessionStatus === 'observing', 'SESSION_NOT_OBSERVING');
  switch (type) {
    case 'start':
      need(s.session.sessionStatus === 'not_started', 'SESSION_ALREADY_STARTED');
      s.session.sessionStatus = 'observing'; s.session.startedAt = s.session.contextLockedAt = time;
      // Data-layer start does not claim the recorder/device readiness check passed.
      break;
    case 'beginCapture': {
      observed(); need(!s.session.activeCapture, 'FRONT_CAPTURE_BUSY');
      const sid = s.session.sessionId;
      const order = Math.max(captureOrderFloor, ...s.records.map(r => r.captureOrder), ...drafts(s).map(d => d.captureOrder)) + 1;
      const a = newAttempt(sid, 1, time);
      s.session.activeCapture = { draftId: `${sid}-draft-${crypto.randomUUID()}`, finalizeId: `${sid}-finalize-${crypto.randomUUID()}`,
        captureOrder: order, phase: 'recording', currentAttemptId: a.attemptId, attempts: [a], capturedAt: time,
        rawText: null, textSource: null, captureResolution: 'pending', manualEntryReason: null, ...cleanIssues() };
      result = { draftId: s.session.activeCapture.draftId, attemptId: a.attemptId }; break;
    }
    case 'stageAudio': case 'stageCapturedAudio': {
      observed(); const d = activeFor(s, command.draftId, command.attemptId), a = current(d);
      need(d.phase === 'recording', 'CAPTURE_NOT_RECORDING');
      need(prepared, 'AUDIO_REQUIRED');
      const { metadata: m, bytes, checksum } = prepared;
      const captureOnly = type === 'stageCapturedAudio';
      need(['complete','partial', ...(captureOnly ? ['unplayable'] : [])].includes(m.audioIntegrity), 'PLAYABLE_EVIDENCE_REQUIRED');
      need(!isNormalEnd(m.endReason) || m.audioIntegrity === 'complete' || (captureOnly && m.audioIntegrity === 'unplayable'), 'NORMAL_CAPTURE_MUST_BE_COMPLETE');
      need(!isNormalEnd(m.endReason) || m.durationMs !== null, 'NORMAL_DURATION_REQUIRED');
      need(m.endReason !== 'start_failed', 'START_FAILURE_CANNOT_HAVE_SELECTED_AUDIO');
      need(m.endReason !== 'released' || m.durationMs < s.configSnapshot.maxCaptureDurationMs, 'MAX_DURATION_END_REASON_REQUIRED');
      need(m.endReason !== 'max_duration_reached' || m.durationMs >= s.configSnapshot.maxCaptureDurationMs, 'MAX_DURATION_NOT_REACHED');
      const fallbackReason = !isNormalEnd(m.endReason) || (captureOnly && (m.audioIntegrity === 'unplayable' || m.endReason === 'max_duration_reached')) ? 'capture_interrupted'
        : m.durationMs < s.configSnapshot.minValidDurationMs ? 'audio_too_short' : null;
      const key = `temp/${s.session.sessionId}/${a.attemptId}`;
      Object.assign(a, m, { byteLength: bytes.byteLength, checksum, temporaryAudioKey: key, phase: 'saving', storageStatus: 'saving', fallbackReason });
      d.phase = 'saving'; additions.push({ key, sessionId: s.session.sessionId, bytes, checksum }); break;
    }
    case 'verifyAudio': {
      observed(); const d = activeFor(s, command.draftId, command.attemptId);
      verifySaved(s, d, time); break;
    }
    case 'captureUnavailable': {
      observed(); const d = activeFor(s, command.draftId, command.attemptId), a = current(d);
      need(d.phase === 'recording' && !a.temporaryAudioKey, 'EXISTING_AUDIO_CANNOT_BECOME_EXCEPTION');
      need(['start_failed','recorder_error','unclean_shutdown_detected'].includes(command.endReason), 'INVALID_FAILURE_REASON');
      Object.assign(a, { phase: 'failed', storageStatus: 'missing', audioIntegrity: 'missing', fallbackReason: 'audio_unavailable', endReason: command.endReason });
      d.phase = 'awaiting_user_choice'; raise(d, 'AUDIO_MISSING', 'capture', 'audio', time, a.attemptId); break;
    }
    case 'rerecord': {
      observed(); let d = findDraft(s, command.draftId);
      if (d.selectedAttemptId) {
        need(!s.session.activeCapture && d.selectedAttemptId === command.attemptId
          && d.phase === 'asr_failed_waiting_action' && d.rawText === null, 'RERECORD_NOT_AVAILABLE');
        s.session.pendingCaptures = s.session.pendingCaptures.filter(item => item !== d);
        d = { draftId: d.draftId, finalizeId: d.finalizeId, captureOrder: d.captureOrder,
          capturedAt: d.capturedAt, currentAttemptId: d.selectedAttemptId, attempts: d.attempts,
          phase: 'awaiting_user_choice', rawText: null, textSource: null, captureResolution: 'pending',
          manualEntryReason: null, errorCode: d.errorCode, activeIssues: d.activeIssues, errorHistory: d.errorHistory };
        s.session.activeCapture = d;
      } else d = activeFor(s, command.draftId, command.attemptId);
      need(d.phase === 'awaiting_user_choice', 'RERECORD_NOT_AVAILABLE');
      resolveIssues(d, time, 'user_selected_rerecord');
      const a = newAttempt(s.session.sessionId, d.attempts.length + 1, time);
      d.attempts.push(a); d.currentAttemptId = a.attemptId; d.phase = 'recording';
      result = { draftId: d.draftId, attemptId: a.attemptId }; break;
    }
    case 'manualText': {
      observed(); const d = findDraft(s, command.draftId), a = current(d), extended = s.schemaVersion === '1.4';
      need(a.attemptId === command.attemptId && d.rawText === null, 'MANUAL_NOT_AVAILABLE');
      if (d.selectedAttemptId) need(extended && ['queued_for_asr','asr_failed_waiting_action'].includes(d.phase), 'MANUAL_NOT_AVAILABLE');
      else need(d.phase === 'awaiting_user_choice' && a.fallbackReason, 'MANUAL_NOT_AVAILABLE');
      need(command.confirmed === true, 'MANUAL_CONFIRMATION_REQUIRED'); nonblank(command.text);
      need(a.fallbackReason !== 'audio_unavailable' || !a.temporaryAudioKey, 'EXISTING_AUDIO_CANNOT_BECOME_EXCEPTION');
      need(a.fallbackReason === 'audio_unavailable' || a.storageStatus === 'saved', 'AUDIO_NOT_VERIFIED');
      if (extended && a.audioIntegrity === 'unplayable') need(command.confirmedAudioMissing === true, 'MISSING_AUDIO_CONFIRMATION_REQUIRED');
      d.rawText = command.text; d.textSource = 'manual';
      d.manualEntryReason = extended ? d.selectedAttemptId ? 'asr_unavailable' : a.audioIntegrity === 'unplayable' ? 'audio_unplayable'
        : a.endReason === 'max_duration_reached' ? 'max_duration_reached' : a.fallbackReason : a.fallbackReason;
      if (d.selectedAttemptId) d.transcriptionStatus = 'skipped_by_user'; else d.captureResolution = 'manual_entry';
      d.phase = 'ready_to_archive'; resolveIssues(d, time, 'user_confirmed_manual_text'); break;
    }
    case 'asrProgress': {
      observed(); const d = findDraft(s, command.draftId);
      checkAsrGeneration(d, command);
      need(d.selectedAttemptId === command.attemptId && ['queued_for_asr','asr_uploading','asr_processing'].includes(d.phase), 'ASR_NOT_AVAILABLE');
      need(['uploading','processing'].includes(command.status), 'INVALID_ASR_PROGRESS');
      need(!(d.phase === 'asr_processing' && command.status === 'uploading'), 'ASR_PROGRESS_REVERSED');
      d.phase = command.status === 'uploading' ? 'asr_uploading' : 'asr_processing'; d.transcriptionStatus = command.status; break;
    }
    case 'asrResult': {
      observed(); const d = findDraft(s, command.draftId);
      checkAsrGeneration(d, command);
      need(d.selectedAttemptId === command.attemptId && ['queued_for_asr','asr_uploading','asr_processing'].includes(d.phase), 'ASR_RESULT_NOT_EXPECTED');
      nonblank(command.text); d.rawText = command.text; d.textSource = 'asr';
      d.phase = 'ready_to_archive'; d.transcriptionStatus = 'completed'; resolveIssues(d, time, 'asr_result_received'); break;
    }
    case 'asrFailure': {
      observed(); const d = findDraft(s, command.draftId);
      checkAsrGeneration(d, command);
      need(d.selectedAttemptId === command.attemptId && ['queued_for_asr','asr_uploading','asr_processing'].includes(d.phase), 'ASR_FAILURE_NOT_EXPECTED');
      nonblank(command.errorCode);
      d.phase = 'asr_failed_waiting_action'; d.transcriptionStatus = 'failed';
      raise(d, command.errorCode, 'transcription', 'transcription', time, command.attemptId); break;
    }
    case 'retryAsr': {
      observed(); const d = findDraft(s, command.draftId);
      need(d.selectedAttemptId === command.attemptId && d.phase === 'asr_failed_waiting_action', 'ASR_RETRY_NOT_AVAILABLE');
      resolveIssues(d, time, 'user_requested_asr_retry'); d.phase = 'queued_for_asr'; d.transcriptionStatus = 'retrying'; break;
    }
    case 'edit': case 'revoke': case 'restore': {
      need(s.session.sessionStatus === 'observing', 'SESSION_NOT_EDITABLE');
      const r = s.records.find(r => r.recordId === command.recordId); need(r, 'RECORD_NOT_FOUND');
      need(Number.isInteger(command.expectedRevisionCount) && command.expectedRevisionCount === r.revisionHistory.length, 'STALE_RECORD_REVISION');
      const revision = { revisionId: `${s.session.sessionId}-revision-${crypto.randomUUID()}`, action: type, occurredAt: time };
      if (type === 'edit') {
        need(!r.revoked, 'RESTORE_BEFORE_EDIT'); nonblank(command.text);
        revision.beforeText = r.editedText ?? r.rawText; revision.afterText = command.text; r.editedText = command.text;
      } else {
        need(r.revoked !== (type === 'revoke'), 'ALREADY_IN_REVISION_STATE');
        revision.previousRevoked = r.revoked; revision.nextRevoked = type === 'revoke'; r.revoked = revision.nextRevoked;
      }
      r.revisionHistory.push(revision); break;
    }
    case 'endEmpty':
      need(s.records.length === 0, 'EMPTY_CLASS_REQUIRED');
      // Fall through to the same end gate, inside the version-checked commit.
    case 'end':
      observed(); refreshEligibility(s); need(s.session.endEligibility.canEnd, 'UNFINISHED_OBSERVATIONS');
      s.session.sessionStatus = 'ended'; s.session.endedAt = time; break;
    case 'recover': case 'recoverCapture': {
      const d = s.session.activeCapture;
      if (d?.phase === 'recording') {
        const a = current(d);
        Object.assign(a, { phase: 'interrupted', audioIntegrity: 'missing', storageStatus: 'missing', fallbackReason: 'audio_unavailable', endReason: 'unclean_shutdown_detected' });
        d.phase = 'awaiting_user_choice'; raise(d, 'AUDIO_MISSING', 'recovery', 'audio', time, a.attemptId);
      } else if (d?.phase === 'saving') verifySaved(s, d, time);
      for (const p of s.session.pendingCaptures) if (type === 'recover' && ['asr_uploading','asr_processing'].includes(p.phase)) {
        p.phase = 'asr_failed_waiting_action'; p.transcriptionStatus = 'failed';
        raise(p, 'ASR_INTERRUPTED_ON_RECOVERY', 'recovery', 'transcription', time, p.selectedAttemptId);
      }
      break;
    }
    default: need(false, 'UNKNOWN_COMMAND');
  }
  archiveReady(s, blobs, additions); refreshEligibility(s); s.session.updatedAt = time;
  return { snapshot: s, additions, result };
}

export function commandKeys(command) {
  const common = ['type', 'operationId'];
  const fields = { start: [], beginCapture: [], stageAudio: ['draftId','attemptId','metadata','bytes'], stageCapturedAudio: ['draftId','attemptId','metadata','bytes'], verifyAudio: ['draftId','attemptId'],
    captureUnavailable: ['draftId','attemptId','endReason'], cancelCapture: ['draftId','attemptId'], rerecord: ['draftId','attemptId'], manualText: ['draftId','attemptId','text','confirmed','confirmedAudioMissing'],
    asrProgress: ['draftId','attemptId','status','expectedAsrGeneration'], asrResult: ['draftId','attemptId','text','expectedAsrGeneration'], asrFailure: ['draftId','attemptId','errorCode','expectedAsrGeneration'],
    retryAsr: ['draftId','attemptId'], edit: ['recordId','expectedRevisionCount','text'], revoke: ['recordId','expectedRevisionCount'], restore: ['recordId','expectedRevisionCount'], end: [], endEmpty: [], recover: [], recoverCapture: [] };
  need(Object.hasOwn(fields, command.type) && Object.keys(command).every(k => [...common,...fields[command.type]].includes(k)), 'UNKNOWN_COMMAND_FIELD');
  identifier(command.operationId);
  for (const key of ['draftId','attemptId','recordId']) if (key in command) identifier(command[key]);
}
