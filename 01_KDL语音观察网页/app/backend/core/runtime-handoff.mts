import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { selectApplicationRelease } from './release-activation.mjs';
import type { ReleaseSelectionRequest, ReleaseSelectionResult, ReleaseBinding } from './release-activation.mjs';
import { assertCurrentWriterInventoryReview, withWriterInventoryReview } from './writer-inventory.mjs';
import { openWriterMaintenance } from './writer-maintenance.mjs';
import { createCollectionRuntimeAdmission, transferCollectionRuntimeAdmission, withCollectionRuntimeAdmission,
  collectionRuntimeAdmissionStatus, activateCollectionRuntimeAdmission, assertCollectionRuntimeActive, stopCollectionRuntimeAdmission } from './runtime-admission.mjs';
import type { CollectionStopOptions } from './runtime-admission.mjs';
import { withBrowserStopProofRead, assertBrowserStopProofCurrent } from './browser-stop-verification.mjs';
import { withExternalHandoffProofRead } from './managed-external-program.mjs';
import type { DeploymentEnvironment } from '../types/deployment-entry.ts';
import { assertCollectionTakeoverPreparation, assertCollectionTakeoverPreparationArtifacts, prepareCollectionTakeover } from './takeover-preparation.mjs';
import { assertCollectionSupervisorRecoveryCurrent, recoverCollectionSupervisorLease } from './supervisor-lease.mjs';

