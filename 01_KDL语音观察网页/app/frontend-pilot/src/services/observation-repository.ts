import { registerRepositoryWriter } from './origin-write-fence.ts';
import { DataError, requireState as need, identifier, same } from '../../../data/value.mjs';
import { checkSnapshot } from '../../../data/contract.mjs';
import { checkCleanupCommit } from '../../../data/audio-cleanup-contract.mjs';
import { captureCancellationBaseline } from '../../../data/capture-cancellation.mjs';

export interface OpenObservationOptions { name?: string; factory?: IDBFactory }
export interface ObservationCommitOptions { allowExport?: boolean; cancelCapture?: unknown }
export interface ObservationRepository {
  close(): void;
  listSessionIds(): Promise<string[]>;
  read(sessionId: string): Promise<{ envelope: unknown; blobs: Map<unknown, unknown> }>;
  readEnvelope(sessionId: string): Promise<unknown>;
  readBytes(sessionId: string, keys: string[]): Promise<Map<unknown, unknown>>;
  commitAudioCleanup(sessionId: string, expectedVersion: number, envelope: unknown): Promise<boolean>;
  commit(sessionId: string, expectedVersion: number, envelope: unknown, additions?: unknown[], options?: ObservationCommitOptions): Promise<boolean>;
}

// A property view preserves the legacy access/error behavior. It is not a
// claim that an input or stored row has passed the domain validators.
type Properties = Record<string, unknown>;
interface SnapshotIdentities {
  records: IdentityProjection[];
  session: { pendingCaptures: IdentityProjection[]; activeCapture?: IdentityProjection | null };
}
interface IdentityProjection { finalizeId: unknown; captureOrder: unknown; recordId?: unknown; sequence?: unknown }
const stores = ['sessions', 'bytes', 'identities'];
const request = <T>(req: IDBRequest<T>): Promise<unknown> => {
  const promise = new Promise<unknown>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new DataError('STORAGE_REQUEST_FAILED'));
  });
  promise.catch(() => {}); // A later synchronous request can throw and abort this one.
  return promise;
};
const completed = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(new DataError('STORAGE_TRANSACTION_ABORTED'));
  tx.onerror = () => {}; // onabort is authoritative; request success is not a commit.
});

/** Version-one browser repository. Domain validation and audio readback remain
 * with the existing services; this implementation owns its IndexedDB requests. */
