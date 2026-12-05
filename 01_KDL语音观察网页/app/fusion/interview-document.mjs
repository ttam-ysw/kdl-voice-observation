import { digest } from '../data/value.mjs';
import { makeSourceRef, validateUnits } from './online-evidence.mjs';
import { guidanceCatalog } from './guidance-catalog.mjs';

/** @typedef {import('../backend/types/interview-document.ts').InterviewDocument} InterviewDocument */
/** @typedef {import('../backend/types/interview-document.ts').DocumentTurn} DocumentTurn */
/** @typedef {import('../backend/types/interview-document.ts').DocumentEvidence} DocumentEvidence */

export const INTERVIEW_SOURCE_TYPES = ['observer_description', 'unknown', 'student_self_report', 'peer_report', 'interviewer_question'];
export const BASE_INTERVIEW_QUESTIONS = [
  { id: 'specific', question: '请说一次刚才让你印象比较深的具体情况。', indicatorIds: [] },
  { id: 'action', question: '当时发生了什么？你做了什么？', indicatorIds: [] },
  { id: 'reason', question: '你当时是怎么考虑的？', indicatorIds: [] },
];
/** @type {(value: unknown, message: string) => asserts value} */
const need = (value, message) => { if (!value) throw Error(message); };
/** @param {string[]} [indicatorIds] @param {{id?: string, question: string, indicatorIds: string[]}[]} [base] */
export function interviewOutline(indicatorIds = [], base = BASE_INTERVIEW_QUESTIONS) {
  return base.filter(item => !item.indicatorIds.length || item.indicatorIds.some(id => indicatorIds.includes(id))).map(item => item.question);
}
/** @param {string[]} [outline] @returns {InterviewDocument} */
export function emptyInterviewDocument(outline = interviewOutline()) {
  return { turns: [], bindings: {}, deferredSpeakerKeys: [], outline, history: [] };
}
/** @param {import('../backend/types/interview-document.ts').ManualDocumentTurn} input @returns {Promise<DocumentTurn>} */
export async function manualInterviewTurn({ id, text, speakerLabel = '待确认声音', chunkIds = [], audio = null, at = Date.now() }) {
  need(typeof text === 'string' && text.trim() && text.length <= 10000, '请填写这段原话（不超过10000字）。');
  need(typeof speakerLabel === 'string' && speakerLabel.length <= 120 && !['__proto__', 'constructor', 'prototype'].includes(speakerLabel), '声音标签无效。');
  const sha256 = (await digest(new TextEncoder().encode(text))).value;
  return { id, version: 2, firstFinal: null, manualOriginal: { text, at }, effectiveText: text,
    speakerLabel, chunkIds: [...chunkIds], audio, identity: null, identityVersion: 0,
    source: { materialId: id, version: 2, text, sha256 }, history: [], evidence: null,
    quality: { clarity: 'unknown', overlap: 'unknown', effectiveVoiceMs: null } };
}
/** @param {InterviewDocument | null | undefined} document @param {DocumentTurn} turn @returns {InterviewDocument} */
export function appendInterviewTurn(document, turn) {
  const next = structuredClone(document || emptyInterviewDocument());
  need(!next.turns.some(item => item.id === turn.id), '这段发言已经保存。');
  const identity = Object.hasOwn(next.bindings, turn.speakerLabel) ? next.bindings[turn.speakerLabel] : null;
  next.turns.push({ ...turn, ...(identity ? { identity: structuredClone(identity), identityVersion: 1 } : {}) });
  return next;
}
/** @param {DocumentTurn} turn @param {string} text @returns {Promise<import('../backend/types/interview-document.ts').TextRevision>} */
export async function prepareInterviewTextRevision(turn, text) {
  need(typeof text === 'string' && text.trim() && text.length <= 10000, '请填写修订文字（不超过10000字）。');
  return { turnId: turn.id, expectedVersion: turn.version,
    source: { materialId: turn.id, version: turn.version + 1, text, sha256: (await digest(new TextEncoder().encode(text))).value } };
}
/** @param {InterviewDocument} document @param {import('../backend/types/interview-document.ts').TextRevision} revision @param {string} [actor] @param {number} [at] */
export function applyInterviewTextRevision(document, revision, actor, at = Date.now()) {
  const next = structuredClone(document), turn = next.turns.find(item => item.id === revision.turnId);
  need(turn && turn.version === revision.expectedVersion, '原话已更新，请重新打开后修改。');
  turn.history.push({ type: 'text', at, actor, version: turn.version, source: structuredClone(turn.source) });
  turn.version = revision.source.version; turn.source = structuredClone(revision.source); turn.effectiveText = revision.source.text;
  if (turn.evidence) turn.evidence.stale = true;
  return next;
}
/** @param {InterviewDocument} document @param {import('../backend/types/interview-document.ts').BindDocumentSpeaker} input */
export function bindInterviewSpeaker(document, { turnIds, identity, actor, futureLabel = null, at = Date.now() }) {
  const next = structuredClone(document);
  need(Array.isArray(turnIds) && turnIds.length && new Set(turnIds).size === turnIds.length, '请选择要修改的发言。');
  need(turnIds.every(id => next.turns.some(turn => turn.id === id)), '发言已变化，请刷新后再选择。');
  need(identity === null || ['member', 'student', 'unrelated'].includes(identity.kind), '发言身份无效。');
  for (const turn of next.turns.filter(item => turnIds.includes(item.id))) {
    turn.history.push({ type: 'identity', at, actor, before: turn.identity, version: turn.identityVersion });
    turn.identity = structuredClone(identity); turn.identityVersion++;
    if (turn.evidence) turn.evidence.stale = true;
  }
  // Only an explicit first confirmation may bind future turns; correcting one
  // turn never renames a whole cluster or changes a shared voiceprint profile.
  if (futureLabel) { need(!['__proto__', 'constructor', 'prototype'].includes(futureLabel), '声音标签无效。'); next.bindings[futureLabel] = structuredClone(identity); }
  next.history.push({ type: 'speaker', at, actor, turnIds: [...turnIds], identity: structuredClone(identity), futureLabel });
  return next;
}
/** @param {InterviewDocument | null | undefined} document @param {{ended?: boolean}} options */
export function pendingInterviewSpeakers(document, { ended = false } = {}) {
  const groups = /** @type {Map<string, DocumentTurn[]>} */ (new Map());
  for (const turn of document?.turns || []) {
    if (turn.identity || !turn.speakerLabel) continue;
    if (!groups.has(turn.speakerLabel)) groups.set(turn.speakerLabel, []);
    /** @type {DocumentTurn[]} */ (groups.get(turn.speakerLabel)).push(turn);
  }
  return [...groups].map(([speakerLabel, turns]) => {
    // A text result is not proof of clear, non-overlapping human speech.
    const qualified = turns.filter(turn => turn.quality?.clarity === 'clear' && turn.quality?.overlap === 'none'
      && turn.quality?.verified === true && Number.isFinite(turn.quality.effectiveVoiceMs) && /** @type {number} */ (turn.quality.effectiveVoiceMs) > 0);
    const eligible = qualified.length >= 3 && qualified.reduce((n, turn) => n + /** @type {number} */ (turn.quality.effectiveVoiceMs), 0) >= 10000;
    return { speakerLabel, turns, eligible, prompt: ended || (eligible && !/** @type {InterviewDocument} */ (document).deferredSpeakerKeys.includes(speakerLabel)) };
  });
}
/** @param {InterviewDocument} document @param {import('../backend/types/interview-document.ts').SaveDocumentEvidence} input */
export function saveInterviewEvidence(document, { turnId, start, end, subjectIds, indicatorIds, sourceType, audio = null, students, durationMs, actor, at = Date.now() }) {
  const next = structuredClone(document), turn = next.turns.find(item => item.id === turnId);
  need(turn, '发言不存在。');
  need(sourceType !== 'interviewer_question' || (!subjectIds.length && !indicatorIds.length), '采访问题保留为上下文，不计作学生表现证据。');
  const units = validateUnits([{ id: 'unit-' + turn.id, subjectIds, indicatorIds, sourceType,
    source_refs: [makeSourceRef(turn.source, start, end)], audio, status: 'human_modified' }],
  { source: turn.source, students, indicatorIds: guidanceCatalog.indicators.map(item => item.id), origin: 'human', durationMs,
    allowedSourceTypes: INTERVIEW_SOURCE_TYPES });
  if (turn.evidence) turn.history.push({ type: 'evidence', at, actor, before: turn.evidence });
  turn.evidence = { revision: (turn.evidence?.revision || 0) + 1, source: structuredClone(turn.source), sourceVersion: turn.version,
    identityVersion: turn.identityVersion, identity: structuredClone(turn.identity), stale: false, units, at, actor };
  return next;
}
/** @param {import('../backend/types/interview-document.ts').AudioSlice[]} segments @param {import('../backend/types/online-evidence.ts').PlaybackRange | null | undefined} range @param {number} [paddingMs] */
export function interviewAudioSlices(segments, range, paddingMs = 3000) {
  if (!range || range.method !== 'manual' || !Number.isFinite(range.startMs) || !Number.isFinite(range.endMs)
    || range.startMs < 0 || range.endMs <= range.startMs) return [];
  const start = Math.max(0, range.startMs - paddingMs), end = range.endMs + paddingMs;
  return segments.filter(segment => segment.endMs > start && segment.startMs < end).map(segment => ({
    segmentId: segment.id, startMs: Math.max(0, start - segment.startMs), endMs: Math.min(segment.endMs, end) - segment.startMs,
  }));
}

