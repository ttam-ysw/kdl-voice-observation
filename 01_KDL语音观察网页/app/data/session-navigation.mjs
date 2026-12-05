import { DataError, requireState as need, identifier } from './value.mjs';
import { registerLegacyRepositoryWriter } from './legacy-write-fence.mjs';

const empty = () => ({ revision: 0, currentId: null, intent: null });
export function checkNavigation(value) {
  need(value && Number.isSafeInteger(value.revision) && value.revision >= 0, 'LOCATION_INVALID');
  if (value.currentId === null) { need(value.intent === null && value.revision === 0, 'LOCATION_INVALID'); return value; }
  identifier(value.currentId);
  const i = value.intent;
  need(i && i.id === value.currentId && typeof i.resumed === 'boolean' && (i.created === undefined || typeof i.created === 'boolean'), 'LOCATION_INVALID');
  for (const key of ['id', 'createOperation', 'startOperation']) identifier(i[key]);
  need(i.fields && ['observer', 'target'].every(key => typeof i.fields[key] === 'string' && i.fields[key].trim().length > 0), 'LOCATION_INVALID');
  return value;
}

/** Internal navigation only; never adds fields to an M006 classroom snapshot. */
export async function openSessionNavigation({ name = 'kdl-session-navigation-v1', factory = globalThis.indexedDB } = {}) {
  need(factory?.open, 'INDEXEDDB_UNAVAILABLE');
  const writer = await registerLegacyRepositoryWriter(name, factory);
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    let failed = false;
    req.onupgradeneeded = () => req.result.createObjectStore('navigation');
    req.onerror = () => reject(new DataError('LOCATION_OPEN_FAILED'));
    req.onblocked = () => { failed = true; reject(new DataError('LOCATION_OPEN_BLOCKED')); };
    req.onsuccess = () => {
      if (failed) { req.result.close(); return; }
      req.result.onversionchange = () => writer.close(req.result); resolve(req.result);
    };
  }).catch(error => { writer.close(); throw error; });
  function transact(expectedRevision, intent, createdId) {
    return new Promise((resolve, reject) => {
      let tx, result, failure;
      try { tx = writer.transaction(db, 'navigation', intent || createdId ? 'readwrite' : 'readonly', { durability: 'strict' }); }
      catch { reject(new DataError('LOCATION_UNAVAILABLE')); return; }
      tx.oncomplete = () => resolve(structuredClone(result));
      tx.onabort = () => reject(failure || new DataError('LOCATION_WRITE_FAILED'));
      tx.onerror = () => {};
      const table = tx.objectStore('navigation'), req = table.get('current');
      req.onsuccess = () => {
        try {
          const before = checkNavigation(req.result === undefined ? empty() : req.result);
          if (createdId) {
            need(before.currentId === createdId, 'LOCATION_CHANGED');
            if (before.intent.created) { result = before; return; }
            intent = { ...before.intent, created: true };
          } else if (!intent) { result = before; return; }
          else need(before.revision === expectedRevision, 'LOCATION_CHANGED');
          result = checkNavigation({ revision: before.revision + 1, currentId: intent.id, intent: structuredClone(intent) });
          table.put(result, 'current');
        } catch (e) { failure = e; tx.abort(); }
      };
    });
  }
  return { read: () => transact(), claim: (revision, intent) => transact(revision, intent), markCreated: id => transact(undefined, undefined, id), close: () => writer.close(db) };
}
