import { registerRepositoryWriter } from './origin-write-fence.ts';
import { DataError, requireState as need } from '../../../data/value.mjs';
import { checkNavigation } from './navigation-contract.ts';
import type { BrowserRepositoryOptions, NavigationIntent, NavigationRepository, NavigationValue } from './storage-repository-types.ts';

const empty = (): NavigationValue => ({ revision: 0, currentId: null, intent: null });
/** Keep the existing global 'current' pointer and exact create/start operation IDs. */
export async function openNavigationRepository({ name = 'kdl-session-navigation-v1', factory = globalThis.indexedDB }: BrowserRepositoryOptions = {}): Promise<NavigationRepository> {
  need(factory?.open, 'INDEXEDDB_UNAVAILABLE');
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1); let failed = false;
    req.onupgradeneeded = () => req.result.createObjectStore('navigation');
    req.onerror = () => reject(new DataError('LOCATION_OPEN_FAILED'));
    req.onblocked = () => { failed = true; reject(new DataError('LOCATION_OPEN_BLOCKED')); };
    req.onsuccess = () => {
      if (failed) { req.result.close(); return; }
      req.result.onversionchange = () => guard.close(req.result); resolve(req.result);
    };
  }).catch(error => { guard.close(); throw error; });
  function transact(expectedRevision?: number, proposedIntent?: NavigationIntent, createdId?: string): Promise<NavigationValue> {
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction, result: NavigationValue, failure: unknown, intent = proposedIntent;
      try { tx = guard.transaction(db, 'navigation', intent || createdId ? 'readwrite' : 'readonly', { durability: 'strict' }); }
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
            if (before.intent!.created) { result = before; return; }
            intent = { ...before.intent!, created: true };
          } else if (!intent) { result = before; return; }
          else need(before.revision === expectedRevision, 'LOCATION_CHANGED');
          result = checkNavigation({ revision: before.revision + 1, currentId: intent.id, intent: structuredClone(intent) });
          table.put(result, 'current');
        } catch (error) { failure = error; tx.abort(); }
      };
    });
  }
  return { read: () => transact(), claim: (revision, intent) => transact(revision, intent), markCreated: id => transact(undefined, undefined, id), close: () => guard.close(db) };
}
