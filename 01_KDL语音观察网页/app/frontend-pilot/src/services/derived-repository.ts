import { registerRepositoryWriter } from './origin-write-fence.ts';
import { DataError, identifier, requireState as need, same } from '../../../data/value.mjs';
import type { BrowserRepositoryOptions, DerivedAcknowledgment, DerivedBinding, DerivedRepository } from './storage-repository-types.ts';

const request = <T>(req: IDBRequest<T>): Promise<T> => {
  const pending = new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(new DataError('FUSION_STORAGE_REQUEST_FAILED'));
  });
  // A later synchronous request may throw before Promise.all attaches to this
  // earlier one. Transaction abort remains authoritative, without an orphaned
  // rejection from a request that was already scheduled.
  pending.catch(() => {});
  return pending;
};
const completed = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve(); tx.onabort = () => reject(new DataError('FUSION_STORAGE_TRANSACTION_ABORTED')); tx.onerror = () => {};
});

/** The committed source ledger stays the outbox; this database stores only its
 * explicit binding and accepted event IDs, never pending source payloads. */
export async function openDerivedRepository({ name = 'kdl-fusion-derived-v1', factory = globalThis.indexedDB }: BrowserRepositoryOptions = {}): Promise<DerivedRepository> {
  need(factory && typeof factory.open === 'function', 'INDEXEDDB_UNAVAILABLE');
  need(typeof name === 'string' && name.length > 0, 'DATABASE_NAME_REQUIRED');
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1); let blocked = false;
    req.onblocked = () => { blocked = true; reject(new DataError('FUSION_DATABASE_UPGRADE_BLOCKED')); };
    req.onerror = () => reject(new DataError('FUSION_DATABASE_OPEN_FAILED'));
    req.onupgradeneeded = () => {
      req.result.createObjectStore('bindings', { keyPath: 'localSessionId' });
      req.result.createObjectStore('acknowledgments', { keyPath: 'eventId' });
    };
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => guard.close(req.result); resolve(req.result);
    };
  }).catch(error => { guard.close(); throw error; });
  const transaction = async <T>(names: string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => Promise<T>): Promise<T> => {
    let tx: IDBTransaction;
    try { tx = guard.transaction(db, names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
    catch { throw new DataError('FUSION_DATABASE_CONNECTION_CLOSED'); }
    const done = completed(tx); done.catch(() => {});
    try { const value = await fn(tx); await done; return value; }
    catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw error; }
  };
  return {
    close: () => guard.close(db),
    readBinding(sessionId) {
      identifier(sessionId);
      return transaction(['bindings'], 'readonly', async tx => structuredClone(await request(tx.objectStore('bindings').get(sessionId) as IDBRequest<DerivedBinding | undefined>) ?? null));
    },
    putBinding(binding) {
      identifier(binding?.classId); identifier(binding.localSessionId);
      need(same(Object.keys(binding).sort(), ['classId', 'contextVersion', 'dataClass', 'enabled', 'localSessionId', 'ruleHash'].sort())
        && binding.enabled === true && binding.dataClass === 'fictional'
        && typeof binding.contextVersion === 'string' && binding.contextVersion.length > 0 && binding.contextVersion.length <= 160
        && /^[a-f0-9]{64}$/.test(binding.ruleHash), 'FUSION_BINDING_INVALID');
      const next = structuredClone(binding);
      return transaction(['bindings'], 'readwrite', async tx => {
        const table = tx.objectStore('bindings'), previous: unknown = await request(table.get(next.localSessionId));
        if (previous) { need(same(previous, next), 'FUSION_CLASS_ALREADY_BOUND'); return false; }
        await request(table.add(next)); return true;
      });
    },
    setEnabled(sessionId, enabled) {
      identifier(sessionId); need(typeof enabled === 'boolean', 'FUSION_BINDING_INVALID');
      return transaction(['bindings'], 'readwrite', async tx => {
        const table = tx.objectStore('bindings'), binding = await request(table.get(sessionId) as IDBRequest<DerivedBinding | undefined>);
        need(binding, 'FUSION_NOT_BOUND'); binding.enabled = enabled;
        await request(table.put(binding)); return structuredClone(binding);
      });
    },
    acknowledged(eventIds) {
      need(Array.isArray(eventIds) && eventIds.every(id => typeof id === 'string' && /^fe-[a-f0-9]{64}$/.test(id)), 'FUSION_EVENT_IDS_INVALID');
      return transaction(['acknowledgments'], 'readonly', async tx => {
        const table = tx.objectStore('acknowledgments');
        const rows = await Promise.all(eventIds.map(id => request(table.get(id) as IDBRequest<DerivedAcknowledgment | undefined>)));
        return new Set(rows.filter((row): row is DerivedAcknowledgment => !!row).map(row => row.eventId));
      });
    },
    acknowledge(sessionId, classId, eventIds) {
      identifier(sessionId); identifier(classId);
      need(Array.isArray(eventIds) && eventIds.length > 0 && new Set(eventIds).size === eventIds.length
        && eventIds.every(id => typeof id === 'string' && /^fe-[a-f0-9]{64}$/.test(id)), 'FUSION_EVENT_IDS_INVALID');
      return transaction(['bindings', 'acknowledgments'], 'readwrite', async tx => {
        const binding = await request(tx.objectStore('bindings').get(sessionId) as IDBRequest<DerivedBinding | undefined>);
        need(binding?.enabled === true && binding.classId === classId, 'FUSION_NOT_ENABLED');
        const table = tx.objectStore('acknowledgments');
        await Promise.all(eventIds.map(eventId => request(table.put({ eventId, classId, localSessionId: sessionId }))));
      });
    },
  };
}
