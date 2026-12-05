import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ReleaseBinding } from './release-activation.mjs';

export interface CollectionSupervisorFileIdentity {
  readonly path: string;
  readonly dev: string;
  readonly ino: string;
}
export interface CollectionSupervisorIdentity extends CollectionSupervisorFileIdentity {
  readonly operationId: string;
  readonly generation: number;
  readonly bindingSha256: string;
}
export interface CollectionSupervisorRole {
  readonly role: 'api' | 'worker';
  readonly instanceId: string;
  readonly participantId: string;
}
export interface CollectionSupervisorRecoveryDetails {
  readonly operationId: string;
  readonly generation: number;
  readonly pointerSha256: string;
  readonly requestHash: string;
  readonly rawPayloadSha256: string;
  readonly binding: Readonly<ReleaseBinding>;
  readonly sourceBinding: Readonly<ReleaseBinding>;
  readonly budgetIdentity: CollectionSupervisorFileIdentity;
  readonly stateIdentity: CollectionSupervisorFileIdentity;
  readonly roles: readonly CollectionSupervisorRole[];
  readonly payload: Readonly<Record<string, unknown>>;
}
export interface CollectionSupervisorLease {
  readonly proof: object;
  readonly identity: CollectionSupervisorIdentity;
  readonly details?: CollectionSupervisorRecoveryDetails;
  assertHeld(): void;
  /** The coordinator calls this only after both actual owned roles settled.
   * A reader, failed stop or lost caller reference never releases it implicitly. */
  release(): void;
}
interface StoredBinding {
  operationId: string;
  generation: number;
  binding: ReleaseBinding;
  budgetIdentity: CollectionSupervisorFileIdentity;
  stateIdentity: CollectionSupervisorFileIdentity;
}
interface Owner {
  held: boolean;
  readers: number;
  database: DatabaseSync;
  identity: CollectionSupervisorIdentity;
  stored: StoredBinding;
  encoded: string;
  recovery?: CollectionSupervisorRecoveryDetails;
  checkRecovery?: () => void;
}
const FILE = '.collection-runtime-supervisor.sqlite';
const JOURNAL = '.collection-runtime-handoff.sqlite';
const POINTER = 'active.json';
const proofs = new WeakMap<object, Owner>();
// Forgetting a capability must not let GC close the OS lock while same-process
// roles still exist. Only explicit successful shutdown or process exit releases.
const heldOwners = new Set<Owner>();
const hash = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const key = (path: string): string => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const canonical = (value: unknown): string => JSON.stringify(value, (_field, item: unknown) =>
  object(item) ? Object.fromEntries(Object.keys(item).sort().map(field => [field, item[field]])) : item);
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
function need(value: unknown, code = 'SUPERVISOR_LEASE_INVALID'): asserts value {
  if (!value) fail(code);
}
function digest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function validOperation(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
}
function exact(value: unknown, names: readonly string[]): asserts value is Record<string, unknown> {
  need(object(value) && canonical(Object.keys(value).sort()) === canonical([...names].sort()));
}
function binding(value: unknown): ReleaseBinding {
  exact(value, ['origin', 'stateDirectory', 'budgetPath']);
  need(typeof value.origin === 'string' && /^https?:\/\//.test(value.origin)
    && new URL(value.origin).origin === value.origin
    && typeof value.stateDirectory === 'string' && isAbsolute(value.stateDirectory)
    && typeof value.budgetPath === 'string' && isAbsolute(value.budgetPath));
  return { origin: value.origin, stateDirectory: key(value.stateDirectory), budgetPath: key(value.budgetPath) };
}
function identity(path: string, kind: 'file' | 'directory'): CollectionSupervisorFileIdentity {
  need(typeof path === 'string' && isAbsolute(path), 'SUPERVISOR_LEASE_PATH_INVALID');
  const normalized = resolve(path);
  for (let at = normalized;;) {
    const stat = lstatSync(at, { bigint: true });
    need(!stat.isSymbolicLink() && key(realpathSync(at)) === key(at)
      && (at !== normalized ? stat.isDirectory() : kind === 'file' ? stat.isFile() && stat.nlink === 1n : stat.isDirectory()),
      'SUPERVISOR_LEASE_PATH_INVALID');
    const parent = dirname(at);
    if (parent === at) break;
    at = parent;
  }
  const stat = lstatSync(normalized, { bigint: true });
  return Object.freeze({ path: normalized, dev: stat.dev.toString(), ino: stat.ino.toString() });
}
function unchanged(saved: CollectionSupervisorFileIdentity, kind: 'file' | 'directory'): void {
  const current = identity(saved.path, kind);
  need(current.dev === saved.dev && current.ino === saved.ino, 'SUPERVISOR_LEASE_RESOURCE_CHANGED');
}
function noLeaseSidecars(path: string): void {
  // This lease never writes inside its held transaction. A sidecar therefore
  // cannot be a legitimate deferred business write or automatic recovery task.
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { lstatSync(path + suffix); fail('SUPERVISOR_LEASE_UNEXPECTED_SIDECAR'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}
function same(left: unknown, right: unknown): boolean { return canonical(left) === canonical(right); }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function current(proof: unknown): Owner {
  const owner = proof && typeof proof === 'object' ? proofs.get(proof) : undefined;
  need(owner, 'SUPERVISOR_LEASE_PROOF_INVALID');
  need(owner.held && owner.database.isTransaction, 'SUPERVISOR_LEASE_PROOF_LOST');
  unchanged(owner.identity, 'file');
  noLeaseSidecars(owner.identity.path);
  unchanged(owner.stored.budgetIdentity, 'file');
  unchanged(owner.stored.stateIdentity, 'directory');
  const row = owner.database.prepare('SELECT binding FROM supervisor WHERE singleton=1').get();
  need(row?.binding === owner.encoded, 'SUPERVISOR_LEASE_BINDING_CHANGED');
  return owner;
}
export function assertCollectionSupervisorLeaseCurrent(proof: unknown): CollectionSupervisorIdentity {
  return current(proof).identity;
}
export function assertCollectionSupervisorRecoveryCurrent(proof: unknown): CollectionSupervisorRecoveryDetails {
  const owner = current(proof);
  need(owner.recovery && owner.checkRecovery, 'SUPERVISOR_RECOVERY_PROOF_REQUIRED');
  owner.checkRecovery();
  return owner.recovery;
}
export async function withCollectionSupervisorLeaseRead<T>(proof: unknown,
  work: (identity: CollectionSupervisorIdentity) => Promise<T>): Promise<T> {
  need(typeof work === 'function', 'SUPERVISOR_LEASE_ARGUMENT_INVALID');
  const owner = current(proof);
  owner.readers++;
  try {
    const result = await work(owner.identity);
    current(proof);
    return result;
  } finally { owner.readers--; }
}
function managedLease(database: DatabaseSync, path: string, stored: StoredBinding, encoded: string,
  recovery?: CollectionSupervisorRecoveryDetails, checkRecovery?: () => void): CollectionSupervisorLease {
  const file = identity(path, 'file');
  const id: CollectionSupervisorIdentity = freeze({ ...file, operationId: stored.operationId,
    generation: stored.generation, bindingSha256: hash(canonical(stored.binding)) });
  const proof = Object.freeze({ schema: 'kdl.collection.supervisor-lease.v1' });
  const owner: Owner = { held: true, readers: 0, database, identity: id, stored,
    encoded, ...(recovery ? { recovery, checkRecovery } : {}) };
  proofs.set(proof, owner);
  heldOwners.add(owner);
  return Object.freeze({ proof, identity: id, ...(recovery ? { details: recovery } : {}),
    assertHeld() { current(proof); },
    release() {
      if (!owner.held) return;
      need(owner.readers === 0, 'SUPERVISOR_LEASE_READ_IN_PROGRESS');
      current(proof);
      // No destructor/timeout/heartbeat substitutes for this explicit release.
      database.exec('ROLLBACK');
      database.close();
      owner.held = false;
      heldOwners.delete(owner);
    },
  });
}
function lock(database: DatabaseSync): void {
  try { database.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE'); }
  catch (error) {
    if (/locked|busy/i.test((error as Error).message)) fail('SUPERVISOR_LEASE_BUSY');
    throw error;
  }
}
function schema(database: DatabaseSync): void {
  need(database.prepare('PRAGMA journal_mode').get()?.journal_mode === 'delete', 'SUPERVISOR_LEASE_MODE_INVALID');
  const columns = database.prepare('PRAGMA table_info(supervisor)').all().map(row => [row.name, row.type, row.pk]);
  const tables = database.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  need(same(tables.map(row => row.name), ['supervisor'])
    && same(columns, [['singleton', 'INTEGER', 1], ['binding', 'TEXT', 0]])
    && database.prepare('SELECT singleton FROM supervisor').all().length === 1
    && database.prepare('SELECT singleton FROM supervisor').get()?.singleton === 1,
    'SUPERVISOR_LEASE_SCHEMA_INVALID');
}
/** The actual API+worker supervisor process holds this connection. A helper,
 * PID, JSON statement or stale timestamp never owns this lease on its behalf. */
export function acquireCollectionSupervisorLease(options: {
  directory: string; operationId: string; generation: number; binding: ReleaseBinding;
}): CollectionSupervisorLease {
  need(object(options) && Object.keys(options).every(name => ['directory', 'operationId', 'generation', 'binding'].includes(name))
    && validOperation(options.operationId) && Number.isSafeInteger(options.generation) && options.generation > 0,
    'SUPERVISOR_LEASE_ARGUMENT_INVALID');
  const directory = identity(options.directory, 'directory').path, bound = binding(options.binding);
  const stored: StoredBinding = { operationId: options.operationId, generation: options.generation, binding: bound,
    budgetIdentity: identity(bound.budgetPath, 'file'), stateIdentity: identity(bound.stateDirectory, 'directory') };
  const path = resolve(directory, FILE), encoded = canonical(stored);
  noLeaseSidecars(path);
  // Existing supervision must use the explicit COMMITTED recovery path.
  try { const fd = openSync(path, 'wx', 0o600); closeSync(fd); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('SUPERVISOR_LEASE_ALREADY_INITIALIZED');
    throw error;
  }
  const database = new DatabaseSync(path);
  try {
    database.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE supervisor(singleton INTEGER PRIMARY KEY CHECK(singleton=1),binding TEXT NOT NULL)');
    database.prepare('INSERT INTO supervisor VALUES(1,?)').run(encoded);
    lock(database); schema(database);
    return managedLease(database, path, stored, encoded);
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK');
    database.close();
    throw error;
  }
}
function readStable(path: string): Buffer {
  const before = identity(path, 'file'), stat = lstatSync(path, { bigint: true });
  need(stat.size <= 4n * 1024n * 1024n, 'SUPERVISOR_RECOVERY_INVALID');
  const result = readFileSync(path), after = lstatSync(path, { bigint: true });
  unchanged(before, 'file');
  need(stat.size === after.size && stat.mtimeNs === after.mtimeNs, 'SUPERVISOR_RECOVERY_CHANGED');
  return result;
}
function committed(directory: string, operationId: string, generation: number, pointerSha256: string,
  leaseIdentity: CollectionSupervisorIdentity, stored: StoredBinding): CollectionSupervisorRecoveryDetails {
  const journalPath = resolve(directory, JOURNAL), originalJournal = identity(journalPath, 'file');
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { identity(journalPath + suffix, 'file'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  const journal = new DatabaseSync(journalPath, { readOnly: true });
  let row: Record<string, unknown> | undefined;
  try { journal.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=0');
    row = journal.prepare('SELECT request_hash,phase,payload FROM handoffs WHERE operation_id=?').get(operationId);
  } finally { journal.close(); }
  unchanged(originalJournal, 'file');
  need(row?.phase === 'COMMITTED' && digest(row.request_hash) && typeof row.payload === 'string', 'SUPERVISOR_RECOVERY_NOT_COMMITTED');
  const payload: unknown = JSON.parse(row.payload);
  need(object(payload) && payload.scope === 'same-process-owned-api-worker' && payload.generation === generation
    && same(payload.supervisor, leaseIdentity) && same(binding(payload.binding), stored.binding)
    && object(payload.selection) && payload.selection.phase === 'SELECTED' && payload.selection.generation === generation
    && typeof payload.selection.pointerPath === 'string' && key(payload.selection.pointerPath) === key(resolve(directory, POINTER))
    && payload.selection.pointerSha256 === pointerSha256 && Array.isArray(payload.roles) && payload.roles.length === 2,
    'SUPERVISOR_RECOVERY_BINDING_MISMATCH');
  const roles: CollectionSupervisorRole[] = [];
  for (const [index, role] of payload.roles.entries()) {
    exact(role, ['role', 'instanceId', 'participantId']);
    need(role.role === (index === 0 ? 'api' : 'worker') && typeof role.instanceId === 'string' && role.instanceId.length > 0
      && typeof role.participantId === 'string' && role.participantId.length > 0, 'SUPERVISOR_RECOVERY_ROLES_INVALID');
    roles.push({ role: index === 0 ? 'api' : 'worker', instanceId: role.instanceId, participantId: role.participantId });
  }
  need(roles[0]!.participantId !== roles[1]!.participantId && roles[0]!.instanceId !== roles[1]!.instanceId,
    'SUPERVISOR_RECOVERY_ROLES_INVALID');
  const pointerBytes = readStable(resolve(directory, POINTER));
  need(hash(pointerBytes) === pointerSha256, 'SUPERVISOR_RECOVERY_POINTER_CHANGED');
  const pointer: unknown = JSON.parse(pointerBytes.toString('utf8'));
  need(object(pointer) && pointer.schema === 'kdl.managed-release.active.v1' && pointer.operationId === operationId
    && pointer.generation === generation && same(binding(pointer.binding), stored.binding)
    && same(pointer, payload.selection.selection), 'SUPERVISOR_RECOVERY_POINTER_CHANGED');
  const sourceBinding = binding(payload.sourceBinding);
  need(sourceBinding.origin === stored.binding.origin && key(sourceBinding.budgetPath) === key(stored.binding.budgetPath),
    'SUPERVISOR_RECOVERY_BINDING_MISMATCH');
  return freeze({ operationId, generation, pointerSha256, requestHash: row.request_hash,
    rawPayloadSha256: hash(row.payload), binding: stored.binding, sourceBinding,
    budgetIdentity: stored.budgetIdentity, stateIdentity: stored.stateIdentity, roles, payload });
}
/** Only acquiring the original actual OS lock permits consulting the retained
 * COMMITTED record. It retires no participant, starts no runtime and spends no
 * money; the upper coordinator must still verify every readiness/admission. */
export function recoverCollectionSupervisorLease(options: {
  directory: string; operationId: string; generation: number; pointerSha256: string;
}): CollectionSupervisorLease {
  need(object(options) && Object.keys(options).every(name => ['directory', 'operationId', 'generation', 'pointerSha256'].includes(name))
    && validOperation(options.operationId) && Number.isSafeInteger(options.generation) && options.generation > 0
    && digest(options.pointerSha256), 'SUPERVISOR_LEASE_ARGUMENT_INVALID');
  const directory = identity(options.directory, 'directory').path, path = resolve(directory, FILE), before = identity(path, 'file');
  noLeaseSidecars(path);
  const database = new DatabaseSync(path);
  try {
    lock(database); unchanged(before, 'file'); schema(database);
    const row = database.prepare('SELECT binding FROM supervisor WHERE singleton=1').get();
    need(typeof row?.binding === 'string', 'SUPERVISOR_LEASE_BINDING_CHANGED');
    const parsed: unknown = JSON.parse(row.binding);
    exact(parsed, ['operationId', 'generation', 'binding', 'budgetIdentity', 'stateIdentity']);
    need(parsed.operationId === options.operationId && parsed.generation === options.generation,
      'SUPERVISOR_RECOVERY_BINDING_MISMATCH');
    const bound = binding(parsed.binding);
    need(same(parsed.budgetIdentity, identity(bound.budgetPath, 'file'))
      && same(parsed.stateIdentity, identity(bound.stateDirectory, 'directory')), 'SUPERVISOR_LEASE_RESOURCE_CHANGED');
    const stored = parsed as unknown as StoredBinding;
    const leaseIdentity: CollectionSupervisorIdentity = freeze({ ...before, operationId: options.operationId,
      generation: options.generation, bindingSha256: hash(canonical(bound)) });
    const details = committed(directory, options.operationId, options.generation, options.pointerSha256, leaseIdentity, stored);
    const checkRecovery = () => need(same(committed(directory, options.operationId, options.generation, options.pointerSha256,
      leaseIdentity, stored), details), 'SUPERVISOR_RECOVERY_CHANGED');
    return managedLease(database, path, stored, row.binding, details, checkRecovery);
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK');
    database.close();
    throw error;
  }
}
