/** Private, local-only storage inspection. This module never opens a writer. */
import {validateAudioBlock,pcmWaveBytes} from '../../../contracts/interview-stream-contracts.ts';
export interface LegacyIndex { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }
export interface LegacyTable { name: string; keyPath: string | string[] | null; autoIncrement: boolean; indexes: LegacyIndex[] }
export interface LegacyDatabase { name: string; version: number; tables: LegacyTable[] }
const table = (name: string, keyPath: LegacyTable['keyPath'], indexes: LegacyIndex[] = []): LegacyTable => ({ name, keyPath, autoIncrement: false, indexes });
const index = (name: string, keyPath: LegacyIndex['keyPath'], unique = false): LegacyIndex => ({ name, keyPath, unique, multiEntry: false });
export const legacyBrowserDatabases: readonly LegacyDatabase[] = [
  { name: 'kdl-observation-data-v1', version: 1, tables: [table('sessions', 'sessionId'), table('bytes', 'key', [index('sessionId', 'sessionId')]), table('identities', 'finalizeId', [index('capture', ['sessionId', 'captureOrder'], true), index('sequence', ['sessionId', 'sequence'], true), index('recordId', 'recordId', true)])] },
  { name: 'kdl-m014-tasks-v1', version: 1, tables: [table('sessions', 'sessionId')] },
  { name: 'kdl-interviews-v1', version: 1, tables: [table('sessions', ['scope', 'id'], [index('scope', 'scope')]), table('chunks', ['scope', 'interviewId', 'sequence'], [index('session', ['scope', 'interviewId']), index('identity', ['scope', 'interviewId', 'id'], true)])] },
  { name: 'kdl-fusion-workbench-v1', version: 1, tables: [table('accounts', null)] },
  { name: 'kdl-session-navigation-v1', version: 1, tables: [table('navigation', null)] },
  { name: 'kdl-fusion-derived-v1', version: 1, tables: [table('bindings', 'localSessionId'), table('acknowledgments', 'eventId')] },
  { name: 'kdl-fusion-guidance-v1', version: 1, tables: [table('classes', 'key')] },
];
/** Additional recovery journals do not alter the seven original v1 databases. */
export const recoveryBrowserDatabases: readonly LegacyDatabase[] = [...legacyBrowserDatabases,
  { name: 'kdl-short-capture-journal-v1', version: 1, tables: [table('captures', 'key', [index('scope', ['binding.ownerId', 'binding.classId', 'binding.sessionId'])]), table('chunks', ['key', 'sequence'], [index('capture', 'key')])] },
  { name: 'kdl-command-journal-v1', version: 1, tables: [table('commands', 'id', [index('actorId', 'actorId'), index('slotKey', 'slotKey', true)])] },
];
/** Versioned extension: older v1/v2 exports retain their exact catalog. */
export const tgmdRecoveryBrowserDatabases: readonly LegacyDatabase[] = [...recoveryBrowserDatabases,
  { name: 'kdl-tgmd-v1', version: 1, tables: [table('workspace', 'accountId'), table('outbox', 'id', [index('accountId', 'accountId')]), table('conflicts', 'id', [index('accountId', 'accountId')])] },
];
/** New append-only interview format. Prior catalogs keep their exact meaning. */
export const streamRecoveryBrowserDatabases: readonly LegacyDatabase[] = [...tgmdRecoveryBrowserDatabases,
  {name:'kdl-interview-stream-v1',version:1,tables:[
    table('sessions',['scope','id'],[index('scope','scope')]),
    table('segments',['scope','interviewId','id'],[index('interview',['scope','interviewId'])]),
    table('turns',['scope','interviewId','id'],[index('interview',['scope','interviewId'])]),
    table('tasks',['scope','interviewId','id'],[index('interview',['scope','interviewId'])]),
    table('blocks',['scope','interviewId','sequence'],[index('identity',['scope','interviewId','id'],true),index('time',['scope','interviewId','startSample'],true)]),
    table('receipts',['scope','interviewId','sequence']),table('events',['scope','interviewId','cursor']),table('checkpoints',['scope','interviewId']),
  ]},
];

