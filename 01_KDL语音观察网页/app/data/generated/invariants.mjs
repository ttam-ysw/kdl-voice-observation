// Generated from the unchanged M006 invariants.
import { same as isDeepStrictEqual } from '../value.mjs';

// Protocol checks over metadata only. These functions never read or write audio,
// perform ASR, or prove that a browser transaction actually occurred.
const array = value => Array.isArray(value) ? value : [];
const same = isDeepStrictEqual;
const dayMs = 24 * 60 * 60 * 1000;
const postClassIssue = issue => issue.scope === 'export'
  || /^(EXPORT_|STORAGE_AUDIO_DELETE_|STORAGE_SESSION_DELETE_)/.test(issue.code ?? '');
// Known catalog families only; unfamiliar codes retain their original value and
// generic priority. This is not an ASR retry/eligibility implementation.
const sameSeverityPriority = code => /^(AUDIO_(CORRUPTED|MISSING)|STORAGE_(INTEGRITY_MISMATCH|EXPECTED_DATA_MISSING_ON_RECOVERY))$/.test(code)
  ? 4 : /^(ENV_|MIC_|INPUT_|LIFECYCLE_|RECORDER_|SESSION_|AUDIO_)/.test(code)
    ? 3 : /^STORAGE_/.test(code) ? 2 : /^ASR_/.test(code) ? 1 : 0;

export const validateLocalInvariants = value => validateInvariants(value, false);
export const validateLedgerInvariants = value => validateInvariants(value, true);

