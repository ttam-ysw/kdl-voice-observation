import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { constants, copyFileSync, fsyncSync, lstatSync, mkdirSync, openSync, closeSync, chmodSync,
  readFileSync, readSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openMembers } from './m025-members.mjs';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
export const COLLECTION_RECOVERY_FILES = Object.freeze([
  'team-members.json', 'online-classrooms.sqlite', 'shared-materials.sqlite', 'online-interviews.sqlite',
]);
const MANIFEST = 'collection-snapshot.json', SCHEMA = 'kdl.collection.snapshot.v1';
export class CollectionRecoveryError extends Error {
  /** @param {string} code */
  constructor(code) { super('Collection recovery refused: ' + code); this.code = 'COLLECTION_RECOVERY_' + code; }
}
/** @param {unknown} value @param {string} code @returns {asserts value} */
const need = (value, code) => { if (!value) throw new CollectionRecoveryError(code); };
/** @param {string} path */
function info(path) {
  try { return lstatSync(path); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null; throw error; }
}
/** @param {string} parent @param {string} child */
function within(parent, child) {
  const name = relative(parent, child);
  return !name || !isAbsolute(name) && name !== '..' && !name.startsWith('../') && !name.startsWith('..\\');
}
/** @param {string | undefined} path @param {{existing?: boolean}} options @returns {string} */
function directory(path, { existing = true } = {}) {
  need(typeof path === 'string' && isAbsolute(path), 'ABSOLUTE_DIRECTORY_REQUIRED');
  path = resolve(path); let closest = null;
  for (let ancestor = path; ; ancestor = dirname(ancestor)) {
    const entry = info(ancestor);
    if (entry) { need(entry.isDirectory() && !entry.isSymbolicLink(), 'LINK_OR_NON_DIRECTORY'); closest ??= ancestor; }
    if (dirname(ancestor) === ancestor) break;
  }
  path = resolve(realpathSync(/** @type {string} */ (closest)), relative(/** @type {string} */ (closest), path));
  need(path !== parse(path).root && !within(realpathSync(repository), path), 'PRIVATE_DIRECTORY_REQUIRED');
  need(existing ? info(path)?.isDirectory() : !info(path), existing ? 'DIRECTORY_MISSING' : 'TARGET_EXISTS');
  return path;
}
/** @param {string} path */
function file(path) {
  const entry = info(path);
  need(entry?.isFile() && !entry.isSymbolicLink() && entry.nlink === 1, 'REGULAR_PRIVATE_FILE_REQUIRED');
  return /** @type {import('node:fs').Stats} */ (entry);
}
/** @param {string} path */
function fingerprint(path) {
  const entry = file(path), fd = openSync(path, 'r'), hash = createHash('sha256'), buffer = Buffer.alloc(65536);
  let bytes = 0;
  try { for (let count; (count = readSync(fd, buffer, 0, buffer.length, null)) > 0;) { hash.update(buffer.subarray(0, count)); bytes += count; } }
  finally { closeSync(fd); buffer.fill(0); }
  need(bytes === entry.size, 'FILE_CHANGED');
  return { bytes, sha256: hash.digest('hex') };
}
/** @param {string} path */
function quiescent(path) {
  for (const name of COLLECTION_RECOVERY_FILES.filter(name => name.endsWith('.sqlite')))
    for (const suffix of ['-wal', '-shm', '-journal']) need(!info(join(path, name + suffix)), 'STATE_NOT_QUIESCENT');
}
/** @param {string} path */
function databaseIntegrity(path) {
  // A read-only WAL handle leaves empty sidecars behind. query_only prevents SQL
  // writes while allowing SQLite to clean its temporary sidecars on close.
  const db = new DatabaseSync(path);
  try { db.exec('PRAGMA query_only=ON'); need(db.prepare('PRAGMA quick_check').all().every(row => Object.values(row)[0] === 'ok'), 'DATABASE_INVALID'); }
  finally { db.close(); }
}
/** @param {string} path */
function validatePayload(path) {
  openMembers(path).check();
  for (const name of COLLECTION_RECOVERY_FILES.filter(name => name.endsWith('.sqlite'))) databaseIntegrity(join(path, name));
}
/** @param {string} path */
function makeTarget(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  mkdirSync(path, { mode: 0o700 }); // Exclusive creation; never merges into an existing directory.
}
/** @param {string} path @param {string} text */
function durableFile(path, text) {
  writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
  const fd = openSync(path, 'r+'); try { fsyncSync(fd); } finally { closeSync(fd); }
}
/** @param {string} path @param {string} target @param {readonly string[]} names */
function copy(path, target, names) {
  for (const name of names) {
    file(join(path, name)); copyFileSync(join(path, name), join(target, name), constants.COPYFILE_EXCL);
    chmodSync(join(target, name), 0o600);
    const fd = openSync(join(target, name), 'r+'); try { fsyncSync(fd); } finally { closeSync(fd); }
  }
}

