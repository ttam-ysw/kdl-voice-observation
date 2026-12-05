import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertCurrentWriterInventoryReview } from './writer-inventory.mjs';
import { withVerifiedCollectionStop } from './writer-stop-verification.mjs';
import { withFrozenRead, transferCollectionFrozenToHandoff, assertCollectionHandoffCurrent } from './writer-maintenance.mjs';
import { assertBrowserStopProofCurrent, browserStopProofSignal } from './browser-stop-verification.mjs';
import { assertExternalHandoffProofCurrent } from './managed-external-program.mjs';
import type { ReleaseBinding } from './release-activation.mjs';
import type { FrozenReadLease } from './writer-maintenance.mjs';
import { assertCollectionRecoveryAdmissionCurrent } from './recovery-admission.mjs';
import { assertCollectionTakeoverPreparation, assertCollectionTakeoverPreparationArtifacts } from './takeover-preparation.mjs';
import type { ReleaseSelectionRequest } from './release-activation.mjs';
import { acquireCollectionSupervisorLease, recoverCollectionSupervisorLease, assertCollectionSupervisorLeaseCurrent, assertCollectionSupervisorRecoveryCurrent, withCollectionSupervisorLeaseRead } from './supervisor-lease.mjs';

export type CollectionRuntimeRole = 'api' | 'worker';
export type CollectionStopOptions = Omit<Parameters<typeof withVerifiedCollectionStop>[0], 'work'>;
interface RuntimeOwner {
  id: string; binding: ReleaseBinding; source: FrozenReadLease; stop: CollectionStopOptions;
  phase: 'PREPARING' | 'ACTIVE' | 'DRAINING' | 'FAILED' | 'STOPPED'; handoff?: object;
  generation: number; pointerSha256?: string; abort: AbortController;
  roles: Map<CollectionRuntimeRole, ReadyRuntime>;
  claims: Set<CollectionRuntimeRole>;
  assertCommitted?: () => void;
  recoveryAdmission?: unknown;
  preparation: unknown;
  supervisor: ReturnType<typeof acquireCollectionSupervisorLease>;
  deploymentOperationId: string;
  stopping?: Promise<void>;
  finishSupervisorRead(): void;
  supervisorRead: Promise<void>;
}
interface ReadyRuntime { instanceId: string; participantId: string; stop(): Promise<unknown>; assertReady(): void }
/** Private same-process bridge used only after the immutable managed package
 * was checked. It forwards to the original owner, never clones its authority. */
export interface CollectionRuntimeAdmissionPort {
  assert(): void; run<T>(work: () => T): T; construction(path: string): boolean; resource(path: string): boolean;
  business(path: string): boolean; budget(path: string): boolean; active(): void;
  polling(path: string): boolean;
  claim(role: CollectionRuntimeRole): void; ready(role: CollectionRuntimeRole, runtime: ReadyRuntime): void;
  start(role: CollectionRuntimeRole, directory: string, origin: string | undefined, budgetPath: string | undefined): void;
}
const owners = new WeakMap<object, RuntimeOwner>();
const bridges = new WeakMap<object, CollectionRuntimeAdmissionPort>();
const context = new AsyncLocalStorage<object>();
const supervisorRecoveryContext = new AsyncLocalStorage<object>();
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const inside = (parent: string, child: string) => { const suffix = relative(key(parent), key(child)); return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep); };
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function owner(capability: unknown): RuntimeOwner {
  const value = capability && typeof capability === 'object' ? owners.get(capability) : undefined;
  if (!value || value.phase === 'FAILED' || value.phase === 'STOPPED') fail('COLLECTION_RUNTIME_ADMISSION_INVALID');
  return value;
}
function liveOwners(value: RuntimeOwner): void {
  assertCollectionSupervisorLeaseCurrent(value.supervisor.proof);
  // Drain may settle existing work after a remote control disconnect. It never
  // reopens business/claim admission or creates a replacement request.
  if (value.phase === 'DRAINING') { if (value.handoff) assertCollectionHandoffCurrent(value.handoff); return; }
  if (value.phase === 'ACTIVE') { assertCollectionHandoffCurrent(value.handoff); value.assertCommitted?.(); return; }
  const review = assertCurrentWriterInventoryReview(value.stop.review);
  if (value.stop.browserProof !== undefined) assertBrowserStopProofCurrent(value.stop.browserProof, review);
  if (value.stop.programProof !== undefined) assertExternalHandoffProofCurrent(value.stop.programProof, review);
  if (value.handoff) assertCollectionHandoffCurrent(value.handoff); else {
    value.source.assertCurrent();
    if (value.recoveryAdmission !== undefined) assertCollectionRecoveryAdmissionCurrent(value.recoveryAdmission, value.binding);
  }
}

