import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { requireReleasePath, validateReleaseBinding, verifyManagedReleasePointer } from '../backend/core/release-integrity.mjs';
import { collectionRuntimeAdmissionPort } from '../backend/core/runtime-admission.mjs';

/** @typedef {import('../backend/core/release-integrity.mjs').RuntimeReleaseRole} RuntimeReleaseRole */
/** @typedef {{pointerPath:string,pointerSha256:string,role:RuntimeReleaseRole}} ManagedSelection */
/** @typedef {{schema:'kdl.managed-release.live.v1',selection:'RUNNING',role:RuntimeReleaseRole,pid:number,releaseId:string,manifestSha256:string,pointerSha256:string,startedAt:string}} ManagedLiveReceipt */

/** Full package verification imports no host, provider, configuration or Store.
 * @param {ManagedSelection} options */
export async function verifyManagedRelease({ pointerPath, pointerSha256, role }) {
  if (role !== 'api' && role !== 'worker') throw Error('RELEASE_ROLE_INVALID');
  const verified = await verifyManagedReleasePointer({ pointerPath, pointerSha256 });
  return { ...verified, role, selected: verified[role] };
}

/** @param {string} left @param {string} right */
const samePath = (left, right) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
/** @param {string} parent @param {string} child */
function inside(parent, child) { const suffix = relative(parent, child); return suffix === '' || !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep); }

/** Validate the selected private origin/state/ledger binding before a host import.
 * The classification file contains paths and authorization references, never a
 * provider key. Its database is not opened by this check.
 * @param {Awaited<ReturnType<typeof verifyManagedRelease>>} verified
 * @param {Record<string,string|undefined>} env */
async function managedSettings(verified, env) {
  if (verified.pointer.selection !== 'SELECTED' || !verified.pointer.binding) throw Error('RELEASE_SELECTED_BINDING_REQUIRED');
  const binding = validateReleaseBinding(verified.pointer.binding), settings = { ...env };
  if (settings.KDL_DEPLOYMENT_MODE !== 'controlled-production' || settings.KDL_TASK_EXECUTION !== 'external'
    || settings.KDL_TEAM_MODE !== '1' || settings.KDL_ONLINE_CLASSROOMS !== '1' || settings.KDL_CLASSROOM_NITRO !== '1') throw Error('RELEASE_EXECUTION_MODE_MISMATCH');
  if (![binding.origin, binding.origin + '/'].includes(settings.KDL_DEPLOYMENT_ORIGIN ?? '')
    || typeof settings.KDL_DEPLOYMENT_STATE_DIR !== 'string' || !isAbsolute(settings.KDL_DEPLOYMENT_STATE_DIR)
    || !samePath(resolve(settings.KDL_DEPLOYMENT_STATE_DIR), binding.stateDirectory)) throw Error('RELEASE_BINDING_MISMATCH');
  const roots = [verified.api.root, verified.worker.root];
  if (roots.some(root => inside(root, binding.stateDirectory) || inside(binding.stateDirectory, root) || inside(root, binding.budgetPath))) throw Error('RELEASE_PRIVATE_PATH_OVERLAP');
  const configPath = settings.KDL_SHARED_CLASSIFICATION_CONFIG;
  if (typeof configPath !== 'string' || !isAbsolute(configPath) || roots.some(root => inside(root, resolve(configPath)))) throw Error('RELEASE_BINDING_CONFIG_REQUIRED');
  await requireReleasePath(configPath, 'file'); const before = await lstat(configPath);
  if (before.size <= 0 || before.size > 8192) throw Error('RELEASE_BINDING_CONFIG_INVALID');
  const bytes = await readFile(configPath), after = await lstat(configPath);
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs
    || !after.isFile() || after.isSymbolicLink() || bytes.length !== after.size) throw Error('RELEASE_BINDING_CONFIG_INVALID');
  /** @type {unknown} */ let value;
  try { value = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); } catch { throw Error('RELEASE_BINDING_CONFIG_INVALID'); }
  const config = /** @type {{databasePath?:unknown}|null} */ (value);
  if (!config || Array.isArray(config) || typeof config.databasePath !== 'string' || !isAbsolute(config.databasePath)
    || !samePath(resolve(config.databasePath), binding.budgetPath)) throw Error('RELEASE_BUDGET_BINDING_MISMATCH');
  if (verified.role === 'api') {
    settings.KDL_DEPLOYMENT_BUILD_DIR = resolve(verified.selected.root, 'public');
    settings.KDL_FRONTEND_RELEASE = 'staged';
    settings.KDL_FRONTEND_STAGE_SHA256 = verified.selected.manifest.frontendManifestSha256;
  } else settings.KDL_DEPLOYMENT_BUILD_DIR = resolve(verified.api.root, 'public');
  return settings;
}

/** Selection is never reported as running. Only an actual ready host produces a
 * live receipt, and the caller keeps its original stop/settlement capabilities.
 * @param {ManagedSelection & {env?:Record<string,string|undefined>,check?:boolean,runtimeAdmission?:unknown,onStage?:(stage:string)=>void}} options */
