import { registerRepositoryWriter } from './origin-write-fence.ts';
import { interviewFailureDiagnostic, type InterviewFailureStage } from './interview-failure.ts';
import { interviewError, requireInterview, interviewIdentifier, interviewHash, validateInterviewSession, validateInterviewChunk } from '../../../fusion/interview-session.mjs';
import type { InterviewSession, InterviewChunk, InterviewStore, InterviewChunkReceipt } from './interview-types.ts';

export interface OpenInterviewRepositoryOptions { scope: string; factory?: IDBFactory; name?: string }
type SessionRow = InterviewSession & { scope: string };
type ChunkRow = InterviewChunk & { scope: string };
type Read = <T>(request: IDBRequest<T>, callback: (value: T) => void) => void;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const identity = (session: InterviewSession) => [session.id, session.classId, session.observerId, session.createdAt, session.schema];
const localSessionWriters = new Map<string, Promise<unknown>>();
const isErrorCode = (error: unknown): error is { code: string } => !!error && typeof error === 'object' && 'code' in error && typeof error.code === 'string';
const storageFailure = (error: unknown, stage: InterviewFailureStage) => {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
  const codes: Record<string, string> = { QuotaExceededError: 'INTERVIEW_STORAGE_QUOTA', NotReadableError: 'INTERVIEW_STORAGE_READ_FAILED',
    NotFoundError: 'INTERVIEW_STORAGE_READ_FAILED', DataCloneError: 'INTERVIEW_STORAGE_CLONE_FAILED', UnknownError: 'INTERVIEW_STORAGE_UNAVAILABLE', TransactionInactiveError: 'INTERVIEW_STORAGE_TRANSACTION_INACTIVE' };
  const failure = isErrorCode(error) ? error : interviewError(typeof name === 'string' && codes[name] || 'INTERVIEW_STORAGE_FAILED');
  return Object.assign(failure, { interviewDiagnostic: { ...interviewFailureDiagnostic(error, stage), code: failure.code } });
};
const clean = (row: SessionRow | undefined): InterviewSession | null => {
  if (!row) return null;
  const { scope: ignored, ...session } = row;
  return session;
};

// WebKit can invalidate file-backed Blobs when a record obtained in a write
// transaction is put back into that transaction. A separate read alone is not
// sufficient under concurrent writes: copy the bytes before opening the writer.
// Preserve the original Blob fields and all other structured-clone extensions.
async function materializeSession(session: InterviewSession): Promise<InterviewSession> {
  const copy = structuredClone(session), seen = new Map<object, unknown>();
  const speechAudio = new Set<Blob>();
  for (const piece of copy.iflytekSpeech?.pieces ?? []) { speechAudio.add(piece.audio); if (piece.sourceAudio) speechAudio.add(piece.sourceAudio); }
  for (const task of copy.liveTranscription?.tasks ?? []) if(task.audio)speechAudio.add(task.audio);
  async function visit(value: unknown): Promise<unknown> {
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    if (value instanceof Blob) {
      const fresh = value.arrayBuffer().then(bytes => typeof File !== 'undefined' && value instanceof File
        ? new File([bytes], value.name, { type: value.type, lastModified: value.lastModified })
        : new Blob([bytes], { type: value.type })).catch(error => {
          const failure = storageFailure(error, 'session_readback');
          if (speechAudio.has(value) && ['NotFoundError', 'NotReadableError'].includes(failure.interviewDiagnostic.nativeName ?? ''))
            Object.assign(failure, { interviewSpeechAudioUnavailable: true });
          throw failure;
        });
      seen.set(value, fresh); return fresh;
    }
    seen.set(value, value);
    if (value instanceof Map) {
      const entries = await Promise.all([...value].map(async ([key, item]) => Promise.all([visit(key), visit(item)])));
      value.clear(); for (const [key, item] of entries) value.set(key, item);
    } else if (value instanceof Set) {
      const entries = await Promise.all([...value].map(visit)); value.clear();
      for (const item of entries) value.add(item);
    } else if (!(value instanceof Date) && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
      const record = value as Record<string, unknown>;
      await Promise.all(Object.keys(record).map(async key => { record[key] = await visit(record[key]); }));
    }
    return value;
  }
  try { return await visit(copy) as InterviewSession; }
  catch (error) { throw storageFailure(error, 'session_readback'); }
}

