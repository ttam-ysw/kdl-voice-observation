import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { isAbsolute, parse, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ensureNoLinks } from './files.mjs';
import { acquireBackgroundLease, validateBackgroundDirectory } from '../backend/core/background-lease.mjs';
import { startBackgroundWorker } from '../backend/core/background-worker.mjs';
import { clearSharedClassificationKeys, openSharedClassificationRuntime } from '../backend/m028-classification-runtime.mjs';
import { openMembers } from '../backend/m025-members.mjs';
import { verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { assertCollectionAdmission, assertCollectionRuntimeBinding, joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';
import { withCollectionRuntimeAdmission, claimCollectionRuntimeRole, registerCollectionRuntimeReady, installCollectionRuntimeAdmissionPort, assertCollectionRuntimeStartBinding } from '../backend/core/runtime-admission.mjs';

const CONTROL_PROTOCOL = 'kdl.collection-worker-control.v1';
/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env */
function workerSettings(env) {
  if (env.KDL_DEPLOYMENT_MODE !== 'controlled-production') throw Error('DEPLOYMENT_MODE_REQUIRED');
  if (env.KDL_TASK_EXECUTION !== 'external') throw Error('DEPLOYMENT_TASK_EXTERNAL_REQUIRED');
  if (env.KDL_TEAM_MODE !== '1' || env.KDL_ONLINE_CLASSROOMS !== '1') throw Error('DEPLOYMENT_TASK_ONLINE_TEAM_REQUIRED');
  if (typeof env.KDL_DEPLOYMENT_BUILD_DIR !== 'string' || !isAbsolute(env.KDL_DEPLOYMENT_BUILD_DIR)) throw Error('DEPLOYMENT_TASK_PUBLIC_PATH_REQUIRED');
  return { directory: /** @type {string} */ (env.KDL_DEPLOYMENT_STATE_DIR), publicDirectory: env.KDL_DEPLOYMENT_BUILD_DIR };
}
/** @param {string} path @param {unknown} value */
async function writeControl(path, value) {
  await ensureNoLinks(parse(path).root, path, { allowMissing: true });
  const temporary = path + '.' + randomUUID();
  await writeFile(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
  const deadline = performance.now() + 1000;
  for (;;) {
    // Windows readers/scanners may temporarily deny replacement. Retry only
    // this same metadata rename; never create another request or task.
    await ensureNoLinks(parse(path).root, path, { allowMissing: true });
    await ensureNoLinks(parse(temporary).root, temporary);
    try { await rename(temporary, path); return; }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (error).code ?? '') || performance.now() >= deadline) throw error;
      await new Promise(done => setTimeout(done, Math.min(25, Math.max(1, deadline - performance.now()))));
    }
  }
}
/** @param {string} path @returns {Promise<Record<string, unknown>>} */
async function readControl(path) {
  await ensureNoLinks(parse(path).root, path);
  if ((await stat(path)).size > 4096) throw Error('DEPLOYMENT_TASK_CONTROL_INVALID');
  const value = JSON.parse(await readFile(path, 'utf8'));
  if (!value || Array.isArray(value) || value.protocol !== CONTROL_PROTOCOL || !Number.isSafeInteger(value.pid)
    || typeof value.instanceId !== 'string' || !/^[a-f0-9-]{36}$/.test(value.instanceId)) throw Error('DEPLOYMENT_TASK_CONTROL_INVALID');
  return value;
}

/** A local stop request never opens a Store, ledger, key file or provider.
 * @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env */
export async function requestCollectionWorkerStop(env) {
  const settings = workerSettings(env);
  const directory = await validateBackgroundDirectory(settings.directory, settings.publicDirectory);
  const current = await readControl(resolve(directory, 'collection-worker-control.json'));
  if (!['running', 'draining', 'draining_timeout'].includes(/** @type {string} */ (current.state))) throw Error('DEPLOYMENT_TASK_NOT_RUNNING');
  await writeControl(resolve(directory, 'collection-worker-stop.json'), { protocol: CONTROL_PROTOCOL, instanceId: current.instanceId, pid: current.pid });
  return { status: 'COLLECTION_WORKER_STOP_REQUESTED', instanceId: current.instanceId };
}

