import { interviewError, requireInterview, interviewIdentifier, interviewHash, validateInterviewSession, validateInterviewChunk } from '../fusion/interview-session.mjs';
import { registerLegacyRepositoryWriter } from '../data/legacy-write-fence.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identity = session => [session.id, session.classId, session.observerId, session.createdAt, session.schema];
export async function openInterviewStore({ scope, factory = globalThis.indexedDB, name = 'kdl-interviews-v1' } = {}) {
  requireInterview(interviewIdentifier(scope) && factory?.open, 'INTERVIEW_STORAGE_UNAVAILABLE');
  const writer = await registerLegacyRepositoryWriter(name, factory);
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(name, 1); let rejected = false;
    req.onupgradeneeded = () => {
      const sessions = req.result.createObjectStore('sessions', { keyPath: ['scope', 'id'] });
      sessions.createIndex('scope', 'scope');
      const chunks = req.result.createObjectStore('chunks', { keyPath: ['scope', 'interviewId', 'sequence'] });
      chunks.createIndex('session', ['scope', 'interviewId']);
      chunks.createIndex('identity', ['scope', 'interviewId', 'id'], { unique: true });
    };
    req.onblocked = () => { rejected = true; reject(interviewError('INTERVIEW_STORAGE_BLOCKED')); };
    req.onerror = () => reject(interviewError('INTERVIEW_STORAGE_UNAVAILABLE'));
    req.onsuccess = () => { if (rejected) { req.result.close(); return; } req.result.onversionchange = () => writer.close(req.result); resolve(req.result); };
  }).catch(error => { writer.close(); throw error; });
  function transaction(stores, mode, action) {
    return new Promise((resolve, reject) => {
      let tx, result, failure;
      try { tx = writer.transaction(db, stores, mode); } catch { reject(interviewError('INTERVIEW_STORAGE_CLOSED')); return; }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => {};
      tx.onabort = () => reject(failure || interviewError('INTERVIEW_STORAGE_FAILED'));
      const abort = error => { failure = error?.code ? error : interviewError('INTERVIEW_STORAGE_FAILED'); try { tx.abort(); } catch {} };
      const done = value => { result = value; };
      const read = (request, callback) => {
        request.onsuccess = () => { try { callback(request.result); } catch (error) { abort(error); } };
        request.onerror = () => { failure = interviewError('INTERVIEW_STORAGE_FAILED'); };
      };
      try { action(tx, read, done); } catch (error) { abort(error); }
    });
  }
  const clean = row => { if (!row) return null; const { scope: ignored, ...session } = row; return session; };
  const get = id => transaction(['sessions'], 'readonly', (tx, read, done) => read(tx.objectStore('sessions').get([scope, id]), row => done(clean(row))));
  async function updateSession(id, transform) {
    requireInterview(interviewIdentifier(id) && typeof transform === 'function');
    return transaction(['sessions'], 'readwrite', (tx, read, done) => {
      const table = tx.objectStore('sessions');
      read(table.get([scope, id]), row => {
        requireInterview(row, 'INTERVIEW_NOT_FOUND');
        const before = clean(row), next = transform(structuredClone(before));
        requireInterview(next && typeof next.then !== 'function', 'INTERVIEW_ASYNC_TRANSFORM');
        requireInterview(same(identity(before), identity(next)), 'INTERVIEW_IMMUTABLE_SOURCE');
        validateInterviewSession(next);
        const saved = { ...next, revision: before.revision + 1, updatedAt: new Date().toISOString() };
        table.put({ ...saved, scope }); done(saved);
      });
    });
  }
  async function getChunks(id, { segmentId } = {}) {
    requireInterview(interviewIdentifier(id));
    const chunks = await transaction(['chunks'], 'readonly', (tx, read, done) => read(tx.objectStore('chunks').index('session').getAll([scope, id]), rows => done(rows.map(({ scope: ignored, ...row }) => row))));
    const ordered = chunks.filter(chunk => !segmentId || chunk.segmentId === segmentId).sort((a, b) => a.sequence - b.sequence);
    for (const chunk of ordered) {
      validateInterviewChunk(chunk);
      requireInterview(await interviewHash(chunk.blob) === chunk.sha256, 'INTERVIEW_AUDIO_CORRUPT');
    }
    return ordered;
  }
  return { scope, get, updateSession, getChunks,
    list: () => transaction(['sessions'], 'readonly', (tx, read, done) => read(tx.objectStore('sessions').index('scope').getAll(scope), rows => done(rows.map(clean).sort((a, b) => b.createdAt.localeCompare(a.createdAt))))),
    async saveSession(session, { expectedRevision = session?.revision ?? 0 } = {}) {
      validateInterviewSession(session);
      return transaction(['sessions'], 'readwrite', (tx, read, done) => {
        const table = tx.objectStore('sessions');
        read(table.get([scope, session.id]), row => {
          requireInterview((row?.revision ?? 0) === expectedRevision, 'INTERVIEW_REVISION_CONFLICT');
          if (row) requireInterview(same(identity(row), identity(session)), 'INTERVIEW_IMMUTABLE_SOURCE');
          else requireInterview(expectedRevision === 0 && session.chunkCount === 0 && session.byteLength === 0, 'INTERVIEW_INVALID');
          const saved = { ...structuredClone(session), revision: expectedRevision + 1, updatedAt: new Date().toISOString() };
          table.put({ ...saved, scope }); done(saved);
        });
      });
    },
    async appendChunk(id, chunk) {
      validateInterviewChunk(chunk);
      requireInterview(chunk.interviewId === id && await interviewHash(chunk.blob) === chunk.sha256, 'INTERVIEW_CHUNK_INVALID');
      const receipt = await transaction(['sessions', 'chunks'], 'readwrite', (tx, read, done) => {
        const sessions = tx.objectStore('sessions'), chunks = tx.objectStore('chunks');
        read(sessions.get([scope, id]), row => {
          requireInterview(row, 'INTERVIEW_NOT_FOUND');
          read(chunks.get([scope, id, chunk.sequence]), existing => {
            if (existing) {
              const fields = ['id', 'interviewId', 'segmentId', 'sequence', 'segmentSequence', 'startMs', 'endMs', 'capturedAt', 'mimeType', 'byteLength', 'sha256'];
              requireInterview(fields.every(key => existing[key] === chunk[key]), 'INTERVIEW_CHUNK_CONFLICT');
              done({ session: clean(row), duplicate: true }); return;
            }
            const segment = row.segments.find(value => value.id === chunk.segmentId);
            requireInterview(segment && segment.state !== 'complete', 'INTERVIEW_SEGMENT_CLOSED');
            requireInterview(chunk.sequence === row.chunkCount + 1 && chunk.segmentSequence === segment.chunkCount + 1
              && chunk.startMs === segment.endMs && chunk.endMs >= chunk.startMs, 'INTERVIEW_CHUNK_SEQUENCE');
            const next = { ...row, revision: row.revision + 1, updatedAt: new Date().toISOString(), chunkCount: row.chunkCount + 1,
              byteLength: row.byteLength + chunk.byteLength, durationMs: Math.max(row.durationMs, chunk.endMs),
              segments: row.segments.map(value => value.id === segment.id ? { ...value, endMs: chunk.endMs, chunkCount: value.chunkCount + 1, mimeType: chunk.mimeType } : value) };
            chunks.add({ ...chunk, scope }); sessions.put(next); done({ session: clean(next), duplicate: false });
          });
        });
      });
      // Read through a new transaction and validate the stored audio before receipt.
      const saved = await transaction(['chunks'], 'readonly', (tx, read, done) => read(tx.objectStore('chunks').get([scope, id, chunk.sequence]), row => done(row)));
      requireInterview(saved && saved.sha256 === chunk.sha256 && await interviewHash(saved.blob) === chunk.sha256, 'INTERVIEW_AUDIO_READBACK_FAILED');
      const { scope: ignored, ...durable } = saved;
      return { ...receipt, session: await get(id), chunk: durable, durable: true };
    },
    close() { writer.close(db); },
  };
}