export async function startManagedRelease({ pointerPath, pointerSha256, role, env = {}, check = false, runtimeAdmission, onStage }) {
  /** @param {string} value */
  const stage = value => { try { onStage?.(value); } catch {} };
  stage('VERIFYING_PACKAGE');
  const verified = await verifyManagedRelease({ pointerPath, pointerSha256, role });
  stage('PACKAGE_VERIFIED');
  if (check) return { status: /** @type {const} */ ('MANAGED_RELEASE_VERIFIED'), verified };
  const settings = await managedSettings(verified, env);
  stage('SETTINGS_VERIFIED');
  const expectedBudgetPath = verified.pointer.binding?.budgetPath;
  if (!expectedBudgetPath) throw Error('RELEASE_SELECTED_BINDING_REQUIRED');
  if (runtimeAdmission !== undefined && (typeof verified.pointer.generation !== 'number' || !Number.isSafeInteger(verified.pointer.generation) || verified.pointer.generation < 1)) throw Error('RELEASE_GENERATION_INVALID');
  const runtimeAdmissionPort = runtimeAdmission === undefined ? undefined : collectionRuntimeAdmissionPort(runtimeAdmission, {
    role, root: verified.selected.root, manifestSha256: verified.selected.manifestSha256, pointerSha256, generation: /** @type {number} */ (verified.pointer.generation),
  });
  // This import is deliberately after both selected packages have been checked.
  stage('IMPORTING_ENTRY');
  const module = /** @type {unknown} */ (await import(pathToFileURL(verified.selected.entry).href));
  stage('ENTRY_IMPORTED');
  if (!module || typeof module !== 'object') throw Error('RELEASE_ENTRY_INVALID');
  const host = /** @type {{startProduction?:typeof import('./start-m024-production.mjs').startProduction,startCollectionWorker?:typeof import('./start-collection-worker.mjs').startCollectionWorker}} */ (module);
  let runtime;
  stage('STARTING_OWNED_ROLE');
  if (role === 'api') {
    if (typeof host.startProduction !== 'function') throw Error('RELEASE_ENTRY_INVALID');
    runtime = await host.startProduction(settings, { expectedBudgetPath, runtimeAdmission, runtimeAdmissionPort });
    if (!runtime.runtime || typeof runtime.runtime.stop !== 'function'
      || !['M025_TEAM_DEPLOYMENT_READY', 'M024_CONTROLLED_DEPLOYMENT_READY'].includes(runtime.status)) throw Error('RELEASE_HOST_NOT_RUNNING');
  } else {
    if (typeof host.startCollectionWorker !== 'function') throw Error('RELEASE_ENTRY_INVALID');
    runtime = await host.startCollectionWorker(settings, { runtimeOptions: { expectedBudgetPath }, runtimeAdmission, runtimeAdmissionPort, onStartupStage: value => stage('WORKER_' + value) });
    if (runtime.status !== 'COLLECTION_WORKER_READY' || typeof runtime.worker?.stop !== 'function') throw Error('RELEASE_HOST_NOT_RUNNING');
  }
  /** @type {ManagedLiveReceipt} */
  const liveReceipt = { schema: 'kdl.managed-release.live.v1', selection: 'RUNNING', role, pid: process.pid,
    releaseId: verified.pointer[role].releaseId, manifestSha256: verified.selected.manifestSha256,
    pointerSha256, startedAt: new Date().toISOString() };
  if (runtimeAdmission !== undefined) return { status: /** @type {const} */ ('MANAGED_RELEASE_PREPARED'), verified,
    preparedReceipt: { ...liveReceipt, selection: 'PREPARED' }, runtime };
  return { status: /** @type {const} */ ('MANAGED_RELEASE_RUNNING'), verified, liveReceipt, runtime };
}

/** @param {string[]} args */
function argumentsFor(args) {
  const accepted = ['--pointer=', '--sha256=', '--role='];
  if (args.some(value => value !== '--check' && !accepted.some(prefix => value.startsWith(prefix)))
    || new Set(args.map(value => value.split('=')[0])).size !== args.length) throw Error('RELEASE_ARGUMENT_INVALID');
  const pointerPath = args.find(value => value.startsWith('--pointer='))?.slice('--pointer='.length);
  const pointerSha256 = args.find(value => value.startsWith('--sha256='))?.slice('--sha256='.length);
  const role = args.find(value => value.startsWith('--role='))?.slice('--role='.length);
  if (!pointerPath || !pointerSha256 || role !== 'api' && role !== 'worker') throw Error('RELEASE_ARGUMENT_INVALID');
  return { pointerPath, pointerSha256, role: /** @type {RuntimeReleaseRole} */ (role), check: args.includes('--check') };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await startManagedRelease({ ...argumentsFor(process.argv.slice(2)), env: process.env });
    if (result.status === 'MANAGED_RELEASE_VERIFIED') console.log(JSON.stringify({ status: result.status, role: result.verified.role,
      releaseId: result.verified.pointer[result.verified.role].releaseId }));
    else {
      console.log(JSON.stringify({ status: result.status, liveReceipt: 'liveReceipt' in result ? result.liveReceipt : undefined }));
      let stopping = false;
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
        if (stopping) return; stopping = true;
        const runtime = result.runtime;
        if ('runtime' in runtime) void runtime.runtime.stop().catch(() => { stopping = false; process.exitCode = 1; });
        else void runtime.stop().catch(() => { stopping = false; process.exitCode = 1; });
      });
      if ('settled' in result.runtime) await result.runtime.settled();
    }
  } catch (error) {
    const code = /** @type {{code?:unknown,message?:unknown}|null|undefined} */ (error)?.code
      ?? /** @type {{message?:unknown}|null|undefined} */ (error)?.message;
    console.error(JSON.stringify({ status: 'MANAGED_RELEASE_NOT_STARTED', code: typeof code === 'string'
      && /^(?:(?:RELEASE|DEPLOYMENT|BACKEND_CORE|CLASSROOM_NITRO|FRONTEND_STAGE)_[A-Z0-9_]+|COLLECTION_RECOVERY_ISOLATED)$/.test(code) ? code : 'RELEASE_START_FAILED' }));
    process.exitCode = 1;
  }
}