export type EncodedPrivateValue =
  | { kind: 'null' | 'undefined' }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'number'; value: string }
  | { kind: 'bigint'; value: string }
  | { kind: 'date'; value: string }
  | { kind: 'array'; values: EncodedPrivateValue[] }
  | { kind: 'object'; entries: [string, EncodedPrivateValue][] }
  | { kind: 'buffer'; base64: string }
  | { kind: 'view'; type: string; base64: string; byteOffset: number; byteLength: number }
  | { kind: 'blob'; mimeType: string; base64: string; sha256: string };
export interface PrivateBackupTable extends LegacyTable { rows: { key: EncodedPrivateValue; value: EncodedPrivateValue }[] }
export interface PrivateBackupDatabase { name: string; version: number; tables: PrivateBackupTable[] }
export interface PrivateBrowserBackup {
  format: 'kdl.private-browser-backup.v1' | 'kdl.private-browser-backup.v2' | 'kdl.private-browser-backup.v4' | 'kdl.private-browser-backup.v5'; origin: string; createdAt: string;
  consistency: 'per-database-transactions'; crossDatabaseConsistency: 'not-established';
  databases: PrivateBackupDatabase[]; missing: string[]; sha256: string;
}
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const bytes64 = (bytes: Uint8Array): string => {
  let text = ''; for (let offset = 0; offset < bytes.length; offset += 32768) text += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(text);
};
const from64 = (text: string): Uint8Array<ArrayBuffer> => {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) fail('PRIVATE_BACKUP_BINARY_INVALID');
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
};
export async function privateBackupHash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
}
const viewNames = new Set(['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView']);

/** Unsupported/cyclic values fail explicitly; original rows are never coerced into JSON. */
export async function encodePrivateValue(value: unknown, ancestors: ReadonlySet<object> = new Set()): Promise<EncodedPrivateValue> {
  if (value === null) return { kind: 'null' };
  if (value === undefined) return { kind: 'undefined' };
  if (typeof value === 'string') return { kind: 'string', value };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  if (typeof value === 'number') return { kind: 'number', value: Object.is(value, -0) ? '-0' : String(value) };
  if (typeof value === 'bigint') return { kind: 'bigint', value: String(value) };
  if (value instanceof Date) { if (!Number.isFinite(value.getTime())) fail('PRIVATE_BACKUP_VALUE_UNSUPPORTED'); return { kind: 'date', value: value.toISOString() }; }
  if (typeof File !== 'undefined' && value instanceof File) fail('PRIVATE_BACKUP_VALUE_UNSUPPORTED');
  if (value instanceof Blob) { const bytes = new Uint8Array(await value.arrayBuffer()); return { kind: 'blob', mimeType: value.type, base64: bytes64(bytes), sha256: await privateBackupHash(bytes) }; }
  if (value instanceof ArrayBuffer) return { kind: 'buffer', base64: bytes64(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) {
    if (!(value.buffer instanceof ArrayBuffer) || !viewNames.has(value.constructor.name)) fail('PRIVATE_BACKUP_VALUE_UNSUPPORTED');
    return { kind: 'view', type: value.constructor.name, base64: bytes64(new Uint8Array(value.buffer)), byteOffset: value.byteOffset, byteLength: value.byteLength };
  }
  if (typeof value !== 'object' || value === null || ancestors.has(value)) fail('PRIVATE_BACKUP_VALUE_UNSUPPORTED');
  const next = new Set(ancestors); next.add(value);
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length || !Object.keys(value).every((key, i) => key === String(i))) fail('PRIVATE_BACKUP_VALUE_UNSUPPORTED');
    return { kind: 'array', values: await Promise.all(value.map(v => encodePrivateValue(v, next))) };
  }
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) fail('PRIVATE_BACKUP_VALUE_UNSUPPORTED');
  return { kind: 'object', entries: await Promise.all(Object.entries(value).map(async ([key, item]): Promise<[string, EncodedPrivateValue]> => [key, await encodePrivateValue(item, next)])) };
}