/** Only actual live stop capabilities can mint admission. A report, PID, env
 * variable, copied capability or selected pointer cannot enter this registry. */
export async function createCollectionRuntimeAdmission(options: {
  stop: CollectionStopOptions; binding: ReleaseBinding; expectedGeneration: number; recoveryAdmission?: unknown;
  preparation?: unknown; selection?: ReleaseSelectionRequest;
  supervisorLease?: ReturnType<typeof recoverCollectionSupervisorLease>;
}): Promise<object> {
  if (!options || !Number.isSafeInteger(options.expectedGeneration) || options.expectedGeneration < 0
    || !isAbsolute(options.binding.stateDirectory) || !isAbsolute(options.binding.budgetPath)) fail('COLLECTION_RUNTIME_BINDING_INVALID');
  // Raw data locks are capture fences, not a stopped process/closed launcher.
  if (options.stop.sqliteProof !== undefined || options.stop.fileProof !== undefined) fail('COLLECTION_TAKEOVER_REQUIRES_STOPPED_OWNERS');
  let acquired: ReturnType<typeof acquireCollectionSupervisorLease> | undefined;
  let acquiredReader: { finish(): void; done: Promise<void> } | undefined;
  try { return await withVerifiedCollectionStop({ ...options.stop, work: async report => {
    if (!report.participants.length || report.participants.some(row => !row.takeoverSafe)) fail('COLLECTION_TAKEOVER_REQUIRES_STOPPED_OWNERS');
    return withFrozenRead(options.stop.backendProof, async source => {
      if (options.binding.origin !== source.origin || !source.inventory.budgetPath || key(options.binding.budgetPath) !== key(source.inventory.budgetPath)) fail('COLLECTION_ORIGINAL_BUDGET_REQUIRED');
      if (key(options.binding.stateDirectory) !== key(source.inventory.stateDirectory)) assertCollectionRecoveryAdmissionCurrent(options.recoveryAdmission, options.binding);
      if (!options.selection) fail('TAKEOVER_PREPARATION_REQUIRED');
      await assertCollectionTakeoverPreparation(options.preparation, { stop: options.stop, selection: options.selection });
      if (options.selection.expectedGeneration !== options.expectedGeneration || options.selection.binding.origin !== options.binding.origin
        || key(options.selection.binding.stateDirectory) !== key(options.binding.stateDirectory) || key(options.selection.binding.budgetPath) !== key(options.binding.budgetPath)) fail('TAKEOVER_PREPARATION_BINDING_MISMATCH');
      const resumed = options.supervisorLease === undefined ? undefined : assertCollectionSupervisorRecoveryCurrent(options.supervisorLease.proof);
      if (resumed && (resumed.generation !== options.expectedGeneration + 1 || resumed.binding.origin !== options.binding.origin
        || key(resumed.binding.stateDirectory) !== key(options.binding.stateDirectory) || key(resumed.binding.budgetPath) !== key(options.binding.budgetPath))) fail('COLLECTION_RUNTIME_RECOVERY_BINDING_MISMATCH');
      const supervisor = options.supervisorLease ?? acquireCollectionSupervisorLease({ directory: options.selection.controlDirectory,
        operationId: source.operationId, generation: options.expectedGeneration + 1, binding: options.binding });
      acquired = supervisor;
      let finishSupervisorRead!: () => void;
      const lifetime = new Promise<void>(done => { finishSupervisorRead = done; });
      const supervisorRead = withCollectionSupervisorLeaseRead(supervisor.proof, async () => { await lifetime; });
      acquiredReader = { finish: finishSupervisorRead, done: supervisorRead };
      // Recovery admission is separately verified before a different state root
      // is supplied by the handoff coordinator. The original ledger stays put.
      const cap = Object.freeze({ schema: 'kdl.collection.runtime-admission.v1' });
      const value: RuntimeOwner = { id: randomUUID(), binding: Object.freeze({ origin: options.binding.origin,
        stateDirectory: resolve(options.binding.stateDirectory), budgetPath: resolve(options.binding.budgetPath) }),
        source, stop: options.stop, phase: 'PREPARING', generation: options.expectedGeneration + 1, abort: new AbortController(), roles: new Map(), claims: new Set(), recoveryAdmission: options.recoveryAdmission, preparation: options.preparation,
        supervisor, deploymentOperationId: resumed?.operationId ?? source.operationId, finishSupervisorRead, supervisorRead };
      owners.set(cap, value);
      if (options.stop.browserProof !== undefined) {
        const signal = browserStopProofSignal(options.stop.browserProof, assertCurrentWriterInventoryReview(options.stop.review));
        signal.addEventListener('abort', () => { if (value.phase === 'PREPARING') { value.abort.abort(); value.phase = 'DRAINING'; } }, { once: true });
      }
      return cap;
    });
  } }); } catch (error) { acquiredReader?.finish(); if (acquiredReader) await acquiredReader.done; acquired?.release(); throw error; }
}
export function collectionRuntimeAdmissionStatus(capability: unknown) {
  const value = owner(capability); return { id: value.id, phase: value.phase, binding: value.binding, generation: value.generation,
    roles: [...value.roles].map(([role, row]) => ({ role, instanceId: row.instanceId, participantId: row.participantId })), supervisor: value.supervisor.identity, automaticRetry: false as const };
}
export function withCollectionRuntimeAdmission<T>(capability: unknown, work: () => T): T {
  const port = capability && typeof capability === 'object' ? bridges.get(capability) : undefined;
  if (port) { port.assert(); return context.run(capability as object, () => port.run(work)); }
  const value = owner(capability); liveOwners(value); return context.run(capability as object, work);
}
export function collectionRuntimeConstructionAllowed(directory: string): boolean {
  const cap = context.getStore(); if (!cap) return false;
  const port = bridges.get(cap); if (port) return port.construction(directory);
  const value = owner(cap); liveOwners(value); return Boolean(value.handoff) && inside(value.binding.stateDirectory, directory);
}
/** Scheduling observation only: this cannot authorize a Store write, HTTP
 * request, task claim or commit. Full live checks remain at those boundaries. */