/** Independent IndexedDB owner for the original interview format. Hashing stays
 * outside transactions; a receipt follows commit and fresh raw-audio readback. */
export async function openInterviewRepository({ scope, factory = globalThis.indexedDB, name = 'kdl-interviews-v1' }: OpenInterviewRepositoryOptions): Promise<InterviewStore> {
  requireInterview(interviewIdentifier(scope) && factory?.open, 'INTERVIEW_STORAGE_UNAVAILABLE');
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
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
    req.onsuccess = () => {
      if (rejected) { req.result.close(); return; }
      req.result.onversionchange = () => guard.close(req.result); resolve(req.result);
    };
  }).catch(error => { guard.close(); throw error; });
  function transaction<T>(stores: string[], mode: IDBTransactionMode, action: (tx: IDBTransaction, read: Read, done: (value: T) => void) => void): Promise<T> {
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction, result: T, failure: unknown;
      const stage: InterviewFailureStage = stores.includes('chunks') ? mode === 'readonly' ? 'audio_readback' : 'audio_write'
        : mode === 'readonly' ? 'session_readback' : 'session_write';
      try { tx = guard.transaction(db, stores, mode); }
      catch { reject(interviewError('INTERVIEW_STORAGE_CLOSED')); return; }
      tx.oncomplete = () => resolve(result);
      tx.onerror = event => {
        const request = event.target as IDBRequest<unknown>;
        const source = request.source;
        const writeStage = mode === 'readwrite' && source && 'name' in source && source.name === 'sessions' ? 'session_write' : stage;
        failure ||= storageFailure(request.error ?? tx.error, writeStage);
      };
      tx.onabort = () => reject(failure || storageFailure(tx.error, stage));
      const abort = (error: unknown) => { failure = storageFailure(error, stage); try { tx.abort(); } catch {} };
      const read: Read = (request, callback) => {
        request.onsuccess = () => { try { callback(request.result); } catch (error) { abort(error); } };
        request.onerror = () => { failure ||= storageFailure(request.error, stage); };
      };
      try { action(tx, read, value => { result = value; }); } catch (error) { abort(error); }
    });
  }
  function indexedRows<T>(tableName: string, indexName: string, key: IDBValidKey): Promise<T[]> {
    return transaction([tableName], 'readonly', (tx, read, done) => {
      const table = tx.objectStore(tableName);
      // Fetch Blob-bearing records through their primary keys. Some WebKit
      // versions lose file-backed Blob paths when returning records via indexes.
      read(table.index(indexName).getAllKeys(key), keys => {
        if (!keys.length) { done([]); return; }
        const rows: T[] = new Array(keys.length); let remaining = keys.length;
        keys.forEach((primary, index) => read(table.get(primary) as IDBRequest<T | undefined>, row => {
          requireInterview(row !== undefined, 'INTERVIEW_STORAGE_READ_FAILED'); rows[index] = row;
          if (--remaining === 0) done(rows);
        }));
      });
    });
  }
  const rawGet = (id: string) => transaction<InterviewSession | null>(['sessions'], 'readonly', (tx, read, done) => read(tx.objectStore('sessions').get([scope, id]) as IDBRequest<SessionRow | undefined>, row => done(clean(row))));
  async function withSessionAccess<T>(id: string, work: () => Promise<T>): Promise<T> {
    const key = 'kdl-interview-storage:' + JSON.stringify([name, scope, id]);
    const locks = globalThis.navigator?.locks as LockManager | undefined;
    if (typeof locks?.request === 'function') return locks.request(key, { mode: 'exclusive' }, work);
    // Unsupported browsers retain same-page compatibility. This fallback is not
    // a cross-tab lock; capture already checks its native Web Lock capability.
    const previous = localSessionWriters.get(key) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(work); localSessionWriters.set(key, pending);
    try { return await pending; }
    finally { if (localSessionWriters.get(key) === pending) localSessionWriters.delete(key); }
  }
  async function preparedGet(id: string): Promise<InterviewSession | null> {
    for (let attempt = 0; attempt < 16; attempt++) {
      const before = await rawGet(id); if (!before) return null;
      try { return await materializeSession(before); }
      catch (error) {
        // A legacy writer does not take the new lock. Only retry a missing file
        // when a fresh row proves that the source revision was superseded.
        const diagnostic = interviewFailureDiagnostic(error, 'session_readback');
        if (diagnostic.nativeName !== 'NotFoundError' || (await rawGet(id))?.revision === before.revision) throw error;
      }
    }
    throw storageFailure(interviewError('INTERVIEW_REVISION_CONFLICT'), 'session_readback');
  }
  // Readers must receive independent bytes too: later metadata writes can retire
  // an IDB-backed Blob while the speech owner is still hashing or sending it.
  const get = (id: string) => withSessionAccess(id, () => preparedGet(id));
  const retryRevision = interviewError('INTERVIEW_REPOSITORY_RETRY_REVISION');
  async function withFreshSession<T>(id: string, commit: (prepared: InterviewSession) => Promise<T>): Promise<T> {
    return withSessionAccess(id, async () => {
      for (let attempt = 0; attempt < 16; attempt++) {
        const prepared = await preparedGet(id); requireInterview(prepared, 'INTERVIEW_NOT_FOUND');
        try { return await commit(prepared); }
        catch (error) { if (error !== retryRevision) throw error; }
      }
      throw storageFailure(interviewError('INTERVIEW_REVISION_CONFLICT'), 'session_write');
    });
  }
  async function updateSession(id: string, transform: (current: InterviewSession) => InterviewSession): Promise<InterviewSession> {
    requireInterview(interviewIdentifier(id) && typeof transform === 'function');
    return withFreshSession(id, before => transaction(['sessions'], 'readwrite', (tx, read, done) => {
      const table = tx.objectStore('sessions');
      read(table.get([scope, id]) as IDBRequest<SessionRow | undefined>, row => {
        requireInterview(row, 'INTERVIEW_NOT_FOUND');
        if (row.revision !== before.revision) throw retryRevision;
        requireInterview(same(identity(row), identity(before)), 'INTERVIEW_IMMUTABLE_SOURCE');
        const next = transform(structuredClone(before));
        requireInterview(next && typeof next.then !== 'function', 'INTERVIEW_ASYNC_TRANSFORM');
        requireInterview(same(identity(before), identity(next)), 'INTERVIEW_IMMUTABLE_SOURCE');
        validateInterviewSession(next);
        const saved: InterviewSession = { ...next, revision: before.revision + 1, updatedAt: new Date().toISOString() };
        table.put({ ...saved, scope }); done(saved);
      });
    }));
  }
  async function getChunks(id: string, { segmentId, throughSequence, startMs, endMs, chunkIds }: { segmentId?: string; throughSequence?: number; startMs?: number; endMs?: number; chunkIds?: readonly string[] } = {}): Promise<InterviewChunk[]> {
    requireInterview(interviewIdentifier(id));
    requireInterview((throughSequence === undefined || Number.isSafeInteger(throughSequence) && throughSequence > 0)
      && (startMs === undefined || Number.isFinite(startMs) && startMs >= 0)
      && (endMs === undefined || Number.isFinite(endMs) && endMs >= 0)
      && (startMs === undefined || endMs === undefined || endMs > startMs)
      && (chunkIds === undefined || Array.isArray(chunkIds) && chunkIds.every(interviewIdentifier) && new Set(chunkIds).size === chunkIds.length), 'INTERVIEW_INVALID');
    if (chunkIds?.length === 0) return [];
    const requestedIds = chunkIds === undefined ? null : new Set(chunkIds);
    const selected = (chunk: InterviewChunk) => (!segmentId || chunk.segmentId === segmentId)
      && (throughSequence === undefined || chunk.sequence <= throughSequence)
      && (startMs === undefined || chunk.endMs > startMs) && (endMs === undefined || chunk.startMs < endMs)
      && (!requestedIds || requestedIds.has(chunk.id));
    const bounded = !!segmentId || throughSequence !== undefined || startMs !== undefined || endMs !== undefined || requestedIds !== null;
    const rows = bounded ? await transaction<ChunkRow[]>(['chunks'], 'readonly', (tx, read, done) => {
      const table = tx.objectStore('chunks'), index = table.index('session');
      let metadata: ChunkRow[] | undefined, keys: IDBValidKey[] | undefined;
      const select = () => {
        if (!metadata || !keys) return;
        requireInterview(metadata.length === keys.length, 'INTERVIEW_STORAGE_READ_FAILED');
        const candidates = metadata.flatMap((row, position) => {
          const primary = keys![position];
          if (primary === undefined) throw interviewError('INTERVIEW_STORAGE_READ_FAILED');
          requireInterview(row.scope === scope && row.interviewId === id && Number.isSafeInteger(row.sequence) && row.sequence > 0
            && same(primary, [scope, id, row.sequence]), 'INTERVIEW_STORAGE_READ_FAILED');
          return selected(row) ? [{ metadata: row, primary }] : [];
        });
        if (!candidates.length) { done([]); return; }
        const found: ChunkRow[] = new Array(candidates.length); let remaining = candidates.length;
        const fields: (keyof InterviewChunk)[] = ['id', 'interviewId', 'segmentId', 'sequence', 'segmentSequence', 'startMs', 'endMs', 'capturedAt', 'mimeType', 'byteLength', 'sha256'];
        candidates.forEach((candidate, position) => read(table.get(candidate.primary) as IDBRequest<ChunkRow | undefined>, row => {
          requireInterview(row && row.scope === scope && row.interviewId === id && selected(row)
            && same(candidate.primary, [scope, id, row.sequence])
            && fields.every(field => row[field] === candidate.metadata[field]), 'INTERVIEW_STORAGE_READ_FAILED');
          found[position] = row; if (--remaining === 0) done(found);
        }));
      };
      // Index records are only a selection hint. Their Blob paths can be invalid
      // in WebKit, so never read those bytes. Pair them with actual primary keys
      // in this snapshot, then fetch only selected audio through the object store.
      read(index.getAll([scope, id]) as IDBRequest<ChunkRow[]>, value => { metadata = value; select(); });
      read(index.getAllKeys([scope, id]), value => { keys = value; select(); });
    }) : await indexedRows<ChunkRow>('chunks', 'session', [scope, id]);
    const ordered = rows.map(row => {
      requireInterview(row.scope === scope && row.interviewId === id, 'INTERVIEW_STORAGE_READ_FAILED');
      const { scope: ignored, ...chunk } = row; return chunk;
    }).sort((a, b) => a.sequence - b.sequence);
    await Promise.all(ordered.map(async chunk => {
      validateInterviewChunk(chunk);
      requireInterview(await interviewHash(chunk.blob) === chunk.sha256, 'INTERVIEW_AUDIO_CORRUPT');
    }));
    return ordered;
  }
  return { scope, get, updateSession, getChunks,
    getMetadata: id => withSessionAccess(id, () => rawGet(id)),
    listMetadata: async () => (await indexedRows<SessionRow>('sessions', 'scope', scope)).map(row => clean(row)!).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    list: async () => {
      const rows = await indexedRows<SessionRow>('sessions', 'scope', scope);
      const sessions: InterviewSession[] = [];
      for (const row of rows) { const session = await get(row.id); if (session) sessions.push(session); }
      return sessions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async saveSession(session, { expectedRevision = session?.revision ?? 0 } = {}) {
      validateInterviewSession(session);
      return withSessionAccess(session.id, async () => {
        const prepared = await materializeSession(session);
        return transaction(['sessions'], 'readwrite', (tx, read, done) => {
        const table = tx.objectStore('sessions');
        read(table.get([scope, session.id]) as IDBRequest<SessionRow | undefined>, row => {
          requireInterview((row?.revision ?? 0) === expectedRevision, 'INTERVIEW_REVISION_CONFLICT');
          if (row) requireInterview(same(identity(row), identity(prepared)), 'INTERVIEW_IMMUTABLE_SOURCE');
          else requireInterview(expectedRevision === 0 && prepared.chunkCount === 0 && prepared.byteLength === 0, 'INTERVIEW_INVALID');
          const saved: InterviewSession = { ...prepared, revision: expectedRevision + 1, updatedAt: new Date().toISOString() };
          table.put({ ...saved, scope }); done(saved);
        });
        });
      });
    },
    async appendChunk(id, chunk) {
      validateInterviewChunk(chunk);
      requireInterview(chunk.interviewId === id && await interviewHash(chunk.blob) === chunk.sha256, 'INTERVIEW_CHUNK_INVALID');
      const receipt = await withFreshSession(id, prepared => transaction<Pick<InterviewChunkReceipt, 'session' | 'duplicate'>>(['sessions', 'chunks'], 'readwrite', (tx, read, done) => {
        const sessions = tx.objectStore('sessions'), chunks = tx.objectStore('chunks');
        read(sessions.get([scope, id]) as IDBRequest<SessionRow | undefined>, row => {
          requireInterview(row, 'INTERVIEW_NOT_FOUND');
          if (row.revision !== prepared.revision) throw retryRevision;
          requireInterview(same(identity(row), identity(prepared)), 'INTERVIEW_IMMUTABLE_SOURCE');
          read(chunks.get([scope, id, chunk.sequence]) as IDBRequest<ChunkRow | undefined>, existing => {
            if (existing) {
              const fields: (keyof InterviewChunk)[] = ['id', 'interviewId', 'segmentId', 'sequence', 'segmentSequence', 'startMs', 'endMs', 'capturedAt', 'mimeType', 'byteLength', 'sha256'];
              requireInterview(fields.every(key => existing[key] === chunk[key]), 'INTERVIEW_CHUNK_CONFLICT');
              done({ session: clean(row)!, duplicate: true }); return;
            }
            const segment = prepared.segments.find(value => value.id === chunk.segmentId);
            requireInterview(segment && segment.state !== 'complete', 'INTERVIEW_SEGMENT_CLOSED');
            requireInterview(chunk.sequence === prepared.chunkCount + 1 && chunk.segmentSequence === segment.chunkCount + 1
              && chunk.startMs === segment.endMs && chunk.endMs >= chunk.startMs, 'INTERVIEW_CHUNK_SEQUENCE');
            const next: SessionRow = { ...prepared, scope, revision: prepared.revision + 1, updatedAt: new Date().toISOString(), chunkCount: prepared.chunkCount + 1,
              byteLength: prepared.byteLength + chunk.byteLength, durationMs: Math.max(prepared.durationMs, chunk.endMs),
              segments: prepared.segments.map(value => value.id === segment.id ? { ...value, endMs: chunk.endMs, chunkCount: value.chunkCount + 1, mimeType: chunk.mimeType } : value) };
            chunks.add({ ...chunk, scope }); sessions.put(next); done({ session: clean(next)!, duplicate: false });
          });
        });
      }));
      const saved = await transaction<ChunkRow | undefined>(['chunks'], 'readonly', (tx, read, done) => read(tx.objectStore('chunks').get([scope, id, chunk.sequence]) as IDBRequest<ChunkRow | undefined>, done));
      requireInterview(saved && saved.sha256 === chunk.sha256 && await interviewHash(saved.blob) === chunk.sha256, 'INTERVIEW_AUDIO_READBACK_FAILED');
      const { scope: ignored, ...durable } = saved;
      const current = await get(id); requireInterview(current, 'INTERVIEW_NOT_FOUND');
      return { ...receipt, session: current, chunk: durable, durable: true };
    },
    close() { guard.close(db); },
  };
}