// Offline, selected collection data only. Does not stop services or copy keys/budgets.
/** @param {import('./types/persistent-state.ts').CollectionSnapshotOptions} options */
export function createCollectionSnapshot({ stateDirectory, targetDirectory, closed = false } = {}) {
  need(closed === true, 'CLOSED_STATE_CONFIRMATION_REQUIRED');
  const source = directory(stateDirectory), target = directory(targetDirectory, { existing: false });
  need(!within(source, target) && !within(target, source), 'DIRECTORIES_OVERLAP');
  quiescent(source);
  const files = COLLECTION_RECOVERY_FILES.map(name => ({ name, ...fingerprint(join(source, name)) }));
  validatePayload(source); quiescent(source);
  makeTarget(target); copy(source, target, COLLECTION_RECOVERY_FILES);
  for (const entry of files) {
    const current = fingerprint(join(source, entry.name)), saved = fingerprint(join(target, entry.name));
    need(current.sha256 === entry.sha256 && current.bytes === entry.bytes
      && saved.sha256 === entry.sha256 && saved.bytes === entry.bytes, 'FILE_CHANGED');
  }
  quiescent(source); validatePayload(target);
  const manifest = { schema: SCHEMA, coverage: 'COLLECTION_FIRST_THREE_DATA_ONLY',
    createdAt: new Date().toISOString(), nodeVersion: process.versions.node, files };
  // A failed partial copy has no sealed manifest and cannot be restored by this tool.
  durableFile(join(target, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  return verifyCollectionSnapshot(target);
}
/** @param {string} snapshotDirectory */
export function verifyCollectionSnapshot(snapshotDirectory) {
  const path = directory(snapshotDirectory);
  need(file(join(path, MANIFEST)).size <= 16384, 'MANIFEST_INVALID');
  // Offline manifest JSON keeps the original bounded, per-field checks. The
  // stored format declaration does not add a migration or a deep schema check.
  const manifest = /** @type {import('./types/persistent-state.ts').CollectionManifest} */ (JSON.parse(readFileSync(join(path, MANIFEST), 'utf8')));
  need(manifest?.schema === SCHEMA && manifest.coverage === 'COLLECTION_FIRST_THREE_DATA_ONLY'
    && Array.isArray(manifest.files) && manifest.files.length === COLLECTION_RECOVERY_FILES.length, 'MANIFEST_INVALID');
  need(manifest.files.every(entry => entry && typeof entry === 'object' && !Array.isArray(entry)), 'MANIFEST_INVALID');
  need(new Set(manifest.files.map(entry => entry.name)).size === COLLECTION_RECOVERY_FILES.length, 'MANIFEST_INVALID');
  need(readdirSync(path).every(name => name === MANIFEST || COLLECTION_RECOVERY_FILES.includes(name)), 'UNEXPECTED_FILE');
  for (const entry of manifest.files) {
    need(COLLECTION_RECOVERY_FILES.includes(entry.name) && Number.isSafeInteger(entry.bytes) && entry.bytes > 0
      && typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/.test(entry.sha256), 'MANIFEST_INVALID');
    const actual = fingerprint(join(path, entry.name));
    need(actual.bytes === entry.bytes && actual.sha256 === entry.sha256, 'HASH_MISMATCH');
  }
  quiescent(path); validatePayload(path);
  return { schema: SCHEMA, coverage: manifest.coverage, verified: true, fileCount: manifest.files.length,
    manifestSha256: fingerprint(join(path, MANIFEST)).sha256 };
}
/** @param {import('./types/persistent-state.ts').CollectionRestoreOptions} options */
export function restoreCollectionSnapshot({ snapshotDirectory, targetDirectory } = {}) {
  const source = directory(snapshotDirectory), target = directory(targetDirectory, { existing: false });
  need(!within(source, target) && !within(target, source), 'DIRECTORIES_OVERLAP');
  const verified = verifyCollectionSnapshot(source);
  makeTarget(target); copy(source, target, COLLECTION_RECOVERY_FILES);
  const manifest = /** @type {import('./types/persistent-state.ts').CollectionManifest} */ (JSON.parse(readFileSync(join(source, MANIFEST), 'utf8')));
  for (const entry of manifest.files) {
    const actual = fingerprint(join(target, entry.name));
    need(actual.bytes === entry.bytes && actual.sha256 === entry.sha256, 'FILE_CHANGED');
  }
  validatePayload(target);
  durableFile(join(target, 'collection-restore.json'), JSON.stringify({ ...verified, restoredAt: new Date().toISOString() }, null, 2) + '\n');
  return { ...verified, restored: true };
}
