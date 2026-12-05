import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { resolve, parse } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { deploymentConfiguration, loadDeploymentFiles, loadDeploymentCertificate } from '../config/deployment.mjs';
import { createDeploymentServer } from '../backend/deployment-server.mjs';
import { deploymentAssets } from './start-m023-deployment.mjs';
import { openM024Authorization, validateM024Authorization } from '../backend/m024-authorization.mjs';
import { ensureNoLinks } from './files.mjs';
import { openMembers } from '../backend/m025-members.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { clearSharedClassificationKeys, openSharedClassificationRuntime } from '../backend/m028-classification-runtime.mjs';
import { acquireBackgroundLease } from '../backend/core/background-lease.mjs';
import { loadFrontendStage } from '../backend/nuxt-frontend.mjs';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { openAsrFirstTextAck } from '../backend/core/asr-first-text-ack.mjs';
import { openIflytekRuntime } from '../backend/core/iflytek-runtime.mjs';
import { assertCollectionAdmission, assertCollectionRuntimeBinding, joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';
import { assertUnmanagedLegacyWriteDirectory } from '../backend/legacy-write-admission.mjs';
import { withCollectionRuntimeAdmission, claimCollectionRuntimeRole, registerCollectionRuntimeReady, assertCollectionRuntimeActive, installCollectionRuntimeAdmissionPort, assertCollectionRuntimeStartBinding } from '../backend/core/runtime-admission.mjs';

/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env @param {string} stateDirectory
 * @returns {Promise<import('../backend/types/team-gateway.ts').FusionBackend | undefined>} */
export async function optionalFusionBackend(env, stateDirectory) {
  if (env.KDL_FUSION_BACKEND_PORT === undefined) return undefined;
  const port = env.KDL_FUSION_BACKEND_PORT;
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw Error('DEPLOYMENT_FUSION_PORT_INVALID');
  const path = resolve(stateDirectory, 'fusion-gateway.key');
  let value;
  try {
    await ensureNoLinks(parse(path).root, path);
    if (process.platform !== 'win32' && ((await stat(path)).mode & 0o077))
      throw Error('PRIVATE_KEY_MODE_REQUIRED');
    value = await readFile(path, 'utf8');
  } catch { throw Error('DEPLOYMENT_FUSION_KEY_INVALID'); }
  if (!/^[a-f0-9]{64}\r?\n?$/.test(value)) throw Error('DEPLOYMENT_FUSION_KEY_INVALID');
  return { host: '127.0.0.1', port: Number(port), key: Buffer.from(value.trim(), 'hex') };
}

/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env @param {{check?: boolean,expectedBudgetPath?:string,runtimeAdmission?:unknown,runtimeAdmissionPort?:import('../backend/core/runtime-admission.mjs').CollectionRuntimeAdmissionPort}} [options] */
export async function startProduction(env, { check = false, expectedBudgetPath, runtimeAdmission, runtimeAdmissionPort } = {}) {
  try {
    if (runtimeAdmission === undefined) return await startProductionConfigured(env, { check, expectedBudgetPath });
    installCollectionRuntimeAdmissionPort(runtimeAdmission, runtimeAdmissionPort);
    if (check || env.KDL_TEAM_MODE !== '1' || env.KDL_TASK_EXECUTION !== 'external') throw Error('COLLECTION_RUNTIME_BINDING_INVALID');
    assertCollectionRuntimeStartBinding(runtimeAdmission, 'api', env.KDL_DEPLOYMENT_STATE_DIR ?? '', env.KDL_DEPLOYMENT_ORIGIN, expectedBudgetPath);
    claimCollectionRuntimeRole(runtimeAdmission, 'api');
    return await withCollectionRuntimeAdmission(runtimeAdmission, () => startProductionConfigured(env, { check, expectedBudgetPath, runtimeAdmission }));
  }
  finally { if (env.KDL_SHARED_CLASSIFICATION === '1') clearSharedClassificationKeys(env); }
}

/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env @param {{check?: boolean,expectedBudgetPath?:string,runtimeAdmission?:unknown}} [options] */
async function startProductionConfigured(env, { check = false, expectedBudgetPath, runtimeAdmission } = {}) {
  if (env.KDL_DEPLOYMENT_MODE !== 'controlled-production') throw Error('DEPLOYMENT_MODE_REQUIRED');
  const team = env.KDL_TEAM_MODE === '1';
  if (![undefined, '0', '1'].includes(env.KDL_ONLINE_CLASSROOMS)) throw Error('DEPLOYMENT_ONLINE_SETTING_INVALID');
  const onlineEnabled = env.KDL_ONLINE_CLASSROOMS === '1';
  if (![undefined, '0', '1'].includes(env.KDL_IFLYTEK)) throw Error('IFLYTEK_SETTING_INVALID');
  if (env.KDL_IFLYTEK === '1' && (!team || !onlineEnabled)) throw Error('IFLYTEK_ONLINE_TEAM_REQUIRED');
  if (![undefined, '0', '1'].includes(env.KDL_CLASSROOM_NITRO)) throw Error('DEPLOYMENT_CLASSROOM_NITRO_SETTING_INVALID');
  const nitroEnabled = env.KDL_CLASSROOM_NITRO === '1';
  if (nitroEnabled && (!team || !onlineEnabled)) throw Error('DEPLOYMENT_CLASSROOM_NITRO_ONLINE_TEAM_REQUIRED');
  if (![undefined, '0', '1'].includes(env.KDL_SHARED_CLASSIFICATION)) throw Error('DEPLOYMENT_SHARED_CLASSIFICATION_SETTING_INVALID');
  if (env.KDL_SHARED_CLASSIFICATION === '1' && (!team || !onlineEnabled)) throw Error('DEPLOYMENT_SHARED_CLASSIFICATION_ONLINE_TEAM_REQUIRED');
  if (onlineEnabled && (!team || Number(process.versions.node.split('.')[0]) < 24)) throw Error('DEPLOYMENT_ONLINE_NODE_24_TEAM_REQUIRED');
  if (![undefined, '0', '1'].includes(env.KDL_ASR_DURABLE)) throw Error('DEPLOYMENT_ASR_DURABLE_SETTING_INVALID');
  const durableAsr = env.KDL_ASR_DURABLE === '1';
  if (durableAsr && !team) throw Error('DEPLOYMENT_ASR_DURABLE_TEAM_REQUIRED');
  if (![undefined, 'inline', 'external'].includes(env.KDL_TASK_EXECUTION)) throw Error('DEPLOYMENT_TASK_EXECUTION_INVALID');
  const taskExecution = env.KDL_TASK_EXECUTION ?? 'inline';
  if (taskExecution === 'external' && (!team || !onlineEnabled)) throw Error('DEPLOYMENT_TASK_ONLINE_TEAM_REQUIRED');
  if (![undefined, 'staged'].includes(env.KDL_FRONTEND_RELEASE)) throw Error('DEPLOYMENT_FRONTEND_SETTING_INVALID');
  const stagedFrontend = env.KDL_FRONTEND_RELEASE === 'staged';
  if (stagedFrontend && (!team || !onlineEnabled)) throw Error('DEPLOYMENT_FRONTEND_ONLINE_TEAM_REQUIRED');
  if (stagedFrontend && !/^[a-f0-9]{64}$/.test(env.KDL_FRONTEND_STAGE_SHA256 ?? '')) throw Error('DEPLOYMENT_FRONTEND_STAGE_PIN_REQUIRED');
  const configuration = deploymentConfiguration({ ...env, KDL_DEPLOYMENT_MODE: 'predeployment' });
  // This historical single-client branch cannot participate in team drain.
  // Refuse its pairing/auth writes before loading providers or starting a host.
  if (!team) assertUnmanagedLegacyWriteDirectory(configuration.stateDirectory);
  assertCollectionRuntimeBinding(configuration.stateDirectory, { origin: configuration.origin });
  const { certificate, authorization: policy } = await loadDeploymentFiles(configuration, { authorizationValidator: value => validateM024Authorization(/** @type {import('../backend/types/persistent-state.ts').M024AuthorizationManifest} */ (value), Date.now(), { allowTeam: team, allowExpired: team }) });
  const frontendStage = stagedFrontend ? await loadFrontendStage({ directory: configuration.buildDirectory,
    expectedManifestSha256: env.KDL_FRONTEND_STAGE_SHA256 }) : undefined;
  const bundle = frontendStage ? { assets: frontendStage.assets, manifest: { files: frontendStage.manifest.files, sha256: frontendStage.manifest.buildSha256 } }
    : await deploymentAssets(configuration.buildDirectory);
  // Loading a fixed listener never creates stores, task pumps or another port.
  const classroomNitro = nitroEnabled ? await loadClassroomNitro() : undefined;
  if (team) {
    if (policy.scope !== 'kdl-team-classroom-trial') throw Error('DEPLOYMENT_TEAM_SCOPE_REQUIRED');
    const members = openMembers(configuration.stateDirectory); members.check();
    const fusionBackend = await optionalFusionBackend(env, configuration.stateDirectory);
    if (check) {
      const classification = await openSharedClassificationRuntime(env, { check: true, admissionOnly: taskExecution === 'external', publicDirectory: configuration.buildDirectory, expectedBudgetPath, maintenanceDirectory: configuration.stateDirectory });
      try {
        const speech = await openIflytekRuntime(env, { check: true, publicDirectory: configuration.buildDirectory, directory: configuration.stateDirectory });
        return { status: 'M025_CONFIGURATION_READY', buildSha256: bundle.manifest.sha256,
        fusionConfigured: Boolean(fusionBackend), onlineConfigured: onlineEnabled,
        classroomTransport: classroomNitro ? 'nitro' : 'node', taskExecution, classification: classification.status(), iflytek: speech.status,
        ...(frontendStage ? { frontendStageId: frontendStage.id, frontendManifestSha256: frontendStage.manifestSha256 } : {}) }; }
      finally { classification.close(); }
    }
    const authorization = openM024Authorization(configuration.stateDirectory, { allowTeam: true });
    const metric = env.KDL_TEAM_METRICS === '1' ? /** @param {Record<string, unknown>} value */ value => console.log(JSON.stringify({ metric: 'M025', ...value })) : undefined;
    // Keep --check read-only, and do not create or migrate online state unless explicitly enabled.
    /** @type {Awaited<ReturnType<typeof acquireBackgroundLease>> | undefined} */
    let taskLease;
    /** @type {ReturnType<typeof joinCollectionWriters>} */
    let writerParticipant;
    /** @type {ReturnType<typeof import('../backend/m028-online-store.mjs').openOnlineClassroomStore> | undefined} */
    let onlineClassrooms;
    /** @type {Awaited<ReturnType<typeof createTeamServer>> | undefined} */
    let runtime;
    /** @type {ReturnType<typeof import('../backend/m028-shared-store.mjs').openSharedMaterialStore> | undefined} */
    let onlineMaterials;
    /** @type {ReturnType<typeof import('../backend/m028-evidence-store.mjs').openEvidenceStore> | undefined} */
    let onlineEvidence;
    /** @type {ReturnType<typeof import('../backend/m028-interview-store.mjs').openInterviewStore> | undefined} */
    let onlineInterviews;
    /** @type {ReturnType<typeof import('../backend/m028-guidance-store.mjs').openClassroomGuidanceStore> | undefined} */
    let onlineGuidance;
    /** @type {Awaited<ReturnType<typeof openSharedClassificationRuntime>> | undefined} */
    let classification;
    /** @type {ReturnType<Awaited<ReturnType<typeof openSharedClassificationRuntime>>['status']> | undefined} */
    let classificationStatus;
    /** @type {Awaited<ReturnType<typeof openAsrJournal>> | undefined} */
    let asrJournal;
    /** @type {Awaited<ReturnType<typeof openAsrFirstTextAck>> | undefined} */
    let firstTextAck;
    function closeOwnedStores() {
      /** @type {unknown[]} */ const failures = [];
      for (const close of [() => firstTextAck?.close(), () => onlineGuidance?.close(), () => onlineInterviews?.close(),
        () => onlineEvidence?.close(), () => classification?.close(), () => onlineMaterials?.close(), () => onlineClassrooms?.close()]) {
        try { close(); } catch (error) { failures.push(error); }
      }
      if (failures.length) throw failures[0];
      taskLease?.release();
    }
    try {
      writerParticipant = joinCollectionWriters(configuration.stateDirectory, 'https-host');
      if (onlineEnabled && taskExecution === 'inline') taskLease = await acquireBackgroundLease({ directory: configuration.stateDirectory, publicDirectory: configuration.buildDirectory });
      const startOwned = async () => {
      if (durableAsr) asrJournal = await openAsrJournal({ directory: configuration.stateDirectory, publicDirectory: configuration.buildDirectory });
      if (onlineEnabled) onlineClassrooms = (await import('../backend/m028-online-store.mjs')).openOnlineClassroomStore({ directory: configuration.stateDirectory, members });
      if (onlineEnabled) onlineMaterials = (await import('../backend/m028-shared-store.mjs')).openSharedMaterialStore({
        directory: configuration.stateDirectory, onlineClassrooms: /** @type {NonNullable<typeof onlineClassrooms>} */ (onlineClassrooms) });

      if (onlineEnabled) classification = await openSharedClassificationRuntime(env, { admissionOnly: taskExecution === 'external', publicDirectory: configuration.buildDirectory, expectedBudgetPath, maintenanceDirectory: configuration.stateDirectory });
      const speech = await openIflytekRuntime(env, { publicDirectory: configuration.buildDirectory, directory: configuration.stateDirectory,
        canClaim: () => { try { if (runtimeAdmission !== undefined) assertCollectionRuntimeActive(runtimeAdmission); assertCollectionAdmission(configuration.stateDirectory); return true; } catch { return false; } } });
      classificationStatus = classification?.status();
      const taskOptions = { executionRole: /** @type {'inline' | 'enqueue-only'} */ (taskExecution === 'external' ? 'enqueue-only' : 'inline'),
        /** @param {import('../backend/core/task-execution.mjs').TaskExecutionTask} task */
        admission: task => classification?.admission(task) ?? false,
        canClaim: () => { try { assertCollectionAdmission(configuration.stateDirectory); return taskExecution === 'inline' && Boolean(taskLease?.held); } catch { return false; } } };
      if (onlineEnabled) onlineEvidence = (await import('../backend/m028-evidence-store.mjs')).openEvidenceStore({
        directory: configuration.stateDirectory, onlineClassrooms: /** @type {NonNullable<typeof onlineClassrooms>} */ (onlineClassrooms), onlineMaterials: /** @type {NonNullable<typeof onlineMaterials>} */ (onlineMaterials), classifier: classification?.classifier, ...taskOptions });
      if (onlineEnabled) onlineInterviews = (await import('../backend/m028-interview-store.mjs')).openInterviewStore({
        directory: configuration.stateDirectory, onlineClassrooms: /** @type {NonNullable<typeof onlineClassrooms>} */ (onlineClassrooms), classifier: classification?.classifier, advisor: classification?.advisor, asrJournal, speechProvider: speech.provider, ...taskOptions });
      if (asrJournal && onlineMaterials && onlineInterviews) {
        const materialSources = onlineMaterials, interviewSources = onlineInterviews.asrSources;
        firstTextAck = await openAsrFirstTextAck({ directory: configuration.stateDirectory,
          publicDirectory: configuration.buildDirectory, journal: asrJournal, materials: {
            material(actor, id) { return id.startsWith('turn-live-') ? interviewSources.material(actor, id) : materialSources.material(actor, id); },
            audio(actor, id) { return id.startsWith('turn-live-') ? interviewSources.audio(actor, id) : materialSources.audio(actor, id); },
          } });
      }
      if (onlineEnabled) onlineGuidance = (await import('../backend/m028-guidance-store.mjs')).openClassroomGuidanceStore({
        directory: configuration.stateDirectory, onlineClassrooms: /** @type {NonNullable<typeof onlineClassrooms>} */ (onlineClassrooms), onlineMaterials: /** @type {NonNullable<typeof onlineMaterials>} */ (onlineMaterials), onlineEvidence: /** @type {NonNullable<typeof onlineEvidence>} */ (onlineEvidence), onlineInterviews: /** @type {NonNullable<typeof onlineInterviews>} */ (onlineInterviews), advisor: classification?.advisor, ...taskOptions });
      runtime = await createTeamServer({ ...bundle, certificate, origin: configuration.origin, port: configuration.port,
      configuration: configuration.asr, authorization, members, decodeConcurrency: Number(env.KDL_DECODE_CONCURRENCY ?? 4),
      fusionBackend, onlineClassrooms, onlineMaterials, onlineEvidence, onlineInterviews, onlineGuidance, classroomNitro,
      browserStopControlOrigin: env.KDL_BROWSER_STOP_CONTROL_ORIGIN,
      writeAdmission: () => runtimeAdmission === undefined ? assertCollectionAdmission(configuration.stateDirectory)
        : withCollectionRuntimeAdmission(runtimeAdmission, () => { assertCollectionRuntimeActive(runtimeAdmission); assertCollectionAdmission(configuration.stateDirectory); }), firstTextAck,
      ...(frontendStage ? { frontendStage, frontendRelease: frontendStage.release } : {}),
      ...(onlineEnabled ? { entryPath: '/fusion-live.html' } : {}),
      onRequestAdmitted: metric ? event => metric({ event: 'admitted', ...event }) : undefined,
      dependencies: { ...(asrJournal ? { journal: asrJournal } : {}),
        ...(metric ? { onProgress: /** @param {import('../backend/types/asr-jobs.ts').JobProgress} event */ event => metric({ event: 'stage', at: Date.now(), ...event }) } : {}) } });
      };
      if (writerParticipant) await writerParticipant.run(startOwned); else await startOwned(); }
    catch (error) {
      const cleanStartup = async () => {
        // Settlement failure retains owner and active roster, including during startup.
        for (const store of [onlineGuidance, onlineInterviews, onlineEvidence]) store?.execution?.stopClaiming();
        const drained = await Promise.allSettled([onlineGuidance?.execution?.idle(), onlineInterviews?.execution?.idle(), onlineEvidence?.execution?.idle()]);
        const failed = drained.find(result => result.status === 'rejected'); if (failed) throw failed.reason;
        asrJournal?.close(); closeOwnedStores();
      };
      if (writerParticipant?.held) await writerParticipant.runSettlement(cleanStartup); else await cleanStartup();
      writerParticipant?.stopped();
      throw error;
    }
    const activeRuntime = runtime;
    if (!activeRuntime) throw Error('DEPLOYMENT_RUNTIME_NOT_STARTED');
    if (onlineClassrooms) {
      const stop = activeRuntime.stop;
      /** @type {Promise<void> | undefined} */
      let stopping;
      activeRuntime.stop = () => stopping ??= (async () => {
        for (const store of [onlineGuidance, onlineInterviews, onlineEvidence]) store?.execution?.stopClaiming();
        // A failed ASR drain must retain its host, Stores, ledger and owner lock.
        if (durableAsr) await activeRuntime.inner.manager.drain({ timeoutMs: 120000 });
        await stop();
          // Stop accepting requests first. In-flight model calls must settle
          // against the existing ledger before any store or budget is closed.
            for (const store of [onlineGuidance, onlineInterviews, onlineEvidence]) store?.execution?.stopClaiming();
            const drained = await Promise.allSettled([onlineGuidance?.execution?.idle(), onlineInterviews?.execution?.idle(), onlineEvidence?.execution?.idle()]);
            const failed = drained.find(result => result.status === 'rejected');
            if (failed) throw failed.reason;
            closeOwnedStores();
        writerParticipant?.stopped();
      })().catch(error => { stopping = undefined; throw error; });
    }
    const stopWriterHost = activeRuntime.stop;
    activeRuntime.stop = async () => {
      if (writerParticipant?.held) await writerParticipant.runSettlement(stopWriterHost); else await stopWriterHost();
      writerParticipant?.stopped();
    };
    writerParticipant?.bind({ freezeAdmission() {
      for (const store of [onlineGuidance, onlineInterviews, onlineEvidence]) store?.execution?.stopClaiming();
      activeRuntime.inner.manager.beginDrain();
    }, async settle() { await activeRuntime.inner.manager.drain({ timeoutMs: 120000 }); await activeRuntime.stop(); } });
    if (runtimeAdmission !== undefined) registerCollectionRuntimeReady(runtimeAdmission, 'api', {
      instanceId: writerParticipant?.id ?? '', participantId: writerParticipant?.id ?? '', stop: () => activeRuntime.stop(),
      assertReady() { if (!activeRuntime.server.listening || !writerParticipant?.held) throw Error('COLLECTION_RUNTIME_API_NOT_READY'); },
    });
    return { runtime: activeRuntime, status: 'M025_TEAM_DEPLOYMENT_READY', buildSha256: bundle.manifest.sha256,
      classification: classificationStatus, taskExecution,
      async reloadCertificate() { const fresh = await loadDeploymentCertificate(configuration);
        try { activeRuntime.server.setSecureContext({ key: fresh.key, cert: fresh.cert, minVersion: 'TLSv1.2' }); } finally { fresh.key.fill(0); } } };
  }
  const path = resolve(configuration.stateDirectory, 'pairing-secret.json');
  await ensureNoLinks(parse(path).root, path, { allowMissing: true });
  /** @type {import('../backend/types/deployment-entry.ts').PersistentPairing} */
  let pairing;
  try { pairing = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
    pairing = { batchId: policy.batchId, token: randomBytes(32).toString('base64url'),
      cookie: randomBytes(32).toString('base64url'), expiresAt: policy.expiresAt };
    if (!check) await writeFile(path, JSON.stringify(pairing) + '\n', { flag: 'wx', mode: 0o600 });
  }
  if (pairing.batchId !== policy.batchId || pairing.expiresAt !== policy.expiresAt
    || !/^[A-Za-z0-9_-]{43}$/.test(pairing.token) || !/^[A-Za-z0-9_-]{43}$/.test(pairing.cookie)) throw Error('DEPLOYMENT_PAIRING_INVALID');
  if (check) return { status: 'M024_CONFIGURATION_READY', buildSha256: bundle.manifest.sha256 };
  const authorization = openM024Authorization(configuration.stateDirectory);
  const runtime = await createDeploymentServer({ ...bundle, certificate, origin: configuration.origin, port: configuration.port,
    configuration: configuration.asr, authorization, persistentPairing: pairing });
  try {
    const handoff = resolve(configuration.stateDirectory, 'pairing.json');
    await ensureNoLinks(parse(handoff).root, handoff, { allowMissing: true });
    const temporary = handoff + '.' + randomBytes(8).toString('hex');
    await writeFile(temporary, JSON.stringify({ pairingUrl: runtime.pairingUrl, expiresAt: runtime.expiresAt }) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, handoff);
  } catch (error) { await runtime.stop(); throw error; }
  return { runtime, status: 'M024_CONTROLLED_DEPLOYMENT_READY', buildSha256: bundle.manifest.sha256,
    async reloadCertificate() {
      const fresh = await loadDeploymentCertificate(configuration);
      try { runtime.server.setSecureContext({ key: fresh.key, cert: fresh.cert, minVersion: 'TLSv1.2' }); }
      finally { fresh.key.fill(0); }
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.slice(2).some(arg => arg !== '--check')) throw Error('DEPLOYMENT_ARGUMENT_INVALID');
    const env = { ...process.env };
    if (env.KDL_SHARED_CLASSIFICATION === '1') clearSharedClassificationKeys(process.env);
    for (const key of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) delete process.env[key];
    const result = await startProduction(env, { check: process.argv.includes('--check') });
    for (const key of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) delete env[key];
    console.log(JSON.stringify({ status: result.status, buildSha256: result.buildSha256,
      ...(result.classification ? { classification: result.classification } : {}) }));
    if (result.runtime) {
      process.on('SIGHUP', () => result.reloadCertificate().then(
        () => console.log('{"status":"M024_TLS_RELOADED"}'),
        () => console.error('{"status":"M024_TLS_RELOAD_FAILED"}')));
      let stopping = false;
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
        if (stopping) return; stopping = true;
        try { await result.runtime.stop(); }
        catch { stopping = false; process.exitCode = 1; console.error('{"status":"M024_STOP_UNRESOLVED"}'); }
      });
    }
  } catch (error) {
    console.error(JSON.stringify({ status: 'M024_NOT_STARTED', code: /^(?:DEPLOYMENT_[A-Z_]+|COLLECTION_RECOVERY_ISOLATED)$/.test(/** @type {Error} */ (error).message) ? /** @type {Error} */ (error).message : 'DEPLOYMENT_START_FAILED' }));
    process.exitCode = 1;
  }
}
