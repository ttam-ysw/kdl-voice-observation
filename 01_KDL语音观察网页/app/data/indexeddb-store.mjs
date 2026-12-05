import { DataError, requireState as need, identifier, same } from './value.mjs';
import { checkSnapshot } from './contract.mjs';
import { checkCleanupCommit } from './audio-cleanup-contract.mjs';
import { captureCancellationBaseline } from './capture-cancellation.mjs';
import { registerLegacyRepositoryWriter } from './legacy-write-fence.mjs';

const stores = ['sessions', 'bytes', 'identities'];
const request = req => {
  const promise = new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(new DataError('STORAGE_REQUEST_FAILED')); });
  promise.catch(() => {}); // A later synchronous request can throw and abort this one.
  return promise;
};
const completed = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(new DataError('STORAGE_TRANSACTION_ABORTED'));
  tx.onerror = () => {}; // onabort is the authoritative failure, never a request success.
});
export async function openObservationStore({ name = 'kdl-observation-data-v1', factory = globalThis.indexedDB } = {}) {
  need(factory && typeof factory.open === 'function', 'INDEXEDDB_UNAVAILABLE');
  need(typeof name === 'string' && name.length > 0, 'DATABASE_NAME_REQUIRED');
  const writer = await registerLegacyRepositoryWriter(name, factory);
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new DataError('DATABASE_UPGRADE_BLOCKED')); };
    req.onerror = () => reject(new DataError('DATABASE_OPEN_FAILED'));
    req.onupgradeneeded = () => {
      const database = req.result;
      database.createObjectStore('sessions', { keyPath: 'sessionId' });
      const binary = database.createObjectStore('bytes', { keyPath: 'key' });
      binary.createIndex('sessionId', 'sessionId');
      const identities = database.createObjectStore('identities', { keyPath: 'finalizeId' });
      identities.createIndex('capture', ['sessionId', 'captureOrder'], { unique: true });
      identities.createIndex('sequence', ['sessionId', 'sequence'], { unique: true });
      identities.createIndex('recordId', 'recordId', { unique: true });
    };
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => writer.close(req.result);
      resolve(req.result);
    };
  }).catch(error => { writer.close(); throw error; });
  return {
    close: () => writer.close(db),
    async listSessionIds() {
      let tx;
      try { tx = writer.transaction(db, 'sessions', 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const ids = await request(tx.objectStore('sessions').getAllKeys());
        await done; return ids.map(identifier);
      } catch {
        await done.catch(() => {}); throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async read(sessionId) {
      identifier(sessionId);
      let tx;
      try { tx = writer.transaction(db, ['sessions', 'bytes'], 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const row = request(tx.objectStore('sessions').get(sessionId));
        const binary = request(tx.objectStore('bytes').index('sessionId').getAll(sessionId));
        const [envelope, rows] = await Promise.all([row, binary]); await done;
        return { envelope: envelope ?? null, blobs: new Map(rows.map(r => [r.key, r])) };
      } catch {
        try { tx.abort(); } catch {}
        await done.catch(() => {});
        throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async readEnvelope(sessionId) {
      identifier(sessionId);
      let tx;
      try { tx = writer.transaction(db, 'sessions', 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const envelope = await request(tx.objectStore('sessions').get(sessionId));
        await done; return envelope ?? null;
      } catch {
        try { tx.abort(); } catch {}
        await done.catch(() => {}); throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async readBytes(sessionId, keys) {
      identifier(sessionId);
      need(Array.isArray(keys) && keys.every(key => typeof key === 'string' && key.startsWith(`export/${sessionId}/`)), 'INVALID_EXPORT_BYTE_KEYS');
      let tx;
      try { tx = writer.transaction(db, 'bytes', 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const table = tx.objectStore('bytes');
        const rows = await Promise.all(keys.map(key => request(table.get(key))));
        await done;
        return new Map(rows.filter(Boolean).map(row => [row.key, row]));
      } catch {
        try { tx.abort(); } catch {}
        await done.catch(() => {}); throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async commitAudioCleanup(sessionId, expectedVersion, envelope) {
      identifier(sessionId);
      let tx;
      try { tx = writer.transaction(db, ['sessions','bytes'], 'readwrite', { durability:'strict' }); }
      catch { throw new DataError('DATABASE_WRITE_UNAVAILABLE'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const table=tx.objectStore('sessions'), binary=tx.objectStore('bytes');
        const previous=await request(table.get(sessionId));
        if(previous?.version!==expectedVersion){await done;return false;}
        need(envelope.sessionId===sessionId,'INVALID_ENVELOPE');
        checkSnapshot(previous.snapshot);
        const rows=await request(binary.index('sessionId').getAll(sessionId));
        const objects=checkCleanupCommit(previous,envelope,rows);
        const work=objects.map(o=>request(binary.delete(o.key)));
        work.push(request(table.put(envelope)));await Promise.all(work);await done;return true;
      } catch(error) { try{tx.abort();}catch{} await done.catch(()=>{});throw error instanceof DataError?error:new DataError('STORAGE_WRITE_FAILED'); }
    },
    async commit(sessionId, expectedVersion, envelope, additions = [], { allowExport = false, cancelCapture = null } = {}) {
      identifier(sessionId);
      let tx;
      try { tx = writer.transaction(db, stores, 'readwrite', { durability: 'strict' }); }
      catch { throw new DataError('DATABASE_WRITE_UNAVAILABLE'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const table = tx.objectStore('sessions');
        const previous = await request(table.get(sessionId));
        if ((previous?.version ?? 0) !== expectedVersion) { await done; return false; }
        need(envelope.sessionId === sessionId && envelope.version === expectedVersion + 1
          && envelope.snapshot.session.sessionId === sessionId, 'INVALID_ENVELOPE');
        if (cancelCapture) {
          need(!allowExport && envelope.captureRollback === null
            && !await request(tx.objectStore('bytes').get(`temp/${sessionId}/${cancelCapture.attemptId}`)), 'SAVED_CAPTURE_CANNOT_BE_CANCELLED');
          checkSnapshot(envelope.snapshot, captureCancellationBaseline(previous, cancelCapture));
        } else checkSnapshot(envelope.snapshot, previous?.snapshot, { allowExport });
        need(Array.isArray(envelope.receipts) && envelope.receipts.length === (previous?.receipts.length ?? 0) + 1
          && (previous?.receipts ?? []).every((r,i) => same(r, envelope.receipts[i])), 'RECEIPT_HISTORY_CHANGED');
        const work = [];
        for (const row of additions) {
          need(row.sessionId === sessionId && (row.key.startsWith(`temp/${sessionId}/`) || row.key.startsWith(`audio/${sessionId}/`)
            || allowExport && row.key.startsWith(`export/${sessionId}/`))
            && row.bytes instanceof Uint8Array && row.bytes.byteLength > 0, 'INVALID_BINARY_ROW');
          // add, never put: recorded bytes cannot be overwritten by a retry or rerecord.
          work.push(request(tx.objectStore('bytes').add(row)));
        }
        const s = envelope.snapshot;
        const all = [...s.records, ...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])];
        for (const item of all) {
          work.push(request(tx.objectStore('identities').put({ finalizeId: item.finalizeId, sessionId,
            captureOrder: item.captureOrder, ...(item.recordId ? { recordId: item.recordId, sequence: item.sequence } : {}) })));
        }
        work.push(request(table.put(envelope)));
        await Promise.all(work); await done; return true;
      } catch (error) {
        try { tx.abort(); } catch {}
        await done.catch(() => {});
        throw error instanceof DataError ? error : new DataError('STORAGE_WRITE_FAILED');
      }
    }
  };
}
