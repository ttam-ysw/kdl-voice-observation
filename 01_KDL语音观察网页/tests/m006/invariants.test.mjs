import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLocalInvariants, validateLedgerInvariants, validateSnapshotTransition } from './invariants.mjs';
import { confirmedLocal, awaitingConfirmationLocal, unexportedLocal, notStartedLocal,
  activeAndPending, reconfirmedLocal, deletedLocal } from './fixtures/cases.mjs';

const valid = value => assert.deepEqual(validateLocalInvariants(value), []);
const rejected = (name, factory, mutate, expected) => test(name, () => {
  const value = factory();
  mutate(value);
  assert.ok(validateLocalInvariants(value).some(message => expected.test(message)), JSON.stringify(validateLocalInvariants(value)));
});
for (const [name, factory] of Object.entries({ confirmedLocal, awaitingConfirmationLocal, unexportedLocal,
  notStartedLocal, activeAndPending, reconfirmedLocal, deletedLocal })) {
  test(`invariants accept fictitious ${name}`, () => valid(factory()));
}

test('captureOrder may have abandoned-draft gaps; formal sequence remains continuous', () => {
  const value = confirmedLocal();
  value.records.forEach((record, i) => { record.captureOrder = i * 2 + 1; });
  valid(value);
});
test('observed wall clock moving backwards does not reorder classroom evidence', () => {
  const value = confirmedLocal();
  value.records[1].capturedAt = '2026-09-03T10:20:01+08:00';
  value.records[1].errorHistory[1].occurredAt = '2026-09-03T10:20:03+08:00';
  valid(value);
});
test('unknown future error code is retained without inventing a mapping', () => {
  const value = confirmedLocal();
  value.records[1].errorHistory.forEach(e => { e.code = 'FUTURE_CAPTURE_DIAGNOSTIC'; });
  valid(value);
});
test('duration unavailable remains null where short-audio decision does not depend on it', () => {
  const value = confirmedLocal();
  value.audioAssets[1].durationMs = null;
  valid(value);
});
test('unexported local metadata need not invent an exported filename', () => {
  const value = unexportedLocal();
  value.audioAssets.forEach(a => { delete a.exportedFileName; });
  valid(value);
});

