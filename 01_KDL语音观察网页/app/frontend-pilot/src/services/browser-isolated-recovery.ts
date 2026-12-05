import { verifyConsistentBrowserBackup } from './browser-consistent-backup.ts';
import type { ConsistentBrowserBackup } from './browser-consistent-backup.ts';
import { decodePrivateValue, encodePrivateValue, privateBackupHash, recoveryBrowserDatabases, tgmdRecoveryBrowserDatabases, streamRecoveryBrowserDatabases } from './legacy-browser-storage.ts';
import type { LegacyTable } from './legacy-browser-storage.ts';

export const browserRecoveryRegistryName = 'kdl-isolated-recovery-registry-v1';
const prefix = 'kdl-isolated-recovery-';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const failure = (code: string) => Object.assign(Error(code), { code, automaticRetry: false });
function fail(code: string): never { throw failure(code); }
function identity(value: string): void { if (!value || value.length > 200 || /[\0\r\n]/.test(value)) fail('BROWSER_RECOVERY_OPERATION_INVALID'); }
const canonical = (value: unknown): string => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value) ?? 'undefined';
const requested = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? failure('BROWSER_RECOVERY_STORAGE_FAILED')); });
const completed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? failure('BROWSER_RECOVERY_STORAGE_ABORTED')); tx.onerror = () => {}; });
type Source = string | Uint8Array<ArrayBuffer>;
interface DecodedTable extends LegacyTable { rows: { key: IDBValidKey; value: unknown }[] }
interface DecodedDatabase { name: string; version: number; tables: DecodedTable[] }
export interface BrowserRecoveryPlan {
  schema: 'kdl.browser-isolated-recovery-plan.v1'; sourceFileSha256: string; sourceBackupSha256: string; sourceOrigin: string; sourceCreatedAt: string;
  databases: { name: string; tables: number; rows: number }[]; missing: string[];
  unresolvedTasks: number; unresolvedCommands: number; firstTextReceipts: number;
  sourceIsLiveProof: false; networkDispatchAllowed: false; wholeSystemConsistency: false;
}
export interface BrowserRecoveryManifest {
  schema: 'kdl.browser-isolated-recovery.v1'; operationId: string; namespaceId: string;
  status: 'BUILDING' | 'FAILED' | 'VERIFIED'; createdAt: string; updatedAt: string;
  plan: BrowserRecoveryPlan; mapping: Record<string, string>; completedDatabases: string[];
  metadataArchive: ConsistentBrowserBackup['localMetadata']; error?: string;
  originalsModified: false; metadataActivated: false; runtimeStarted: false; productionSelected: false;
}
interface Prepared { backup: ConsistentBrowserBackup; decoded: DecodedDatabase[]; plan: BrowserRecoveryPlan }