export async function openObservationRepository({ name = 'kdl-observation-data-v1', factory = globalThis.indexedDB }: OpenObservationOptions = {}): Promise<ObservationRepository> {
  need(factory && typeof factory.open === 'function', 'INDEXEDDB_UNAVAILABLE');
  need(typeof name === 'string' && name.length > 0, 'DATABASE_NAME_REQUIRED');
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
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
      req.result.onversionchange = () => guard.close(req.result);
      resolve(req.result);
    };
  }).catch(error => { guard.close(); throw error; });
  return {
    close: () => guard.close(db),
    async listSessionIds() {
      let tx: IDBTransaction;
      try { tx = guard.transaction(db, 'sessions', 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        // getAllKeys guarantees an array, but each key still needs identifier().
        const ids = await request(tx.objectStore('sessions').getAllKeys()) as unknown[];
        await done; return ids.map(identifier);
      } catch {
        await done.catch(() => {}); throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async read(sessionId) {
      identifier(sessionId);
      let tx: IDBTransaction;
      try { tx = guard.transaction(db, ['sessions', 'bytes'], 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const row = request(tx.objectStore('sessions').get(sessionId));
        const binary = request(tx.objectStore('bytes').index('sessionId').getAll(sessionId));
        const [envelope, rows] = await Promise.all([row, binary]); await done;
        return { envelope: envelope ?? null, blobs: new Map((rows as unknown[]).map(r => [(r as Properties).key, r])) };
      } catch {
        try { tx.abort(); } catch {}
        await done.catch(() => {});
        throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async readEnvelope(sessionId) {
      identifier(sessionId);
      let tx: IDBTransaction;
      try { tx = guard.transaction(db, 'sessions', 'readonly'); }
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
      let tx: IDBTransaction;
      try { tx = guard.transaction(db, 'bytes', 'readonly'); }
      catch { throw new DataError('DATABASE_CONNECTION_CLOSED'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const table = tx.objectStore('bytes');
        const rows = await Promise.all(keys.map(key => request(table.get(key))));
        await done;
        return new Map(rows.filter(Boolean).map(row => [(row as Properties).key, row]));
      } catch {
        try { tx.abort(); } catch {}
        await done.catch(() => {}); throw new DataError('STORAGE_READ_FAILED');
      }
    },
    async commitAudioCleanup(sessionId, expectedVersion, envelope) {
      identifier(sessionId);
      let tx: IDBTransaction;
      try { tx = guard.transaction(db, ['sessions', 'bytes'], 'readwrite', { durability: 'strict' }); }
      catch { throw new DataError('DATABASE_WRITE_UNAVAILABLE'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const table = tx.objectStore('sessions'), binary = tx.objectStore('bytes');
        const previous = await request(table.get(sessionId)) as Properties | undefined;
        if (previous?.version !== expectedVersion) { await done; return false; }
        const next = envelope as Properties;
        need(next.sessionId === sessionId, 'INVALID_ENVELOPE');
        checkSnapshot((previous as Properties).snapshot);
        const rows = await request(binary.index('sessionId').getAll(sessionId));
        const objects = checkCleanupCommit(previous, next, rows);
        const work = objects.map(o => request(binary.delete(o.key)));
        work.push(request(table.put(envelope))); await Promise.all(work); await done; return true;
      } catch (error) {
        try { tx.abort(); } catch {}
        await done.catch(() => {});
        throw error instanceof DataError ? error : new DataError('STORAGE_WRITE_FAILED');
      }
    },
    async commit(sessionId, expectedVersion, envelope, additions = [], { allowExport = false, cancelCapture = null } = {}) {
      identifier(sessionId);
      let tx: IDBTransaction;
      try { tx = guard.transaction(db, stores, 'readwrite', { durability: 'strict' }); }
      catch { throw new DataError('DATABASE_WRITE_UNAVAILABLE'); }
      const done = completed(tx); done.catch(() => {});
      try {
        const table = tx.objectStore('sessions');
        const previous = await request(table.get(sessionId)) as Properties | undefined;
        if ((previous?.version ?? 0) !== expectedVersion) { await done; return false; }
        const next = envelope as Properties;
        need(next.sessionId === sessionId && next.version === expectedVersion + 1
          && ((next.snapshot as Properties).session as Properties).sessionId === sessionId, 'INVALID_ENVELOPE');
        if (cancelCapture) {
          need(!allowExport && next.captureRollback === null
            && !await request(tx.objectStore('bytes').get(`temp/${sessionId}/${(cancelCapture as Properties).attemptId}`)), 'SAVED_CAPTURE_CANNOT_BE_CANCELLED');
          checkSnapshot(next.snapshot, captureCancellationBaseline(previous, cancelCapture));
        } else checkSnapshot(next.snapshot, previous?.snapshot, { allowExport });
        need(Array.isArray(next.receipts) && next.receipts.length === ((previous as { receipts: unknown[] } | undefined)?.receipts.length ?? 0) + 1
          && ((previous?.receipts ?? []) as unknown[]).every((r, i) => same(r, (next.receipts as unknown[])[i])), 'RECEIPT_HISTORY_CHANGED');
        const work: Promise<unknown>[] = [];
        for (const row of additions) {
          const binary = row as Properties;
          need(binary.sessionId === sessionId && ((binary.key as string).startsWith(`temp/${sessionId}/`) || (binary.key as string).startsWith(`audio/${sessionId}/`)
            || allowExport && (binary.key as string).startsWith(`export/${sessionId}/`))
            && binary.bytes instanceof Uint8Array && binary.bytes.byteLength > 0, 'INVALID_BINARY_ROW');
          // add, never put: recorded bytes cannot be overwritten by a retry or rerecord.
          work.push(request(tx.objectStore('bytes').add(row)));
        }
        // checkSnapshot above establishes these identity fields. No stored row
        // is returned to callers as a validated snapshot or envelope.
        const s = next.snapshot as unknown as SnapshotIdentities;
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
    },
  };
}

export { openObservationRepository as openObservationStore };