rejected('duplicate finalization guard rejected', confirmedLocal, v => { v.records[1].finalizeId = v.records[0].finalizeId; }, /finalizeId: duplicate/);
rejected('duplicate capture order rejected', confirmedLocal, v => { v.records[1].captureOrder = v.records[0].captureOrder; }, /captureOrder: duplicate/);
rejected('duplicate formal sequence rejected', confirmedLocal, v => { v.records[1].sequence = 1; }, /sequence: duplicate/);
rejected('formal sequence gap rejected', confirmedLocal, v => { v.records[1].sequence = 8; }, /contiguous archive order/);
rejected('classroom order cannot follow ASR return order', confirmedLocal, v => { v.records[1].captureOrder = 10; }, /order reversed/);
rejected('draft cannot simultaneously share finalized observation', activeAndPending, v => { v.session.activeCapture.finalizeId = v.records[0].finalizeId; }, /finalizeId: duplicate/);
rejected('later record cannot bypass earlier pending observation', activeAndPending, v => { v.records[0].captureOrder = 5; }, /later record archived before unresolved/);
rejected('pending list retains capture order', activeAndPending, v => { v.session.pendingCaptures.reverse(); }, /pendingCaptures: must preserve/);
rejected('queued audio requires saved reference', activeAndPending, v => { v.session.pendingCaptures[0].attempts[0].storageStatus = 'saving'; }, /queued audio must be saved/);
rejected('queue must recover selected attempt', activeAndPending, v => { v.session.pendingCaptures[0].selectedAttemptId += '-missing'; }, /selected\/current attempt missing/);
rejected('ready queue item must retain first returned text', activeAndPending, v => { v.session.pendingCaptures[1].rawText = null; }, /ready result missing text/);
rejected('draft cannot consume a formal sequence', activeAndPending, v => { v.session.activeCapture.sequence = 4; }, /draft cannot have formal/);
rejected('ordinary record cannot lose its asset', confirmedLocal, v => { v.audioAssets.shift(); }, /audio must be one-to-one/);
rejected('ordinary record cannot own two formal assets', confirmedLocal, v => { const a = structuredClone(v.audioAssets[0]); a.audioId += '-extra'; v.audioAssets.push(a); }, /audioAssets.recordId: duplicate/);
rejected('audio from another record cannot be attached', confirmedLocal, v => { v.audioAssets[0].sourceAttemptId = v.records[1].sourceAttemptId; }, /audio source attempt mismatch/);
rejected('unselected rerecord attempt cannot be called source', confirmedLocal, v => { v.records[4].sourceAttemptId = v.records[4].captureAttemptHistory[0].attemptId; }, /must select exactly one/);
rejected('missing-audio exception cannot invent audio id', confirmedLocal, v => { v.records[3].audioId = `${v.session.sessionId}-audio-004`; }, /missing exception has fake audio/);
rejected('missing-audio exception must retain permanent review reason', confirmedLocal, v => { v.records[3].reviewReasons = []; v.records[3].needsReview = false; }, /invalid missing-audio exception/);
rejected('short-audio reason must agree with actual duration', confirmedLocal, v => { v.audioAssets[2].durationMs = v.configSnapshot.minValidDurationMs; }, /short-audio reason contradicts/);
rejected('unknown duration cannot prove short audio', confirmedLocal, v => { v.audioAssets[2].durationMs = null; }, /short-audio reason contradicts/);
rejected('max-duration formal record cannot retain failed ASR', confirmedLocal, v => { v.records[4].transcriptionStatus = 'failed'; }, /ASR branch mismatch/);
rejected('cross-session audio key rejected', confirmedLocal, v => { v.audioAssets[0].storageKey = 'audio/another-session/audio-001'; }, /storage session isolation/);
rejected('raw text overwrite breaks the first revision link', confirmedLocal, v => { v.records[0].rawText = '被覆盖的原文'; }, /original\/current text chain broken/);
rejected('editedText must replay to current text', confirmedLocal, v => { v.records[0].editedText = '没有修订历史支持的文字'; }, /history replay mismatch/);
rejected('revoke state cannot exist without history', confirmedLocal, v => { v.records[2].revoked = true; }, /revoked: history replay/);
rejected('duplicate revoke event rejected', confirmedLocal, v => {
  const event = structuredClone(v.records[1].revisionHistory[0]);
  event.revisionId += '-duplicate';
  v.records[1].revisionHistory.splice(1, 0, event);
}, /duplicate or invalid revoke/);
rejected('editing a revoked record requires restore first', confirmedLocal, v => {
  v.records[1].revisionHistory.splice(1, 0, { revisionId: `${v.session.sessionId}-revision-009`, action: 'edit',
    occurredAt: '2026-09-03T10:28:10+08:00', beforeText: v.records[1].rawText, afterText: '虚构修订' });
}, /edit while revoked/);
rejected('resolved error requires a preceding raised event', confirmedLocal, v => { v.records[1].errorHistory.shift(); }, /resolution without open issue/);
rejected('error resolution cannot change issue identity', confirmedLocal, v => { v.records[1].errorHistory[1].code = 'ASR_NETWORK_TIMEOUT'; }, /resolution identity changed/);
rejected('clearing current issues cannot erase unresolved history', confirmedLocal, v => { v.records[1].errorHistory.pop(); }, /activeIssues: does not match history/);
rejected('non-null main error cannot refer to empty activeIssues', confirmedLocal, v => { v.records[0].errorCode = 'ASR_NETWORK_TIMEOUT'; }, /must select a current issue/);
rejected('ended classroom cannot contain active recording', activeAndPending, v => { v.session.sessionStatus = 'ended'; v.session.endedAt = '2026-09-03T10:40:00+08:00'; }, /ended hard gate/);
rejected('canEnd cannot be true while pending ASR exists', activeAndPending, v => { v.session.endEligibility = { canEnd: true, pendingItems: [] }; }, /unresolved items must block/);
rejected('manifest must contain every record including missing-audio exception', confirmedLocal, v => { v.exportManifest.audioInventory.splice(3, 1); }, /record coverage mismatch/);
rejected('manifest must not contain future delivery result', confirmedLocal, v => { v.exportManifest.deliveryStatus = 'handed_off'; }, /must not predict delivery/);
rejected('runtime batch must match fixed manifest', confirmedLocal, v => { v.exportRuntime.exportSetId += '-other'; }, /manifest batch mismatch/);
rejected('audio delivery cannot precede successful ledger delivery', confirmedLocal, v => { v.exportRuntime.history[0].ledgerDeliveredAt = null; }, /audio before ledger/);
rejected('completed export cannot omit audio delivery', confirmedLocal, v => { v.exportRuntime.audio.deliveryStatus = 'failed'; v.exportRuntime.audio.deliveredAt = null; }, /completed status mismatch/);
rejected('handoff alone cannot start retention timer', awaitingConfirmationLocal, v => { v.retentionRuntime.cleanupReminderAt = '2026-09-10T10:45:00+08:00'; }, /unconfirmed export cannot start reminder/);
rejected('reminder is calculated from confirmation instead of lesson end', confirmedLocal, v => { v.retentionRuntime.cleanupReminderAt = '2026-09-10T10:40:00+08:00'; }, /seven days after confirmation/);
rejected('new confirmation replaces reminder anchor but not history', reconfirmedLocal, v => { v.retentionRuntime.exportConfirmation = confirmedLocal().retentionRuntime.exportConfirmation; }, /latest confirmed complete export/);
rejected('automatic audio deletion is forbidden even when reminder is due', confirmedLocal, v => { v.configSnapshot.autoDeleteLocalAudio = true; }, /no automatic deletion/);
rejected('deleted evidence must have confirmed export linkage', deletedLocal, v => { v.retentionRuntime.audioDeletionHistory[0].exportSetId += '-unknown'; }, /export was not confirmed complete/);
rejected('deletion must retain explicit user action', deletedLocal, v => { v.retentionRuntime.audioDeletionHistory[0].userConfirmed = false; }, /user confirmation required/);
rejected('deletion scope is whole class rather than arbitrary record subset', deletedLocal, v => { v.retentionRuntime.audioDeletionHistory[0].audioIds.pop(); }, /must target all session audio/);
rejected('deleted audio cannot be relabelled as absent at capture', deletedLocal, v => { v.records[0].audioEvidenceStatus = 'missing_from_capture'; }, /missing exception has fake audio/);
rejected('deleted metadata must retain a deletion history', deletedLocal, v => { v.retentionRuntime.audioDeletionHistory = []; }, /deleted asset lacks linked history/);
rejected('deleted status requires all audio removed', deletedLocal, v => { v.audioAssets[0].localAvailability = 'present'; }, /incomplete whole-session deletion/);

