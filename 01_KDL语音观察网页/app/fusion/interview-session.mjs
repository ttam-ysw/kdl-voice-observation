export const INTERVIEW_SCHEMA = 'kdl.interview.v1';
export const INTERVIEW_STATUSES = ['idle', 'starting', 'recording', 'paused', 'stopped', 'interrupted'];
export function interviewError(code) { return Object.assign(Error(code), { code }); }
export function requireInterview(value, code = 'INTERVIEW_INVALID') { if (!value) throw interviewError(code); }
export const interviewIdentifier = value => typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\u0000-\u001f]/.test(value);
export async function interviewHash(blob) {
  requireInterview(blob instanceof Blob && globalThis.crypto?.subtle, 'INTERVIEW_HASH_UNAVAILABLE');
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
export function createInterviewSession({ id = globalThis.crypto.randomUUID(), classId, observerId, createdAt, startedAt, document } = {}) {
  const at = createdAt ?? startedAt ?? new Date().toISOString();
  const session = { schema: INTERVIEW_SCHEMA, id, classId, observerId, createdAt: at, updatedAt: at,
    revision: 0, status: 'idle', transcriptionStatus: 'not_connected', durationMethod: 'capture_clock',
    durationMs: 0, byteLength: 0, chunkCount: 0, segments: [], interruptions: [],
    document: document ?? { turns: [], bindings: {}, deferredSpeakerKeys: [], outline: [], history: [] } };
  validateInterviewSession(session);
  return session;
}
export function validateInterviewSession(session) {
  requireInterview(session?.schema === INTERVIEW_SCHEMA && interviewIdentifier(session.id)
    && interviewIdentifier(session.classId) && interviewIdentifier(session.observerId)
    && Number.isFinite(Date.parse(session.createdAt)) && Number.isFinite(Date.parse(session.updatedAt))
    && Number.isSafeInteger(session.revision) && session.revision >= 0 && INTERVIEW_STATUSES.includes(session.status)
    && session.transcriptionStatus === 'not_connected' && session.durationMethod === 'capture_clock'
    && Number.isFinite(session.durationMs) && session.durationMs >= 0
    && Number.isSafeInteger(session.byteLength) && session.byteLength >= 0
    && Number.isSafeInteger(session.chunkCount) && session.chunkCount >= 0
    && Array.isArray(session.segments) && Array.isArray(session.interruptions)
    && session.document && typeof session.document === 'object' && !Array.isArray(session.document));
  const ids = new Set();
  for (const segment of session.segments) {
    requireInterview(interviewIdentifier(segment.id) && !ids.has(segment.id) && ['open', 'complete', 'truncated'].includes(segment.state)
      && Number.isFinite(segment.startMs) && segment.startMs >= 0 && Number.isFinite(segment.endMs) && segment.endMs >= segment.startMs
      && Number.isSafeInteger(segment.chunkCount) && segment.chunkCount >= 0 && Number.isFinite(Date.parse(segment.startedAt)));
    ids.add(segment.id);
  }
  return session;
}
export function validateInterviewChunk(chunk) {
  requireInterview(chunk && interviewIdentifier(chunk.id) && interviewIdentifier(chunk.interviewId) && interviewIdentifier(chunk.segmentId)
    && Number.isSafeInteger(chunk.sequence) && chunk.sequence > 0 && Number.isSafeInteger(chunk.segmentSequence) && chunk.segmentSequence > 0
    && Number.isFinite(chunk.startMs) && chunk.startMs >= 0 && Number.isFinite(chunk.endMs) && chunk.endMs >= chunk.startMs
    && Number.isFinite(Date.parse(chunk.capturedAt)) && typeof chunk.mimeType === 'string' && /^audio\//.test(chunk.mimeType)
    && chunk.blob instanceof Blob && chunk.blob.size > 0 && chunk.byteLength === chunk.blob.size
    && typeof chunk.sha256 === 'string' && /^[a-f0-9]{64}$/.test(chunk.sha256), 'INTERVIEW_CHUNK_INVALID');
  return chunk;
}
export async function interviewSegments(session, chunks) {
  validateInterviewSession(session);
  return session.segments.map(segment => {
    const ordered = chunks.filter(chunk => chunk.segmentId === segment.id).sort((a, b) => a.segmentSequence - b.segmentSequence);
    const contiguous = ordered.length === segment.chunkCount && ordered.every((chunk, index) => chunk.segmentSequence === index + 1);
    return { id: segment.id, blob: new Blob(ordered.map(chunk => chunk.blob), { type: ordered[0]?.mimeType || segment.mimeType || 'audio/webm' }),
      startMs: segment.startMs, endMs: segment.endMs, complete: segment.state === 'complete' && contiguous && ordered.length > 0,
      mimeType: ordered[0]?.mimeType || segment.mimeType || '', chunkCount: ordered.length,
      durationMethod: 'capture_clock', missingChunks: Math.max(0, segment.chunkCount - ordered.length) };
  });
}
