import { DataError, identifier, requireState as need, same } from '../data/value.mjs';
import { FUSION_EVENT_KEYS, FUSION_PROTOCOL } from './source-event.mjs';

// Only an explicitly injected, same-origin authenticated transport can send
// events. No credentials, provider selection or background fetch live here.
export function createFusionApi({ fetcher = globalThis.fetch, csrfToken } = {}) {
  need(typeof fetcher === 'function' && typeof csrfToken === 'function', 'FUSION_API_AUTH_REQUIRED');
  async function request(path, { method = 'GET', body, write = false } = {}) {
    const headers = { 'x-kdl-request': '1' };
    if (write) {
      const csrf = csrfToken();
      need(typeof csrf === 'string' && csrf.length > 0, 'FUSION_API_AUTH_REQUIRED');
      headers['content-type'] = 'application/json';
      headers['x-csrf-token'] = csrf;
    }
    let response;
    try {
      response = await fetcher(path, { method, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new DataError('FUSION_NETWORK_UNAVAILABLE'); }
    if (!response?.ok) throw new DataError(response?.status === 401 || response?.status === 403
      ? 'FUSION_AUTH_REQUIRED' : response?.status === 409 ? 'FUSION_CONFLICT'
        : response?.status === 410 ? 'FUSION_EXPIRED' : 'FUSION_SERVER_UNAVAILABLE');
    try { return await response.json(); }
    catch { throw new DataError('FUSION_RESPONSE_INVALID'); }
  }
  return {
    async config() {
      const result = await request('/api/fusion/config');
      need(result?.protocol === FUSION_PROTOCOL && /^[a-f0-9]{64}$/.test(result.ruleHash)
        && result.dataClass === 'fictional' && Array.isArray(result.supportedIndicators),
        'FUSION_RESPONSE_INVALID');
      return result;
    },
    async session() {
      const result = await request('/api/fusion/session');
      need(typeof result?.csrfToken === 'string' && /^[a-f0-9]{64}$/.test(result.csrfToken)
        && typeof result?.memberId === 'string',
        'FUSION_RESPONSE_INVALID');
      identifier(result.memberId);
      return result;
    },
    async createClass({ localSessionId, context, ruleHash }) {
      identifier(localSessionId);
      need(context && Object.keys(context).sort().join(',') === 'boundary_status,subject_ids'
        && Array.isArray(context.subject_ids) && context.subject_ids.length >= 1 && context.subject_ids.length <= 50
        && context.subject_ids.every(subject => { try { identifier(subject); return true; } catch { return false; } })
        && new Set(context.subject_ids).size === context.subject_ids.length
        && ['clear', 'unclear'].includes(context.boundary_status), 'FUSION_CONTEXT_INVALID');
      need(typeof ruleHash === 'string' && /^[a-f0-9]{64}$/.test(ruleHash), 'FUSION_RULE_HASH_INVALID');
      const result = await request('/api/fusion/classes', { method: 'POST', write: true,
        body: { protocol: FUSION_PROTOCOL, localSessionId, context, ruleHash } });
      need(result?.enabled === true && result?.dataClass === 'fictional'
        && result?.localSessionId === localSessionId && result?.ruleHash === ruleHash
        && typeof result?.classId === 'string' && typeof result?.contextVersion === 'string',
        'FUSION_RESPONSE_INVALID');
      identifier(result.classId);
      return result;
    },
    async postRecordEvents({ classId, events, preparations }) {
      identifier(classId);
      need(Array.isArray(events) && events.length >= 1 && events.length <= 100
        && events.every(event => event?.protocol === FUSION_PROTOCOL && event.class_id === classId
          && event.data_class === 'fictional' && same(Object.keys(event).sort(), [...FUSION_EVENT_KEYS].sort())),
        'FUSION_EVENT_BATCH_INVALID');
      return request(`/api/fusion/classes/${classId}/record-events`, { method: 'POST', write: true,
        body: { protocol: FUSION_PROTOCOL, events, ...(preparations ? { preparations } : {}) } });
    },
    async grantObserver({ classId, memberId }) {
      identifier(classId); identifier(memberId);
      const result = await request(`/api/fusion/classes/${classId}/observers`, { method: 'POST', write: true,
        body: { protocol: FUSION_PROTOCOL, memberId } });
      need(result?.protocol === FUSION_PROTOCOL && result.classId === classId
        && result.memberId === memberId && result.role === 'observer', 'FUSION_RESPONSE_INVALID');
      return result;
    },
    async joinClass({ classId, localSessionId, subjectId }) {
      identifier(classId); identifier(localSessionId); identifier(subjectId);
      const result = await request(`/api/fusion/classes/${classId}/join`, { method: 'POST', write: true,
        body: { protocol: FUSION_PROTOCOL, localSessionId, subjectId } });
      need(result?.protocol === FUSION_PROTOCOL && result?.enabled === true
        && result?.dataClass === 'fictional' && result?.classId === classId
        && result?.localSessionId === localSessionId && result?.role === 'observer'
        && typeof result?.contextVersion === 'string' && /^[a-f0-9]{64}$/.test(result?.ruleHash),
        'FUSION_RESPONSE_INVALID');
      return { enabled: true, dataClass: result.dataClass, classId,
        localSessionId, contextVersion: result.contextVersion, ruleHash: result.ruleHash };
    },
    async classDetails({ classId }) {
      identifier(classId);
      const result = await request(`/api/fusion/classes/${classId}`);
      need(result?.protocol === FUSION_PROTOCOL && result.classId === classId
        && ['teacher', 'observer'].includes(result.role)
        && (result.localSessionId === null || typeof result.localSessionId === 'string')
        && typeof result.contextVersion === 'string' && /^[a-f0-9]{64}$/.test(result.ruleHash)
        && result.dataClass === 'fictional' && typeof result.closed === 'boolean'
        && Number.isSafeInteger(result.observerCount) && result.observerCount >= 0,
        'FUSION_RESPONSE_INVALID');
      return result;
    },
    async currentSources({ classId }) {
      identifier(classId);
      const result = await request(`/api/fusion/classes/${classId}/sources`);
      need(result?.protocol === FUSION_PROTOCOL && result.classId === classId
        && Array.isArray(result.sources) && result.sources.every(item => {
          try { identifier(item.recordId); identifier(item.eventId); identifier(item.localSessionId); }
          catch { return false; }
          return Number.isSafeInteger(item.sourceRevision) && item.sourceRevision >= 1
            && typeof item.historyComplete === 'boolean';
        }), 'FUSION_RESPONSE_INVALID');
      return result;
    },
    async changes({ classId, after = 0, limit = 100 }) {
      identifier(classId);
      need(Number.isSafeInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100,
        'FUSION_CHANGE_CURSOR_INVALID');
      const result = await request(`/api/fusion/classes/${classId}/changes?after=${after}&limit=${limit}`);
      need(result?.protocol === FUSION_PROTOCOL && Array.isArray(result?.changes)
        && Number.isSafeInteger(result?.next_cursor) && typeof result?.has_more === 'boolean',
        'FUSION_RESPONSE_INVALID');
      return result;
    },
    async record({ classId, recordId }) {
      identifier(classId); identifier(recordId);
      const result = await request(`/api/fusion/classes/${classId}/records/${recordId}`);
      need(result?.protocol === FUSION_PROTOCOL && result.class_id === classId
        && result.record_id === recordId && Array.isArray(result.judgments)
        && typeof result.event_id === 'string' && Number.isSafeInteger(result.source_revision),
        'FUSION_RESPONSE_INVALID');
      return result;
    },
    async split({ classId, recordId, ...body }) {
      identifier(classId); identifier(recordId);
      return request(`/api/fusion/classes/${classId}/records/${recordId}/split`, {
        method:'PUT',write:true,body:{protocol:FUSION_PROTOCOL,...body} });
    },
    async review({ classId, judgmentId, expectedEventId, expectedReviewVersion, decision, teacherDirection, teacherSubjectId }) {
      identifier(classId); identifier(judgmentId); identifier(expectedEventId);
      need(Number.isSafeInteger(expectedReviewVersion) && expectedReviewVersion >= 0
        && ['accept', 'reject', 'defer'].includes(decision)
        && ['support', 'reverse', 'neutral', 'not_evaluable'].includes(teacherDirection), 'FUSION_REVIEW_INVALID');
      const result = await request(`/api/fusion/classes/${classId}/judgments/${judgmentId}/review`,
        { method: 'PUT', write: true,
          body: { protocol: FUSION_PROTOCOL, expectedEventId, expectedReviewVersion, decision,
            teacherDirection, ...(teacherSubjectId ? {teacherSubjectId} : {}) } });
      need(result?.protocol === FUSION_PROTOCOL && result.judgment_id === judgmentId
        && result.review?.source_event_id === expectedEventId
        && result.review_version === expectedReviewVersion + 1, 'FUSION_RESPONSE_INVALID');
      return result;
    },
    async close({ classId, expectedSources }) {
      identifier(classId);
      need(Array.isArray(expectedSources) && expectedSources.length <= 10000
        && expectedSources.every(item => {
          try { identifier(item?.recordId); identifier(item?.eventId); }
          catch { return false; }
          return Number.isSafeInteger(item.sourceRevision) && item.sourceRevision >= 1;
        }), 'FUSION_CLOSE_INVALID');
      const result = await request(`/api/fusion/classes/${classId}/close`, { method: 'POST', write: true,
        body: { protocol: FUSION_PROTOCOL, expectedSources } });
      need(result?.protocol === FUSION_PROTOCOL && result.classId === classId && result.closed === true
        && result.recordCount === expectedSources.length && Number.isSafeInteger(result.analysisPending),
        'FUSION_RESPONSE_INVALID');
      return result;
    },
  };
}
