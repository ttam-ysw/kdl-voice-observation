import { DataError, identifier, requireState as need, same } from '../data/value.mjs';
import { registerLegacyRepositoryWriter } from '../data/legacy-write-fence.mjs';

const request = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(new DataError('FUSION_STORAGE_REQUEST_FAILED'));
});
const completed = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(new DataError('FUSION_STORAGE_TRANSACTION_ABORTED'));
  tx.onerror = () => {};
});

// A separate database contains only explicit class bindings and delivery
// receipts. Pending payloads are rebuilt from the committed source ledger.
export async function openFusionStore({ name = 'kdl-fusion-derived-v1', factory = globalThis.indexedDB } = {}) {
  need(factory && typeof factory.open === 'function', 'INDEXEDDB_UNAVAILABLE');
  need(typeof name === 'string' && name.length > 0, 'DATABASE_NAME_REQUIRED');
  const writer = await registerLegacyRepositoryWriter(name, factory);
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new DataError('FUSION_DATABASE_UPGRADE_BLOCKED')); };
    req.onerror = () => reject(new DataError('FUSION_DATABASE_OPEN_FAILED'));
    req.onupgradeneeded = () => {
      req.result.createObjectStore('bindings', { keyPath: 'localSessionId' });
      req.result.createObjectStore('acknowledgments', { keyPath: 'eventId' });
    };
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => writer.close(req.result);
      resolve(req.result);
    };
  }).catch(error => { writer.close(); throw error; });
  const transaction = async (names, mode, fn) => {
    let tx;
    try { tx = writer.transaction(db, names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
    catch { throw new DataError('FUSION_DATABASE_CONNECTION_CLOSED'); }
    const done = completed(tx); done.catch(() => {});
    try { const value = await fn(tx); await done; return value; }
    catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw error; }
  };
  return {
    close: () => writer.close(db),
    readBinding(sessionId) {
      identifier(sessionId);
      return transaction(['bindings'], 'readonly', async tx => structuredClone(
        await request(tx.objectStore('bindings').get(sessionId)) ?? null));
    },
    putBinding(binding) {
      identifier(binding?.classId); identifier(binding.localSessionId);
      need(same(Object.keys(binding).sort(), ['classId', 'contextVersion', 'dataClass', 'enabled', 'localSessionId', 'ruleHash'].sort())
        && binding.enabled === true && binding.dataClass === 'fictional'
        && typeof binding.contextVersion === 'string' && binding.contextVersion.length > 0 && binding.contextVersion.length <= 160
        && /^[a-f0-9]{64}$/.test(binding.ruleHash), 'FUSION_BINDING_INVALID');
      const next = structuredClone(binding);
      return transaction(['bindings'], 'readwrite', async tx => {
        const table = tx.objectStore('bindings');
        const previous = await request(table.get(next.localSessionId));
        if (previous) {
          need(same(previous, next), 'FUSION_CLASS_ALREADY_BOUND');
          return false;
        }
        await request(table.add(next));
        return true;
      });
    },
    setEnabled(sessionId, enabled) {
      identifier(sessionId); need(typeof enabled === 'boolean', 'FUSION_BINDING_INVALID');
      return transaction(['bindings'], 'readwrite', async tx => {
        const table = tx.objectStore('bindings'), binding = await request(table.get(sessionId));
        need(binding, 'FUSION_NOT_BOUND');
        binding.enabled = enabled;
        await request(table.put(binding));
        return structuredClone(binding);
      });
    },
    acknowledged(eventIds) {
      need(Array.isArray(eventIds) && eventIds.every(id => typeof id === 'string' && /^fe-[a-f0-9]{64}$/.test(id)), 'FUSION_EVENT_IDS_INVALID');
      return transaction(['acknowledgments'], 'readonly', async tx => {
        const table = tx.objectStore('acknowledgments');
        const rows = await Promise.all(eventIds.map(id => request(table.get(id))));
        return new Set(rows.filter(Boolean).map(row => row.eventId));
      });
    },
    acknowledge(sessionId, classId, eventIds) {
      identifier(sessionId); identifier(classId);
      need(Array.isArray(eventIds) && eventIds.length > 0 && new Set(eventIds).size === eventIds.length
        && eventIds.every(id => typeof id === 'string' && /^fe-[a-f0-9]{64}$/.test(id)), 'FUSION_EVENT_IDS_INVALID');
      return transaction(['bindings', 'acknowledgments'], 'readwrite', async tx => {
        const binding = await request(tx.objectStore('bindings').get(sessionId));
        need(binding?.enabled === true && binding.classId === classId, 'FUSION_NOT_ENABLED');
        const table = tx.objectStore('acknowledgments');
        await Promise.all(eventIds.map(eventId => request(table.put({ eventId, classId, localSessionId: sessionId }))));
      });
    },
  };
}
