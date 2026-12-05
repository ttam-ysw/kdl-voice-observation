import { DatabaseSync } from 'node:sqlite';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** This proves exclusion of SQL writes to these actual files while held. It does
 * not stop an external process, protect arbitrary filesystem writes or include
 * undiscovered files/devices in a whole-system consistency claim. */
export interface SqliteStorageFenceLease {
  readonly schema: 'kdl.collection.sqlite-storage-fence.v1';
  readonly scope: 'enumerated-sqlite-files';
  readonly wholeSystemConsistency: false;
  readonly mode: 'sqlite-begin-immediate';
  readonly canonicalPaths: readonly string[];
  assertCurrent(): void;
}
interface Identity { path: string; dev: number; ino: number }
interface FenceRecord {
  held: boolean;
  closing: boolean;
  readers: number;
  drained: (() => void) | undefined;
  lease: SqliteStorageFenceLease;
  handles: { identity: Identity; database: DatabaseSync }[];
}
const live = new WeakMap<object, FenceRecord>();
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
const key = (path: string): string => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
function identity(value: unknown): Identity {
  if (typeof value !== 'string' || !isAbsolute(value)) fail('SQLITE_STORAGE_FENCE_PATH_INVALID');
  const path = resolve(value);
  let current = path;
  try {
    for (;;) {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink() || (current === path ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())) fail('SQLITE_STORAGE_FENCE_PATH_INVALID');
      const parent = dirname(current); if (parent === current) break; current = parent;
    }
    if (key(realpathSync(path)) !== key(path)) fail('SQLITE_STORAGE_FENCE_PATH_INVALID');
    const stat = lstatSync(path);
    return { path, dev: stat.dev, ino: stat.ino };
  } catch { fail('SQLITE_STORAGE_FENCE_PATH_INVALID'); }
}
function sidecars(path: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { lstatSync(path + suffix); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; fail('SQLITE_STORAGE_FENCE_PATH_INVALID'); }
    identity(path + suffix);
  }
}
function current(value: unknown): FenceRecord {
  const record = value && typeof value === 'object' ? live.get(value) : undefined;
  if (!record) fail('SQLITE_STORAGE_FENCE_PROOF_INVALID');
  if (!record.held) fail('SQLITE_STORAGE_FENCE_PROOF_LOST');
  for (const entry of record.handles) {
    try {
      const actual = identity(entry.identity.path);
      sidecars(entry.identity.path);
      if (!entry.database.isTransaction || actual.dev !== entry.identity.dev || actual.ino !== entry.identity.ino) fail('SQLITE_STORAGE_FENCE_PROOF_LOST');
    } catch { fail('SQLITE_STORAGE_FENCE_PROOF_LOST'); }
  }
  return record;
}

/** A serialized report/lease copy cannot establish that any lock is still held. */
export function assertSqliteStorageFenceCurrent(proof: unknown): readonly string[] {
  return current(proof).lease.canonicalPaths;
}

/** Keep the original live SQL locks across an explicitly registered async read.
 * The enclosing fence waits for already-started reads even if its work fails. */
export async function withSqliteStorageFenceRead<T>(proof: unknown, work: (lease: SqliteStorageFenceLease) => Promise<T>): Promise<T> {
  const record = current(proof);
  if (record.closing) fail('SQLITE_STORAGE_FENCE_CLOSING');
  record.readers++;
  try { const result = await work(record.lease); current(proof); return result; }
  finally { record.readers--; if (!record.readers) record.drained?.(); }
}

/** Acquire real SQLite write reservations on every enumerated original file.
 * Read-only backup connections remain usable in WAL and rollback modes. No DDL,
 * journal-mode switch, checkpoint, commit, provider call or process stop occurs. */
export async function withSqliteStorageFence<T>({ paths, work }: {
  paths: readonly string[]; work: (lease: SqliteStorageFenceLease) => Promise<T>;
}): Promise<T> {
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 64 || typeof work !== 'function') fail('SQLITE_STORAGE_FENCE_ARGUMENT_INVALID');
  const identities = paths.map(identity).sort((left, right) => key(left.path).localeCompare(key(right.path)));
  if (new Set(identities.map(entry => key(entry.path))).size !== identities.length
    || new Set(identities.map(entry => `${entry.dev}:${entry.ino}`)).size !== identities.length) fail('SQLITE_STORAGE_FENCE_DUPLICATE_PATH');
  const handles: FenceRecord['handles'] = [];
  const lease: SqliteStorageFenceLease = Object.freeze({
    schema: 'kdl.collection.sqlite-storage-fence.v1' as const, scope: 'enumerated-sqlite-files' as const,
    wholeSystemConsistency: false as const, mode: 'sqlite-begin-immediate' as const,
    canonicalPaths: Object.freeze(identities.map(entry => entry.path)),
    assertCurrent() { current(lease); },
  });
  const record: FenceRecord = { held: true, closing: false, readers: 0, drained: undefined, lease, handles };
  live.set(lease, record);
  try {
    for (const original of identities) {
      let database: DatabaseSync | undefined;
      try {
        sidecars(original.path);
        // mode=rw prevents creation if the original disappears during open.
        const url = pathToFileURL(original.path); url.search = '?mode=rw';
        database = new DatabaseSync(url.href);
        database.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
        database.prepare('PRAGMA schema_version').get();
        const after = identity(original.path);
        if (after.dev !== original.dev || after.ino !== original.ino) fail('SQLITE_STORAGE_FENCE_PROOF_LOST');
        handles.push({ identity: original, database }); database = undefined;
      } catch (error) {
        if (database) { try { if (database.isTransaction) database.exec('ROLLBACK'); } finally { database.close(); } }
        if (/locked|busy/i.test((error as Error).message)) fail('SQLITE_STORAGE_FENCE_BUSY');
        if ((error as { code?: string }).code?.startsWith('SQLITE_STORAGE_FENCE_')) throw error;
        fail('SQLITE_STORAGE_FENCE_DATABASE_INVALID');
      }
    }
    current(lease);
    const result = await work(lease); current(lease); return result;
  } finally {
    record.closing = true;
    if (record.readers) await new Promise<void>(done => { record.drained = done; });
    record.held = false;
    // Always release every acquired reservation if a later file was busy.
    const failures: unknown[] = [];
    for (const entry of handles.reverse()) {
      try { if (entry.database.isTransaction) entry.database.exec('ROLLBACK'); } catch (error) { failures.push(error); }
      try { entry.database.close(); } catch (error) { failures.push(error); }
    }
    if (failures.length) fail('SQLITE_STORAGE_FENCE_RELEASE_FAILED');
  }
}