function keyPath(value: unknown, path: string | string[]): unknown {
  if (Array.isArray(path)) return path.map(item => keyPath(value, item));
  let current = value; for (const part of path.split('.')) { if (!object(current) || !Object.hasOwn(current, part)) return undefined; current = current[part]; } return current;
}
function validKey(factory: IDBFactory, key: unknown): key is IDBValidKey {
  try { factory.cmp(key as IDBValidKey, key as IDBValidKey); return true; } catch { return false; }
}
function checkRows(factory: IDBFactory, table: DecodedTable): void {
  const keys: IDBValidKey[] = [], unique = new Map(table.indexes.filter(index => index.unique).map(index => [index.name, [] as IDBValidKey[]]));
  for (const row of table.rows) {
    if (!validKey(factory, row.key)) fail('BROWSER_RECOVERY_KEY_INVALID'); keys.push(row.key);
    if (table.keyPath !== null) { const inline = keyPath(row.value, table.keyPath); if (!validKey(factory, inline) || factory.cmp(inline, row.key) !== 0) fail('BROWSER_RECOVERY_KEY_MISMATCH'); }
    for (const index of table.indexes.filter(item => item.unique)) {
      const value = keyPath(row.value, index.keyPath), values = index.multiEntry && Array.isArray(value) ? value : [value], seen = unique.get(index.name)!;
      for (const item of values) { if (!validKey(factory, item)) continue; seen.push(item); }
    }
  }
  const duplicates = (values: IDBValidKey[]) => { values.sort((a, b) => factory.cmp(a, b)); return values.some((key, index) => index > 0 && factory.cmp(values[index - 1]!, key) === 0); };
  if (duplicates(keys)) fail('BROWSER_RECOVERY_KEY_INVALID');
  for (const values of unique.values()) if (duplicates(values)) fail('BROWSER_RECOVERY_UNIQUE_INDEX_CONFLICT');
}
async function prepare(input: Source, { expectedFileSha256 }: { expectedFileSha256?: string }, factory?: IDBFactory): Promise<Prepared> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  const sourceFileSha256 = await privateBackupHash(bytes);
  if (expectedFileSha256 !== undefined && (!hashPattern.test(expectedFileSha256) || expectedFileSha256 !== sourceFileSha256)) fail('BROWSER_RECOVERY_FILE_HASH_MISMATCH');
  let parsed: unknown; try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail('BROWSER_RECOVERY_FILE_INVALID'); }
  const backup = await verifyConsistentBrowserBackup(parsed);
  const decoded = await Promise.all(backup.storage.databases.map(async db => ({ name: db.name, version: db.version, tables: await Promise.all(db.tables.map(async table => ({
    ...table, rows: await Promise.all(table.rows.map(async row => ({ key: await decodePrivateValue(row.key) as IDBValidKey, value: await decodePrivateValue(row.value) }))),
  }))) })));
  if (factory) for (const db of decoded) for (const table of db.tables) checkRows(factory, table);
  const taskRows = decoded.find(db => db.name === 'kdl-m014-tasks-v1')?.tables.find(table => table.name === 'sessions')?.rows ?? [];
  const commandRows = decoded.find(db => db.name === 'kdl-command-journal-v1')?.tables.find(table => table.name === 'commands')?.rows ?? [];
  const unresolvedTasks = taskRows.flatMap(row => object(row.value) && Array.isArray(row.value.tasks) ? row.value.tasks : [])
    .filter(task => !object(task) || !['completed', 'failed', 'cancelled'].includes(String(task.state))).length;
  const unresolvedCommands = commandRows.filter(row => !object(row.value) || !['confirmed', 'rejected'].includes(String(row.value.status))).length
    + (decoded.find(db => db.name === 'kdl-tgmd-v1')?.tables.find(table => table.name === 'outbox')?.rows.length ?? 0);
  return { backup, decoded, plan: { schema: 'kdl.browser-isolated-recovery-plan.v1', sourceFileSha256, sourceBackupSha256: backup.sha256,
    sourceOrigin: backup.origin, sourceCreatedAt: backup.createdAt, databases: decoded.map(db => ({ name: db.name, tables: db.tables.length, rows: db.tables.reduce((n, table) => n + table.rows.length, 0) })),
    missing: [...backup.storage.missing], unresolvedTasks, unresolvedCommands, firstTextReceipts: backup.firstTextReceipts.length,
    sourceIsLiveProof: false, networkDispatchAllowed: false, wholeSystemConsistency: false } };
}
/** Pure inspection: no registry or business database is opened. */
export async function inspectBrowserRecovery(input: Source, options: { expectedFileSha256?: string; factory?: IDBFactory } = {}): Promise<BrowserRecoveryPlan> {
  return (await prepare(input, options, options.factory ?? globalThis.indexedDB)).plan;
}

