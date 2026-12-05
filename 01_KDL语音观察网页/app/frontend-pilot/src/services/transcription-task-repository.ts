import { registerRepositoryWriter } from './origin-write-fence.ts';
import { DataError, identifier, requireState as need } from '../../../data/value.mjs';
import type { TranscriptionTaskRow, TranscriptionTaskStore } from './transcription-types.ts';

export interface OpenTranscriptionTasksOptions { name?: string; factory?: IDBFactory }

/** Independent version-one task journal. It preserves old rows, including
 * partial metadata and unknown fields; dispatch validation belongs to the
 * coordinator. A successful request is not a successful transaction. */
export async function openTranscriptionTaskRepository({ name = 'kdl-m014-tasks-v1', factory = globalThis.indexedDB }: OpenTranscriptionTasksOptions = {}): Promise<TranscriptionTaskStore> {
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1); let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'sessionId' });
    req.onblocked = () => { blocked = true; reject(new DataError('TASK_DATABASE_BLOCKED')); };
    req.onerror = () => reject(new DataError('TASK_DATABASE_UNAVAILABLE'));
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else { req.result.onversionchange = () => guard.close(req.result); resolve(req.result); }
    };
  }).catch(error => { guard.close(); throw error; });
  const transaction = <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore, done: (value: T) => void, tx: IDBTransaction) => void): Promise<T> => new Promise((resolve, reject) => {
    let tx: IDBTransaction, result: T;
    try {
      tx = guard.transaction(db, 'sessions', mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
      fn(tx.objectStore('sessions'), value => { result = value; }, tx);
    } catch { reject(new DataError('TASK_STORAGE_UNAVAILABLE')); return; }
    tx.oncomplete = () => resolve(structuredClone(result));
    tx.onabort = () => reject(new DataError('TASK_STORAGE_ABORTED'));
    tx.onerror = () => {};
  });
  return {
    close: () => guard.close(db),
    read(sessionId) {
      identifier(sessionId);
      return transaction<TranscriptionTaskRow>('readonly', (store, done) => {
        const req = store.get(sessionId);
        req.onsuccess = () => done(req.result ?? { sessionId, revision: 0, tasks: [] });
      });
    },
    write(row, expectedRevision) {
      identifier(row.sessionId);
      need(Array.isArray(row.tasks) && row.tasks.length <= 2000, 'TASK_CAPACITY');
      need(row.revision === expectedRevision + 1 && row.tasks.every(t => !('pageNonce' in t) && !('cookie' in t)), 'TASK_ROW_INVALID');
      return transaction<boolean>('readwrite', (store, done) => {
        const req = store.get(row.sessionId);
        req.onsuccess = () => {
          if ((req.result?.revision ?? 0) !== expectedRevision) { done(false); return; }
          store.put(structuredClone(row)); done(true);
        };
      });
    },
  };
}

export { openTranscriptionTaskRepository as openTaskStore };