function validateInvariants(value, ledgerOnly) {
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  if (!value || typeof value !== 'object' || !value.session) return ['local: missing session'];
  const { session, configSnapshot = {}, exportRuntime, retentionRuntime, exportManifest } = value;
  const records = array(value.records);
  const assets = array(value.audioAssets);
  const pending = array(session.pendingCaptures);
  const active = session.activeCapture ? [session.activeCapture] : [];
  const drafts = [...pending, ...active];
  const sid = session.sessionId;
  const uniq = (values, label) => check(new Set(values).size === values.length, `${label}: duplicate`);
  const prefix = (id, label) => check(typeof id === 'string' && id.startsWith(`${sid}-`), `${label}: session prefix`);
  uniq(records.map(r => r.recordId), 'recordId');
  uniq([...records, ...drafts].map(r => r.finalizeId), 'finalizeId');
  uniq([...records, ...drafts].map(r => r.captureOrder), 'captureOrder');
  uniq(drafts.map(d => d.draftId), 'draftId');
  uniq(assets.map(a => a.audioId), 'audioId');
  uniq(assets.map(a => a.recordId), 'audioAssets.recordId');
  if (!ledgerOnly) uniq(assets.map(a => a.storageKey), 'audioAssets.storageKey');
  uniq(assets.filter(a => a.exportedFileName !== undefined).map(a => a.exportedFileName), 'audioAssets.exportedFileName');
  uniq(records.map(r => r.sequence), 'sequence');
  check(configSnapshot.minValidDurationMs < configSnapshot.maxCaptureDurationMs, 'config: duration range');
  if (configSnapshot.configVersion === 'capture-policy-1.0') check(configSnapshot.minValidDurationMs === 800
    && configSnapshot.maxCaptureDurationMs === 25000, 'config: capture-policy-1.0 values must match frozen policy');
  check(configSnapshot.audioCleanupReminderDays === 7 && configSnapshot.autoDeleteLocalAudio === false,
    'config: seven-day reminder, no automatic deletion');
  if (session.startedAt !== null) {
    check(session.contextLockedAt === session.startedAt, 'session: context must lock at start');
    check(Boolean(value.observationContext?.observer?.trim()) && Boolean(value.observationContext?.observationTarget?.trim()),
      'observationContext: confirmed values required');
  }
  const eventIds = [];
  const revisionIds = [];
  const allAttemptIds = [];
  function errorsFor(owner, label, checkCurrent = true) {
    const open = new Map();
    const seen = new Set();
    for (const event of array(owner.errorHistory)) {
      eventIds.push(event.eventId);
      if (event.eventType === 'raised') {
        check(!seen.has(event.issueId), `${label}.errorHistory: repeated raised issueId`);
        seen.add(event.issueId);
        // Informational diagnostic events intentionally never become active issues.
        if (event.severity !== 'info') open.set(event.issueId, event);
      } else if (event.eventType === 'resolved') {
        const raised = open.get(event.issueId);
        check(Boolean(raised), `${label}.errorHistory: resolution without open issue`);
        if (raised) check(raised.code === event.code && raised.scope === event.scope
          && raised.attemptId === event.attemptId, `${label}.errorHistory: resolution identity changed`);
        open.delete(event.issueId);
      }
    }
    if (!checkCurrent) return; // Export omits session current-runtime issue state.
    const issues = array(owner.activeIssues);
    uniq(issues.map(i => i.issueId), `${label}.activeIssues.issueId`);
    check(issues.length === open.size, `${label}.activeIssues: does not match history`);
    for (const issue of issues) {
      const raised = open.get(issue.issueId);
      check(Boolean(raised) && raised.code === issue.code && raised.scope === issue.scope,
        `${label}.activeIssues: unmatched issue`);
      check(issue.severity !== 'info', `${label}.activeIssues: informational issue cannot remain active`);
    }
    check(issues.length ? issues.some(i => i.code === owner.errorCode) : owner.errorCode == null,
      `${label}.errorCode: must select a current issue`);
    const rank = { info: 0, warning: 1, error: 2, fatal: 3 };
    if (issues.length) {
      const selected = issues.find(i => i.code === owner.errorCode);
      check(selected && rank[selected.severity] === Math.max(...issues.map(i => rank[i.severity])),
        `${label}.errorCode: severity priority`);
      if (selected) check(issues.filter(i => i.severity === selected.severity)
        .every(i => sameSeverityPriority(i.code) <= sameSeverityPriority(selected.code)), `${label}.errorCode: same-level safety priority`);
    }
  }
  errorsFor(session, 'session', !ledgerOnly);
  for (const [index, record] of records.entries()) {
    const label = `records[${index}]`;
    for (const key of ['recordId', 'finalizeId', 'sourceAttemptId']) prefix(record[key], `${label}.${key}`);
    check(record.sequence === index + 1, `${label}.sequence: must be contiguous archive order`);
    if (index) check(records[index - 1].captureOrder < record.captureOrder, `${label}.captureOrder: order reversed`);
    check(Number.isInteger(record.captureOrder) && record.captureOrder > 0, `${label}.captureOrder: positive integer required`);
    check(record.recordStorageStatus === 'saved' && record.captureResolution !== 'pending', `${label}: unfinished formal record`);
    check(array(record.activeIssues).every(postClassIssue), `${label}: unresolved observation issue`);
    check(record.needsReview === (array(record.reviewReasons).length > 0), `${label}: review flag mismatch`);
    const attempts = array(record.captureAttemptHistory);
    check(attempts.length > 0, `${label}: missing capture attempt history`);
    for (const [i, attempt] of attempts.entries()) {
      allAttemptIds.push(attempt.attemptId);
      prefix(attempt.attemptId, `${label}.attemptId`);
      check(attempt.attemptSequence === i + 1, `${label}: attempt sequence not contiguous`);
    }
    const selected = attempts.filter(a => ['selected_as_source', 'selected_without_audio'].includes(a.outcome));
    check(selected.length === 1 && selected[0].attemptId === record.sourceAttemptId,
      `${label}.sourceAttemptId: must select exactly one attempt`);
    const linked = assets.filter(a => a.recordId === record.recordId);
    if (record.audioEvidenceStatus === 'missing_from_capture') {
      check(record.audioId === null && linked.length === 0, `${label}: missing exception has fake audio`);
      check(record.textSource === 'manual' && record.manualEntryReason === 'audio_unavailable'
        && record.captureResolution === 'manual_entry' && record.transcriptionStatus === 'not_applicable'
        && record.audioIntegrity === 'missing' && record.audioStorageStatus === 'missing'
        && record.captureStatus === 'failed' && record.needsReview
        && array(record.reviewReasons).includes('audio_evidence_missing'), `${label}: invalid missing-audio exception`);
      check(selected[0]?.outcome === 'selected_without_audio'
        && selected[0]?.temporaryAudioDisposition === 'no_audio_created', `${label}: missing-audio attempt mismatch`);
    } else {
      check(linked.length === 1 && linked[0]?.audioId === record.audioId, `${label}: audio must be one-to-one`);
      const asset = linked[0];
      if (asset) {
        check(asset.sourceAttemptId === record.sourceAttemptId, `${label}: audio source attempt mismatch`);
        if (!ledgerOnly) check(record.audioEvidenceStatus === 'present_local'
          ? record.audioStorageStatus === 'saved' && asset.localAvailability === 'present'
          : record.audioEvidenceStatus === 'deleted_locally_after_export'
            && record.audioStorageStatus === 'deleted' && asset.localAvailability === 'deleted', `${label}: audio availability mismatch`);
        if (record.manualEntryReason === 'audio_too_short') check(asset.durationMs !== null && asset.durationMs < configSnapshot.minValidDurationMs,
          `${label}: manual short-audio reason contradicts measured duration`);
      }
      check(selected[0]?.outcome === 'selected_as_source'
        && selected[0]?.temporaryAudioDisposition === 'promoted_to_formal_audio', `${label}: selected audio disposition mismatch`);
    }
    if (record.textSource === 'asr') {
      check(record.transcriptionStatus === 'completed' && record.manualEntryReason === null
        && record.captureResolution === 'not_required' && record.captureStatus === 'completed'
        && record.audioIntegrity === 'complete', `${label}: ASR branch mismatch`);
    } else if (record.manualEntryReason !== 'audio_unavailable') {
      check(record.textSource === 'manual' && record.captureResolution === 'manual_entry'
        && record.transcriptionStatus === 'skipped_by_user', `${label}: manual branch mismatch`);
      if (record.manualEntryReason === 'capture_interrupted') check(record.captureStatus === 'interrupted', `${label}: interruption branch mismatch`);
      if (record.manualEntryReason === 'audio_too_short') check(record.captureStatus === 'completed' && record.endReason === 'released', `${label}: short-audio branch mismatch`);
    }
    if (record.endReason === 'max_duration_reached') check(record.textSource === 'asr'
      && record.captureStatus === 'completed' && record.audioIntegrity === 'complete'
      && array(record.reviewReasons).includes('max_duration_reached'), `${label}: max-duration archive requirements`);
    let text = record.rawText;
    let edited = false;
    let revoked = false;
    for (const revision of array(record.revisionHistory)) {
      revisionIds.push(revision.revisionId);
      if (revision.action === 'edit') {
        check(!revoked, `${label}.revisionHistory: edit while revoked`);
        check(revision.beforeText === text, `${label}.revisionHistory: original/current text chain broken`);
        text = revision.afterText;
        edited = true;
      } else if (revision.action === 'revoke' || revision.action === 'restore') {
        const next = revision.action === 'revoke';
        check(revoked !== next && revision.previousRevoked === revoked && revision.nextRevoked === next,
          `${label}.revisionHistory: duplicate or invalid revoke/restore`);
        revoked = next;
      }
    }
    check(record.editedText === (edited ? text : null), `${label}.editedText: history replay mismatch`);
    check(record.revoked === revoked, `${label}.revoked: history replay mismatch`);
    errorsFor(record, label);
  }
  for (const [i, draft] of drafts.entries()) {
    const label = `drafts[${i}]`;
    prefix(draft.draftId, `${label}.draftId`);
    prefix(draft.finalizeId, `${label}.finalizeId`);
    check(!('sequence' in draft) && !('recordId' in draft), `${label}: draft cannot have formal sequence or recordId`);
    check(records.every(r => r.captureOrder < draft.captureOrder), `${label}: later record archived before unresolved observation`);
    const attempts = array(draft.attempts);
    check(attempts.length > 0, `${label}: attempts needed for recoverable audio reference`);
    for (const [j, attempt] of attempts.entries()) {
      allAttemptIds.push(attempt.attemptId);
      prefix(attempt.attemptId, `${label}.attemptId`);
      check(attempt.attemptSequence === j + 1, `${label}: attempt sequence not contiguous`);
      if (attempt.temporaryAudioKey !== null) check(attempt.temporaryAudioKey?.startsWith(`temp/${sid}/`), `${label}: temporary audio session isolation`);
    }
    uniq(attempts.filter(a => a.temporaryAudioKey !== null).map(a => a.temporaryAudioKey), `${label}.temporaryAudioKey`);
    const chosenId = draft.selectedAttemptId ?? draft.currentAttemptId;
    const chosen = attempts.find(a => a.attemptId === chosenId);
    check(Boolean(chosen), `${label}: selected/current attempt missing`);
    if (pending.includes(draft)) {
      check(draft.audioStorageStatus === 'saved' && chosen?.storageStatus === 'saved'
        && Boolean(chosen?.temporaryAudioKey), `${label}: queued audio must be saved and referenced`);
      const phases = { queued_for_asr: ['not_requested', 'queued', 'deferred', 'retrying'], asr_uploading: ['uploading', 'retrying'], asr_processing: ['processing', 'retrying'], ready_to_archive: ['completed'], asr_failed_waiting_action: ['failed', 'cancelled'] };
      check(phases[draft.phase]?.includes(draft.transcriptionStatus), `${label}: pending phase/transcription mismatch`);
      if (draft.phase === 'ready_to_archive') check(typeof draft.rawText === 'string' && draft.rawText.length > 0 && draft.textSource === 'asr', `${label}: ready result missing text/source`);
    }
    if (draft.errorHistory || draft.activeIssues || 'errorCode' in draft) errorsFor(draft, label);
  }
  for (let i = 1; i < pending.length; i++) check(pending[i - 1].captureOrder < pending[i].captureOrder, 'pendingCaptures: must preserve capture order');
  uniq(allAttemptIds, 'attemptId');
  uniq(eventIds, 'error eventId');
  uniq(revisionIds, 'revisionId');
  for (const asset of assets) {
    prefix(asset.audioId, 'audioAssets.audioId');
    check(records.some(r => r.recordId === asset.recordId && r.audioId === asset.audioId), 'audioAssets: orphan or mismatched asset');
    if (!ledgerOnly) check(asset.storageKey?.startsWith(`audio/${sid}/`), 'audioAssets: storage session isolation');
    if (asset.exportedFileName !== undefined) check(asset.exportedFileName === `${asset.recordId}.${asset.fileExtension}`, 'audioAssets: exported filename mismatch');
    check(asset.byteLength > 0 && (asset.durationMs === null || asset.durationMs > 0), 'audioAssets: empty audio metadata');
    if (!ledgerOnly) check(asset.localAvailability === 'deleted'
      ? Boolean(asset.deletedAt) && Boolean(asset.deletionReason)
      : asset.deletedAt === null && asset.deletionReason === null, 'audioAssets: deletion metadata mismatch');
  }
  const blockers = drafts.length > 0 || array(session.activeIssues).some(i => !postClassIssue(i))
    || records.some(r => array(r.activeIssues).some(i => !postClassIssue(i)));
  if (blockers) check(session.endEligibility?.canEnd === false && array(session.endEligibility?.pendingItems).length > 0,
    'endEligibility: unresolved items must block ending');
  if (session.endEligibility?.canEnd) check(array(session.endEligibility.pendingItems).length === 0, 'endEligibility: canEnd with pending items');
  if (session.sessionStatus === 'ended') check(!blockers && Boolean(session.endedAt)
    && (ledgerOnly || session.endEligibility?.canEnd === true), 'session: ended hard gate violated');
  if (session.sessionStatus === 'not_started') check(records.length === 0 && assets.length === 0 && drafts.length === 0
    && session.startedAt === null && session.endedAt === null && session.contextLockedAt === null, 'session: not_started contains captured data');

  if (exportManifest) {
    const inventory = array(exportManifest.audioInventory);
    uniq(inventory.map(i => i.recordId), 'exportManifest.recordId');
    check(inventory.length === records.length, 'exportManifest: record coverage mismatch');
    for (const [i, record] of records.entries()) {
      const row = inventory[i];
      const asset = assets.find(a => a.audioId === record.audioId);
      check(row?.recordId === record.recordId && row?.audioId === record.audioId, 'exportManifest: record/audio identity or order mismatch');
      check(record.audioEvidenceStatus === 'missing_from_capture'
        ? row?.evidenceStatus === 'missing_by_confirmed_exception' && row?.expectedFileName === null
        : row?.evidenceStatus === 'present' && row?.expectedFileName === asset?.exportedFileName, 'exportManifest: expected audio mismatch');
    }
    for (const forbidden of ['exportRuntime', 'retentionRuntime', 'audioDelivered', 'deliveryStatus', 'status']) {
      check(!(forbidden in exportManifest), 'exportManifest: runtime state must not predict delivery');
    }
  }
  const history = array(exportRuntime?.history);
  uniq(history.map(h => h.exportSetId), 'exportRuntime.history.exportSetId');
  if (exportRuntime) {
    const expectedContains = {
      ledger: ['账本.txt', '账本.json'],
      audio: ['音频索引.json', ...array(exportManifest?.audioInventory)
        .filter(item => item.expectedFileName !== null).map(item => item.expectedFileName)]
    };
    for (const [kind, suffix] of [['ledger', '账本'], ['audio', '原音']]) {
      const delivery = exportRuntime[kind];
      if (delivery?.fileName != null) check(typeof exportRuntime.exportSetId === 'string'
        && delivery.fileName === `KDL-${exportRuntime.exportSetId}-${suffix}.zip`,
      `exportRuntime.${kind}: package filename must identify current batch`);
      if (delivery?.deliveryStatus === 'handed_off') check(same([...array(delivery.contains)].sort(), expectedContains[kind].sort()),
        `exportRuntime.${kind}: handed-off package contents mismatch`);
    }
  }
  for (const entry of history) {
    check(!entry.audioDeliveredAt || Boolean(entry.ledgerDeliveredAt), 'exportRuntime.history: audio before ledger');
    check(!entry.userConfirmedAt || Boolean(entry.ledgerDeliveredAt && entry.audioDeliveredAt), 'exportRuntime.history: confirmed incomplete pair');
  }
  if (exportRuntime && exportRuntime.status !== 'not_started') {
    const current = history.find(h => h.exportSetId === exportRuntime.exportSetId);
    check(Boolean(exportManifest) && exportRuntime.exportSetId === exportManifest?.exportSetId, 'exportRuntime: manifest batch mismatch');
    check(Boolean(current) && current.ledgerSnapshotId === exportManifest?.ledgerSnapshotId, 'exportRuntime: current batch history missing');
    if (current) check(current.ledgerDeliveredAt === exportRuntime.ledger?.deliveredAt
      && current.audioDeliveredAt === exportRuntime.audio?.deliveredAt, 'exportRuntime: delivery history mismatch');
    for (const kind of ['ledger', 'audio']) {
      const delivery = exportRuntime[kind];
      check(delivery?.deliveryStatus === 'handed_off' ? Boolean(delivery.deliveredAt) : delivery?.deliveredAt === null,
        `exportRuntime.${kind}: deliveredAt mismatch`);
    }
    const ledgerHanded = exportRuntime.ledger?.deliveryStatus === 'handed_off';
    const audioHanded = exportRuntime.audio?.deliveryStatus === 'handed_off';
    check(!audioHanded || ledgerHanded, 'exportRuntime: audio handoff before ledger');
    check(exportRuntime.status === 'completed' ? ledgerHanded && audioHanded : !(ledgerHanded && audioHanded), 'exportRuntime: completed status mismatch');
    check(session.sessionStatus === 'ended', 'exportRuntime: export requires ended session');
  }
  if (retentionRuntime) {
    const confirmation = retentionRuntime.exportConfirmation;
    const confirmed = history.filter(h => h.userConfirmedAt !== null);
    if (confirmation?.status === 'confirmed') {
      const latest = confirmed.at(-1);
      check(latest?.exportSetId === confirmation.exportSetId && latest?.userConfirmedAt === confirmation.confirmedAt,
        'retention: must refer to latest confirmed complete export');
      check(confirmation.confirmationMethod === 'user_confirmed_files_openable', 'retention: explicit user confirmation required');
      check(Date.parse(retentionRuntime.cleanupReminderAt) === Date.parse(confirmation.confirmedAt)
        + configSnapshot.audioCleanupReminderDays * dayMs, 'retention: reminder must be seven days after confirmation');
    } else {
      check(!confirmed.length && confirmation?.exportSetId === null && confirmation?.confirmedAt === null
        && confirmation?.confirmationMethod === null && retentionRuntime.cleanupReminderAt === null
        && retentionRuntime.cleanupReminderStatus === 'not_scheduled', 'retention: unconfirmed export cannot start reminder');
    }
    check(retentionRuntime.cleanupReminderDelivery === 'in_app_on_next_open', 'retention: reminder delivery mismatch');
    const deletions = array(retentionRuntime.audioDeletionHistory);
    uniq(deletions.map(d => d.deletionId), 'audioDeletionHistory.deletionId');
    for (const deletion of deletions) {
      const batch = history.find(h => h.exportSetId === deletion.exportSetId);
      check(Boolean(batch?.userConfirmedAt && batch.ledgerDeliveredAt && batch.audioDeliveredAt), 'deletion: export was not confirmed complete');
      check(deletion.userConfirmed === true, 'deletion: user confirmation required');
      check(same([...array(deletion.audioIds)].sort(), assets.map(a => a.audioId).sort()), 'deletion: must target all session audio');
    }
    const deleted = assets.filter(a => a.localAvailability === 'deleted');
    for (const asset of deleted) check(deletions.some(d => array(d.audioIds).includes(asset.audioId)
      && d.deletedAt === asset.deletedAt), 'deletion: deleted asset lacks linked history');
    if (deleted.length || deletions.length) check(session.sessionStatus === 'ended' && confirmation?.status === 'confirmed', 'deletion: ended and confirmed gate');
    if (retentionRuntime.localAudioDeletionStatus === 'deleted') check(deleted.length === assets.length && deletions.length > 0, 'deletion: incomplete whole-session deletion');
    if (retentionRuntime.localAudioDeletionStatus === 'not_deleted') check(deleted.length === 0 && deletions.length === 0, 'deletion: status contradicts deletion evidence');
  }
  return errors;
}