/** Validates backup transport structure, not the domain validity of stored JSON. */
export async function decodePrivateValue(input: unknown): Promise<unknown> {
  if (!object(input) || typeof input.kind !== 'string') fail('PRIVATE_BACKUP_VALUE_INVALID');
  switch (input.kind) {
    case 'null': return null;
    case 'undefined': return undefined;
    case 'string': if (typeof input.value !== 'string') fail('PRIVATE_BACKUP_VALUE_INVALID'); return input.value;
    case 'boolean': if (typeof input.value !== 'boolean') fail('PRIVATE_BACKUP_VALUE_INVALID'); return input.value;
    case 'number': {
      if (typeof input.value !== 'string' || !['NaN', 'Infinity', '-Infinity', '-0'].includes(input.value) && String(Number(input.value)) !== input.value) fail('PRIVATE_BACKUP_VALUE_INVALID');
      return Number(input.value);
    }
    case 'bigint': if (typeof input.value !== 'string' || !/^-?(0|[1-9][0-9]*)$/.test(input.value)) fail('PRIVATE_BACKUP_VALUE_INVALID'); return BigInt(input.value);
    case 'date': if (typeof input.value !== 'string' || !Number.isFinite(Date.parse(input.value))) fail('PRIVATE_BACKUP_VALUE_INVALID'); return new Date(input.value);
    case 'array': if (!Array.isArray(input.values)) fail('PRIVATE_BACKUP_VALUE_INVALID'); return Promise.all(input.values.map(decodePrivateValue));
    case 'object': {
      if (!Array.isArray(input.entries)) fail('PRIVATE_BACKUP_VALUE_INVALID');
      const names = new Set<string>(), entries: [string, unknown][] = [];
      for (const entry of input.entries) {
        if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || names.has(entry[0])) fail('PRIVATE_BACKUP_VALUE_INVALID');
        names.add(entry[0]); entries.push([entry[0], await decodePrivateValue(entry[1])]);
      }
      return Object.fromEntries(entries);
    }
    case 'buffer': if (typeof input.base64 !== 'string') fail('PRIVATE_BACKUP_VALUE_INVALID'); return from64(input.base64).buffer;
    case 'blob': {
      if (typeof input.base64 !== 'string' || typeof input.mimeType !== 'string' || typeof input.sha256 !== 'string') fail('PRIVATE_BACKUP_VALUE_INVALID');
      const bytes = from64(input.base64); if (await privateBackupHash(bytes) !== input.sha256) fail('PRIVATE_BACKUP_BINARY_CORRUPT');
      return new Blob([bytes], { type: input.mimeType });
    }
    case 'view': {
      if (typeof input.base64 !== 'string' || typeof input.type !== 'string' || !viewNames.has(input.type)
        || typeof input.byteOffset !== 'number' || !Number.isSafeInteger(input.byteOffset) || input.byteOffset < 0
        || typeof input.byteLength !== 'number' || !Number.isSafeInteger(input.byteLength) || input.byteLength < 0) fail('PRIVATE_BACKUP_VALUE_INVALID');
      const buffer = from64(input.base64).buffer, offset = input.byteOffset, length = input.byteLength;
      if (offset + length > buffer.byteLength) fail('PRIVATE_BACKUP_VALUE_INVALID');
      const count = (size: number) => { if (offset % size || length % size) fail('PRIVATE_BACKUP_VALUE_INVALID'); return length / size; };
      switch (input.type) {
        case 'DataView': return new DataView(buffer, offset, length);
        case 'Int8Array': return new Int8Array(buffer, offset, length);
        case 'Uint8Array': return new Uint8Array(buffer, offset, length);
        case 'Uint8ClampedArray': return new Uint8ClampedArray(buffer, offset, length);
        case 'Int16Array': return new Int16Array(buffer, offset, count(2));
        case 'Uint16Array': return new Uint16Array(buffer, offset, count(2));
        case 'Int32Array': return new Int32Array(buffer, offset, count(4));
        case 'Uint32Array': return new Uint32Array(buffer, offset, count(4));
        case 'Float32Array': return new Float32Array(buffer, offset, count(4));
        case 'Float64Array': return new Float64Array(buffer, offset, count(8));
        case 'BigInt64Array': return new BigInt64Array(buffer, offset, count(8));
        case 'BigUint64Array': return new BigUint64Array(buffer, offset, count(8));
      }
    }
  }
  return fail('PRIVATE_BACKUP_VALUE_INVALID');
}

