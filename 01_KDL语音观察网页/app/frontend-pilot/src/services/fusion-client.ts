import { DataError, identifier, requireState as need, same } from '../../../data/value.mjs';
import { FUSION_EVENT_KEYS, FUSION_PROTOCOL } from '../../../fusion/source-event.mjs';
import { createHttpTransport, HttpTransportError } from './http-transport.ts';
import type { HttpTransport } from './http-transport.ts';
import type { FusionSourceEvent } from './sync-types.ts';
import type { DerivedBinding } from './storage-repository-types.ts';
import type { FusionControllerApi, FusionRecordResult, FusionJudgment } from './controller-types.ts';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const integer = (value: unknown, minimum = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
const optionalString = (value: unknown): value is string | undefined => value === undefined || typeof value === 'string';
const nullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';
function sourceEvent(value: unknown): asserts value is FusionSourceEvent {
  need(object(value), 'FUSION_RESPONSE_INVALID');
  for (const field of ['protocol','event_id','class_id','local_session_id','record_id','captured_at','source_kind','effective_text','text_sha256','original_text_sha256','context_version','rule_hash','data_class']) need(typeof value[field] === 'string', 'FUSION_RESPONSE_INVALID');
  need(value.protocol === FUSION_PROTOCOL && strings(value.revision_ids) && integer(value.source_revision, 1) && integer(value.capture_order, 1)
    && typeof value.revoked === 'boolean', 'FUSION_RESPONSE_INVALID');
}
function judgment(value: unknown): FusionJudgment {
  need(object(value) && typeof value.judgment_id === 'string' && typeof value.indicator_id === 'string'
    && (value.subject_id === undefined || nullableString(value.subject_id)) && integer(value.review_version), 'FUSION_RESPONSE_INVALID');
  if (value.review !== undefined && value.review !== null) need(object(value.review)
    && (value.review.teacher_subject_id === undefined || nullableString(value.review.teacher_subject_id))
    && optionalString(value.review.teacher_direction) && optionalString(value.review.decision), 'FUSION_RESPONSE_INVALID');
  const review = value.review;
  return { ...value, judgment_id: value.judgment_id, indicator_id: value.indicator_id, subject_id: value.subject_id ?? null,
    review_version: value.review_version, ...(review === undefined || review === null ? {} : { review: { ...review,
      ...(nullableString(review.teacher_subject_id) ? { teacher_subject_id: review.teacher_subject_id } : {}),
      ...(typeof review.teacher_direction === 'string' ? { teacher_direction: review.teacher_direction } : {}), ...(typeof review.decision === 'string' ? { decision: review.decision } : {}) } }) };
}
function recordResult(value: unknown, depth = 0): asserts value is FusionRecordResult {
  need(depth <= 12 && object(value) && typeof value.record_id === 'string' && typeof value.event_id === 'string'
    && integer(value.source_revision, 1) && Array.isArray(value.judgments) && typeof value.history_complete === 'boolean'
    && typeof value.analysis_state === 'string' && (value.supported_indicators === undefined || strings(value.supported_indicators)), 'FUSION_RESPONSE_INVALID');
  value.judgments = value.judgments.map(judgment);
  // The existing Python API uses null when no split/parent exists.
  if (value.derived_from === null) delete value.derived_from;
  if (value.split === null) delete value.split;
  if (value.source !== undefined) sourceEvent(value.source);
  if (value.children !== undefined) { need(Array.isArray(value.children), 'FUSION_RESPONSE_INVALID'); for (const child of value.children) recordResult(child, depth + 1); }
  if (value.derived_from !== undefined) need(object(value.derived_from) && typeof value.derived_from.parent_id === 'string'
    && integer(value.derived_from.ordinal, 1) && nullableString(value.derived_from.subject_id), 'FUSION_RESPONSE_INVALID');
  if (value.split !== undefined) need(object(value.split) && integer(value.split.version) && (value.split.stale === undefined || typeof value.split.stale === 'boolean')
    && (value.split.subjectId === undefined || nullableString(value.split.subjectId)), 'FUSION_RESPONSE_INVALID');
}
export function parseFusionRecordResult(value: unknown): FusionRecordResult { recordResult(value); return value; }
function features(value: unknown): { recordSplit?: boolean; autoPreparation?: boolean; [key: string]: unknown } {
  need(object(value) && (value.recordSplit === undefined || typeof value.recordSplit === 'boolean')
    && (value.autoPreparation === undefined || typeof value.autoPreparation === 'boolean'), 'FUSION_RESPONSE_INVALID');
  return { ...value, ...(typeof value.recordSplit === 'boolean' ? { recordSplit: value.recordSplit } : {}), ...(typeof value.autoPreparation === 'boolean' ? { autoPreparation: value.autoPreparation } : {}) };
}
export interface FusionApiOptions { fetcher?: typeof fetch; csrfToken(): string; transport?: HttpTransport; isCurrent?(): boolean }
interface ClassRef { classId: string }
interface SourceRef { recordId: string; eventId: string; sourceRevision: number }
/** Same public fusion API and original domain checks; HTTP has one TS owner. */
export function createFusionApi({ fetcher = globalThis.fetch, csrfToken, transport = createHttpTransport({ fetcher }), isCurrent = () => true }: FusionApiOptions) {
  need(typeof csrfToken === 'function', 'FUSION_API_AUTH_REQUIRED');
  async function request(path: string, { method = 'GET', body, write = false }: { method?: string; body?: unknown; write?: boolean } = {}): Promise<Record<string, unknown>> {
    let response;
    try { response = await transport.request({ path, method, json: body, isCurrent,
      ...(write ? { csrfToken: () => { const csrf = csrfToken(); need(typeof csrf === 'string' && csrf.length > 0, 'FUSION_API_AUTH_REQUIRED'); return csrf; } } : {}) }); }
    catch (cause) {
      if (!(cause instanceof HttpTransportError)) throw cause;
      if (cause.name === 'AbortError') throw cause;
      const code = cause.status === 401 || cause.status === 403 ? 'FUSION_AUTH_REQUIRED' : cause.status === 409 ? 'FUSION_CONFLICT'
        : cause.status === 410 ? 'FUSION_EXPIRED' : cause.kind === 'response' ? 'FUSION_RESPONSE_INVALID' : 'FUSION_NETWORK_UNAVAILABLE';
      throw Object.assign(new DataError(code), { status: cause.status, uncertain: cause.uncertain, outcome: cause.outcome, dispatched: cause.dispatched });
    }
    if (!response.ok) {
      const error = object(response.value) && object(response.value.error) ? response.value.error : {};
      throw Object.assign(new DataError(response.status === 401 || response.status === 403 ? 'FUSION_AUTH_REQUIRED' : response.status === 409 ? 'FUSION_CONFLICT'
        : response.status === 410 ? 'FUSION_EXPIRED' : 'FUSION_SERVER_UNAVAILABLE'), { status: response.status,
        uncertain: response.status >= 500 || ['unknown','outcome_unknown','result_unknown'].includes(String(error.outcome)), outcome: typeof error.outcome === 'string' ? error.outcome : '' });
    }
    need(object(response.value), 'FUSION_RESPONSE_INVALID'); return response.value;
  }
  return {
    async config(): Promise<Awaited<ReturnType<FusionControllerApi['config']>> & Record<string, unknown>> {
      const result = await request('/api/fusion/config');
      need(result.protocol === FUSION_PROTOCOL && typeof result.ruleHash === 'string' && /^[a-f0-9]{64}$/.test(result.ruleHash)
        && result.dataClass === 'fictional' && strings(result.supportedIndicators)
        && (result.supportedRuleHashes === undefined || strings(result.supportedRuleHashes)) && optionalString(result.modelRoute), 'FUSION_RESPONSE_INVALID');
      return { ...result, ruleHash: result.ruleHash, supportedIndicators: result.supportedIndicators,
        ...(result.supportedRuleHashes === undefined ? {} : { supportedRuleHashes: result.supportedRuleHashes }),
        ...(typeof result.modelRoute === 'string' ? { modelRoute: result.modelRoute } : {}), ...(result.features === undefined ? {} : { features: features(result.features) }) };
    },
    async session() {
      const result = await request('/api/fusion/session');
      need(typeof result.csrfToken === 'string' && /^[a-f0-9]{64}$/.test(result.csrfToken) && typeof result.memberId === 'string', 'FUSION_RESPONSE_INVALID');
      identifier(result.memberId); return { ...result, memberId: result.memberId, csrfToken: result.csrfToken };
    },
    async createClass({ localSessionId, context, ruleHash }: { localSessionId: string; context: { subject_ids: string[]; boundary_status: string }; ruleHash: string }): Promise<DerivedBinding> {
      identifier(localSessionId);
      need(context && Object.keys(context).sort().join(',') === 'boundary_status,subject_ids' && Array.isArray(context.subject_ids)
        && context.subject_ids.length >= 1 && context.subject_ids.length <= 50
        && context.subject_ids.every(subject => { try { identifier(subject); return true; } catch { return false; } })
        && new Set(context.subject_ids).size === context.subject_ids.length && ['clear', 'unclear'].includes(context.boundary_status), 'FUSION_CONTEXT_INVALID');
      need(typeof ruleHash === 'string' && /^[a-f0-9]{64}$/.test(ruleHash), 'FUSION_RULE_HASH_INVALID');
      const result = await request('/api/fusion/classes', { method: 'POST', write: true, body: { protocol: FUSION_PROTOCOL, localSessionId, context, ruleHash } });
      need(result.enabled === true && result.dataClass === 'fictional' && result.localSessionId === localSessionId && result.ruleHash === ruleHash
        && typeof result.classId === 'string' && typeof result.contextVersion === 'string', 'FUSION_RESPONSE_INVALID');
      identifier(result.classId);
      return { ...result, enabled: true, dataClass: 'fictional', localSessionId, ruleHash, classId: result.classId, contextVersion: result.contextVersion };
    },
    async postRecordEvents({ classId, events, preparations }: ClassRef & { events: FusionSourceEvent[]; preparations?: unknown }) {
      identifier(classId);
      need(Array.isArray(events) && events.length >= 1 && events.length <= 100 && events.every(event => event?.protocol === FUSION_PROTOCOL
        && event.class_id === classId && event.data_class === 'fictional' && same(Object.keys(event).sort(), [...FUSION_EVENT_KEYS].sort())), 'FUSION_EVENT_BATCH_INVALID');
      return request(`/api/fusion/classes/${classId}/record-events`, { method: 'POST', write: true,
        body: { protocol: FUSION_PROTOCOL, events, ...(preparations ? { preparations } : {}) } });
    },
    async grantObserver({ classId, memberId }: ClassRef & { memberId: string }) {
      identifier(classId); identifier(memberId);
      const result = await request(`/api/fusion/classes/${classId}/observers`, { method: 'POST', write: true, body: { protocol: FUSION_PROTOCOL, memberId } });
      need(result.protocol === FUSION_PROTOCOL && result.classId === classId && result.memberId === memberId && result.role === 'observer', 'FUSION_RESPONSE_INVALID'); return result;
    },
    async joinClass({ classId, localSessionId, subjectId }: ClassRef & { localSessionId: string; subjectId: string }) {
      identifier(classId); identifier(localSessionId); identifier(subjectId);
      const result = await request(`/api/fusion/classes/${classId}/join`, { method: 'POST', write: true, body: { protocol: FUSION_PROTOCOL, localSessionId, subjectId } });
      need(result.protocol === FUSION_PROTOCOL && result.enabled === true && result.dataClass === 'fictional' && result.classId === classId
        && result.localSessionId === localSessionId && result.role === 'observer' && typeof result.contextVersion === 'string'
        && typeof result.ruleHash === 'string' && /^[a-f0-9]{64}$/.test(result.ruleHash), 'FUSION_RESPONSE_INVALID');
      return { enabled: true as const, dataClass: 'fictional' as const, classId, localSessionId, contextVersion: result.contextVersion, ruleHash: result.ruleHash };
    },
    async classDetails({ classId }: ClassRef): Promise<Awaited<ReturnType<FusionControllerApi['classDetails']>> & Record<string, unknown>> {
      identifier(classId); const result = await request(`/api/fusion/classes/${classId}`);
      need(result.protocol === FUSION_PROTOCOL && result.classId === classId && typeof result.role === 'string' && ['teacher', 'observer'].includes(result.role)
        && (result.localSessionId === null || typeof result.localSessionId === 'string') && typeof result.contextVersion === 'string'
        && typeof result.ruleHash === 'string' && /^[a-f0-9]{64}$/.test(result.ruleHash) && result.dataClass === 'fictional'
        && typeof result.closed === 'boolean' && Number.isSafeInteger(result.observerCount) && Number(result.observerCount) >= 0
        && (result.supportedIndicators === undefined || strings(result.supportedIndicators)) && (result.supported_indicators === undefined || strings(result.supported_indicators)), 'FUSION_RESPONSE_INVALID');
      return { ...result, localSessionId: result.localSessionId, role: result.role,
        ...(result.supportedIndicators === undefined ? {} : { supportedIndicators: result.supportedIndicators }), ...(result.supported_indicators === undefined ? {} : { supported_indicators: result.supported_indicators }) };
    },
    async currentSources({ classId }: ClassRef) {
      identifier(classId); const result = await request(`/api/fusion/classes/${classId}/sources`);
      need(result.protocol === FUSION_PROTOCOL && result.classId === classId && Array.isArray(result.sources) && result.sources.every((item: unknown) => {
        if (!object(item)) return false;
        try { identifier(item.recordId); identifier(item.eventId); identifier(item.localSessionId); } catch { return false; }
        return Number.isSafeInteger(item.sourceRevision) && Number(item.sourceRevision) >= 1 && typeof item.historyComplete === 'boolean';
      }), 'FUSION_RESPONSE_INVALID'); return result;
    },
    async changes({ classId, after = 0, limit = 100 }: ClassRef & { after?: number; limit?: number }): Promise<Awaited<ReturnType<FusionControllerApi['changes']>> & Record<string, unknown>> {
      identifier(classId); need(Number.isSafeInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100, 'FUSION_CHANGE_CURSOR_INVALID');
      const result = await request(`/api/fusion/classes/${classId}/changes?after=${after}&limit=${limit}`);
      need(result.protocol === FUSION_PROTOCOL && Array.isArray(result.changes) && integer(result.next_cursor) && typeof result.has_more === 'boolean', 'FUSION_RESPONSE_INVALID');
      const changes = result.changes.map((change: unknown) => { need(object(change) && typeof change.record_id === 'string', 'FUSION_RESPONSE_INVALID'); identifier(change.record_id); return { ...change, record_id: change.record_id }; });
      return { ...result, changes, next_cursor: result.next_cursor, has_more: result.has_more };
    },
    async record({ classId, recordId }: ClassRef & { recordId: string }): Promise<FusionRecordResult> {
      identifier(classId); identifier(recordId); const result = await request(`/api/fusion/classes/${classId}/records/${recordId}`);
      need(result.protocol === FUSION_PROTOCOL && result.class_id === classId && result.record_id === recordId && Array.isArray(result.judgments)
        && typeof result.event_id === 'string' && Number.isSafeInteger(result.source_revision), 'FUSION_RESPONSE_INVALID'); recordResult(result); return result;
    },
    async split({ classId, recordId, ...body }: ClassRef & { recordId: string; [key: string]: unknown }): Promise<FusionRecordResult> {
      identifier(classId); identifier(recordId); const result = await request(`/api/fusion/classes/${classId}/records/${recordId}/split`, { method: 'PUT', write: true, body: { protocol: FUSION_PROTOCOL, ...body } });
      need(result.protocol === FUSION_PROTOCOL && result.class_id === classId && result.record_id === recordId, 'FUSION_RESPONSE_INVALID'); recordResult(result); return result;
    },
    async review({ classId, judgmentId, expectedEventId, expectedReviewVersion, decision, teacherDirection, teacherSubjectId }:
      ClassRef & { judgmentId: string; expectedEventId: string; expectedReviewVersion: number; decision: string; teacherDirection: string; teacherSubjectId?: string | null }) {
      identifier(classId); identifier(judgmentId); identifier(expectedEventId);
      need(Number.isSafeInteger(expectedReviewVersion) && expectedReviewVersion >= 0 && ['accept', 'reject', 'defer'].includes(decision)
        && ['support', 'reverse', 'neutral', 'not_evaluable'].includes(teacherDirection), 'FUSION_REVIEW_INVALID');
      const result = await request(`/api/fusion/classes/${classId}/judgments/${judgmentId}/review`, { method: 'PUT', write: true,
        body: { protocol: FUSION_PROTOCOL, expectedEventId, expectedReviewVersion, decision, teacherDirection, ...(teacherSubjectId ? { teacherSubjectId } : {}) } });
      need(result.protocol === FUSION_PROTOCOL && result.judgment_id === judgmentId && object(result.review)
        && result.review.source_event_id === expectedEventId && result.review_version === expectedReviewVersion + 1, 'FUSION_RESPONSE_INVALID'); return result;
    },
    async close({ classId, expectedSources }: ClassRef & { expectedSources: SourceRef[] }) {
      identifier(classId); need(Array.isArray(expectedSources) && expectedSources.length <= 10000 && expectedSources.every(item => {
        try { identifier(item?.recordId); identifier(item?.eventId); } catch { return false; }
        return Number.isSafeInteger(item.sourceRevision) && item.sourceRevision >= 1;
      }), 'FUSION_CLOSE_INVALID');
      const result = await request(`/api/fusion/classes/${classId}/close`, { method: 'POST', write: true, body: { protocol: FUSION_PROTOCOL, expectedSources } });
      need(result.protocol === FUSION_PROTOCOL && result.classId === classId && result.closed === true && result.recordCount === expectedSources.length
        && Number.isSafeInteger(result.analysisPending), 'FUSION_RESPONSE_INVALID'); return result;
    },
  };
}
