// Test helper only. Never import into a production page or use a user's profile.
import { decodePrivateValue, recoveryBrowserDatabases, verifyPrivateBrowserBackup } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
function fail(code: string): never { throw Error(code); }
function validKey(value: unknown): value is IDBValidKey {
  return typeof value === 'string' || typeof value === 'number' && !Number.isNaN(value) || value instanceof Date && Number.isFinite(value.getTime())
    || value instanceof ArrayBuffer || ArrayBuffer.isView(value) || Array.isArray(value) && value.every(validKey);
}
/** Restore is intentionally restricted to newly created fictional test names.
 * Sequential database creation is not an atomic multi-database restore. */
export async function restoreFictionalIndexedDB(input: unknown, options: { fictional: true; prefix: string; factory?: IDBFactory }): Promise<Record<string, string>> {
  if (options.fictional !== true || !/^kdl-fictional-restore-[A-Za-z0-9_-]{8,100}-$/.test(options.prefix)) fail('FICTIONAL_RESTORE_SCOPE_REQUIRED');
  const factory = options.factory ?? globalThis.indexedDB, backup = await verifyPrivateBrowserBackup(input);
  if (!factory || typeof factory.databases !== 'function') fail('FICTIONAL_RESTORE_ENUMERATION_UNAVAILABLE');
  const existing = new Set((await factory.databases()).map(db => db.name));
  const mapping: Record<string, string> = {};
  for (const db of backup.databases) {
    const target = options.prefix + db.name;
    if (existing.has(target) || recoveryBrowserDatabases.some(original => original.name === target)) fail('FICTIONAL_RESTORE_TARGET_EXISTS');
    mapping[db.name] = target;
  }
  // Decode and validate every value/key before creating the first database.
  const decoded = await Promise.all(backup.databases.map(async db => ({ ...db, tables: await Promise.all(db.tables.map(async table => ({ ...table,
    rows: await Promise.all(table.rows.map(async row => { const key = await decodePrivateValue(row.key); if (!validKey(key)) fail('FICTIONAL_RESTORE_KEY_INVALID'); return { key, value: await decodePrivateValue(row.value) }; })) }))) })));
  for (const saved of decoded) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(mapping[saved.name], saved.version); let created = false, failed = false;
      request.onupgradeneeded = event => {
        if (failed || event.oldVersion !== 0) { request.transaction?.abort(); return; }
        created = true;
        // Restore records inside the creation transaction: failure leaves no
        // partially restored database, though earlier separate DBs may exist.
        try {
          for (const table of saved.tables) {
            const store = request.result.createObjectStore(table.name, { keyPath: table.keyPath, autoIncrement: table.autoIncrement });
            for (const ix of table.indexes) store.createIndex(ix.name, ix.keyPath, { unique: ix.unique, multiEntry: ix.multiEntry });
            for (const row of table.rows) {
              if (table.keyPath === null) store.add(row.value, row.key);
              else {
                const add = store.add(row.value); add.onsuccess = () => { if (factory.cmp(add.result, row.key) !== 0) request.transaction?.abort(); };
              }
            }
          }
        } catch { request.transaction?.abort(); }
      };
      request.onblocked = () => { failed = true; reject(Error('FICTIONAL_RESTORE_BLOCKED')); };
      request.onerror = () => reject(Error('FICTIONAL_RESTORE_ABORTED'));
      request.onsuccess = () => { if (!created || failed) { request.result.close(); reject(Error('FICTIONAL_RESTORE_TARGET_EXISTS')); } else resolve(request.result); };
    });
    db.close();
  }
  return mapping;
}
