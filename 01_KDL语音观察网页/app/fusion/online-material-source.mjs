import { same } from '../data/value.mjs';

const issueMessages = {
  SOURCE_CONTEXT_MISSING: '原音已保存，但采集时的课堂来源尚未对应。',
  SOURCE_CONTEXT_CONFLICT: '同一原音存在不一致的课堂来源，请保留本机材料并核对。',
  SOURCE_METADATA_INCOMPLETE: '原音的保存信息不完整，暂未共享。',
  SOURCE_AUDIO_MISSING: '这条材料尚无可读取的已保存原音。',
};
const issue = (id, code) => ({ id, code, message: issueMessages[code] });
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

// This projection reads committed provenance; it never infers the subject from
// current assignments, the speaker's name, or the text displayed by a card.
export function projectOnlineMaterials({ sessionId, snapshot, captures, contexts }) {
  if (snapshot?.session?.sessionId !== sessionId || !Array.isArray(captures) || !Array.isArray(contexts))
    throw Object.assign(Error('本机课堂材料尚未读取完成。'), { code: 'SOURCE_SCAN_UNAVAILABLE' });
  const pending = [...snapshot.session.pendingCaptures, ...(snapshot.session.activeCapture ? [snapshot.session.activeCapture] : [])];
  const byAttempt = new Map(), items = [], issues = [];
  let awaitingLocalCount = 0;
  for (const context of contexts) {
    const source = context?.sourceCapture, attemptId = source?.currentAttemptId ?? source?.selectedAttemptId;
    if (!attemptId) continue;
    const match = { id: context.captureId, deviceId: context.deviceId, studentIds: context.studentIds,
      draftId: source.draftId, finalizeId: source.finalizeId, attemptId };
    const previous = byAttempt.get(attemptId);
    byAttempt.set(attemptId, previous && !same(previous, match) ? { conflict: true } : previous ?? match);
  }
  const seen = new Set();
  for (const capture of captures) for (const attempt of capture.attempts ?? []) {
    if (seen.has(attempt.attemptId)) continue;
    seen.add(attempt.attemptId);
    if (attempt.storageStatus !== 'saved') {
      if (attempt.storageStatus === 'missing') issues.push(issue(attempt.attemptId, 'SOURCE_AUDIO_MISSING'));
      else awaitingLocalCount++;
      continue;
    }
    const context = byAttempt.get(attempt.attemptId);
    if (!context) { issues.push(issue(attempt.attemptId, 'SOURCE_CONTEXT_MISSING')); continue; }
    if (context.conflict) { issues.push(issue(attempt.attemptId, 'SOURCE_CONTEXT_CONFLICT')); continue; }
    if (context.draftId !== capture.draftId || context.finalizeId !== capture.finalizeId
      || !context.id || !context.deviceId || !Array.isArray(context.studentIds) || !context.studentIds.length
      || new Set(context.studentIds).size !== context.studentIds.length) {
      issues.push(issue(attempt.attemptId, 'SOURCE_CONTEXT_CONFLICT')); continue;
    }
    if (!validHash(attempt.checksum?.value) || attempt.checksum.algorithm !== 'sha256'
      || !Number.isSafeInteger(attempt.byteLength) || attempt.byteLength <= 0
      || !Number.isFinite(attempt.durationMs) || attempt.durationMs <= 0
      || typeof attempt.mimeType !== 'string' || !attempt.mimeType
      || !Number.isSafeInteger(capture.captureOrder) || capture.captureOrder <= 0 || !validTime(attempt.startedAt)) {
      issues.push(issue(attempt.attemptId, 'SOURCE_METADATA_INCOMPLETE')); continue;
    }
    const selectedRecord = snapshot.records.find(record => record.finalizeId === capture.finalizeId);
    const selectedDraft = pending.find(draft => draft.draftId === capture.draftId);
    const selectedAttemptId = selectedRecord?.sourceAttemptId ?? selectedDraft?.selectedAttemptId ?? selectedDraft?.currentAttemptId;
    const record = selectedRecord?.sourceAttemptId === attempt.attemptId ? selectedRecord : null;
    const draft = selectedAttemptId === attempt.attemptId ? selectedDraft : null;
    const text = record ?? draft;
    const firstTranscript = typeof text?.rawText === 'string' && /\S/.test(text.rawText)
      && ['asr', 'manual'].includes(text.textSource) ? { text: text.rawText, textSource: text.textSource } : null;
    items.push({ id: context.id, deviceId: context.deviceId, studentIds: [...context.studentIds],
      source: { localSessionId: sessionId, draftId: capture.draftId, attemptId: attempt.attemptId,
        finalizeId: capture.finalizeId, sequence: capture.captureOrder, capturedAt: attempt.startedAt,
        durationMs: attempt.durationMs, audio: { sha256: attempt.checksum.value,
          byteLength: attempt.byteLength, mimeType: attempt.mimeType } }, firstTranscript,
      awaitingTranscript: selectedAttemptId === attempt.attemptId && !firstTranscript });
  }
  const counts = new Map();
  for (const item of items) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
  const unique = items.filter(item => {
    if (counts.get(item.id) === 1) return true;
    issues.push(issue(item.source.attemptId, 'SOURCE_CONTEXT_CONFLICT')); return false;
  });
  return { items: unique, issues, awaitingLocalCount };
}
