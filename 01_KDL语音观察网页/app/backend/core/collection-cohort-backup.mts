import { createHash } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { chmod, lstat, mkdir, open, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical as canonicalCommand } from '../../data/value.mjs';
import { withFrozenRead } from './writer-maintenance.mjs';
import type { MaintenanceInventory } from './writer-maintenance.mjs';
import { withWriterInventoryReview } from './writer-inventory.mjs';
import type { WriterInventoryReview } from './writer-inventory.mjs';
import { withSqliteStorageFence } from './sqlite-storage-fence.mjs';
import { createConsistentCollectionBackup, verifyConsistentCollectionBackup, restoreConsistentCollectionBackup } from './collection-consistent-backup.mjs';
import { withVerifiedCollectionStop } from './writer-stop-verification.mjs';
import { createCollectionRecoveryHold } from './recovery-isolation.mjs';
import { assertBrowserStopProofCurrent } from './browser-stop-verification.mjs';
import { withCollectionBackupSourceScope } from './collection-backup-source-scope.mjs';

const SCHEMA = 'kdl.collection.cohort-backup.v1';
const MANIFEST = 'collection-cohort-backup.json';
const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const DATABASES = ['online-classrooms.sqlite', 'shared-materials.sqlite', 'online-interviews.sqlite', 'online-evidence.sqlite', 'classroom-guidance.sqlite', '.collection-asr-jobs.sqlite'];
const ACK = '.collection-asr-first-text-acks.sqlite';
const BROWSER_DATABASES = ['kdl-observation-data-v1', 'kdl-m014-tasks-v1', 'kdl-interviews-v1', 'kdl-fusion-workbench-v1', 'kdl-session-navigation-v1', 'kdl-fusion-derived-v1', 'kdl-fusion-guidance-v1', 'kdl-short-capture-journal-v1', 'kdl-command-journal-v1'];
const EXCLUSIONS = ['unregistered-legacy-pages', 'other-browser-profiles-and-origins', 'offline-or-other-devices', 'server-and-worker-writers'];
const LIMITATIONS = ['inventory-is-enumerated-not-worldwide-discovery', 'browser-files-are-collected-snapshots-not-live-remote-locks', 'unmanaged-json-and-unknown-writers-not-proven-stopped', 'production-selection-remains-blocked'];
const hash = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const participantIdentifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value);
const browserFile = (participantId: string): string => 'browsers/' + hash(participantId) + '.json';
const canonical = (value: unknown): string => JSON.stringify(value, (_name, item: unknown) => object(item) ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item);
const same = (left: unknown, right: unknown): boolean => canonical(left) === canonical(right);
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
function need(value: unknown, code = 'COHORT_BACKUP_INVALID'): asserts value { if (!value) fail(code); }
function exact(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> { need(object(value) && Object.keys(value).sort().join(',') === [...fields].sort().join(',')); }
const key = (value: string): string => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
function inside(root: string, path: string): boolean { const part = relative(key(root), key(path)); return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep); }
function validName(name: string): boolean { return name.length > 0 && !name.includes('\\') && !name.startsWith('/') && name.split('/').every(part => part && part !== '.' && part !== '..' && !/[\x00-\x1f<>:"|?*]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)); }
async function noLinks(path: string, allowMissing = false): Promise<void> {
  need(isAbsolute(path)); let current = parse(path).root;
  for (const part of relative(current, path).split(/[\\/]/).filter(Boolean)) {
    current = resolve(current, part);
    try { need(!(await lstat(current)).isSymbolicLink(), 'COHORT_BACKUP_PATH_INVALID'); }
    catch (error) { if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  }
}
async function bytes(path: string): Promise<Buffer> {
  await noLinks(path); const before = await lstat(path); need(before.isFile() && before.nlink === 1, 'COHORT_BACKUP_PATH_INVALID');
  const result = await readFile(path), after = await lstat(path);
  need(before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeMs === after.mtimeMs && after.nlink === 1 && !after.isSymbolicLink(), 'COHORT_BACKUP_SOURCE_CHANGED');
  return result;
}
async function writeNew(path: string, data: Uint8Array): Promise<void> {
  await noLinks(path, true); await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const handle = await open(path, 'wx', 0o600); try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
}
async function newDirectory(path: string, forbidden: readonly string[]): Promise<string> {
  need(isAbsolute(path)); const target = resolve(path); await noLinks(target, true);
  need([...forbidden, REPOSITORY].every(source => !inside(source, target) && !inside(target, source)), 'COHORT_BACKUP_PATH_OVERLAP');
  await noLinks(dirname(target)); need((await lstat(dirname(target))).isDirectory()); await mkdir(target, { mode: 0o700 }); await chmod(target, 0o700); return target;
}
async function inspectNewDirectory(path: string, forbidden: readonly string[]): Promise<void> {
  need(typeof path === 'string' && isAbsolute(path)); const target = resolve(path); await noLinks(target, true);
  need([...forbidden, REPOSITORY].every(source => !inside(source, target) && !inside(target, source)), 'COHORT_BACKUP_PATH_OVERLAP');
  await noLinks(dirname(target)); need((await lstat(dirname(target))).isDirectory());
  try { await lstat(target); fail('COHORT_BACKUP_TARGET_EXISTS'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
async function tree(directory: string): Promise<Record<string, { sha256: string; size: number }>> {
  const result: Record<string, { sha256: string; size: number }> = Object.create(null) as Record<string, { sha256: string; size: number }>;
  async function walk(at: string): Promise<void> { for (const entry of await readdir(resolve(directory, at), { withFileTypes: true })) {
    const name = at ? at + '/' + entry.name : entry.name; need(validName(name)); await noLinks(resolve(directory, name));
    if (entry.isDirectory()) await walk(name); else { need(entry.isFile()); const data = await bytes(resolve(directory, name)); result[name] = { sha256: hash(data), size: data.length }; }
  } }
  await walk(''); return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

/** Only validates an already collected archive. No JSON value grants a live browser lock. */
export function verifyCollectedBrowserSnapshot(input: unknown): { origin: string; epoch: string; sha256: string; missing: string[]; verification: 'transport-and-first-text-links'; remoteContinuingQuiescence: false } {
  exact(input, ['format', 'origin', 'createdAt', 'consistency', 'proof', 'storage', 'localMetadata', 'firstTextReceipts', 'sha256']);
  need(input.format === 'kdl.private-browser-backup.v3' && typeof input.origin === 'string' && Number.isFinite(Date.parse(String(input.createdAt))) && input.consistency === 'owned-managed-cohort-quiescent' && digest(input.sha256));
  exact(input.proof, ['schema', 'scope', 'origin', 'epoch', 'preparedAt', 'excluded']);
  need(input.proof.schema === 'kdl.origin-write-proof.v1' && input.proof.scope === 'owned-managed-cohort' && input.proof.origin === input.origin && typeof input.proof.epoch === 'string' && input.proof.epoch.length > 0 && input.proof.epoch.length <= 200 && same(input.proof.excluded, EXCLUSIONS) && Number.isFinite(Date.parse(String(input.proof.preparedAt))));
  const saved = input.storage; exact(saved, ['format', 'origin', 'createdAt', 'consistency', 'crossDatabaseConsistency', 'databases', 'missing', 'sha256']);
  need(saved.format === 'kdl.private-browser-backup.v2' && saved.origin === input.origin && Number.isFinite(Date.parse(String(saved.createdAt))) && saved.consistency === 'per-database-transactions' && saved.crossDatabaseConsistency === 'not-established' && Array.isArray(saved.databases) && Array.isArray(saved.missing) && digest(saved.sha256));
  const { sha256: innerSha, ...inner } = saved; need(hash(JSON.stringify(inner)) === innerSha, 'COHORT_BROWSER_CHECKSUM_MISMATCH');
  const catalog = new Map<string, Map<string, unknown[]>>(), names = new Set<string>();
  for (const db of saved.databases) {
    exact(db, ['name', 'version', 'tables']); need(typeof db.name === 'string' && BROWSER_DATABASES.includes(db.name) && !names.has(db.name) && db.version === 1 && Array.isArray(db.tables) && db.tables.length > 0); names.add(db.name);
    const tables = new Map<string, unknown[]>(); catalog.set(db.name, tables);
    for (const table of db.tables) {
      exact(table, ['name', 'keyPath', 'autoIncrement', 'indexes', 'rows']); need(typeof table.name === 'string' && !tables.has(table.name) && table.autoIncrement === false && Array.isArray(table.indexes) && Array.isArray(table.rows));
      const indices = new Set<string>(); for (const index of table.indexes) { exact(index, ['name', 'keyPath', 'unique', 'multiEntry']); need(typeof index.name === 'string' && !indices.has(index.name) && typeof index.unique === 'boolean' && index.multiEntry === false); indices.add(index.name); }
      const rows: unknown[] = []; for (const row of table.rows) { exact(row, ['key', 'value']); decodeValue(row.key); rows.push(decodeValue(row.value)); } tables.set(table.name, rows);
    }
    checkBrowserSchema(db);
  }
  need(saved.missing.every(name => typeof name === 'string' && BROWSER_DATABASES.includes(name) && !names.has(name)) && new Set(saved.missing).size === saved.missing.length && names.size + saved.missing.length === 9);
  need(Array.isArray(input.localMetadata) && Array.isArray(input.firstTextReceipts)); const localKeys = new Set<string>();
  for (const row of input.localMetadata) {
    exact(row, ['key', 'value', 'sha256']); need(typeof row.key === 'string' && typeof row.value === 'string' && !localKeys.has(row.key) && row.sha256 === hash(row.value)); localKeys.add(row.key);
    if (row.key === 'kdl-online-device-id') need(/^device-[A-Za-z0-9_-]{1,160}$/.test(row.value));
    else if (row.key === 'kdl-microphone-input-v1') { const value: unknown = JSON.parse(row.value); exact(value, ['deviceId', 'label', 'version']); need(value.version === 1 && typeof value.deviceId === 'string' && value.deviceId.trim() && value.deviceId.length <= 1024 && !['default', 'communications'].includes(value.deviceId) && typeof value.label === 'string' && value.label.length <= 256); }
    else {
      need(/^kdl-online-capture:[A-Za-z0-9_-]{1,160}:[A-Za-z0-9_-]{1,160}$/.test(row.key)); const value: unknown = JSON.parse(row.value); need(object(value));
      need(['captureId', 'beginOperationId', 'finishOperationId', 'studentIds', 'deviceId', 'state'].every(name => Object.hasOwn(value, name)) && Object.keys(value).every(name => ['captureId', 'beginOperationId', 'finishOperationId', 'studentIds', 'deviceId', 'state', 'finishRejected'].includes(name)) && ['captureId', 'beginOperationId', 'finishOperationId', 'deviceId'].every(name => typeof value[name] === 'string' && value[name].length > 0 && value[name].length <= 200) && Array.isArray(value.studentIds) && value.studentIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 200) && new Set(value.studentIds).size === value.studentIds.length && ['requesting', 'reserved', 'rejected'].includes(String(value.state)) && (value.finishRejected === undefined || typeof value.finishRejected === 'boolean'));
    }
  }
  const sources = new Map<string, Record<string, unknown>>();
  for (const row of catalog.get(BROWSER_DATABASES[0]!)?.get('sessions') ?? []) { need(object(row) && typeof row.sessionId === 'string' && object(row.snapshot) && object(row.snapshot.session) && row.snapshot.session.activeCapture === null && Array.isArray(row.receipts), 'COHORT_BROWSER_UNSETTLED'); sources.set(row.sessionId, row); }
  for (const row of catalog.get('kdl-interviews-v1')?.get('sessions') ?? []) need(object(row) && Array.isArray(row.segments) && !['starting', 'recording'].includes(String(row.status)) && !row.segments.some(segment => object(segment) && segment.state === 'open'), 'COHORT_BROWSER_UNSETTLED');
  for (const row of catalog.get('kdl-short-capture-journal-v1')?.get('captures') ?? []) need(object(row) && !['recording', 'save-intent', 'cancel-intent'].includes(String(row.status)), 'COHORT_BROWSER_UNSETTLED');
  const receipts: unknown[] = [];
  for (const row of catalog.get('kdl-m014-tasks-v1')?.get('sessions') ?? []) {
    need(object(row) && typeof row.sessionId === 'string' && Array.isArray(row.tasks));
    for (const task of row.tasks) {
      need(object(task) && !['responded', 'save-text-unknown', 'manual-received', 'failure-received', 'uploading', 'processing', 'reserving'].includes(String(task.state)), 'COHORT_BROWSER_UNSETTLED');
      if (task.state !== 'completed' || !object(task.command)) continue;
      const command = task.command, source = sources.get(row.sessionId); need(source && identifier(command.operationId) && identifier(command.draftId) && identifier(task.id) && identifier(task.attemptId) && command.draftId === task.draftId && command.attemptId === task.attemptId && typeof command.text === 'string' && /\S/.test(command.text) && (command.type === 'asrResult' && command.expectedAsrGeneration === task.generation || command.type === 'manualText' && command.confirmed === true && typeof command.confirmedAudioMissing === 'boolean'), 'COHORT_BROWSER_FIRST_TEXT_INVALID');
      const receipt = (source.receipts as unknown[]).find(value => object(value) && value.operationId === command.operationId), fingerprint = canonicalCommand(command);
      need(typeof fingerprint === 'string' && object(receipt) && same(receipt.fingerprint, { algorithm: 'sha256', value: hash(fingerprint) }), 'COHORT_BROWSER_FIRST_TEXT_INVALID');
      const snapshot = source.snapshot as Record<string, unknown>, session = snapshot.session as Record<string, unknown>;
      const originals = [...(Array.isArray(snapshot.records) ? snapshot.records : []), ...(Array.isArray(session.pendingCaptures) ? session.pendingCaptures : [])];
      need(originals.some(value => object(value) && value.rawText === command.text && (value.sourceAttemptId === task.attemptId || value.draftId === task.draftId && (value.selectedAttemptId ?? value.currentAttemptId) === task.attemptId)), 'COHORT_BROWSER_FIRST_TEXT_INVALID');
      receipts.push({ sessionId: row.sessionId, taskId: task.id, operationId: command.operationId, sourceAttemptId: task.attemptId, textSha256: hash(command.text) });
    }
  }
  need(same(receipts, input.firstTextReceipts), 'COHORT_BROWSER_FIRST_TEXT_INVALID');
  const { sha256, ...payload } = input; need(hash(JSON.stringify(payload)) === sha256, 'COHORT_BROWSER_CHECKSUM_MISMATCH');
  return { origin: input.origin, epoch: input.proof.epoch, sha256, missing: saved.missing as string[], verification: 'transport-and-first-text-links', remoteContinuingQuiescence: false };
}

function decodeValue(input: unknown, depth = 0): unknown {
  need(depth < 100 && object(input) && typeof input.kind === 'string', 'COHORT_BROWSER_VALUE_INVALID');
  const child = (value: unknown) => decodeValue(value, depth + 1);
  if (input.kind === 'null' || input.kind === 'undefined') { exact(input, ['kind']); return input.kind === 'null' ? null : undefined; }
  if (input.kind === 'string' || input.kind === 'boolean') { exact(input, ['kind', 'value']); need(typeof input.value === input.kind); return input.value; }
  if (input.kind === 'number') { exact(input, ['kind', 'value']); need(typeof input.value === 'string' && (['NaN', 'Infinity', '-Infinity', '-0'].includes(input.value) || String(Number(input.value)) === input.value)); return Number(input.value); }
  if (input.kind === 'bigint') { exact(input, ['kind', 'value']); need(typeof input.value === 'string' && /^-?(0|[1-9][0-9]*)$/.test(input.value)); return BigInt(input.value); }
  if (input.kind === 'date') { exact(input, ['kind', 'value']); need(typeof input.value === 'string' && Number.isFinite(Date.parse(input.value))); return new Date(input.value); }
  if (input.kind === 'array') { exact(input, ['kind', 'values']); need(Array.isArray(input.values)); return input.values.map(child); }
  if (input.kind === 'object') { exact(input, ['kind', 'entries']); need(Array.isArray(input.entries)); const names = new Set<string>(); return Object.fromEntries(input.entries.map(value => { need(Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && !names.has(value[0])); names.add(value[0]); return [value[0], child(value[1])]; })); }
  need(typeof input.base64 === 'string' && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.base64), 'COHORT_BROWSER_VALUE_INVALID'); const raw = Buffer.from(input.base64, 'base64'); need(raw.toString('base64') === input.base64);
  if (input.kind === 'buffer') { exact(input, ['kind', 'base64']); return raw; }
  if (input.kind === 'blob') { exact(input, ['kind', 'base64', 'mimeType', 'sha256']); need(typeof input.mimeType === 'string' && input.sha256 === hash(raw)); return raw; }
  exact(input, ['kind', 'base64', 'type', 'byteOffset', 'byteLength']);
  const views: Record<string, number> = { Int8Array: 1, Uint8Array: 1, Uint8ClampedArray: 1, Int16Array: 2, Uint16Array: 2, Int32Array: 4, Uint32Array: 4, Float32Array: 4, Float64Array: 8, BigInt64Array: 8, BigUint64Array: 8, DataView: 1 };
  need(input.kind === 'view' && typeof input.type === 'string' && Object.hasOwn(views, input.type) && Number.isSafeInteger(input.byteOffset) && Number(input.byteOffset) >= 0 && Number.isSafeInteger(input.byteLength) && Number(input.byteLength) >= 0 && Number(input.byteOffset) + Number(input.byteLength) <= raw.length && Number(input.byteOffset) % views[input.type]! === 0 && Number(input.byteLength) % views[input.type]! === 0); return raw.subarray(Number(input.byteOffset), Number(input.byteOffset) + Number(input.byteLength));
}
function checkBrowserSchema(db: Record<string, unknown>): void {
  const ix = (name: string, keyPath: string | string[], unique = false) => ({ name, keyPath, unique, multiEntry: false });
  const table = (name: string, keyPath: string | string[] | null, indexes: unknown[] = []) => ({ name, keyPath, autoIncrement: false, indexes });
  const catalog: Record<string, unknown[]> = {
    'kdl-observation-data-v1': [table('sessions', 'sessionId'), table('bytes', 'key', [ix('sessionId', 'sessionId')]), table('identities', 'finalizeId', [ix('capture', ['sessionId', 'captureOrder'], true), ix('sequence', ['sessionId', 'sequence'], true), ix('recordId', 'recordId', true)])],
    'kdl-m014-tasks-v1': [table('sessions', 'sessionId')], 'kdl-interviews-v1': [table('sessions', ['scope', 'id'], [ix('scope', 'scope')]), table('chunks', ['scope', 'interviewId', 'sequence'], [ix('session', ['scope', 'interviewId']), ix('identity', ['scope', 'interviewId', 'id'], true)])],
    'kdl-fusion-workbench-v1': [table('accounts', null)], 'kdl-session-navigation-v1': [table('navigation', null)], 'kdl-fusion-derived-v1': [table('bindings', 'localSessionId'), table('acknowledgments', 'eventId')], 'kdl-fusion-guidance-v1': [table('classes', 'key')],
    'kdl-short-capture-journal-v1': [table('captures', 'key', [ix('scope', ['binding.ownerId', 'binding.classId', 'binding.sessionId'])]), table('chunks', ['key', 'sequence'], [ix('capture', 'key')])], 'kdl-command-journal-v1': [table('commands', 'id', [ix('actorId', 'actorId'), ix('slotKey', 'slotKey', true)])],
  };
  const shape = (tables: unknown[]) => tables.map(item => { need(object(item) && Array.isArray(item.indexes)); const { rows: _rows, ...schema } = item; return { ...schema, indexes: [...item.indexes].sort((a, b) => String((a as Record<string, unknown>).name).localeCompare(String((b as Record<string, unknown>).name))) }; }).sort((a, b) => String((a as Record<string, unknown>).name).localeCompare(String((b as Record<string, unknown>).name)));
  need(typeof db.name === 'string' && same(shape(db.tables as unknown[]), shape(catalog[db.name]!)), 'COHORT_BROWSER_SCHEMA_CHANGED');
}

export interface CohortBrowserSnapshotInput { participantId: string; filePath: string; expectedSha256: string; reviewOperationId: string; reviewEpoch: number; rosterSha256: string }
interface BrowserEntry { participantId: string; origin: string; profileId?: string; file: string; sourceSha256: string; size: number; archiveSha256: string; snapshotEpoch: string; reviewOperationId: string; reviewEpoch: number; rosterSha256: string; verification: 'transport-and-first-text-links'; remoteContinuingQuiescence: false; missing: string[] }
interface ExternalEntry { sourcePath: string; file: string; logicalSha256: string }
export interface CollectionCohortBackupManifest {
  schema: typeof SCHEMA; scope: 'enumerated-inventory-partial'; wholeSystemConsistency: false; productionSelected: false; remoteContinuingQuiescence: false; createdAt: string;
  review: WriterInventoryReview;
  assessment: { allSystemSealable: false; unresolved: { participantId: string; code: string }[]; limitations: string[] };
  backend: { directory: 'backend'; manifestSha256: string; operationId: string; epoch: number; rosterHash: string };
  storageFence: { schema: string; scope: string; mode: string; canonicalPaths: readonly string[]; wholeSystemConsistency: false };
  browserSnapshots: BrowserEntry[]; externalSnapshots: ExternalEntry[]; files: Record<string, { sha256: string; size: number }>;
}
function reviewBinding(plan: WriterInventoryReview, lease: { inventory: { stateDirectory: string }; dataNamespace: string; origin: string; operationId: string }): void {
  need(plan.operationId === lease.operationId && plan.dataNamespace === lease.dataNamespace && plan.origin === lease.origin && key(plan.stateDirectory) === key(lease.inventory.stateDirectory), 'COHORT_BACKUP_REVIEW_MISMATCH');
}
function sqlHash(db: DatabaseSync): string {
  need(db.prepare('PRAGMA integrity_check').all().every(row => row.integrity_check === 'ok') && db.prepare('PRAGMA foreign_key_check').all().length === 0, 'COHORT_EXTERNAL_DATABASE_INVALID');
  const schema = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' OR name='sqlite_sequence' ORDER BY type,name").all(), output = createHash('sha256').update(canonical(schema));
  const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  for (const row of schema.filter(value => value.type === 'table')) {
    const name = String(row.name), pk = db.prepare('PRAGMA table_info(' + quote(name) + ')').all().filter(column => Number(column.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk));
    const statement = db.prepare('SELECT * FROM ' + quote(name) + ' ORDER BY ' + (pk.length ? pk.map(column => quote(String(column.name))).join(',') : 'rowid')); statement.setReadBigInts(true); output.update(name + '\n');
    for (const item of statement.iterate()) output.update(JSON.stringify(Object.entries(item).map(([column, value]) => [column, value instanceof Uint8Array ? ['blob', value.length, hash(value)] : typeof value === 'bigint' ? ['integer', value.toString()] : [value === null ? 'null' : typeof value, value]])) + '\n');
  }
  return output.update(canonical(db.prepare('PRAGMA user_version').get())).digest('hex');
}
function browserKind(value: string): boolean { return ['legacy-client', 'offline-device', 'managed-browser'].includes(value); }
function assess(plan: WriterInventoryReview, entries: readonly BrowserEntry[]): CollectionCohortBackupManifest['assessment'] {
  const unresolved = plan.unresolved.map(value => ({ participantId: value.participantId, code: value.code }));
  for (const participant of plan.participants.filter(value => browserKind(value.kind))) {
    const entry = entries.find(value => value.participantId === participant.id);
    unresolved.push({ participantId: participant.id, code: entry ? 'REMOTE_CONTINUING_QUIESCENCE_UNPROVEN' : 'BROWSER_SNAPSHOT_MISSING' });
    if (entry?.missing.length) unresolved.push({ participantId: participant.id, code: 'BROWSER_DATABASES_MISSING' });
  }
  return { allSystemSealable: false, unresolved: unresolved.sort((a, b) => a.participantId.localeCompare(b.participantId) || a.code.localeCompare(b.code)).filter((value, i, all) => !i || !same(value, all[i - 1])), limitations: [...LIMITATIONS] };
}

interface PreparedSources {
  snapshots: { input: CohortBrowserSnapshotInput; data: Buffer; entry: BrowserEntry }[];
  ownPaths: string[]; external: string[];
}
async function prepareSources(plan: WriterInventoryReview, inventory: MaintenanceInventory, targetDirectory: string,
  browserSnapshots: readonly CohortBrowserSnapshotInput[], externalSqlitePaths: readonly string[],extended=false): Promise<PreparedSources> {
  need(object(inventory) && typeof inventory.stateDirectory === 'string' && isAbsolute(inventory.stateDirectory));
  for (const [field, path] of Object.entries(inventory)) need(['stateDirectory', 'budgetPath', 'authorizationPath', 'activationPath', 'ackDatabasePath'].includes(field) && typeof path === 'string' && isAbsolute(path));
  need(Array.isArray(browserSnapshots) && Array.isArray(externalSqlitePaths));
  const snapshots: PreparedSources['snapshots'] = [], ids = new Set<string>(), sources = new Set<string>();
  for (const input of browserSnapshots) {
    need(object(input) && Object.keys(input).sort().join(',') === ['participantId', 'filePath', 'expectedSha256', 'reviewOperationId', 'reviewEpoch', 'rosterSha256'].sort().join(',') && participantIdentifier(input.participantId) && typeof input.filePath === 'string' && isAbsolute(input.filePath) && digest(input.expectedSha256) && input.reviewOperationId === plan.operationId && input.reviewEpoch === plan.epoch && input.rosterSha256 === plan.rosterSha256 && !ids.has(input.participantId) && !sources.has(key(input.filePath)), 'COHORT_BACKUP_BROWSER_BINDING_MISMATCH');
    const participant = plan.participants.find(value => value.id === input.participantId); need(participant && browserKind(participant.kind), 'COHORT_BACKUP_BROWSER_BINDING_MISMATCH');
    ids.add(input.participantId); sources.add(key(input.filePath)); const data = await bytes(input.filePath); need(hash(data) === input.expectedSha256, 'COHORT_BACKUP_PIN_MISMATCH');
    const saved = verifyCollectedBrowserSnapshot(JSON.parse(data.toString('utf8'))); need(saved.origin === (participant.origin ?? plan.origin), 'COHORT_BACKUP_BROWSER_BINDING_MISMATCH');
    const pinned: CohortBrowserSnapshotInput = { participantId: input.participantId, filePath: input.filePath, expectedSha256: input.expectedSha256, reviewOperationId: plan.operationId, reviewEpoch: plan.epoch, rosterSha256: plan.rosterSha256 };
    snapshots.push({ input: pinned, data, entry: { participantId: participant.id, origin: saved.origin, ...(participant.profileId === undefined ? {} : { profileId: participant.profileId }), file: browserFile(participant.id), sourceSha256: input.expectedSha256, size: data.length, archiveSha256: saved.sha256, snapshotEpoch: saved.epoch, reviewOperationId: plan.operationId, reviewEpoch: plan.epoch, rosterSha256: plan.rosterSha256, verification: saved.verification, remoteContinuingQuiescence: false, missing: saved.missing } });
  }
  // This child remains the original v1 format. Its explicit external-binding
  // restrictions must fail before changing maintenance admission as well.
  if (inventory.budgetPath&&!extended) need(inside(inventory.stateDirectory, inventory.budgetPath), 'UNVERIFIED_EXTERNAL_BUDGET_WRITERS');
  if (inventory.ackDatabasePath&&!extended) need(inside(inventory.stateDirectory, inventory.ackDatabasePath), 'COLLECTION_BACKUP_UNVERIFIED_EXTERNAL_WRITER');
  const ownPaths = DATABASES.map(name => resolve(inventory.stateDirectory, name)), ack = inventory.ackDatabasePath ?? resolve(inventory.stateDirectory, ACK);
  if (inventory.ackDatabasePath || (await readdir(inventory.stateDirectory)).includes(ACK)) ownPaths.push(ack);
  if (inventory.budgetPath) ownPaths.push(inventory.budgetPath);
  const external: string[] = [], allPaths = new Set(ownPaths.map(key));
  for (const path of externalSqlitePaths) {
    need(typeof path === 'string' && isAbsolute(path) && !allPaths.has(key(path)) && plan.participants.some(participant => participant.kind === 'external-process' && participant.resourcePaths?.some(value => key(value) === key(path))), 'COHORT_BACKUP_EXTERNAL_BINDING_MISMATCH');
    allPaths.add(key(path)); external.push(resolve(path));
  }
  for (const path of [...ownPaths, ...external]) { await noLinks(path); const info = await lstat(path); need(info.isFile() && info.nlink === 1, 'COHORT_BACKUP_PATH_INVALID'); }
  await inspectNewDirectory(targetDirectory, [plan.stateDirectory, ...snapshots.map(value => value.input.filePath), ...ownPaths, ...external]);
  return { snapshots, ownPaths, external };
}

/** Read-only admission planning; never creates a target, freezes a runtime or
 * acquires a SQL write reservation. All inputs are checked again during capture. */
export async function preflightCollectionCohortBackup({ review, inventory, dataNamespace, origin, targetDirectory, browserSnapshots = [], externalSqlitePaths = [] }: {
  review: unknown; inventory: MaintenanceInventory; dataNamespace: string; origin: string; targetDirectory: string;
  browserSnapshots?: readonly CohortBrowserSnapshotInput[]; externalSqlitePaths?: readonly string[];
}): Promise<{ operationId: string; epoch: number; rosterSha256: string; wholeSystemConsistency: false; targetsCreated: false; writersFrozen: false }> {
  return withWriterInventoryReview(review, async plan => {
    reviewBinding(plan, { inventory, dataNamespace, origin, operationId: plan.operationId });
    await prepareSources(plan, inventory, targetDirectory, browserSnapshots, externalSqlitePaths);
    return { operationId: plan.operationId, epoch: plan.epoch, rosterSha256: plan.rosterSha256, wholeSystemConsistency: false, targetsCreated: false, writersFrozen: false };
  });
}

export interface CollectionCohortCaptureOptions {
  proof: unknown; review: unknown; targetDirectory: string; browserSnapshots?: readonly CohortBrowserSnapshotInput[]; externalSqlitePaths?: readonly string[];
  fileProof?:unknown;programProof?:unknown;browserProof?:unknown;
}
export interface CollectionCohortCaptureResult { directory: string; manifestSha256: string; manifest: CollectionCohortBackupManifest }
export interface CollectionCohortCaptureVerification {
  schema: 'kdl.collection.verified-capture.v1'; status: 'ENUMERATED_CAPTURE_VERIFIED'; scope: 'enumerated-inventory-only';
  operationId: string; epoch: number; revision: number; rosterSha256: string;
  verifiedWhileLocked: true; proofLifetime: 'capture-callback-only'; liveProofHeld: false; liveAuthority: false; inspectionOnly: true;
  wholeSystemConsistency: false; remoteContinuingQuiescence: false; productionSelected: false; automaticRetry: false;
}
export interface VerifiedCollectionCaptureContext {review:WriterInventoryReview;sqlitePaths:readonly string[];captureVerification:CollectionCohortCaptureVerification;capture(directory:string):Promise<CollectionCohortCaptureResult>}
async function captureCollectionCohort<T=never>({ proof, review, targetDirectory, browserSnapshots = [], externalSqlitePaths = [],fileProof,programProof,browserProof }: CollectionCohortCaptureOptions,
  verified: boolean,wrap?:(context:VerifiedCollectionCaptureContext)=>Promise<T>): Promise<(CollectionCohortCaptureResult & { captureVerification?: CollectionCohortCaptureVerification })|T> {
  return withWriterInventoryReview(review, async plan => withFrozenRead(proof, async lease => {
    reviewBinding(plan, lease); const { snapshots, ownPaths, external } = await prepareSources(plan, lease.inventory, targetDirectory, browserSnapshots, externalSqlitePaths,Boolean(wrap));
    return withSqliteStorageFence({ paths: [...ownPaths, ...external], work: async storage => {
      // Both entrypoints use this same physical reservation. The strict path
      // must not acquire another BEGIN IMMEDIATE on these original databases.
      const capture = async (directory=targetDirectory,sourceScope?:unknown): Promise<CollectionCohortCaptureResult> => {
      lease.assertCurrent(); storage.assertCurrent();
      const target = await newDirectory(directory, [plan.stateDirectory, ...snapshots.map(value => value.input.filePath), ...ownPaths, ...external]);
      const backend = await createConsistentCollectionBackup({ proof, targetDirectory: resolve(target, 'backend'),sourceScope });
      await verifyConsistentCollectionBackup({ directory: backend.directory, expectedManifestSha256: backend.manifestSha256 }); storage.assertCurrent(); lease.assertCurrent();
      const externalSnapshots: ExternalEntry[] = [];
      for (const [i, path] of external.entries()) {
        const source = new DatabaseSync(path, { readOnly: true }), name = 'external/' + String(i + 1).padStart(4, '0') + '.sqlite', destination = resolve(target, name); await mkdir(dirname(destination), { mode: 0o700, recursive: true });
        try { const logicalSha256 = sqlHash(source); await backup(source, destination); storage.assertCurrent(); const copied = new DatabaseSync(destination); try { copied.exec('PRAGMA journal_mode=DELETE'); need(sqlHash(copied) === logicalSha256, 'COHORT_BACKUP_SOURCE_CHANGED'); } finally { copied.close(); } need(sqlHash(source) === logicalSha256, 'COHORT_BACKUP_SOURCE_CHANGED'); await chmod(destination, 0o600); externalSnapshots.push({ sourcePath: path, file: name, logicalSha256 }); } finally { source.close(); }
      }
      for (const item of snapshots) { need(hash(await bytes(item.input.filePath)) === item.input.expectedSha256, 'COHORT_BACKUP_SOURCE_CHANGED'); await writeNew(resolve(target, item.entry.file), item.data); }
      const manifest: CollectionCohortBackupManifest = { schema: SCHEMA, scope: 'enumerated-inventory-partial', wholeSystemConsistency: false, productionSelected: false, remoteContinuingQuiescence: false, createdAt: new Date().toISOString(), review: structuredClone(plan), assessment: assess(plan, snapshots.map(value => value.entry)), backend: { directory: 'backend', manifestSha256: backend.manifestSha256, operationId: backend.manifest.operationId, epoch: backend.manifest.epoch, rosterHash: backend.manifest.rosterHash }, storageFence: { schema: storage.schema, scope: storage.scope, mode: storage.mode, canonicalPaths: [...storage.canonicalPaths], wholeSystemConsistency: false }, browserSnapshots: snapshots.map(value => value.entry), externalSnapshots, files: await tree(target) };
      lease.assertCurrent(); storage.assertCurrent(); const encoded = Buffer.from(JSON.stringify(manifest, null, 2) + '\n'); await writeNew(resolve(target, MANIFEST), encoded);
      await verifyCollectionCohortBackup({ directory: target, expectedManifestSha256: hash(encoded) }); lease.assertCurrent(); storage.assertCurrent();
      return { directory: target, manifestSha256: hash(encoded), manifest };
      };
      if (!verified) return capture();
      return withVerifiedCollectionStop({ review, inventory: lease.inventory, backendProof: proof, sqliteProof: storage,fileProof,programProof,browserProof, async work() {
        // The gate runs before capture creates its target. Every external
        // participant resource must be covered, and missing devices stay blocked.
        const browserParticipants=browserProof===undefined?[]:assertBrowserStopProofCurrent(browserProof,plan);
        for(const participant of plan.participants.filter(value=>browserKind(value.kind))){
          const held=browserParticipants.find(value=>value.participantId===participant.id),snapshot=snapshots.find(value=>value.entry.participantId===participant.id);
          need(held&&snapshot&&held.snapshotSha256===snapshot.input.expectedSha256,'COHORT_BACKUP_BROWSER_LIVE_SNAPSHOT_MISMATCH');
        }
        const captureVerification: CollectionCohortCaptureVerification = {
          schema: 'kdl.collection.verified-capture.v1', status: 'ENUMERATED_CAPTURE_VERIFIED', scope: 'enumerated-inventory-only',
          operationId: plan.operationId, epoch: plan.epoch, revision: plan.revision, rosterSha256: plan.rosterSha256,
          verifiedWhileLocked: true, proofLifetime: 'capture-callback-only', liveProofHeld: false, liveAuthority: false, inspectionOnly: true,
          wholeSystemConsistency: false, remoteContinuingQuiescence: false, productionSelected: false, automaticRetry: false,
        };
        if(wrap)return withCollectionBackupSourceScope({review,proof,sqliteProof:storage,fileProof,programProof,browserProof,async work(sourceScope){return wrap({review:plan,sqlitePaths:[...storage.canonicalPaths],captureVerification,capture:directory=>capture(directory,sourceScope)});}});
        const result=await capture();return { ...result, captureVerification };
      } });
    } });
  }));
}

/** Collects useful pinned partial material. It deliberately cannot seal an all-system claim. */
export async function createCollectionCohortBackup(options: CollectionCohortCaptureOptions): Promise<CollectionCohortCaptureResult> {
  return captureCollectionCohort(options, false);
}

/** Capture and verify under the original live review, backend gate and one set
 * of real SQL reservations. Returned metadata is a historical check record,
 * never a capability to reuse after these locks have been released. The old v1
 * manifest stays partial and unchanged, including unresolved remote devices. */
export async function createVerifiedCollectionCohortBackup(options: CollectionCohortCaptureOptions): Promise<CollectionCohortCaptureResult & { captureVerification: CollectionCohortCaptureVerification }> {
  need(object(options) && Object.hasOwn(options, 'proof') && Object.hasOwn(options, 'review') && typeof options.targetDirectory === 'string'
    && Object.keys(options).every(name => ['proof', 'review', 'targetDirectory', 'browserSnapshots', 'externalSqlitePaths','fileProof','programProof','browserProof'].includes(name)), 'COHORT_BACKUP_ARGUMENT_INVALID');
  const result = await captureCollectionCohort(options, true);
  need(result.captureVerification, 'COHORT_BACKUP_CAPTURE_VERIFICATION_MISSING');
  return { ...result, captureVerification: result.captureVerification };
}

/** Runs a v2 envelope capture inside exactly the original SQL reservation and
 * all original live owners. The callback receives no reusable stop authority. */
export async function withVerifiedCollectionCohortCapture<T>(options:CollectionCohortCaptureOptions,work:(context:VerifiedCollectionCaptureContext)=>Promise<T>):Promise<T>{
  need(object(options)&&Object.keys(options).every(name=>['proof','review','targetDirectory','browserSnapshots','externalSqlitePaths','fileProof','programProof','browserProof'].includes(name))&&typeof work==='function','COHORT_BACKUP_ARGUMENT_INVALID');
  return await captureCollectionCohort(options,true,work) as T;
}

function validateReview(value: unknown): asserts value is WriterInventoryReview {
  exact(value, ['schema', 'operationId', 'epoch', 'rosterSha256', 'revision', 'dataNamespace', 'origin', 'stateDirectory', 'participants', 'unresolved']);
  need(value.schema === 'kdl.writer-inventory-review.v1' && participantIdentifier(value.operationId) && Number.isSafeInteger(value.epoch) && Number(value.epoch) >= 1 && Number.isSafeInteger(value.revision) && Number(value.revision) >= 0 && digest(value.rosterSha256) && typeof value.dataNamespace === 'string' && typeof value.origin === 'string' && typeof value.stateDirectory === 'string' && isAbsolute(value.stateDirectory) && Array.isArray(value.participants) && Array.isArray(value.unresolved));
  const ids = new Set<string>(); for (const participant of value.participants) { need(object(participant) && participantIdentifier(participant.id) && !ids.has(participant.id) && ['legacy-client', 'offline-device', 'external-process', 'managed-browser', 'managed-runtime'].includes(String(participant.kind)) && ['unmanaged', 'legacy-bridge-v1', 'nuxt-fence-v1', 'collection-writer-v1', 'sqlite-only'].includes(String(participant.protocol)) && Object.keys(participant).every(name => ['id', 'kind', 'protocol', 'origin', 'profileId', 'resourcePaths'].includes(name))); ids.add(participant.id); if (participant.origin !== undefined) need(typeof participant.origin === 'string'); if (participant.profileId !== undefined) need(typeof participant.profileId === 'string'); if (participant.resourcePaths !== undefined) need(Array.isArray(participant.resourcePaths) && participant.resourcePaths.every(path => typeof path === 'string' && isAbsolute(path))); }
  for (const issue of value.unresolved) { exact(issue, ['participantId', 'code']); need(typeof issue.participantId === 'string' && typeof issue.code === 'string'); }
}
export async function verifyCollectionCohortBackup({ directory, expectedManifestSha256 }: { directory: string; expectedManifestSha256: string }): Promise<{ directory: string; manifestSha256: string; manifest: CollectionCohortBackupManifest }> {
  need(isAbsolute(directory) && digest(expectedManifestSha256)); const root = resolve(directory), encoded = await bytes(resolve(root, MANIFEST)); need(hash(encoded) === expectedManifestSha256, 'COHORT_BACKUP_PIN_MISMATCH');
  const raw: unknown = JSON.parse(encoded.toString('utf8')); exact(raw, ['schema', 'scope', 'wholeSystemConsistency', 'productionSelected', 'remoteContinuingQuiescence', 'createdAt', 'review', 'assessment', 'backend', 'storageFence', 'browserSnapshots', 'externalSnapshots', 'files']);
  need(raw.schema === SCHEMA && raw.scope === 'enumerated-inventory-partial' && raw.wholeSystemConsistency === false && raw.productionSelected === false && raw.remoteContinuingQuiescence === false && Number.isFinite(Date.parse(String(raw.createdAt))) && object(raw.files) && Array.isArray(raw.browserSnapshots) && Array.isArray(raw.externalSnapshots)); validateReview(raw.review);
  exact(raw.backend, ['directory', 'manifestSha256', 'operationId', 'epoch', 'rosterHash']); need(raw.backend.directory === 'backend' && digest(raw.backend.manifestSha256) && raw.backend.operationId === raw.review.operationId && Number.isSafeInteger(raw.backend.epoch) && digest(raw.backend.rosterHash));
  exact(raw.storageFence, ['schema', 'scope', 'mode', 'canonicalPaths', 'wholeSystemConsistency']); need(raw.storageFence.schema === 'kdl.collection.sqlite-storage-fence.v1' && raw.storageFence.scope === 'enumerated-sqlite-files' && raw.storageFence.mode === 'sqlite-begin-immediate' && raw.storageFence.wholeSystemConsistency === false && Array.isArray(raw.storageFence.canonicalPaths) && raw.storageFence.canonicalPaths.every(path => typeof path === 'string' && isAbsolute(path)) && new Set(raw.storageFence.canonicalPaths.map(path => key(String(path)))).size === raw.storageFence.canonicalPaths.length);
  const actual = await tree(root); delete actual[MANIFEST]; need(same(actual, raw.files), 'COHORT_BACKUP_FILES_CHANGED'); const files = raw.files;
  const allowed = new Set<string>(), browserEntries: BrowserEntry[] = [], ids = new Set<string>();
  for (const item of raw.browserSnapshots) {
    exact(item, ['participantId', 'origin', ...(object(item) && Object.hasOwn(item, 'profileId') ? ['profileId'] : []), 'file', 'sourceSha256', 'size', 'archiveSha256', 'snapshotEpoch', 'reviewOperationId', 'reviewEpoch', 'rosterSha256', 'verification', 'remoteContinuingQuiescence', 'missing']);
    need(participantIdentifier(item.participantId) && !ids.has(item.participantId) && item.file === browserFile(item.participantId) && item.reviewOperationId === raw.review.operationId && item.reviewEpoch === raw.review.epoch && item.rosterSha256 === raw.review.rosterSha256 && item.verification === 'transport-and-first-text-links' && item.remoteContinuingQuiescence === false && digest(item.sourceSha256)); ids.add(item.participantId); allowed.add(String(item.file));
    const participant = raw.review.participants.find(value => value.id === item.participantId); need(participant && browserKind(participant.kind) && item.origin === (participant.origin ?? raw.review.origin) && item.profileId === participant.profileId);
    const data = await bytes(resolve(root, String(item.file))); need(hash(data) === item.sourceSha256 && data.length === item.size); const checked = verifyCollectedBrowserSnapshot(JSON.parse(data.toString('utf8'))); need(checked.origin === item.origin && checked.epoch === item.snapshotEpoch && checked.sha256 === item.archiveSha256 && same(checked.missing, item.missing)); browserEntries.push(item as unknown as BrowserEntry);
  }
  need(same(raw.assessment, assess(raw.review, browserEntries)), 'COHORT_BACKUP_ASSESSMENT_INVALID');
  const externalPaths = new Set<string>();
  for (const [i, item] of raw.externalSnapshots.entries()) {
    exact(item, ['sourcePath', 'file', 'logicalSha256']); need(typeof item.sourcePath === 'string' && isAbsolute(item.sourcePath) && !externalPaths.has(key(item.sourcePath)) && item.file === 'external/' + String(i + 1).padStart(4, '0') + '.sqlite' && digest(item.logicalSha256) && raw.review.participants.some(participant => participant.kind === 'external-process' && participant.resourcePaths?.some(path => key(path) === key(String(item.sourcePath)))) && raw.storageFence.canonicalPaths.some(path => key(String(path)) === key(String(item.sourcePath)))); externalPaths.add(key(item.sourcePath)); allowed.add(String(item.file));
    const db = new DatabaseSync(resolve(root, String(item.file)), { readOnly: true }); try { need(sqlHash(db) === item.logicalSha256); } finally { db.close(); }
  }
  for (const [name, entry] of Object.entries(files)) { need(validName(name) && object(entry) && digest(entry.sha256) && Number.isSafeInteger(entry.size) && Number(entry.size) >= 0); exact(entry, ['sha256', 'size']); need(name.startsWith('backend/') || allowed.has(name), 'COHORT_BACKUP_EXTRA_FILE'); }
  const backend = await verifyConsistentCollectionBackup({ directory: resolve(root, 'backend'), expectedManifestSha256: raw.backend.manifestSha256 });
  need(backend.manifest.operationId === raw.review.operationId && backend.manifest.dataNamespace === raw.review.dataNamespace && backend.manifest.origin === raw.review.origin && key(backend.manifest.sourceInventory.stateDirectory) === key(raw.review.stateDirectory) && backend.manifest.epoch === raw.backend.epoch && backend.manifest.rosterHash === raw.backend.rosterHash, 'COHORT_BACKUP_REVIEW_MISMATCH');
  const reviewStateDirectory = raw.review.stateDirectory;
  const requiredPaths = DATABASES.map(name => resolve(reviewStateDirectory, name)); if (backend.manifest.sourceInventory.ackDatabasePath || backend.manifest.coverage.firstTextAcknowledgments === 'included') requiredPaths.push(backend.manifest.sourceInventory.ackDatabasePath ?? resolve(reviewStateDirectory, ACK)); if (backend.manifest.sourceInventory.budgetPath) requiredPaths.push(backend.manifest.sourceInventory.budgetPath); requiredPaths.push(...externalPaths);
  need(same([...new Set(requiredPaths.map(key))].sort(), raw.storageFence.canonicalPaths.map(path => key(String(path))).sort()), 'COHORT_BACKUP_STORAGE_COVERAGE_MISMATCH');
  const completed = await tree(root); delete completed[MANIFEST]; need(same(completed, files), 'COHORT_BACKUP_FILES_CHANGED');
  need(hash(await bytes(resolve(root, MANIFEST))) === expectedManifestSha256, 'COHORT_BACKUP_SOURCE_CHANGED');
  return { directory: root, manifestSha256: expectedManifestSha256, manifest: raw as unknown as CollectionCohortBackupManifest };
}
export async function restoreCollectionCohortBackup({ directory, targetDirectory, expectedManifestSha256 }: { directory: string; targetDirectory: string; expectedManifestSha256: string }): Promise<{ directory: string; backendStateDirectory: string; browserExportsDirectory: string; automaticallyStarted: false; authorityRestored: false; browserStorageModified: false }> {
  const source = await verifyCollectionCohortBackup({ directory, expectedManifestSha256 });
  const target = await newDirectory(targetDirectory, [source.directory, source.manifest.review.stateDirectory, ...source.manifest.storageFence.canonicalPaths]);
  await createCollectionRecoveryHold({ directory: target, sourceManifestSha256: expectedManifestSha256, kind: 'cohort' });
  const backend = await restoreConsistentCollectionBackup({ directory: resolve(source.directory, 'backend'), targetDirectory: resolve(target, 'backend-restore'), expectedManifestSha256: source.manifest.backend.manifestSha256 });
  for (const item of [...source.manifest.browserSnapshots, ...source.manifest.externalSnapshots]) { const name = item.file, data = await bytes(resolve(source.directory, name)); need(hash(data) === source.manifest.files[name]?.sha256, 'COHORT_BACKUP_SOURCE_CHANGED'); await writeNew(resolve(target, 'collected-exports', name), data); }
  await verifyCollectionCohortBackup({ directory, expectedManifestSha256 });
  await writeNew(resolve(target, 'cohort-restore-receipt.json'), Buffer.from(JSON.stringify({ schema: 'kdl.collection.cohort-restore.v1', sourceManifestSha256: expectedManifestSha256, scope: source.manifest.scope, wholeSystemConsistency: false, automaticallyStarted: false, authorityRestored: false, browserStorageModified: false, originalBindingsUnchanged: true }) + '\n'));
  return { directory: target, backendStateDirectory: backend.stateDirectory, browserExportsDirectory: resolve(target, 'collected-exports/browsers'), automaticallyStarted: false, authorityRestored: false, browserStorageModified: false };
}