export interface CommittedHandoffBinding {
  operationId: string; epoch?: number; revision?: number; rosterSha256?: string;
  generation?: number; origin?: string; dataNamespace?: string; stateDirectory?: string; budgetPath?: string;
  completionId?: string; targetManifestSha256?: string; completionSha256?: string;
  browserHolds?: readonly { participantId: string; profileId: string; localEpoch: string; snapshotSha256: string;
    controllerId: string; publicKeySha256: string; controlStateSha256: string }[];
}
interface Completion {
  binding: Required<CommittedHandoffBinding>; assert(): void;
}
const completions = new WeakMap<object, Completion>();
const liveCompletions = new Map<string, object>();
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
function safeFile(path: string, missing = false): void {
  if (!isAbsolute(path)) fail('COLLECTION_HANDOFF_PATH_INVALID'); let current = resolve(path);
  for (;;) {
    try { const info = lstatSync(current); if (info.isSymbolicLink() || info.isFile() && info.nlink !== 1 || key(realpathSync(current)) !== key(current)) fail('COLLECTION_HANDOFF_PATH_INVALID'); }
    catch (error) { if (!missing || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
function journal(path: string): DatabaseSync {
  for (const suffix of ['', '-wal', '-shm', '-journal']) safeFile(path + suffix, true);
  const db = new DatabaseSync(path); db.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
  db.exec('CREATE TABLE IF NOT EXISTS handoffs(operation_id TEXT PRIMARY KEY,request_hash TEXT NOT NULL,phase TEXT NOT NULL,payload TEXT NOT NULL)'); return db;
}
export function assertCommittedHandoff(completion: unknown, expected: CommittedHandoffBinding): Required<CommittedHandoffBinding> {
  const value = completion && typeof completion === 'object' ? completions.get(completion) : undefined;
  if (!value || !expected || typeof expected.operationId !== 'string' || Object.keys(expected).some(field => !Object.hasOwn(value.binding, field))) fail('COLLECTION_HANDOFF_COMPLETION_INVALID');
  for (const [field, target] of Object.entries(expected)) {
    const actual = value.binding[field as keyof CommittedHandoffBinding];
    if (field === 'stateDirectory' || field === 'budgetPath' ? typeof target !== 'string' || key(String(actual)) !== key(target)
      : field === 'browserHolds' ? JSON.stringify(actual) !== JSON.stringify(target) : actual !== target) fail('COLLECTION_HANDOFF_COMPLETION_MISMATCH');
  }
  value.assert(); return value.binding;
}
/** Same-process control listener reconnect only. A cold journal has no entry in
 * this live registry; historical COMMITTED JSON cannot recreate authority. */
export function readLiveCommittedHandoff(options: { controlDirectory: string; operationId: string }): object {
  const completion = liveCompletions.get(key(options.controlDirectory) + '\0' + options.operationId);
  if (!completion) fail('COLLECTION_HANDOFF_LIVE_OWNER_REQUIRED');
  const live = completions.get(completion)!;
  assertCommittedHandoff(completion, { operationId: live.binding.operationId }); return completion;
}

/** Concrete owned supervisor path. The old runtime is already genuinely
 * settled; raw file/SQL fences cannot enter. All new roles start behind their
 * original gate, and the single commit opens them only after real readiness.
 * A crash/replay returns no live capability and never launches a second role. */
export async function handoffCollectionRuntime(options: {
  selection: ReleaseSelectionRequest; stop: CollectionStopOptions; env: DeploymentEnvironment; recoveryAdmission?: unknown; preparation: unknown;
  onStage?(event: { role: 'api' | 'worker'; stage: string }): void;
}) {
  return executeCollectionRuntimeHandoff(options);
}
async function executeCollectionRuntimeHandoff(options: {
  selection: ReleaseSelectionRequest; stop: CollectionStopOptions; env: DeploymentEnvironment; recoveryAdmission?: unknown; preparation: unknown;
  supervisorLease?: ReturnType<typeof recoverCollectionSupervisorLease>;
  onStage?(event: { role: 'api' | 'worker'; stage: string }): void;
}) {
  if (options.selection.mode !== 'operator-production') fail('COLLECTION_HANDOFF_MODE_INVALID');
  const review = assertCurrentWriterInventoryReview(options.stop.review);
  if (options.selection.operationId !== review.operationId) fail('COLLECTION_HANDOFF_OPERATION_MISMATCH');
  const recovered = options.supervisorLease === undefined ? undefined : assertCollectionSupervisorRecoveryCurrent(options.supervisorLease.proof);
  if (recovered && (recovered.generation !== options.selection.expectedGeneration + 1 || recovered.operationId === review.operationId
    || recovered.binding.origin !== options.selection.binding.origin || key(recovered.binding.stateDirectory) !== key(options.selection.binding.stateDirectory)
    || key(recovered.binding.budgetPath) !== key(options.selection.binding.budgetPath))) fail('SUPERVISOR_RECOVERY_BINDING_MISMATCH');
  const deploymentOperationId = recovered?.operationId ?? review.operationId;
  const sourceBinding: ReleaseBinding = { origin: review.origin, stateDirectory: options.stop.inventory.stateDirectory, budgetPath: options.stop.inventory.budgetPath! };
  const path = resolve(options.selection.controlDirectory, '.collection-runtime-handoff.sqlite');
  const requestHash = recovered?.requestHash ?? hash(JSON.stringify({ selection: options.selection, sourceBinding, epoch: review.epoch, revision: review.revision, rosterSha256: review.rosterSha256 }));
  const db = journal(path);
  let admission: object | undefined, selection: ReleaseSelectionResult | undefined;
  let targetMaintenance: ReturnType<typeof openWriterMaintenance> | undefined;
  const write = (phase: string, payload: unknown) => {
    db.prepare('UPDATE handoffs SET phase=?,payload=? WHERE operation_id=? AND request_hash=?').run(phase, JSON.stringify(payload), deploymentOperationId, requestHash);
  };
  const run = async () => {
    db.exec('BEGIN IMMEDIATE');
    const previous = db.prepare('SELECT request_hash,phase,payload FROM handoffs WHERE operation_id=?').get(deploymentOperationId);
    if (recovered) {
      if (!previous || previous.request_hash !== requestHash || previous.phase !== 'COMMITTED' || typeof previous.payload !== 'string' || hash(previous.payload) !== recovered.rawPayloadSha256) { db.exec('ROLLBACK'); fail('SUPERVISOR_RECOVERY_COMMIT_CHANGED'); }
    } else if (previous) { db.exec('ROLLBACK'); if (previous.request_hash !== requestHash) fail('COLLECTION_HANDOFF_OPERATION_CONFLICT'); fail('COLLECTION_HANDOFF_NEEDS_RECONCILE'); }
    try { await assertCollectionTakeoverPreparation(options.preparation, { stop: options.stop, selection: options.selection }); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    if (!recovered) db.prepare("INSERT INTO handoffs VALUES(?,?,'PREPARING',?)").run(deploymentOperationId, requestHash, JSON.stringify({ sourceBinding, binding: options.selection.binding, generation: options.selection.expectedGeneration + 1 }));
    else {
      db.exec('CREATE TABLE IF NOT EXISTS handoff_recoveries(operation_id TEXT NOT NULL,round_id TEXT NOT NULL,previous_payload_sha256 TEXT NOT NULL,previous_payload TEXT NOT NULL,PRIMARY KEY(operation_id,round_id))');
      db.prepare('INSERT INTO handoff_recoveries VALUES(?,?,?,?)').run(deploymentOperationId, review.operationId, recovered.rawPayloadSha256, String(previous!.payload));
    }
    db.exec('COMMIT');
    try {
      admission = await createCollectionRuntimeAdmission({ stop: options.stop, binding: options.selection.binding, expectedGeneration: options.selection.expectedGeneration,
        recoveryAdmission: options.recoveryAdmission, preparation: options.preparation, selection: options.selection, supervisorLease: options.supervisorLease });
      selection = recovered ? recovered.payload.selection as unknown as ReleaseSelectionResult : await selectApplicationRelease(options.selection, { runtimeAdmission: admission });
      if (selection.phase !== 'SELECTED' || !selection.pointerSha256 || !selection.selection) fail('COLLECTION_HANDOFF_SELECTION_BLOCKED');
      if (recovered && (selection.pointerSha256 !== recovered.pointerSha256 || selection.generation !== recovered.generation
        || selection.selection.applicationManifestSha256 !== options.selection.target.manifestSha256)) fail('SUPERVISOR_RECOVERY_TARGET_CHANGED');
      write('SELECTED', selection);
      await assertCollectionTakeoverPreparation(options.preparation, { stop: options.stop, selection: options.selection });
      transferCollectionRuntimeAdmission(admission, selection.pointerSha256);
      write('TRANSFERRED', selection);
      const targetBinding = options.selection.binding;
      // The source remains handoff. A recovery target receives its own private
      // gate with original ledger/auth binding, while its permanent hold stays.
      targetMaintenance = withCollectionRuntimeAdmission(admission, () => openWriterMaintenance({ inventory: {
        ...options.stop.inventory, stateDirectory: targetBinding.stateDirectory,
        ...(options.stop.inventory.ackDatabasePath ? { ackDatabasePath: resolve(targetBinding.stateDirectory, '.collection-asr-first-text-acks.sqlite') } : {}),
      }, dataNamespace: review.dataNamespace, origin: review.origin }));
      const managed = { pointerPath: selection.pointerPath, pointerSha256: selection.pointerSha256, env: options.env, runtimeAdmission: admission };
      // Keep core loading independent of a CLI module's top-level await. The
      // selected worker imports this core too; a static edge forms an async
      // module cycle before that worker can even register its first resource.
      const { startManagedRelease, verifyManagedRelease } = await import('../../scripts/start-managed-release.mjs');
      const api = await startManagedRelease({ ...managed, role: 'api', onStage: stage => options.onStage?.({ role: 'api', stage }) });
      write('API_PREPARED', { selection, runtime: collectionRuntimeAdmissionStatus(admission) });
      const worker = await startManagedRelease({ ...managed, role: 'worker', onStage: stage => options.onStage?.({ role: 'worker', stage }) });
      write('ROLES_PREPARED', { selection, runtime: collectionRuntimeAdmissionStatus(admission) });
      // Re-read the actual selected files after asynchronous startup. A pointer
      // or immutable package changed while preparing cannot be committed.
      await verifyManagedRelease({ pointerPath: selection.pointerPath, pointerSha256: selection.pointerSha256, role: 'api' });
      const selected = selection;
      const browserHolds = Object.freeze((options.stop.browserProof === undefined ? [] : assertBrowserStopProofCurrent(options.stop.browserProof, review))
        .map(row => Object.freeze({ participantId: row.participantId, profileId: row.profileId, localEpoch: row.localEpoch, snapshotSha256: row.snapshotSha256,
          controllerId: row.controllerId, publicKeySha256: row.publicKeySha256, controlStateSha256: row.controlStateSha256 })));
      const committedPayload = { selection: selected, binding: targetBinding, sourceBinding, epoch: review.epoch, revision: review.revision,
        rosterSha256: review.rosterSha256, generation: selected.generation, roles: collectionRuntimeAdmissionStatus(admission).roles, browserHolds,
        supervisor: collectionRuntimeAdmissionStatus(admission).supervisor, scope: 'same-process-owned-api-worker', target: options.selection.target,
        deploymentOperationId, maintenanceOperationId: review.operationId };
      const assertCommitted = () => {
        safeFile(path); safeFile(selected.pointerPath);
        if (hash(readFileSync(selected.pointerPath)) !== selected.pointerSha256) fail('COLLECTION_HANDOFF_GENERATION_CHANGED');
        const current = new DatabaseSync(path, { readOnly: true });
        try { const row = current.prepare('SELECT request_hash,phase,payload FROM handoffs WHERE operation_id=?').get(deploymentOperationId);
          if (!row || row.request_hash !== requestHash || row.phase !== 'COMMITTED' || row.payload !== JSON.stringify(committedPayload)) fail('COLLECTION_HANDOFF_COMMIT_LOST');
        } finally { current.close(); }
      };
      // Source WeakMap proof is checked again synchronously inside activation;
      // COMMITTED on disk alone is never accepted by any runtime constructor.
      write('COMMITTED', committedPayload);
      assertCollectionTakeoverPreparationArtifacts(options.preparation);
      activateCollectionRuntimeAdmission(admission, selected.pointerSha256!, { journalPath: path, operationId: deploymentOperationId,
        requestHash, payloadSha256: hash(JSON.stringify(committedPayload)), pointerPath: selected.pointerPath });
      const completion = Object.freeze({ schema: 'kdl.collection.handoff-completion.v1' });
      const activeAdmission = admission;
      const completionSha256 = hash(JSON.stringify(committedPayload));
      completions.set(completion, { binding: Object.freeze({ operationId: review.operationId, epoch: review.epoch, revision: review.revision,
        rosterSha256: review.rosterSha256, generation: selected.generation, origin: review.origin, dataNamespace: review.dataNamespace,
        stateDirectory: targetBinding.stateDirectory, budgetPath: targetBinding.budgetPath, completionSha256,
        browserHolds,
        targetManifestSha256: selected.selection!.applicationManifestSha256,
        completionId: hash(JSON.stringify({ operationId: review.operationId, generation: selected.generation, completionSha256 })).slice(0, 48) }),
        assert() { assertCommitted(); assertCollectionRuntimeActive(activeAdmission); } });
      liveCompletions.set(key(options.selection.controlDirectory) + '\0' + review.operationId, completion);
      liveCompletions.set(key(options.selection.controlDirectory) + '\0' + deploymentOperationId, completion);
      return { status: 'OWNED_COLLECTION_RUNTIME_ACTIVE' as const, scope: 'enumerated-owned-runtime' as const,
        wholeSystemConsistency: false as const, productionCutoverClaimed: false as const, automaticRetry: false as const,
        selection: selected, completion, api, worker, deploymentOperationId, maintenanceOperationId: review.operationId,
        async stop() { await stopCollectionRuntimeAdmission(activeAdmission); },
      };
    } catch (error) {
      write('NEEDS_RECONCILE', { code: typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'COLLECTION_HANDOFF_FAILED', selection });
      if (admission) { try { await stopCollectionRuntimeAdmission(admission); } catch { /* retain unknown and original leases */ } }
      throw error;
    }
  };
  try {
    return await withWriterInventoryReview(review, async () => {
      const program = () => options.stop.programProof === undefined ? run() : withExternalHandoffProofRead(options.stop.programProof, review, run);
      return options.stop.browserProof === undefined ? program() : withBrowserStopProofRead(options.stop.browserProof, review, program);
    });
  } finally { targetMaintenance?.close(); db.close(); }
}
/** Explicit same-generation restart after actually acquiring the original OS
 * supervisor lease and establishing a NEW all-writer maintenance round. It
 * never selects another generation or creates another paid business attempt. */
export async function resumeVerifiedCollectionRuntime(options: {
  supervisorLease: ReturnType<typeof recoverCollectionSupervisorLease>;
  stop: CollectionStopOptions; selection: ReleaseSelectionRequest; env: DeploymentEnvironment;
  backupDirectory: string; recoveryDirectory: string;
  browserSnapshots?: Parameters<typeof prepareCollectionTakeover>[0]['browserSnapshots'];
  externalSqlitePaths?: readonly string[];
  onStage?(event: { role: 'api' | 'worker'; stage: string }): void;
}) {
  assertCollectionSupervisorRecoveryCurrent(options.supervisorLease.proof);
  const prepared = await prepareCollectionTakeover(options);
  const runtime = await executeCollectionRuntimeHandoff({ ...options, preparation: prepared.preparation });
  return { preparationReport: prepared.report, ...runtime };
}
/** Single operator workflow. All paths describe new private outputs; authority
 * continues to come exclusively from the original live stop capabilities. */
export async function runVerifiedCollectionTakeover(options: Parameters<typeof prepareCollectionTakeover>[0] & {
  env: DeploymentEnvironment; recoveryAdmission?: unknown;
}) {
  const prepared = await prepareCollectionTakeover(options);
  const runtime = await handoffCollectionRuntime({ selection: options.selection, stop: options.stop, env: options.env,
    preparation: prepared.preparation, recoveryAdmission: options.recoveryAdmission });
  return { preparationReport: prepared.report, ...runtime };
}
