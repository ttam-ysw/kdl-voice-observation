import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { assertCollectionRecoveryNotIsolated } from './recovery-isolation.mjs';
import { collectionRuntimeConstructionAllowed, collectionRuntimeBusinessAllowed, collectionRuntimeBudgetAllowed, collectionRuntimePollingAllowed, withCollectionSupervisorRecoveryAdmission } from './runtime-admission.mjs';
import { assertExternalHandoffProofCurrent, withExternalHandoffProofRead } from './managed-external-program.mjs';
import { assertCurrentWriterInventoryReview } from './writer-inventory.mjs';
import { assertCollectionSupervisorRecoveryCurrent } from './supervisor-lease.mjs';

export interface MaintenanceInventory {
  stateDirectory: string;
  budgetPath?: string;
  authorizationPath?: string;
  activationPath?: string;
  ackDatabasePath?: string;
}
export interface FrozenReadLease {
  readonly inventory: Readonly<MaintenanceInventory>;
  readonly dataNamespace: string;
  readonly origin: string;
  readonly operationId: string;
  readonly epoch: number;
  readonly rosterHash: string;
  readonly scope: 'owned-managed-cohort';
  assertCurrent(): void;
}
interface Control { phase: string; epoch: number; operation: string; binding: string }
interface ParticipantRow { id: string; kind: string; status: string }
export interface MaintenanceParticipant {
  readonly id: string;
  readonly held: boolean;
  run<T>(action: () => T): T;
  /** Trusted original owner cleanup only; does not admit a new business action. */
  runSettlement<T>(action: () => T): T;
  bind(hooks: { freezeAdmission(): void; settle(): Promise<void> }): void;
  /** Call only after all owned resources have actually closed. */
  stopped(): void;
}
const CONTROL = '.collection-write-control.sqlite';
const GATE = '.collection-write-gate.sqlite';
const localParticipants = new Map<string, Set<MaintenanceParticipant>>();
const activity = new AsyncLocalStorage<MaintenanceParticipant>();
const externalFreeze = new AsyncLocalStorage<object>();
const proofs = new WeakMap<object, { lease: FrozenReadLease; held: boolean; readers: number; release(): void; transfer(): object }>();
const handoffs = new WeakMap<object, { assertCurrent(): void }>();
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const inside = (root: string, path: string) => { const part = relative(root, path); return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep); };
function noLinks(path: string): void {
  let current = parse(path).root;
  for (const part of relative(current, path).split(/[\\/]/).filter(Boolean)) {
    current = resolve(current, part);
    try { if (lstatSync(current).isSymbolicLink()) fail('MAINTENANCE_PATH_INVALID'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}
function connect(path: string): DatabaseSync {
  noLinks(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=0');
  return db;
}
function state(db: DatabaseSync): Control {
  const row = db.prepare('SELECT phase,epoch,operation,binding FROM maintenance WHERE singleton=1').get();
  if (!row) fail('MAINTENANCE_STATE_INVALID');
  return row as unknown as Control;
}
function findRoot(directory: string): string | undefined {
  assertCollectionRecoveryNotIsolated(directory);
  if (!isAbsolute(directory)) return;
  let current = resolve(directory);
  for (;;) {
    // An unconfigured legacy factory must retain its original path validation
    // and error envelope. Validate here only after locating a managed protocol.
    if (existsSync(resolve(current, CONTROL))) { noLinks(current); return current; }
    const parent = dirname(current); if (parent === current) return;
    current = parent;
  }
}
function shared(root: string): { db: DatabaseSync; release(): void } {
  const db = connect(resolve(root, GATE));
  try { db.exec('BEGIN'); db.prepare('SELECT singleton FROM gate').get(); }
  catch (error) { db.close(); if (/locked|busy/i.test((error as Error).message)) fail('COLLECTION_MAINTENANCE_BUSY'); throw error; }
  let held = true;
  return { db, release() { if (!held) return; held = false; try { db.exec('ROLLBACK'); } finally { db.close(); } } };
}

/** Every controlled Store transaction, admin mutation and ledger write uses this.
 * No maintenance files means the historical runtime behavior is unchanged.
 * Existing participant leases may settle while draining; new admission may not. */
export function beginCollectionWrite(directory: string): () => void {
  const root = findRoot(directory); if (!root) return () => {};
  const lock = shared(root), control = connect(resolve(root, CONTROL));
  try {
    const current = state(control);
    const original = activity.getStore();
    const settling = current.phase === 'draining' && original?.held && localParticipants.get(key(root))?.has(original);
    if (current.phase !== 'running' && !settling && !(current.phase === 'handoff' && collectionRuntimeConstructionAllowed(directory))) fail('COLLECTION_MAINTENANCE_BUSY');
    return lock.release;
  } catch (error) { lock.release(); throw error; }
  finally { control.close(); }
}
export function withCollectionWrite<T>(directory: string, action: () => T): T {
  const release = beginCollectionWrite(directory);
  try { return action(); } finally { release(); }
}
export function assertCollectionAdmission(directory: string): void {
  if (collectionRuntimeBusinessAllowed(directory)) return;
  const root = findRoot(directory); if (!root) return;
  const db = connect(resolve(root, CONTROL));
  try { if (state(db).phase !== 'running') fail('COLLECTION_MAINTENANCE_BUSY'); }
  finally { db.close(); }
}
/** Store construction during an owned handoff remains separate from admitting
 * a request or claiming a paid task. Ordinary callers keep the old gate. */
export function assertCollectionConstructionAdmission(directory: string): void {
  if (collectionRuntimeConstructionAllowed(directory)) return;
  assertCollectionAdmission(directory);
}
/** The original ledger is the one exceptional resource during a state-root
 * recovery. This never grants admission to its old enclosing business tree. */
export function beginCollectionBudgetWrite(path: string): () => void {
  if (collectionRuntimeBudgetAllowed(path)) return () => {};
  return beginCollectionWrite(dirname(path));
}

/** Compare actual parsed host/provider settings before opening any budget.
 * A declared inventory is never evidence that the runtime uses those paths. */
export function assertCollectionRuntimeBinding(directory: string, actual: {
  origin?: string; budgetPath?: string; authorizationPath?: string; activationPath?: string;
}): void {
  const root = findRoot(directory); if (!root) return;
  const db = connect(resolve(root, CONTROL));
  try {
    const saved = JSON.parse(state(db).binding) as { origin: string; inventory: MaintenanceInventory };
    if (!saved.inventory || key(saved.inventory.stateDirectory) !== key(root)) fail('MAINTENANCE_BINDING_MISMATCH');
    for (const field of ['origin', 'budgetPath', 'authorizationPath', 'activationPath'] as const) {
      if (!Object.hasOwn(actual, field)) continue;
      const expected = field === 'origin' ? saved.origin : saved.inventory[field];
      const value = actual[field];
      if (typeof expected !== 'string' || typeof value !== 'string' || (field === 'origin' ? expected !== value : key(expected) !== key(value))) fail('MAINTENANCE_RUNTIME_BINDING_MISMATCH');
    }
  } finally { db.close(); }
}

/** Explicitly enroll a process before constructing Stores/recovering tasks.
 * A crash leaves a durable unresolved roster entry; expiry/PID absence never clears it. */
export function joinCollectionWriters(directory: string, kind: string): MaintenanceParticipant | undefined {
  const root = findRoot(directory); if (!root) return;
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(kind)) fail('MAINTENANCE_PARTICIPANT_INVALID');
  const lock = shared(root), db = connect(resolve(root, CONTROL)), id = randomUUID();
  let held = true, hooks: { freezeAdmission(): void; settle(): Promise<void> } | undefined;
  let draining: Promise<void> | undefined;
  const participant: MaintenanceParticipant = {
    id, get held() { return held; },
    run<T>(action: () => T): T { if (!held) fail('MAINTENANCE_PARTICIPANT_INVALID'); if (!collectionRuntimeConstructionAllowed(root)) assertCollectionAdmission(root); return activity.run(participant, action); },
    runSettlement<T>(action: () => T): T { if (!held || !localParticipants.get(key(root))?.has(participant)) fail('MAINTENANCE_PARTICIPANT_INVALID'); return activity.run(participant, action); },
    bind(value) { if (hooks || !held) fail('MAINTENANCE_PARTICIPANT_INVALID'); hooks = value; void poll(); },
    stopped() {
      if (!held) return;
      db.prepare("UPDATE participants SET status='stopped' WHERE id=? AND status='active'").run(id);
      held = false; clearInterval(timer); localParticipants.get(key(root))?.delete(participant);
      lock.release(); db.close();
    },
  };
  const poll = async () => {
    if (!held || !hooks || draining) return;
    if (state(db).phase === 'running' || state(db).phase === 'handoff' && collectionRuntimePollingAllowed(root)) return;
    try {
      draining = activity.run(participant, () => { hooks!.freezeAdmission(); return hooks!.settle(); }).then(() => { participant.stopped(); });
      await draining;
    } catch { draining = undefined; /* Keep lease and active roster; explicit retry can settle the same operations. */ }
  };
  let timer: ReturnType<typeof setInterval>;
  try {
    db.exec('BEGIN IMMEDIATE');
    if (state(db).phase !== 'running' && !(state(db).phase === 'handoff' && collectionRuntimeConstructionAllowed(root))) fail('COLLECTION_MAINTENANCE_BUSY');
    db.prepare("INSERT INTO participants VALUES(?,?,'active')").run(id, kind);
    db.exec('COMMIT');
    const locals = localParticipants.get(key(root)) ?? new Set<MaintenanceParticipant>();
    locals.add(participant); localParticipants.set(key(root), locals);
    timer = setInterval(() => { void poll(); }, 25); timer.unref();
    return participant;
  } catch (error) { try { db.exec('ROLLBACK'); } catch {} db.close(); lock.release(); throw error; }
}

export interface WriterMaintenance {
  readonly inventory: Readonly<MaintenanceInventory>;
  status(): { phase: string; epoch: number; operationId: string; participants: ParticipantRow[]; scope: 'owned-managed-cohort' };
  freeze(options: { operationId: string; timeoutMs?: number; scope?: 'owned-managed-cohort' | 'all-writers'; reconcileFrozen?: boolean;
    externalHandoffProof?: unknown; externalReview?: unknown; supervisorRecoveryProof?: unknown }): Promise<object>;
  /** Releasing the live lock keeps durable admission frozen. Reopening is a separate future operator operation. */
  release(proof: unknown): void;
  /** Explicitly reopen admission only. Never restarts a host, microphone or task. */
  resume(proof: unknown): void;
  close(): void;
}
export function openWriterMaintenance({ inventory, dataNamespace, origin }: {
  inventory: MaintenanceInventory; dataNamespace: string; origin: string;
}): WriterMaintenance {
  if (!isAbsolute(inventory.stateDirectory) || !dataNamespace || dataNamespace.length > 200 || !/^https?:\/\//.test(origin)) fail('MAINTENANCE_BINDING_INVALID');
  assertCollectionRecoveryNotIsolated(inventory.stateDirectory);
  const root = resolve(inventory.stateDirectory); noLinks(root); mkdirSync(root, { recursive: true, mode: 0o700 });
  const fixed: MaintenanceInventory = { stateDirectory: root };
  for (const field of ['budgetPath', 'authorizationPath', 'activationPath', 'ackDatabasePath'] as const) {
    const path = inventory[field]; if (path === undefined) continue;
    if (!isAbsolute(path)) fail('MAINTENANCE_BINDING_INVALID'); noLinks(path); fixed[field] = resolve(path);
  }
  const binding = JSON.stringify({ inventory: fixed, dataNamespace, origin });
  const db = connect(resolve(root, CONTROL));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS maintenance(singleton INTEGER PRIMARY KEY CHECK(singleton=1),phase TEXT NOT NULL,epoch INTEGER NOT NULL,operation TEXT NOT NULL,binding TEXT NOT NULL); CREATE TABLE IF NOT EXISTS participants(id TEXT PRIMARY KEY,kind TEXT NOT NULL,status TEXT NOT NULL)");
  const prepared = collectionRuntimeConstructionAllowed(root);
  db.prepare('INSERT OR IGNORE INTO maintenance VALUES(1,?,0,\'\',?)').run(prepared ? 'handoff' : 'running', binding);
  if (state(db).binding !== binding) { db.close(); fail('MAINTENANCE_BINDING_MISMATCH'); }
  const gate = connect(resolve(root, GATE));
  try {
    const tables = gate.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    if (!tables.length) gate.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE gate(singleton INTEGER PRIMARY KEY); INSERT INTO gate VALUES(1)');
    else if (tables.length !== 1 || tables[0]?.name !== 'gate' || gate.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete'
      || JSON.stringify(gate.prepare('SELECT singleton FROM gate').all().map(row => row.singleton)) !== '[1]'
      || JSON.stringify(gate.prepare('PRAGMA table_info(gate)').all().map(row => [row.name,row.type,row.pk])) !== '[["singleton","INTEGER",1]]') fail('MAINTENANCE_STATE_INVALID');
  }
  finally { gate.close(); }
  for (const path of [resolve(root, CONTROL), resolve(root, GATE)]) if (process.platform !== 'win32') chmodSync(path, 0o600);
  const immutable = Object.freeze(fixed);
  let closed = false, activeProof: object | undefined, freezing = false;
  return {
    inventory: immutable,
    status() { if (closed) fail('MAINTENANCE_CLOSED'); const row = state(db); return { phase: row.phase, epoch: row.epoch, operationId: row.operation, participants: db.prepare('SELECT id,kind,status FROM participants ORDER BY id').all() as unknown as ParticipantRow[], scope: 'owned-managed-cohort' }; },
    async freeze({ operationId, timeoutMs = 30000, scope = 'owned-managed-cohort', reconcileFrozen = false, externalHandoffProof, externalReview, supervisorRecoveryProof }) {
      if (closed || freezing) fail('COLLECTION_MAINTENANCE_BUSY');
      if (scope !== 'owned-managed-cohort') fail('UNVERIFIED_LEGACY_OR_OFFLINE_WRITERS');
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(operationId) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 300000) fail('MAINTENANCE_ARGUMENT_INVALID');
      // A shared external budget can still be written by Python/older processes.
      if (immutable.budgetPath && !inside(root, immutable.budgetPath)) {
        const recovered = supervisorRecoveryProof === undefined ? undefined : assertCollectionSupervisorRecoveryCurrent(supervisorRecoveryProof);
        const recoveredBudget = recovered && key(recovered.binding.stateDirectory) === key(root) && key(recovered.binding.budgetPath) === key(immutable.budgetPath);
        if (!recoveredBudget) {
        if (externalHandoffProof === undefined || externalReview === undefined) fail('UNVERIFIED_EXTERNAL_BUDGET_WRITERS');
        const review = assertCurrentWriterInventoryReview(externalReview);
        if (review.operationId !== operationId || review.origin !== origin || review.dataNamespace !== dataNamespace || key(review.stateDirectory) !== key(root)) fail('MAINTENANCE_BINDING_MISMATCH');
        const programs = assertExternalHandoffProofCurrent(externalHandoffProof, review);
        const covers = programs.some(program => program.resourceIdentities.some(resource => resource.kind === 'directory'
          ? inside(resource.path, immutable.budgetPath!) : key(resource.path) === key(immutable.budgetPath!)));
        if (!covers) fail('UNVERIFIED_EXTERNAL_BUDGET_WRITERS');
        if (externalFreeze.getStore() !== externalHandoffProof) {
          return withExternalHandoffProofRead(externalHandoffProof, review, () => externalFreeze.run(externalHandoffProof as object,
            () => this.freeze({ operationId, timeoutMs, scope, reconcileFrozen, externalHandoffProof, externalReview, supervisorRecoveryProof })));
        }
        }
      }
      if (activeProof && proofs.get(activeProof)?.held) { if (state(db).operation !== operationId) fail('MAINTENANCE_OPERATION_CONFLICT'); return activeProof; }
      const roster = db.prepare('SELECT id,kind,status FROM participants ORDER BY id').all() as unknown as ParticipantRow[];
      if (!roster.length) fail('MAINTENANCE_ROSTER_UNPROVEN');
      let current = state(db);
      if (current.phase !== 'running' && current.operation !== operationId) fail('MAINTENANCE_OPERATION_CONFLICT');
      if (current.phase === 'frozen' && reconcileFrozen !== true) fail('MAINTENANCE_LIVE_PROOF_LOST');
      freezing = true;
      let exclusive: DatabaseSync | undefined;
      try {
        db.exec('BEGIN IMMEDIATE'); current = state(db);
        if (current.phase === 'running') db.prepare("UPDATE maintenance SET phase='draining',epoch=epoch+1,operation=? WHERE singleton=1").run(operationId);
        else if (current.operation !== operationId) fail('MAINTENANCE_OPERATION_CONFLICT');
        db.exec('COMMIT');
        const end = Date.now() + timeoutMs;
        for (;;) {
          const pending = db.prepare("SELECT id FROM participants WHERE status!='stopped'").all();
          if (!pending.length) {
            exclusive = connect(resolve(root, GATE));
            try { exclusive.exec('BEGIN EXCLUSIVE'); break; }
            catch (error) { exclusive.close(); exclusive = undefined; if (!/locked|busy/i.test((error as Error).message)) throw error; }
          }
          if (Date.now() >= end) fail('MAINTENANCE_WRITERS_UNRESOLVED');
          await new Promise<void>(done => setTimeout(done, Math.min(25, Math.max(1, end - Date.now()))));
        }
        const frozen = state(db), rosterHash = hash(JSON.stringify(db.prepare('SELECT id,kind,status FROM participants ORDER BY id').all()));
        db.prepare("UPDATE maintenance SET phase='frozen' WHERE singleton=1").run();
        const proof = Object.freeze({ scope: 'owned-managed-cohort', epoch: frozen.epoch });
        const record = { held: true, readers: 0, lease: undefined as unknown as FrozenReadLease,
          transfer() {
            record.lease.assertCurrent(); if (record.readers) fail('MAINTENANCE_BACKUP_IN_PROGRESS');
            const originalIds = (db.prepare('SELECT id FROM participants').all() as unknown as { id: string }[]).map(row => row.id);
            if (db.prepare("SELECT id FROM participants WHERE status!='stopped'").all().length) fail('MAINTENANCE_WRITERS_UNRESOLVED');
            // Persist denial before giving up the original exclusive gate. No
            // transient running phase exists, including on power loss here.
            db.prepare("UPDATE maintenance SET phase='handoff' WHERE singleton=1 AND phase='frozen' AND epoch=? AND operation=?").run(frozen.epoch, operationId);
            const token = Object.freeze({ schema: 'kdl.collection.handoff-lease.v1' });
            handoffs.set(token, { assertCurrent() {
              noLinks(resolve(root, CONTROL)); if (!existsSync(resolve(root, CONTROL))) fail('COLLECTION_HANDOFF_LEASE_LOST');
              const heldControl = new DatabaseSync(resolve(root, CONTROL), { readOnly: true });
              try { const now = state(heldControl);
                if (now.phase !== 'handoff' || now.epoch !== frozen.epoch || now.operation !== operationId || now.binding !== binding) fail('COLLECTION_HANDOFF_LEASE_LOST');
                for (const id of originalIds) if (heldControl.prepare('SELECT status FROM participants WHERE id=?').get(id)?.status !== 'stopped') fail('COLLECTION_HANDOFF_LEASE_LOST');
              } finally { heldControl.close(); }
            } });
            record.release(); activeProof = undefined; return token;
          },
          release() { if (!record.held) return; if (record.readers) fail('MAINTENANCE_BACKUP_IN_PROGRESS'); record.held = false; try { exclusive!.exec('ROLLBACK'); } finally { exclusive!.close(); } } };
        record.lease = Object.freeze({ inventory: immutable, dataNamespace, origin, operationId, epoch: frozen.epoch, rosterHash, scope: 'owned-managed-cohort' as const,
          assertCurrent() { if (closed || !record.held) fail('MAINTENANCE_LIVE_PROOF_LOST'); const row = state(db); if (row.phase !== 'frozen' || row.epoch !== frozen.epoch || row.operation !== operationId || row.binding !== binding) fail('MAINTENANCE_LIVE_PROOF_LOST'); } });
        proofs.set(proof, record); activeProof = proof; return proof;
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} if (exclusive) { try { exclusive.exec('ROLLBACK'); } finally { exclusive.close(); } } throw error; }
      finally { freezing = false; }
    },
    release(proof) { const record = typeof proof === 'object' && proof ? proofs.get(proof) : undefined; if (!record || proof !== activeProof) fail('MAINTENANCE_PROOF_INVALID'); record.release(); },
    resume(proof) {
      const record = typeof proof === 'object' && proof ? proofs.get(proof) : undefined;
      if (!record || proof !== activeProof) fail('MAINTENANCE_PROOF_INVALID'); record.lease.assertCurrent();
      if (record.readers) fail('MAINTENANCE_BACKUP_IN_PROGRESS');
      if (db.prepare("SELECT id FROM participants WHERE status!='stopped'").all().length) fail('MAINTENANCE_WRITERS_UNRESOLVED');
      db.prepare("UPDATE maintenance SET phase='running',operation='' WHERE singleton=1").run();
      record.release(); activeProof = undefined;
    },
    close() { if (closed) return; if (activeProof) proofs.get(activeProof)?.release(); closed = true; db.close(); },
  };
}

export async function withFrozenRead<T>(proof: unknown, work: (lease: FrozenReadLease) => Promise<T>): Promise<T> {
  const record = typeof proof === 'object' && proof ? proofs.get(proof) : undefined;
  if (!record) fail('MAINTENANCE_PROOF_INVALID');
  record.lease.assertCurrent(); record.readers++;
  try { const value = await work(record.lease); record.lease.assertCurrent(); return value; }
  finally { record.readers--; }
}
export function transferCollectionFrozenToHandoff(proof: unknown): object {
  const record = proof && typeof proof === 'object' ? proofs.get(proof) : undefined;
  if (!record) fail('MAINTENANCE_PROOF_INVALID'); return record.transfer();
}
export function assertCollectionHandoffCurrent(proof: unknown): void {
  const record = proof && typeof proof === 'object' ? handoffs.get(proof) : undefined;
  if (!record) fail('COLLECTION_HANDOFF_LEASE_INVALID'); record.assertCurrent();
}
/** A new process must actually own the original supervisor OS lease before it
 * can reconcile these exact two rows. No PID, elapsed time or journal JSON can
 * retire another participant, and an unknown active row blocks the whole step. */
export async function freezeRecoveredCollectionSupervisor(options: {
  supervisorProof: unknown; operationId: string; timeoutMs?: number;
}): Promise<{ maintenance: WriterMaintenance; proof: object; inventory: MaintenanceInventory; dataNamespace: string; origin: string }> {
  const details = assertCollectionSupervisorRecoveryCurrent(options.supervisorProof);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(options.operationId) || options.operationId === details.operationId) fail('SUPERVISOR_RECOVERY_MAINTENANCE_ROUND_REQUIRED');
  return withCollectionSupervisorRecoveryAdmission(options.supervisorProof, async () => {
    const root = resolve(details.binding.stateDirectory), file = resolve(root, CONTROL); noLinks(file);
    if (!existsSync(file)) fail('SUPERVISOR_RECOVERY_CONTROL_MISSING');
    const db = connect(file);
    let saved: { inventory: MaintenanceInventory; dataNamespace: string; origin: string };
    try {
      db.exec('BEGIN IMMEDIATE'); const control = state(db); saved = JSON.parse(control.binding) as typeof saved;
      if (control.phase !== 'handoff' || saved.origin !== details.binding.origin || key(saved.inventory.stateDirectory) !== key(root)
        || !saved.inventory.budgetPath || key(saved.inventory.budgetPath) !== key(details.binding.budgetPath)) fail('SUPERVISOR_RECOVERY_CONTROL_BINDING_CHANGED');
      const rows = db.prepare('SELECT id,kind,status FROM participants').all() as unknown as ParticipantRow[];
      const ownedIds = new Set(details.roles.map(row => row.participantId));
      if (ownedIds.size !== 2 || rows.some(row => row.status !== 'stopped' && !ownedIds.has(row.id))) fail('SUPERVISOR_RECOVERY_UNKNOWN_WRITER');
      for (const role of details.roles) {
        const row = rows.find(item => item.id === role.participantId);
        if (!row || row.kind !== (role.role === 'api' ? 'https-host' : 'background-worker')) fail('SUPERVISOR_RECOVERY_ROLE_BINDING_CHANGED');
      }
      assertCollectionSupervisorRecoveryCurrent(options.supervisorProof);
      for (const id of ownedIds) db.prepare("UPDATE participants SET status='stopped' WHERE id=?").run(id);
      db.prepare("UPDATE maintenance SET phase='draining',epoch=epoch+1,operation=? WHERE singleton=1 AND phase='handoff'").run(options.operationId);
      db.exec('COMMIT');
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    finally { db.close(); }
    const maintenance = openWriterMaintenance(saved!);
    try {
      const proof = await maintenance.freeze({ operationId: options.operationId, timeoutMs: options.timeoutMs, supervisorRecoveryProof: options.supervisorProof });
      return { maintenance, proof, inventory: { ...saved!.inventory }, dataNamespace: saved!.dataNamespace, origin: saved!.origin };
    } catch (error) { maintenance.close(); throw error; }
  });
}