/** Project a shared result for display only. Local originals and human edits
 * are never replaced by a model response or a delayed network receipt.
 * @param {DocumentTurn | null | undefined} local @param {import('../backend/types/interview-document.ts').SharedDerivedTurn | null | undefined} shared */
export function interviewDerivedTurn(local, shared) {
  if (!local || !shared || local.id !== shared.id) return null;
  /** @param {import('../contracts/collection-contracts.ts').InterviewIdentity} identity */
  const identityKey = identity => identity == null ? '' : `${identity.kind}:${/** @type {{id?: string}} */ (identity).id || ''}`;
  if (local.source?.version !== shared.source?.version || local.source?.sha256 !== shared.source?.sha256
    || local.source?.text !== shared.source?.text || identityKey(local.identity) !== identityKey(shared.identity)) return null;
  const batch = shared.evidence?.current;
  const current = batch && !batch.stale && batch.source?.version === local.source.version
    && batch.source?.sha256 === local.source.sha256 && batch.identityVersion === shared.identityVersion;
  return { status: batch?.origin === 'human' ? current ? 'human' : 'human_stale' : shared.classificationStatus || 'unavailable', history: structuredClone(shared.evidence?.history || []),
    evidence: current ? { ...structuredClone(batch), sourceVersion: /** @type {NonNullable<NonNullable<typeof batch>['source']>} */ (/** @type {NonNullable<typeof batch>} */ (batch).source).version, identity: structuredClone(Object.hasOwn(/** @type {NonNullable<typeof batch>} */ (batch), 'identity') ? /** @type {NonNullable<typeof batch>} */ (batch).identity : shared.identity) } : null };
}