// Requires a trusted previous snapshot: a single edited JSON cannot prove that
// rawText and every historical event were not maliciously replaced together.
export function validateSnapshotTransition(before, after) {
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  const appendOnly = (oldEvents, newEvents, label) => check(array(newEvents).length >= array(oldEvents).length
    && array(oldEvents).every((e, i) => same(e, newEvents[i])), `${label}: history is not append-only`);
  check(before.session.sessionId === after.session.sessionId, 'transition: session identity changed');
  if (before.session.contextLockedAt !== null) {
    check(same(before.observationContext, after.observationContext), 'transition: locked observationContext changed');
    check(same(before.configSnapshot, after.configSnapshot), 'transition: config snapshot changed');
    check(before.session.contextLockedAt === after.session.contextLockedAt && before.session.startedAt === after.session.startedAt,
      'transition: start/lock timestamps changed');
  }
  if (before.session.sessionStatus === 'ended') check(after.session.sessionStatus === 'ended'
    && after.session.endedAt === before.session.endedAt && after.records.length === before.records.length,
    'transition: ended session reopened or new observations appended');
  appendOnly(before.session.errorHistory, after.session.errorHistory, 'session.errorHistory');
  const draftsOf = value => [...array(value.session.pendingCaptures), ...(value.session.activeCapture ? [value.session.activeCapture] : [])];
  for (const oldDraft of draftsOf(before)) {
    const nextDraft = draftsOf(after).find(d => d.finalizeId === oldDraft.finalizeId);
    const archived = array(after.records).find(r => r.finalizeId === oldDraft.finalizeId);
    const next = nextDraft ?? archived;
    check(Boolean(next), 'transition: pending observation removed without matching archive');
    if (!next) continue; // A destructive whole-session clear is outside a retained-session comparison.
    check(oldDraft.captureOrder === next.captureOrder, 'transition: draft capture order changed');
    appendOnly(oldDraft.errorHistory, next.errorHistory, 'draft.errorHistory');
    if (oldDraft.phase === 'ready_to_archive') check(oldDraft.rawText === next.rawText && oldDraft.textSource === next.textSource,
      'transition: first pending ASR result overwritten');
    for (const oldAttempt of array(oldDraft.attempts)) {
      const attempt = array(nextDraft?.attempts ?? archived?.captureAttemptHistory).find(a => a.attemptId === oldAttempt.attemptId);
      check(Boolean(attempt), 'transition: previous rerecord attempt erased');
      if (!attempt) continue;
      check(oldAttempt.attemptSequence === attempt.attemptSequence, 'transition: attempt order changed');
      if (nextDraft && oldAttempt.storageStatus === 'saved') check(oldAttempt.temporaryAudioKey === attempt.temporaryAudioKey,
        'transition: saved temporary audio overwritten before archive');
    }
  }
  for (const oldRecord of array(before.records)) {
    const record = array(after.records).find(r => r.recordId === oldRecord.recordId);
    check(Boolean(record), 'transition: original record removed');
    if (!record) continue;
    for (const key of ['recordId', 'finalizeId', 'sourceAttemptId', 'captureOrder', 'sequence', 'capturedAt',
      'rawText', 'textSource', 'manualEntryReason', 'audioId', 'captureStatus', 'endReason',
      'audioIntegrity', 'captureResolution', 'transcriptionStatus', 'needsReview', 'reviewReasons']) {
      check(same(oldRecord[key], record[key]), `transition: immutable ${key} changed`);
    }
    check(oldRecord.captureAttemptHistory.length === record.captureAttemptHistory.length,
      'transition: formal capture attempt history length changed');
    for (const [i, oldAttempt] of oldRecord.captureAttemptHistory.entries()) {
      const attempt = record.captureAttemptHistory[i];
      const cleanupCompleted = oldAttempt.temporaryAudioDisposition === 'retained_pending_cleanup'
        && attempt?.temporaryAudioDisposition === 'deleted_after_formal_archive';
      check(same(oldAttempt, attempt) || (cleanupCompleted
        && same({ ...oldAttempt, temporaryAudioDisposition: attempt.temporaryAudioDisposition }, attempt)),
      'transition: formal capture attempt history overwritten');
    }
    appendOnly(oldRecord.revisionHistory, record.revisionHistory, 'record.revisionHistory');
    appendOnly(oldRecord.errorHistory, record.errorHistory, 'record.errorHistory');
    if (oldRecord.audioEvidenceStatus === 'missing_from_capture') check(record.audioEvidenceStatus === 'missing_from_capture',
      'transition: missing capture evidence rewritten');
    if (oldRecord.audioEvidenceStatus === 'deleted_locally_after_export') check(record.audioEvidenceStatus === 'deleted_locally_after_export',
      'transition: deleted evidence rewritten');
  }
  for (const oldAsset of array(before.audioAssets)) {
    const asset = array(after.audioAssets).find(a => a.audioId === oldAsset.audioId);
    check(Boolean(asset), 'transition: audio metadata removed');
    if (!asset) continue;
    for (const key of ['audioId', 'recordId', 'sourceAttemptId', 'storageKey', 'mimeType', 'fileExtension', 'byteLength', 'durationMs', 'exportedFileName']) {
      check(same(oldAsset[key], asset[key]), `transition: immutable audio ${key} changed`);
    }
    // A not-yet-calculated checksum may be populated from original bytes later.
    if (oldAsset.checksum !== null) check(same(oldAsset.checksum, asset.checksum), 'transition: audio checksum overwritten');
  }
  appendOnly(before.retentionRuntime?.audioDeletionHistory, after.retentionRuntime?.audioDeletionHistory, 'audioDeletionHistory');
  const oldHistory = array(before.exportRuntime?.history);
  const newHistory = array(after.exportRuntime?.history);
  check(newHistory.length >= oldHistory.length, 'transition: export history removed');
  for (const [i, entry] of oldHistory.entries()) {
    const updated = newHistory[i];
    check(updated?.exportSetId === entry.exportSetId && updated?.ledgerSnapshotId === entry.ledgerSnapshotId,
      'transition: export history identity/order changed');
    for (const key of ['ledgerDeliveredAt', 'audioDeliveredAt', 'userConfirmedAt']) {
      if (entry[key] !== null) check(updated?.[key] === entry[key], `transition: export history ${key} overwritten`);
    }
  }
  if (before.exportManifest && before.exportManifest.exportSetId === after.exportManifest?.exportSetId) {
    check(same(before.exportManifest, after.exportManifest), 'transition: fixed export manifest rewritten');
  }
  return errors;
}