test('due reminder leaves original audio present until explicit user deletion', () => {
  const before = confirmedLocal();
  const after = confirmedLocal();
  after.retentionRuntime.cleanupReminderStatus = 'due';
  valid(after);
  assert.deepEqual(validateSnapshotTransition(before, after), []);
  assert.ok(after.audioAssets.every(a => a.localAvailability === 'present'));
});
test('subsequent confirmed export preserves old batch and restarts seven-day reminder', () => {
  assert.deepEqual(validateSnapshotTransition(confirmedLocal(), reconfirmedLocal()), []);
});
test('whole-session deletion preserves records, first text, audio metadata and fixed exported manifest', () => {
  assert.deepEqual(validateSnapshotTransition(confirmedLocal(), deletedLocal()), []);
  assert.equal(deletedLocal().records[3].audioEvidenceStatus, 'missing_from_capture');
});
test('trusted previous snapshot detects coordinated raw-text and history rewrite', () => {
  const before = confirmedLocal();
  const after = confirmedLocal();
  after.records[0].rawText = '伪造原文';
  after.records[0].revisionHistory[0].beforeText = '伪造原文';
  valid(after); // Single-state consistency cannot detect this tampering by itself.
  assert.ok(validateSnapshotTransition(before, after).some(e => /immutable rawText/.test(e)));
});
test('transition preserves observation identity and config once classroom starts', () => {
  const before = confirmedLocal();
  const after = confirmedLocal();
  after.observationContext.observationTarget = '蓝9';
  after.configSnapshot.minValidDurationMs = 900;
  assert.ok(validateSnapshotTransition(before, after).some(e => /locked observationContext/.test(e)));
  assert.ok(validateSnapshotTransition(before, after).some(e => /config snapshot/.test(e)));
});
test('transition detects original timestamp overwrite without using timestamp to sort', () => {
  const before = confirmedLocal();
  const after = confirmedLocal();
  after.records[0].capturedAt = '2026-09-03T10:25:32+08:00';
  valid(after);
  assert.ok(validateSnapshotTransition(before, after).some(e => /immutable capturedAt/.test(e)));
});
test('transition refuses deletion of previous error, revision or export history', () => {
  const before = confirmedLocal();
  const after = confirmedLocal();
  after.records[1].errorHistory = [];
  after.records[0].revisionHistory = [];
  after.exportRuntime.history = [];
  const errors = validateSnapshotTransition(before, after);
  assert.ok(errors.some(e => /record.errorHistory/.test(e)));
  assert.ok(errors.some(e => /record.revisionHistory/.test(e)));
  assert.ok(errors.some(e => /export history removed/.test(e)));
});
test('transition retains previous playable rerecord slot until archive', () => {
  const before = activeAndPending();
  const after = activeAndPending();
  after.session.activeCapture.attempts[0].temporaryAudioKey += '-overwrite';
  assert.ok(validateSnapshotTransition(before, after).some(e => /saved temporary audio overwritten/.test(e)));
});
test('transition cannot overwrite already returned first ASR result awaiting order', () => {
  const before = activeAndPending();
  const after = activeAndPending();
  after.session.pendingCaptures[1].rawText = '后返回的旧识别结果';
  assert.ok(validateSnapshotTransition(before, after).some(e => /first pending ASR result overwritten/.test(e)));
});
test('transition cannot silently drop a pending observation with no matching archive', () => {
  const before = activeAndPending();
  const after = activeAndPending();
  after.session.pendingCaptures.pop();
  assert.ok(validateSnapshotTransition(before, after).some(e => /removed without matching archive/.test(e)));
});
test('transition preserves acquisition outcomes and technical review flags after archive', () => {
  const before = confirmedLocal();
  const after = confirmedLocal();
  after.records[4].endReason = 'released';
  after.records[4].reviewReasons = [];
  after.records[4].needsReview = false;
  assert.ok(validateSnapshotTransition(before, after).some(e => /immutable endReason/.test(e)));
  assert.ok(validateSnapshotTransition(before, after).some(e => /immutable reviewReasons/.test(e)));
});
test('exported projection replays the same revision history without inventing local storage fields', () => {
  const value = confirmedLocal();
  delete value.exportRuntime;
  delete value.retentionRuntime;
  for (const key of ['activeCapture', 'pendingCaptures', 'endEligibility', 'errorCode', 'activeIssues']) delete value.session[key];
  value.audioAssets.forEach(a => { for (const key of ['storageKey', 'localAvailability', 'deletedAt', 'deletionReason']) delete a[key]; });
  assert.deepEqual(validateLedgerInvariants(value), []);
  value.records[0].revisionHistory[0].beforeText = '与原文不一致';
  assert.ok(validateLedgerInvariants(value).some(e => /original\/current text chain broken/.test(e)));
});
test('main error follows storage before ASR at the same severity', () => {
  const value = activeAndPending();
  const codes = ['ASR_NETWORK_TIMEOUT', 'STORAGE_METADATA_WRITE_FAILED'];
  value.session.activeIssues = codes.map((code, i) => ({ issueId: `${value.session.sessionId}-issue-test-${i}`,
    code, scope: i ? 'record' : 'transcription', severity: 'error', occurredAt: '2026-09-03T10:30:00+08:00' }));
  value.session.errorHistory = value.session.activeIssues.map((issue, i) => ({ ...issue,
    eventId: `${value.session.sessionId}-error-test-${i}`, eventType: 'raised', phase: i ? 'storage' : 'transcription', attemptId: null }));
  value.session.errorCode = codes[1];
  valid(value);
  value.session.errorCode = codes[0];
  assert.ok(validateLocalInvariants(value).some(e => /same-level safety priority/.test(e)));
});
test('known capture policy version cannot silently change its agreed threshold', () => {
  const value = confirmedLocal();
  value.configSnapshot.minValidDurationMs = 900;
  assert.ok(validateLocalInvariants(value).some(e => /values must match frozen policy/.test(e)));
});
test('draft error history survives retry even if current error is cleared', () => {
  const before = activeAndPending();
  const after = activeAndPending();
  after.session.activeCapture.errorHistory = [];
  after.session.activeCapture.errorCode = null;
  after.session.activeCapture.activeIssues = [];
  assert.ok(validateSnapshotTransition(before, after).some(e => /draft.errorHistory/.test(e)));
});
rejected('archive filename must include the current export batch id', confirmedLocal, v => {
  v.exportRuntime.audio.fileName = `KDL-${v.session.sessionId}-原音.zip`;
}, /package filename must identify current batch/);
rejected('handed-off ledger cannot omit the required TXT file', confirmedLocal, v => {
  v.exportRuntime.ledger.contains = ['账本.json'];
}, /ledger: handed-off package contents mismatch/);
rejected('handed-off audio cannot claim undeclared or duplicate files', confirmedLocal, v => {
  v.exportRuntime.audio.contains.push(v.exportRuntime.audio.contains[0]);
}, /audio: handed-off package contents mismatch/);
test('package contains order is immaterial while membership remains exact', () => {
  const value = confirmedLocal();
  value.exportRuntime.ledger.contains.reverse();
  value.exportRuntime.audio.contains.reverse();
  valid(value);
});
test('new partial batch keeps the previous complete confirmed retention anchor', () => {
  const before = confirmedLocal();
  const after = reconfirmedLocal();
  after.exportRuntime.status = 'partial';
  after.exportRuntime.audio.deliveryStatus = 'failed';
  after.exportRuntime.audio.deliveredAt = null;
  after.exportRuntime.history.at(-1).audioDeliveredAt = null;
  after.exportRuntime.history.at(-1).userConfirmedAt = null;
  after.retentionRuntime = structuredClone(before.retentionRuntime);
  valid(after);
  assert.deepEqual(validateSnapshotTransition(before, after), []);
  assert.equal(after.retentionRuntime.exportConfirmation.exportSetId, before.exportRuntime.exportSetId);
  assert.equal(after.retentionRuntime.cleanupReminderAt, before.retentionRuntime.cleanupReminderAt);
});
