import { DataError, identifier, requireState as need } from '../data/value.mjs';
import { registerLegacyRepositoryWriter } from '../data/legacy-write-fence.mjs';

// Separate private runtime journal: no credentials and no mutation of M006 ledger objects.
export async function openTaskStore({ name = 'kdl-m014-tasks-v1', factory = globalThis.indexedDB } = {}) {
  const writer = await registerLegacyRepositoryWriter(name, factory);
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(name, 1); let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'sessionId' });
    req.onblocked = () => { blocked = true; reject(new DataError('TASK_DATABASE_BLOCKED')); };
    req.onerror = () => reject(new DataError('TASK_DATABASE_UNAVAILABLE'));
    req.onsuccess = () => { if (blocked) req.result.close(); else { req.result.onversionchange = () => writer.close(req.result); resolve(req.result); } };
  }).catch(error => { writer.close(); throw error; });
  const transaction = (mode, fn) => new Promise((resolve, reject) => {
    let tx, result;
    try { tx = writer.transaction(db, 'sessions', mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); fn(tx.objectStore('sessions'), value => { result = value; }, tx); }
    catch { reject(new DataError('TASK_STORAGE_UNAVAILABLE')); return; }
    tx.oncomplete = () => resolve(structuredClone(result));
    tx.onabort = () => reject(new DataError('TASK_STORAGE_ABORTED')); tx.onerror = () => {};
  });
  return {
    close: () => writer.close(db),
    read(sessionId) {
      identifier(sessionId);
      return transaction('readonly', (store, done) => {
        store.get(sessionId).onsuccess = event => done(event.target.result ?? { sessionId, revision: 0, tasks: [] });
      });
    },
    write(row, expectedRevision) {
      identifier(row.sessionId); need(Array.isArray(row.tasks) && row.tasks.length <= 2000, 'TASK_CAPACITY');
      need(row.revision === expectedRevision + 1 && row.tasks.every(t => !('pageNonce' in t) && !('cookie' in t)), 'TASK_ROW_INVALID');
      return transaction('readwrite', (store, done) => {
        store.get(row.sessionId).onsuccess = event => {
          if ((event.target.result?.revision ?? 0) !== expectedRevision) { done(false); return; }
          store.put(structuredClone(row)); done(true);
        };
      });
    },
  };
}