async function openRegistry(factory: IDBFactory, create: boolean): Promise<IDBDatabase | null> {
  if (!create && !(await factory.databases()).some(db => db.name === browserRecoveryRegistryName)) return null;
  return new Promise((resolve, reject) => {
    const request = factory.open(browserRecoveryRegistryName, 1); let blocked = false;
    request.onupgradeneeded = event => { if (!create || event.oldVersion !== 0) { request.transaction?.abort(); return; }
      const table = request.result.createObjectStore('restores', { keyPath: 'operationId' }); table.createIndex('namespaceId', 'namespaceId', { unique: true }); };
    request.onerror = () => reject(request.error ?? failure('BROWSER_RECOVERY_REGISTRY_UNAVAILABLE'));
    request.onblocked = () => { blocked = true; reject(failure('BROWSER_RECOVERY_REGISTRY_BLOCKED')); };
    request.onsuccess = () => { const db = request.result; if (blocked) { db.close(); return; } db.onversionchange = () => db.close(); resolve(db); };
  });
}
async function registryRead(factory: IDBFactory, operationId: string): Promise<BrowserRecoveryManifest | null> {
  const db = await openRegistry(factory, false); if (!db) return null;
  try { const tx = db.transaction('restores', 'readonly'), done = completed(tx); done.catch(() => {});
    const row = await requested(tx.objectStore('restores').get(operationId)); await done; return row as BrowserRecoveryManifest | undefined ?? null;
  } finally { db.close(); }
}
async function registryWrite(factory: IDBFactory, manifest: BrowserRecoveryManifest, create: boolean): Promise<void> {
  const db = await openRegistry(factory, true); if (!db) fail('BROWSER_RECOVERY_REGISTRY_UNAVAILABLE');
  try { const tx = db.transaction('restores', 'readwrite', { durability: 'strict' }), done = completed(tx); done.catch(() => {});
    if (create) tx.objectStore('restores').add(manifest); else tx.objectStore('restores').put(manifest); await done;
  } finally { db.close(); }
  const saved = await registryRead(factory, manifest.operationId); if (canonical(saved) !== canonical(manifest)) fail('BROWSER_RECOVERY_REGISTRY_UNCONFIRMED');
}
function checkManifest(input: unknown): asserts input is BrowserRecoveryManifest {
  if (!object(input) || input.schema !== 'kdl.browser-isolated-recovery.v1' || typeof input.operationId !== 'string' || typeof input.namespaceId !== 'string'
    || !uuid.test(input.namespaceId) || !['BUILDING', 'FAILED', 'VERIFIED'].includes(String(input.status)) || !object(input.plan) || !hashPattern.test(String(input.plan.sourceFileSha256))
    || !object(input.mapping) || !Array.isArray(input.completedDatabases) || !Array.isArray(input.metadataArchive)
    || typeof input.createdAt !== 'string' || !Number.isFinite(Date.parse(input.createdAt)) || typeof input.updatedAt !== 'string' || !Number.isFinite(Date.parse(input.updatedAt))
    || input.originalsModified !== false || input.metadataActivated !== false || input.runtimeStarted !== false || input.productionSelected !== false) fail('BROWSER_RECOVERY_MANIFEST_INVALID');
  identity(input.operationId);
  const mapping = input.mapping, plan = input.plan;
  const names=[...(Array.isArray(plan.databases) ? plan.databases.map(row => object(row) ? row.name : null) : []), ...(Array.isArray(plan.missing) ? plan.missing : [])];
  const recoveryCatalog=names.includes('kdl-interview-stream-v1')?streamRecoveryBrowserDatabases:names.includes('kdl-tgmd-v1')?tgmdRecoveryBrowserDatabases:recoveryBrowserDatabases;
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (plan.schema !== 'kdl.browser-isolated-recovery-plan.v1' || !hashPattern.test(String(plan.sourceBackupSha256)) || typeof plan.sourceOrigin !== 'string'
    || typeof plan.sourceCreatedAt !== 'string' || !Number.isFinite(Date.parse(plan.sourceCreatedAt)) || !Array.isArray(plan.databases) || !Array.isArray(plan.missing)
    || !count(plan.unresolvedTasks) || !count(plan.unresolvedCommands) || !count(plan.firstTextReceipts)
    || plan.sourceIsLiveProof !== false || plan.networkDispatchAllowed !== false || plan.wholeSystemConsistency !== false) fail('BROWSER_RECOVERY_MANIFEST_INVALID');
  const included = plan.databases.map(row => { if (!object(row) || typeof row.name !== 'string' || !recoveryCatalog.some(db => db.name === row.name)
      || !count(row.tables) || row.tables === 0 || !count(row.rows)) fail('BROWSER_RECOVERY_MANIFEST_INVALID'); return row.name; });
  const catalog = [...included, ...plan.missing];
  if (catalog.length !== recoveryCatalog.length || new Set(catalog).size !== catalog.length || catalog.some(name => !recoveryCatalog.some(db => db.name === name))
    || canonical(Object.keys(mapping).sort()) !== canonical(included.sort()) || new Set(input.completedDatabases).size !== input.completedDatabases.length
    || input.status === 'VERIFIED' && input.completedDatabases.length !== included.length
    || input.metadataArchive.some(row => !object(row) || typeof row.key !== 'string' || typeof row.value !== 'string' || !hashPattern.test(String(row.sha256)))) fail('BROWSER_RECOVERY_MANIFEST_INVALID');
  if (Object.entries(mapping).some(([name, target]) => !recoveryCatalog.some(db => db.name === name) || target !== prefix + input.namespaceId + '-' + name)
    || new Set(Object.values(mapping)).size !== Object.keys(mapping).length
    || input.completedDatabases.some(name => typeof name !== 'string' || !Object.hasOwn(mapping, name))) fail('BROWSER_RECOVERY_MANIFEST_INVALID');
}
async function createDatabase(factory: IDBFactory, name: string, saved: DecodedDatabase): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = factory.open(name, saved.version); let created = false, rejected = false;
    request.onupgradeneeded = event => { if (rejected || event.oldVersion !== 0) { request.transaction?.abort(); return; } created = true;
      try { for (const table of saved.tables) { const store = request.result.createObjectStore(table.name, { keyPath: table.keyPath, autoIncrement: table.autoIncrement });
        for (const index of table.indexes) store.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
        for (const row of table.rows) { const add = table.keyPath === null ? store.add(row.value, row.key) : store.add(row.value);
          add.onsuccess = () => { if (factory.cmp(add.result, row.key) !== 0) request.transaction?.abort(); }; }
      } } catch { request.transaction?.abort(); }
    };
    request.onblocked = () => { rejected = true; reject(failure('BROWSER_RECOVERY_TARGET_BLOCKED')); };
    request.onerror = () => reject(failure('BROWSER_RECOVERY_TARGET_ABORTED'));
    request.onsuccess = () => { request.result.close(); if (rejected || !created) reject(failure('BROWSER_RECOVERY_TARGET_EXISTS')); else resolve(); };
  });
}
async function readDatabase(factory: IDBFactory, name: string, version: number): Promise<DecodedDatabase> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = factory.open(name, version); let blocked = false;
    request.onupgradeneeded = () => request.transaction?.abort(); request.onblocked = () => { blocked = true; reject(failure('BROWSER_RECOVERY_TARGET_BLOCKED')); };
    request.onerror = () => reject(failure('BROWSER_RECOVERY_TARGET_MISSING')); request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); }; });
  try { const names = [...db.objectStoreNames], tx = db.transaction(names, 'readonly'), done = completed(tx); done.catch(() => {});
    const tables = await Promise.all(names.map(async name => { const store = tx.objectStore(name), rows: DecodedTable['rows'] = [], cursor = store.openCursor();
      const read = new Promise<void>((resolve, reject) => { cursor.onerror = () => reject(cursor.error); cursor.onsuccess = () => { const item = cursor.result; if (!item) resolve(); else { rows.push({ key: item.key, value: item.value as unknown }); item.continue(); } }; });
      const schema: LegacyTable = { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes: [...store.indexNames].map(name => { const index = store.index(name); return { name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry }; }) };
      await read; return { ...schema, rows }; })); await done; return { name: db.name, version: db.version, tables };
  } finally { db.close(); }
}
async function normalizedDatabase(db: DecodedDatabase, factory: IDBFactory) {
  return { version: db.version, tables: await Promise.all([...db.tables].sort((a, b) => a.name.localeCompare(b.name)).map(async table => ({ ...table,
    indexes: [...table.indexes].sort((a, b) => a.name.localeCompare(b.name)), rows: await Promise.all([...table.rows].sort((a, b) => factory.cmp(a.key, b.key)).map(async row => ({
      key: await encodePrivateValue(row.key), value: await encodePrivateValue(row.value),
    }))),
  }))) };
}
async function compareTargets(prepared: Prepared, manifest: BrowserRecoveryManifest, factory: IDBFactory): Promise<void> {
  if (canonical(manifest.plan) !== canonical(prepared.plan) || canonical(Object.keys(manifest.mapping).sort()) !== canonical(prepared.decoded.map(db => db.name).sort())
    || new Set(manifest.completedDatabases).size !== manifest.completedDatabases.length
    || manifest.status === 'VERIFIED' && manifest.completedDatabases.length !== prepared.decoded.length) fail('BROWSER_RECOVERY_MANIFEST_INVALID');
  const existing = new Set((await factory.databases()).map(db => db.name));
  for (const saved of prepared.decoded) { const target = manifest.mapping[saved.name]; if (!target || !existing.has(target)) fail('BROWSER_RECOVERY_TARGET_MISSING');
    const restored = await readDatabase(factory, target, saved.version);
    if (canonical(await normalizedDatabase(saved, factory)) !== canonical(await normalizedDatabase(restored, factory))) fail('BROWSER_RECOVERY_READBACK_MISMATCH');
  }
  if (canonical(manifest.metadataArchive) !== canonical(prepared.backup.localMetadata)) fail('BROWSER_RECOVERY_METADATA_MISMATCH');
}
const active = new Map<string, { bytes: Uint8Array<ArrayBuffer>; factory: IDBFactory; expectedFileSha256: string | undefined; promise: Promise<BrowserRecoveryManifest> }>();
/** Writes only a new UUID namespace and the independent restore registry. Unknown
 * jobs remain unchanged data; no repository, runtime, transport or ASR is started. */