/** The only production derived-task executor. Test providers enter through this
 * explicit dependency argument; the CLI has no fake-provider environment switch.
 * @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env
 * @param {{onStartupStage?:(stage:string)=>void,runtimeAdmission?:unknown,runtimeAdmissionPort?:import('../backend/core/runtime-admission.mjs').CollectionRuntimeAdmissionPort,runtimeOptions?: import('../backend/types/classification-runtime.ts').ClassificationRuntimeOptions, pollMs?: number, onState?:(state: import('../backend/core/background-worker.mjs').BackgroundWorkerState)=>void, onError?:(error:unknown)=>void}} [options] */
export async function startCollectionWorker(env, options = {}) {
  if (options.runtimeAdmission === undefined) return startCollectionWorkerConfigured(env, options);
  installCollectionRuntimeAdmissionPort(options.runtimeAdmission, options.runtimeAdmissionPort);
  try { options.onStartupStage?.('PORT_INSTALLED'); } catch {}
  assertCollectionRuntimeStartBinding(options.runtimeAdmission, 'worker', env.KDL_DEPLOYMENT_STATE_DIR ?? '', env.KDL_DEPLOYMENT_ORIGIN, options.runtimeOptions?.expectedBudgetPath);
  try { options.onStartupStage?.('BINDING_VERIFIED'); } catch {}
  claimCollectionRuntimeRole(options.runtimeAdmission, 'worker');
  try { options.onStartupStage?.('ROLE_CLAIMED'); } catch {}
  return withCollectionRuntimeAdmission(options.runtimeAdmission, () => startCollectionWorkerConfigured(env, options));
}
/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env
 * @param {{onStartupStage?:(stage:string)=>void,runtimeAdmission?:unknown,runtimeOptions?: import('../backend/types/classification-runtime.ts').ClassificationRuntimeOptions, pollMs?: number, onState?:(state: import('../backend/core/background-worker.mjs').BackgroundWorkerState)=>void, onError?:(error:unknown)=>void}} [options] */