export function collectionRuntimePollingAllowed(directory: string): boolean {
  const cap = context.getStore(); if (!cap) return false;
  const port = bridges.get(cap); if (port) return port.polling(directory);
  const value = owners.get(cap);
  return Boolean(value && value.phase !== 'FAILED' && value.phase !== 'STOPPED' && value.handoff && inside(value.binding.stateDirectory, directory));
}
export function collectionRuntimeResourceAllowed(path: string): boolean {
  const recovery = supervisorRecoveryContext.getStore();
  if (recovery) {
    const saved = assertCollectionSupervisorRecoveryCurrent(recovery);
    if (inside(saved.binding.stateDirectory, path) || key(saved.binding.budgetPath) === key(path)) return true;
  }
  const cap = context.getStore(); if (!cap) return false;
  const port = bridges.get(cap); if (port) return port.resource(path);
  const value = owner(cap); liveOwners(value);
  return Boolean(value.handoff) && (inside(value.binding.stateDirectory, path) || key(path) === key(value.binding.budgetPath));
}
/** Permits only inspection/maintenance construction in the original restored
 * tree. Its business gate remains shut; this is not runtime or fee admission. */
export function withCollectionSupervisorRecoveryAdmission<T>(proof: unknown, work: () => T): T {
  assertCollectionSupervisorRecoveryCurrent(proof); return supervisorRecoveryContext.run(proof as object, work);
}
export function assertCollectionRuntimeActive(capability: unknown): void {
  const port = capability && typeof capability === 'object' ? bridges.get(capability) : undefined;
  if (port) return port.active();
  const value = owner(capability); liveOwners(value); if (value.phase !== 'ACTIVE') fail('COLLECTION_RUNTIME_NOT_ACTIVE');
}
export function collectionRuntimeBusinessAllowed(directory: string): boolean {
  const cap = context.getStore(); if (!cap) return false;
  const port = bridges.get(cap); if (port) return port.business(directory);
  const value = owner(cap);
  // A preparing/draining owner cannot claim business work regardless of the
  // live stop proofs. Deny before their filesystem checks so idle schedulers
  // cannot starve the I/O needed to finish preparing the owned worker.
  if (value.phase !== 'ACTIVE') fail('COLLECTION_RUNTIME_NOT_ACTIVE');
  liveOwners(value);
  if (!inside(value.binding.stateDirectory, directory)) return false;
  return true;
}
export function claimCollectionRuntimeRole(capability: unknown, role: CollectionRuntimeRole): void {
  const port = capability && typeof capability === 'object' ? bridges.get(capability) : undefined;
  if (port) return port.claim(role);
  const value = owner(capability); liveOwners(value);
  if (!value.handoff || value.phase !== 'PREPARING' || value.claims.has(role)) fail('COLLECTION_RUNTIME_ROLE_CONFLICT');
  value.claims.add(role);
}
export function assertCollectionRuntimeStartBinding(capability: unknown, role: CollectionRuntimeRole, directory: string, origin: string | undefined, budgetPath: string | undefined): void {
  const port = capability && typeof capability === 'object' ? bridges.get(capability) : undefined;
  if (port) return port.start(role, directory, origin, budgetPath);
  const value = owner(capability); liveOwners(value);
  if (!value.handoff || value.phase !== 'PREPARING' || key(directory) !== key(value.binding.stateDirectory)
    || origin?.replace(/\/$/, '') !== value.binding.origin || !budgetPath || key(budgetPath) !== key(value.binding.budgetPath)) fail('COLLECTION_RUNTIME_BINDING_MISMATCH');
}
export function collectionRuntimeBudgetAllowed(path: string): boolean {
  const cap = context.getStore(); if (!cap) return false;
  const port = bridges.get(cap); if (port) return port.budget(path);
  const value = owner(cap); liveOwners(value);
  if (key(path) !== key(value.binding.budgetPath)) return false;
  // Even recovery/constructor writes cannot reserve or settle money before
  // activation. Existing unknown reservations retain their original bytes/IDs.
  if (!['ACTIVE', 'DRAINING'].includes(value.phase)) fail('COLLECTION_RUNTIME_NOT_ACTIVE'); return true;
}
export function assertCollectionSelectionAdmission(capability: unknown, binding: ReleaseBinding, generation: number): void {
  const value = owner(capability); liveOwners(value);
  assertCollectionTakeoverPreparationArtifacts(value.preparation);
  if (value.phase !== 'PREPARING' || value.handoff || value.generation !== generation
    || value.binding.origin !== binding.origin || key(value.binding.stateDirectory) !== key(binding.stateDirectory)
    || key(value.binding.budgetPath) !== key(binding.budgetPath)) fail('COLLECTION_RUNTIME_SELECTION_MISMATCH');
}
export function collectionRuntimeSourceBinding(capability: unknown): ReleaseBinding {
  const value = owner(capability); liveOwners(value);
  return { origin: value.source.origin, stateDirectory: value.source.inventory.stateDirectory, budgetPath: value.source.inventory.budgetPath! };
}
export function transferCollectionRuntimeAdmission(capability: unknown, pointerSha256: string): void {
  const value = owner(capability); liveOwners(value);
  assertCollectionTakeoverPreparationArtifacts(value.preparation);
  if (value.phase !== 'PREPARING' || value.handoff || !/^[a-f0-9]{64}$/.test(pointerSha256)) fail('COLLECTION_RUNTIME_ADMISSION_INVALID');
  value.handoff = transferCollectionFrozenToHandoff(value.stop.backendProof);
  value.pointerSha256 = pointerSha256; liveOwners(value);
}
/** Registered only by an actually prepared owned runtime, never CLI JSON. */
export function registerCollectionRuntimeReady(capability: unknown, role: CollectionRuntimeRole, runtime: ReadyRuntime): void {
  const port = capability && typeof capability === 'object' ? bridges.get(capability) : undefined;
  if (port) return port.ready(role, { ...runtime, stop: () => withCollectionRuntimeAdmission(capability, () => runtime.stop()) });
  const value = owner(capability); liveOwners(value);
  if (!value.handoff || value.phase !== 'PREPARING' || !value.claims.has(role) || value.roles.has(role) || !runtime.instanceId || !runtime.participantId || typeof runtime.stop !== 'function' || typeof runtime.assertReady !== 'function') fail('COLLECTION_RUNTIME_ROLE_CONFLICT');
  runtime.assertReady(); value.roles.set(role, { ...runtime, stop: () => withCollectionRuntimeAdmission(capability, () => runtime.stop()) });
}
/** Synchronous commit: no event-loop gap between final proof and opening both
 * roles. Persistent maintenance remains handoff; ordinary old starts stay shut. */