function existingDatabase(factory: IDBFactory, name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version); let failed = false;
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onblocked = () => { failed = true; reject(Error('PRIVATE_BACKUP_DATABASE_BLOCKED')); };
    request.onerror = () => reject(Error('PRIVATE_BACKUP_DATABASE_CHANGED'));
    request.onsuccess = () => { if (failed) { request.result.close(); return; } request.result.onversionchange = () => request.result.close(); resolve(request.result); };
  });
}
export async function createLegacyBrowserBackup(options: { factory?: IDBFactory; origin?: string } = {}): Promise<PrivateBrowserBackup> {
  return createBrowserBackup(options, legacyBrowserDatabases, 'kdl.private-browser-backup.v1');
}
/** This is a private export, not a claim that independent databases are atomic. */
export async function createExtendedBrowserBackup(options: { factory?: IDBFactory; origin?: string } = {}): Promise<PrivateBrowserBackup> {
  const factory = options.factory ?? globalThis.indexedDB;
  if(factory && typeof factory.databases==='function' && (await factory.databases()).some(db=>db.name==='kdl-interview-stream-v1')){
    return verifyPrivateBrowserBackup(await createBrowserBackup(options,streamRecoveryBrowserDatabases,'kdl.private-browser-backup.v5'));
  }
  if (factory && typeof factory.databases === 'function' && (await factory.databases()).some(db => db.name === 'kdl-tgmd-v1')) {
    return verifyPrivateBrowserBackup(await createBrowserBackup(options, tgmdRecoveryBrowserDatabases, 'kdl.private-browser-backup.v4'));
  }
  return verifyPrivateBrowserBackup(await createBrowserBackup(options, recoveryBrowserDatabases, 'kdl.private-browser-backup.v2'));
}
async function createBrowserBackup(options: { factory?: IDBFactory; origin?: string }, catalog: readonly LegacyDatabase[], format: PrivateBrowserBackup['format']): Promise<PrivateBrowserBackup> {
  const factory = options.factory ?? globalThis.indexedDB;
  if (!factory || typeof factory.databases !== 'function') fail('PRIVATE_BACKUP_ENUMERATION_UNAVAILABLE');
  const existing = new Map((await factory.databases()).map(db => [db.name, db.version]));
  const databases: PrivateBackupDatabase[] = [], missing: string[] = [];
  for (const known of catalog) {
    const version = existing.get(known.name); if (version === undefined) { missing.push(known.name); continue; }
    const db = await existingDatabase(factory, known.name, version);
    try {
      // All tables of one database share one readonly transaction. Other databases
      // cannot participate; callers must separately stop every writer for cutover.
      const raw = await new Promise<{ schema: LegacyTable; rows: { key: IDBValidKey; value: unknown }[] }[]>((resolve, reject) => {
        const names = [...db.objectStoreNames], tx = db.transaction(names, 'readonly');
        const result = names.map(name => {
          const store = tx.objectStore(name), rows: { key: IDBValidKey; value: unknown }[] = [];
          const schema: LegacyTable = { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes: [...store.indexNames].map(indexName => {
            const ix = store.index(indexName); return { name: ix.name, keyPath: ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry };
          }) };
          const cursor = store.openCursor(); cursor.onsuccess = () => { const c = cursor.result; if (c) { rows.push({ key: c.key, value: c.value as unknown }); c.continue(); } };
          return { schema, rows };
        });
        tx.oncomplete = () => resolve(result); tx.onabort = () => reject(Error('PRIVATE_BACKUP_READ_ABORTED')); tx.onerror = () => {};
      });
      const tables = await Promise.all(raw.map(async ({ schema, rows }): Promise<PrivateBackupTable> => ({ ...schema, rows: await Promise.all(rows.map(async row => ({ key: await encodePrivateValue(row.key), value: await encodePrivateValue(row.value) }))) })));
      databases.push({ name: db.name, version: db.version, tables });
    } finally { db.close(); }
  }
  const payload = { format, origin: options.origin ?? globalThis.location?.origin ?? 'unavailable', createdAt: new Date().toISOString(),
    consistency: 'per-database-transactions' as const, crossDatabaseConsistency: 'not-established' as const, databases, missing };
  return { ...payload, sha256: await privateBackupHash(new TextEncoder().encode(JSON.stringify(payload))) };
}
export async function verifyPrivateBrowserBackup(input: unknown): Promise<PrivateBrowserBackup> {
  if (!object(input) || !['kdl.private-browser-backup.v1', 'kdl.private-browser-backup.v2', 'kdl.private-browser-backup.v4','kdl.private-browser-backup.v5'].includes(String(input.format)) || typeof input.origin !== 'string'
    || typeof input.createdAt !== 'string' || !Number.isFinite(Date.parse(input.createdAt)) || input.consistency !== 'per-database-transactions'
    || input.crossDatabaseConsistency !== 'not-established' || !Array.isArray(input.databases) || !Array.isArray(input.missing)
    || !input.missing.every((name): name is string => typeof name === 'string') || typeof input.sha256 !== 'string') fail('PRIVATE_BACKUP_INVALID');
  const format = input.format as PrivateBrowserBackup['format'], catalog = format === 'kdl.private-browser-backup.v5' ? streamRecoveryBrowserDatabases : format === 'kdl.private-browser-backup.v4' ? tgmdRecoveryBrowserDatabases : format === 'kdl.private-browser-backup.v2' ? recoveryBrowserDatabases : legacyBrowserDatabases;
  const databases: PrivateBackupDatabase[] = [], names = new Set<string>();
  const validPath = (path: unknown): path is string | string[] => typeof path === 'string' || Array.isArray(path) && path.every(p => typeof p === 'string');
  for (const db of input.databases) {
    if (!object(db) || typeof db.name !== 'string' || names.has(db.name) || !catalog.some(known => known.name === db.name)
      || typeof db.version !== 'number' || !Number.isSafeInteger(db.version) || db.version < 1 || !Array.isArray(db.tables) || !db.tables.length) fail('PRIVATE_BACKUP_INVALID');
    names.add(db.name); const tables: PrivateBackupTable[] = [], tableNames = new Set<string>();
    for (const saved of db.tables) {
      if (!object(saved) || typeof saved.name !== 'string' || tableNames.has(saved.name) || saved.keyPath !== null && !validPath(saved.keyPath)
        || typeof saved.autoIncrement !== 'boolean' || !Array.isArray(saved.indexes) || !Array.isArray(saved.rows)) fail('PRIVATE_BACKUP_INVALID');
      tableNames.add(saved.name); const indexes: LegacyIndex[] = [], indexNames = new Set<string>();
      for (const ix of saved.indexes) {
        if (!object(ix) || typeof ix.name !== 'string' || indexNames.has(ix.name) || !validPath(ix.keyPath) || typeof ix.unique !== 'boolean' || typeof ix.multiEntry !== 'boolean') fail('PRIVATE_BACKUP_INVALID');
        indexNames.add(ix.name); indexes.push({ name: ix.name, keyPath: ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry });
      }
      const rows: PrivateBackupTable['rows'] = [];
      for (const row of saved.rows) {
        if (!object(row)) fail('PRIVATE_BACKUP_INVALID');
        // Roundtrip canonicalization establishes only the supported structured
        // transport values. Domain guards remain in the original repositories.
        rows.push({ key: await encodePrivateValue(await decodePrivateValue(row.key)), value: await encodePrivateValue(await decodePrivateValue(row.value)) });
      }
      tables.push({ name: saved.name, keyPath: saved.keyPath, autoIncrement: saved.autoIncrement, indexes, rows });
    }
    databases.push({ name: db.name, version: db.version, tables });
  }
  if (new Set(input.missing).size !== input.missing.length || input.missing.some(name => names.has(name) || !catalog.some(db => db.name === name))
    || names.size + input.missing.length !== catalog.length) fail('PRIVATE_BACKUP_INVALID');
  const payload: Omit<PrivateBrowserBackup, 'sha256'> = { format, origin: input.origin, createdAt: input.createdAt, consistency: input.consistency,
    crossDatabaseConsistency: input.crossDatabaseConsistency, databases, missing: input.missing };
  if (await privateBackupHash(new TextEncoder().encode(JSON.stringify(payload))) !== input.sha256) fail('PRIVATE_BACKUP_CHECKSUM_MISMATCH');
  if (format === 'kdl.private-browser-backup.v2' || format === 'kdl.private-browser-backup.v4' || format === 'kdl.private-browser-backup.v5') {
    for (const db of databases.filter(d => !legacyBrowserDatabases.some(old => old.name === d.name))) {
      const known = catalog.find(d => d.name === db.name)!;
      const schemas = (tables: readonly LegacyTable[]) => JSON.stringify([...tables].sort((a,b) => a.name.localeCompare(b.name)).map(t => ({ ...t, indexes: [...t.indexes].sort((a,b) => a.name.localeCompare(b.name)) })));
      if (db.version !== known.version || schemas(db.tables.map(({ rows: _rows, ...schema }) => schema)) !== schemas(known.tables)) fail('PRIVATE_BACKUP_JOURNAL_SCHEMA');
      if (db.name === 'kdl-tgmd-v1') {
        const { validateTgmdBackup } = await import('./tgmd-repository.ts');
        const decode = (name: string) => Promise.all(db.tables.find(t => t.name === name)!.rows.map(async row => ({key:await decodePrivateValue(row.key),value:await decodePrivateValue(row.value)})));
        await validateTgmdBackup({workspace:await decode('workspace'),outbox:await decode('outbox'),conflicts:await decode('conflicts')});
      } else if (db.name === 'kdl-command-journal-v1') {
        const { validateCommandEntry } = await import('./command-journal.ts');
        const ids = new Set<string>(), slots = new Set<string>();
        for (const row of db.tables[0]!.rows) {
          const entry = await validateCommandEntry(await decodePrivateValue(row.value));
          if (await decodePrivateValue(row.key) !== entry.id || ids.has(entry.id) || entry.slotKey !== undefined && slots.has(entry.slotKey)) fail('PRIVATE_BACKUP_JOURNAL_KEY');
          ids.add(entry.id); if (entry.slotKey !== undefined) slots.add(entry.slotKey);
        }
      } else if(db.name==='kdl-interview-stream-v1'){
        for(const row of db.tables.find(table=>table.name==='blocks')!.rows){const block=await decodePrivateValue(row.value);validateAudioBlock(block);
          if(await privateBackupHash(new Uint8Array(block.pcm))!==block.sha256 || await privateBackupHash(pcmWaveBytes(block.pcm))!==(block as unknown as Record<string,unknown>).waveSha256)fail('PRIVATE_BACKUP_AUDIO_INVALID');
        }
      } else {
        const { validateCaptureJournalBackup } = await import('./capture-journal.ts');
        const decode = async (name: string) => Promise.all(db.tables.find(t => t.name === name)!.rows.map(async row => ({ key: await decodePrivateValue(row.key), value: await decodePrivateValue(row.value) })));
        await validateCaptureJournalBackup(await decode('captures'), await decode('chunks'));
      }
    }
  }
  return { ...payload, sha256: input.sha256 };
}