async function startCollectionWorkerConfigured(env, { runtimeOptions = {}, pollMs = 250, onState, onError, runtimeAdmission, onStartupStage } = {}) {
  const settings = workerSettings(env);
  if (env.KDL_SHARED_CLASSIFICATION !== '1') throw Error('DEPLOYMENT_TASK_CLASSIFICATION_REQUIRED');
  assertCollectionRuntimeBinding(settings.directory, { origin: env.KDL_DEPLOYMENT_ORIGIN });
  try { onStartupStage?.('VERIFYING_CORE'); } catch {}
  await verifyBackendCoreArtifacts();
  try { onStartupStage?.('CORE_VERIFIED'); } catch {}
  const writerParticipant = joinCollectionWriters(settings.directory, 'background-worker');
  try { onStartupStage?.('WRITER_JOINED'); } catch {}
  let lease;
  try { lease = await acquireBackgroundLease(settings); }
  catch (error) { writerParticipant?.stopped(); throw error; }
  const instanceId = randomUUID();
  /** @type {Awaited<ReturnType<typeof openSharedClassificationRuntime>> | undefined} */ let classification;
  /** @type {ReturnType<typeof import('../backend/m028-online-store.mjs').openOnlineClassroomStore> | undefined} */ let classrooms;
  /** @type {ReturnType<typeof import('../backend/m028-shared-store.mjs').openSharedMaterialStore> | undefined} */ let materials;
  /** @type {ReturnType<typeof import('../backend/m028-evidence-store.mjs').openEvidenceStore> | undefined} */ let evidence;
  /** @type {ReturnType<typeof import('../backend/m028-interview-store.mjs').openInterviewStore> | undefined} */ let interviews;
  /** @type {ReturnType<typeof import('../backend/m028-guidance-store.mjs').openClassroomGuidanceStore> | undefined} */ let guidance;
  /** @type {ReturnType<typeof setInterval> | undefined} */ let controlTimer;
  /** @type {ReturnType<typeof startBackgroundWorker> | undefined} */ let activeWorker;
  let finalizing = false;
  let controlWrites = Promise.resolve();
  const controlPath = resolve(settings.directory, 'collection-worker-control.json');
  /** @param {import('../backend/core/background-worker.mjs').BackgroundWorkerState} state */
  const publish = state => {
    if (state === 'running' || state === 'stopped' || finalizing) { onState?.(state); return; }
    controlWrites = controlWrites.then(() => writeControl(controlPath, { protocol: CONTROL_PROTOCOL, instanceId, pid: process.pid, state }))
      .catch(error => { onError?.(error); });
    onState?.(state);
  };
  const close = () => {
    try { guidance?.close(); } finally { try { interviews?.close(); } finally { try { evidence?.close(); } finally { try { classification?.close(); }
      finally { try { materials?.close(); } finally { classrooms?.close(); } } } } }
  };
  try {
    // Control must be durably writable before credentials or task activation.
    await writeControl(controlPath, { protocol: CONTROL_PROTOCOL, instanceId, pid: process.pid, state: 'starting' });
    // Lease precedes member/config/provider and all Store recovery constructors.
    const members = openMembers(settings.directory); members.check();
    classification = await openSharedClassificationRuntime(env, { ...runtimeOptions, check: false, admissionOnly: false, publicDirectory: settings.publicDirectory, maintenanceDirectory: settings.directory });
    classrooms = (await import('../backend/m028-online-store.mjs')).openOnlineClassroomStore({ directory: settings.directory, members });
    materials = (await import('../backend/m028-shared-store.mjs')).openSharedMaterialStore({ directory: settings.directory, onlineClassrooms: classrooms });
    let mayClaim = true;
    const controls = { executionRole: /** @type {const} */ ('worker'), canClaim: () => { try { assertCollectionAdmission(settings.directory); return mayClaim && lease.held; } catch { return false; } } };
    evidence = (await import('../backend/m028-evidence-store.mjs')).openEvidenceStore({ directory: settings.directory, onlineClassrooms: classrooms, onlineMaterials: materials, classifier: classification.classifier, ...controls });
    interviews = (await import('../backend/m028-interview-store.mjs')).openInterviewStore({ directory: settings.directory, onlineClassrooms: classrooms, classifier: classification.classifier, advisor: classification.advisor, ...controls });
    guidance = (await import('../backend/m028-guidance-store.mjs')).openClassroomGuidanceStore({ directory: settings.directory, onlineClassrooms: classrooms, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, advisor: classification.advisor, ...controls });
    const execution = [evidence.execution, interviews.execution, guidance.execution];
    if (execution.some(value => !value)) throw Error('DEPLOYMENT_TASK_CONTROLS_REQUIRED');
    const classificationStatus = classification.status();
    await writeControl(controlPath, { protocol: CONTROL_PROTOCOL, instanceId, pid: process.pid, state: 'running' });
    const startOwnedWorker = () => startBackgroundWorker({ lease, controllers: /** @type {import('../backend/core/background-worker.mjs').BackgroundExecutionController[]} */ (execution), pollMs, onError, onState: publish,
      async close() {
        finalizing = true;
        if (controlTimer) clearInterval(controlTimer);
        // Finish every old-instance metadata write while still holding the
        // lease, before a replacement process can publish its own instance.
        await controlWrites;
        close();
        await writeControl(controlPath, { protocol: CONTROL_PROTOCOL, instanceId, pid: process.pid, state: 'stopped' });
        writerParticipant?.stopped();
      } });
    const worker = writerParticipant ? writerParticipant.run(startOwnedWorker) : startOwnedWorker();
    activeWorker = worker;
    await worker.activated;
    const stop = worker.stop.bind(worker);
    worker.stop = options => { mayClaim = false; if (controlTimer) clearInterval(controlTimer); return writerParticipant?.held ? writerParticipant.runSettlement(() => stop(options)) : stop(options); };
    writerParticipant?.bind({ freezeAdmission() { mayClaim = false; for (const controller of execution) controller?.stopClaiming(); },
      async settle() { const result = await worker.stop({ timeoutMs: 120000 }); if (result.state !== 'stopped') throw Error('MAINTENANCE_WRITERS_UNRESOLVED'); await worker.finished; } });
    let controlReading = false;
    controlTimer = setInterval(() => {
      if (controlReading || worker.state !== 'running') return;
      controlReading = true;
      void readControl(resolve(settings.directory, 'collection-worker-stop.json')).then(value => {
        if (value.instanceId === instanceId && value.pid === process.pid) return worker.stop();
      }).catch(error => { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') onError?.(error); })
        .finally(() => { controlReading = false; });
    }, pollMs);
    await controlWrites;
    if (runtimeAdmission !== undefined) registerCollectionRuntimeReady(runtimeAdmission, 'worker', {
      instanceId, participantId: writerParticipant?.id ?? '', stop: async () => { await worker.stop(); await worker.finished; },
      assertReady() { if (worker.state !== 'running' || !lease.held || !writerParticipant?.held) throw Error('COLLECTION_RUNTIME_WORKER_NOT_READY'); },
    });
    return { status: 'COLLECTION_WORKER_READY', instanceId, worker, classification: classificationStatus,
      /** @param {{timeoutMs?:number}} [options] */
      async stop(options) { return worker.stop(options); }, async settled() { await worker.finished; await controlWrites; } };
  } catch (error) {
    if (controlTimer) clearInterval(controlTimer);
    if (activeWorker) {
      // Activation changes the cleanup boundary: late model settlement owns the
      // budget and lock even if subsequent startup/observer code fails.
      if (writerParticipant?.held) await writerParticipant.runSettlement(() => /** @type {NonNullable<typeof activeWorker>} */ (activeWorker).stop()); else await activeWorker.stop();
      if (activeWorker.state === 'stopped') await activeWorker.finished;
    } else {
      if (writerParticipant?.held) writerParticipant.runSettlement(close); else close();
      lease.release(); writerParticipant?.stopped();
    }
    throw error;
  } finally { clearSharedClassificationKeys(env); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = { ...process.env };
  clearSharedClassificationKeys(process.env);
  for (const key of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) { delete process.env[key]; delete env[key]; }
  try {
    if (process.argv.slice(2).some(value => value !== '--stop') || process.argv.slice(2).length > 1) throw Error('DEPLOYMENT_ARGUMENT_INVALID');
    if (process.argv.includes('--stop')) console.log(JSON.stringify(await requestCollectionWorkerStop(env)));
    else {
      const result = await startCollectionWorker(env, { onState: state => console.log(JSON.stringify({ status: 'COLLECTION_WORKER_STATE', state })),
        onError: () => console.error('{"status":"COLLECTION_WORKER_CONTROL_OR_DRAIN_ERROR"}') });
      console.log(JSON.stringify({ status: result.status, instanceId: result.instanceId, classification: result.classification }));
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void result.stop().catch(() => { process.exitCode = 1; }); });
      await result.settled();
    }
  } catch (error) {
    console.error(JSON.stringify({ status: 'COLLECTION_WORKER_NOT_STARTED', code: /^(?:DEPLOYMENT_[A-Z_]+|COLLECTION_RECOVERY_ISOLATED)$/.test(/** @type {Error} */ (error).message) ? /** @type {Error} */ (error).message : 'DEPLOYMENT_TASK_START_FAILED' }));
    process.exitCode = 1;
  } finally { clearSharedClassificationKeys(env); }
}