export function restoreBrowserRecovery(input: Source, options: { operationId: string; expectedFileSha256?: string; factory?: IDBFactory;
  locks?: Pick<LockManager, 'request'> | null; createNamespaceId?: () => string }): Promise<BrowserRecoveryManifest> {
  identity(options.operationId); const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  const chosenFactory = options.factory ?? globalThis.indexedDB, existing = active.get(options.operationId);
  if (existing) {
    if (existing.factory !== chosenFactory || existing.expectedFileSha256 !== options.expectedFileSha256 || existing.bytes.length !== bytes.length
      || !bytes.every((value, index) => existing.bytes[index] === value)) return Promise.reject(failure('BROWSER_RECOVERY_OPERATION_CONFLICT'));
    return existing.promise;
  }
  const work = async () => {
    const factory = chosenFactory, locks = options.locks ?? globalThis.navigator?.locks;
    if (!factory || !factory.databases || !locks?.request) fail('BROWSER_RECOVERY_PLATFORM_UNAVAILABLE');
    const prepared = await prepare(bytes, options, factory);
    return locks.request('kdl-browser-isolated-recovery-v1:' + options.operationId, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) fail('BROWSER_RECOVERY_OPERATION_BUSY');
      const previous = await registryRead(factory, options.operationId);
      if (previous) { checkManifest(previous); if (previous.plan.sourceFileSha256 !== prepared.plan.sourceFileSha256) fail('BROWSER_RECOVERY_OPERATION_CONFLICT');
        if (previous.status === 'VERIFIED') await compareTargets(prepared, previous, factory); return previous; }
      const namespaceId = (options.createNamespaceId ?? (() => crypto.randomUUID()))(); if (!uuid.test(namespaceId)) fail('BROWSER_RECOVERY_NAMESPACE_INVALID');
      const mapping = Object.fromEntries(prepared.decoded.map(db => [db.name, prefix + namespaceId + '-' + db.name]));
      const known = new Set((await factory.databases()).map(db => db.name)); if (Object.values(mapping).some(name => known.has(name))) fail('BROWSER_RECOVERY_TARGET_EXISTS');
      const timestamp = new Date().toISOString(), manifest: BrowserRecoveryManifest = { schema: 'kdl.browser-isolated-recovery.v1', operationId: options.operationId, namespaceId,
        status: 'BUILDING', createdAt: timestamp, updatedAt: timestamp, plan: prepared.plan, mapping, completedDatabases: [], metadataArchive: structuredClone(prepared.backup.localMetadata),
        originalsModified: false, metadataActivated: false, runtimeStarted: false, productionSelected: false };
      await registryWrite(factory, manifest, true);
      try {
        for (const saved of prepared.decoded) { await createDatabase(factory, mapping[saved.name]!, saved); manifest.completedDatabases.push(saved.name); manifest.updatedAt = new Date().toISOString(); await registryWrite(factory, manifest, false); }
        await compareTargets(prepared, manifest, factory); manifest.status = 'VERIFIED'; manifest.updatedAt = new Date().toISOString(); await registryWrite(factory, manifest, false); return structuredClone(manifest);
      } catch (error) { manifest.status = 'FAILED'; manifest.updatedAt = new Date().toISOString(); manifest.error = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'BROWSER_RECOVERY_STORAGE_FAILED';
        try { await registryWrite(factory, manifest, false); } catch { /* BUILDING also remains explicitly incomplete after a failed receipt write. */ }
        throw Object.assign(failure(manifest.error), { manifest: structuredClone(manifest) });
      }
    });
  };
  const promise = work().finally(() => active.delete(options.operationId)); active.set(options.operationId, { bytes, factory: chosenFactory, expectedFileSha256: options.expectedFileSha256, promise }); return promise;
}
export async function verifyBrowserRecovery(input: Source, options: { operationId: string; expectedFileSha256?: string; factory?: IDBFactory }): Promise<BrowserRecoveryManifest> {
  identity(options.operationId); const factory = options.factory ?? globalThis.indexedDB, prepared = await prepare(input, options, factory);
  const manifest = await registryRead(factory, options.operationId); if (!manifest) fail('BROWSER_RECOVERY_MANIFEST_MISSING'); checkManifest(manifest);
  if (manifest.plan.sourceFileSha256 !== prepared.plan.sourceFileSha256) fail('BROWSER_RECOVERY_OPERATION_CONFLICT');
  if (manifest.status !== 'VERIFIED') fail('BROWSER_RECOVERY_INCOMPLETE'); await compareTargets(prepared, manifest, factory); return manifest;
}
export async function readBrowserRecoveryManifest(operationId: string, factory = globalThis.indexedDB): Promise<BrowserRecoveryManifest | null> {
  identity(operationId); const manifest = await registryRead(factory, operationId); if (manifest) checkManifest(manifest); return manifest;
}
/** Reopening the private record list never creates a registry or activates a copy. */
export async function listBrowserRecoveryManifests(factory = globalThis.indexedDB): Promise<BrowserRecoveryManifest[]> {
  const db = await openRegistry(factory, false); if (!db) return [];
  try { const tx = db.transaction('restores', 'readonly'), done = completed(tx); done.catch(() => {});
    const rows: unknown[] = await requested(tx.objectStore('restores').getAll()); await done;
    for (const row of rows) checkManifest(row); return rows as BrowserRecoveryManifest[];
  } finally { db.close(); }
}