export function activateCollectionRuntimeAdmission(capability: unknown, pointerSha256: string, commit: {
  journalPath: string; operationId: string; requestHash: string; payloadSha256: string; pointerPath: string;
}): void {
  const value = owner(capability); liveOwners(value);
  if (value.phase !== 'PREPARING' || value.pointerSha256 !== pointerSha256 || value.roles.size !== 2
    || !value.roles.has('api') || !value.roles.has('worker')) fail('COLLECTION_RUNTIME_NOT_READY');
  for (const row of value.roles.values()) row.assertReady();
  assertCollectionTakeoverPreparationArtifacts(value.preparation);
  if (!commit || commit.operationId !== value.deploymentOperationId || !/^[a-f0-9]{64}$/.test(commit.requestHash)
    || !/^[a-f0-9]{64}$/.test(commit.payloadSha256) || !isAbsolute(commit.journalPath) || !isAbsolute(commit.pointerPath)) fail('COLLECTION_RUNTIME_COMMIT_INVALID');
  const fileIdentity = (path: string) => {
    let at = resolve(path);
    for (;;) { if (lstatSync(at).isSymbolicLink() || key(realpathSync(at)) !== key(at)) fail('COLLECTION_RUNTIME_COMMIT_PATH_INVALID'); const parent = dirname(at); if (parent === at) break; at = parent; }
    const info = lstatSync(path); if (!info.isFile() || info.nlink !== 1) fail('COLLECTION_RUNTIME_COMMIT_PATH_INVALID'); return { dev: info.dev, ino: info.ino };
  };
  const journalIdentity = fileIdentity(commit.journalPath), pointerIdentity = fileIdentity(commit.pointerPath);
  const assertCommitted = () => {
    const journalNow = fileIdentity(commit.journalPath), pointerNow = fileIdentity(commit.pointerPath);
    if (journalNow.dev !== journalIdentity.dev || journalNow.ino !== journalIdentity.ino || pointerNow.dev !== pointerIdentity.dev || pointerNow.ino !== pointerIdentity.ino
      || sha(readFileSync(commit.pointerPath)) !== pointerSha256) fail('COLLECTION_RUNTIME_COMMIT_CHANGED');
    const db = new DatabaseSync(commit.journalPath, { readOnly: true });
    try {
      const row = db.prepare('SELECT request_hash,phase,payload FROM handoffs WHERE operation_id=?').get(commit.operationId);
      if (row?.request_hash !== commit.requestHash || row.phase !== 'COMMITTED' || typeof row.payload !== 'string' || sha(row.payload) !== commit.payloadSha256) fail('COLLECTION_RUNTIME_COMMIT_LOST');
      const payload = JSON.parse(row.payload) as { binding?: ReleaseBinding; sourceBinding?: ReleaseBinding; selection?: { generation?: number; pointerSha256?: string }; roles?: { role: string; instanceId: string; participantId: string }[] };
      if (payload.selection?.generation !== value.generation || payload.selection.pointerSha256 !== pointerSha256
        || !payload.binding || payload.binding.origin !== value.binding.origin || key(payload.binding.stateDirectory) !== key(value.binding.stateDirectory) || key(payload.binding.budgetPath) !== key(value.binding.budgetPath)
        || !payload.sourceBinding || payload.sourceBinding.origin !== value.source.origin || key(payload.sourceBinding.stateDirectory) !== key(value.source.inventory.stateDirectory)
        || key(payload.sourceBinding.budgetPath) !== key(value.source.inventory.budgetPath!)
        || JSON.stringify(payload.roles) !== JSON.stringify([...value.roles].map(([role, runtime]) => ({ role, instanceId: runtime.instanceId, participantId: runtime.participantId })))) fail('COLLECTION_RUNTIME_COMMIT_BINDING_MISMATCH');
    } finally { db.close(); }
  };
  liveOwners(value); assertCommitted(); value.assertCommitted = assertCommitted; value.phase = 'ACTIVE';
}
export async function stopCollectionRuntimeAdmission(capability: unknown): Promise<void> {
  const value = capability && typeof capability === 'object' ? owners.get(capability) : undefined;
  if (!value) fail('COLLECTION_RUNTIME_ADMISSION_INVALID');
  if (value.phase === 'STOPPED') return;
  if (value.stopping) return value.stopping;
  value.phase = 'DRAINING'; value.abort.abort();
  value.stopping = (async () => {
    const stopped = await Promise.allSettled([...value.roles.values()].map(row => row.stop()));
    if (stopped.some(row => row.status === 'rejected')) fail('COLLECTION_RUNTIME_NEEDS_RECONCILE');
    value.phase = 'STOPPED'; value.finishSupervisorRead(); await value.supervisorRead; value.supervisor.release();
  })();
  try { await value.stopping; } catch (error) { value.stopping = undefined; throw error; }
}
export function collectionRuntimeAdmissionPort(capability: unknown, scope: { role: CollectionRuntimeRole; root: string; manifestSha256: string; pointerSha256: string; generation: number }): CollectionRuntimeAdmissionPort {
  const value = owner(capability); liveOwners(value);
  if (!isAbsolute(scope.root) || !/^[a-f0-9]{64}$/.test(scope.manifestSha256) || scope.pointerSha256 !== value.pointerSha256 || scope.generation !== value.generation) fail('COLLECTION_RUNTIME_PACKAGE_MISMATCH');
  const roleMatches = (role: CollectionRuntimeRole) => { if (role !== scope.role) fail('COLLECTION_RUNTIME_ROLE_CONFLICT'); };
  const run = <T,>(work: () => T): T => withCollectionRuntimeAdmission(capability, work);
  return Object.freeze({ assert() { liveOwners(owner(capability)); }, run,
    construction: (path: string) => run(() => collectionRuntimeConstructionAllowed(path)),
    resource: (path: string) => run(() => collectionRuntimeResourceAllowed(path)),
    business: (path: string) => {
      // The bridge's run() also validates live proofs. An already-forbidden
      // preparing claim must not perform those checks before being rejected.
      if (owner(capability).phase !== 'ACTIVE') fail('COLLECTION_RUNTIME_NOT_ACTIVE');
      return run(() => collectionRuntimeBusinessAllowed(path));
    },
    polling: (path: string) => context.run(capability as object, () => collectionRuntimePollingAllowed(path)),
    budget: (path: string) => run(() => collectionRuntimeBudgetAllowed(path)),
    active: () => assertCollectionRuntimeActive(capability), claim: (role: CollectionRuntimeRole) => { roleMatches(role); claimCollectionRuntimeRole(capability, role); },
    ready: (role: CollectionRuntimeRole, runtime: ReadyRuntime) => { roleMatches(role); registerCollectionRuntimeReady(capability, role, runtime); },
    start(role: CollectionRuntimeRole, directory: string, origin: string | undefined, budgetPath: string | undefined) { roleMatches(role); assertCollectionRuntimeStartBinding(capability, role, directory, origin, budgetPath); },
  });
}
export function installCollectionRuntimeAdmissionPort(capability: unknown, port: CollectionRuntimeAdmissionPort | undefined): void {
  if (capability && typeof capability === 'object' && owners.has(capability)) return;
  const methods = ['assert','run','construction','resource','business','budget','active','polling','claim','ready','start'] as const;
  if (!capability || typeof capability !== 'object' || !port || !Object.isFrozen(port)
    || Object.keys(port).sort().join(',') !== [...methods].sort().join(',') || methods.some(name => typeof port[name] !== 'function')) fail('COLLECTION_RUNTIME_PORT_INVALID');
  port.assert();
  const prior = bridges.get(capability); if (prior && prior !== port) fail('COLLECTION_RUNTIME_PORT_CONFLICT'); bridges.set(capability, port);
}
