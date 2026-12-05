import { readFile, readdir, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ClassroomNitroRuntime } from './bridge.mjs';

const appRoot = fileURLToPath(new URL('../../', import.meta.url));
export const classroomNitroOutput = resolve(appRoot, 'dist-classroom-nitro');
export const classroomNitroProtocol = 'kdl.classroom.nitro.v1';
export const classroomNitroCapabilities = ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd'] as const;
const schema = 'kdl.classroom.nitro.release.v1';
const hash = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const handler = 'frontend-pilot/server/routes/api/online/[...classroom].ts';
const asrHandlers = ['frontend-pilot/server/routes/api/m014/[...asr].ts',
  'frontend-pilot/server/routes/api/v1/asr/[...asr].ts', 'frontend-pilot/server/handlers/asr.ts'];
const coreModules = [
  'contracts/interview-question-bank.ts',
  'backend/core/interview-quality.mts',
  'contracts/interview-stream-contracts.ts',
  'backend/core/interview-stream.mts',
  'backend/core/interview-stream-gateway.mts',
  'contracts/interview-speech-contracts.ts',
  'backend/core/iflytek-protocol.mts',
  'backend/core/iflytek-realtime.mts',
  'backend/core/iflytek-voiceprint.mts',
  'backend/core/iflytek-isv.mts',
  'backend/core/iflytek-runtime.mts',
  'backend/core/interview-speech.mts',
  'contracts/teacher-account-contracts.ts',
  'backend/core/teacher-accounts.mts',
  'contracts/tgmd-contracts.ts',
  'contracts/tgmd-collaboration-contracts.ts',
  'backend/core/tgmd-collaboration-store.mts',
  'backend/core/tgmd-store.mts',
  'backend/core/tgmd-api.mts',
  'backend/core/selection-journal.mts',
  'backend/core/selection-stream.mts',
  'backend/core/online-classroom-store.mts',
  'backend/core/online-classroom-api.mts',
  'backend/core/online-classroom-service.mts',
  'backend/core/shared-material-store.mts',
  'backend/core/shared-material-api.mts',
  'backend/core/shared-material-service.mts',
  'backend/core/interview-store.mts',
  'backend/core/interview-api.mts',
  'backend/core/interview-service.mts',
  'backend/core/evidence-store.mts',
  'backend/core/evidence-api.mts',
  'backend/core/evidence-service.mts',
  'backend/core/guidance-store.mts',
  'backend/core/guidance-api.mts',
  'backend/core/guidance-service.mts',
  'backend/core/classroom-guidance.mts',
  'backend/core/stage-guidance.mts',
  'backend/core/asr-contract.mts',
  'backend/core/asr-fair-gate.mts',
  'backend/core/asr-jobs.mts',
  'backend/core/asr-journal.mts',
  'backend/core/writer-maintenance.mts',
  'backend/core/asr-first-text-ack.mts',
  'backend/core/collection-consistent-backup.mts',
  'backend/core/writer-inventory.mts',
  'backend/core/external-writer-verification.mts',
  'backend/core/writer-stop-verification.mts',
  'backend/core/browser-stop-verification.mts',
  'backend/core/collection-backup-source-scope.mts',
  'backend/core/collection-system-backup.mts',
  'backend/core/takeover-preparation.mts',
  'backend/core/supervisor-lease.mts',
  'backend/core/runtime-admission.mts',
  'backend/core/recovery-admission.mts',
  'backend/core/runtime-handoff.mts',
  'backend/core/native-control-helper.mts',
  'backend/core/file-storage-fence.mts',
  'backend/core/managed-external-program.mts',
  'backend/core/sqlite-storage-fence.mts',
  'backend/core/recovery-isolation.mts',
    'backend/core/collection-recovery-rehearsal.mts',
    'backend/core/collection-cohort-backup.mts',
  'backend/core/asr-api.mts',
  'backend/core/asr-service.mts',
  'backend/core/task-execution.mts',
  'backend/core/background-lease.mts',
  'backend/core/background-worker.mts',
  'backend/core/release-integrity.mts',
  'backend/core/release-activation.mts',
  'backend/core/frontend-release.mts',
  'backend/core/frontend-stage.mts',
  'backend/core/frontend-publication.mts',
  'backend/nitro/bridge.mts',
  'backend/nitro/load-classroom-nitro.mts',
] as const;
const declarationSources = ['config/asr.mjs', 'config/asr-hotwords.mjs'];
// Owned handoff imports the real release launchers; their complete checked
// dependency closure is fixed here as well as in the compiler receipt.
const handoffInputs = [
  'adapters/asr-http.mjs', 'adapters/node-http.mjs', 'backend/asr-server.mjs',
  'backend/asr/aliyun.mjs', 'backend/asr/audio.mjs', 'backend/asr/doubao.mjs',
  'backend/asr/fair-gate.mjs', 'backend/asr/jobs.mjs', 'backend/core.mjs',
  'backend/deployment-server.mjs', 'backend/fusion-gateway.mjs', 'backend/legacy-write-admission.mjs',
  'backend/m014-authorization.mjs', 'backend/m014-iphone.mjs', 'backend/m014-server.mjs',
  'backend/m024-authorization.mjs', 'backend/m025-members.mjs', 'backend/m025-server.mjs',
  'backend/m028-classification-runtime.mjs', 'backend/m028-deepseek-advisor.mjs', 'backend/m028-deepseek-classifier.mjs',
  'backend/m028-evidence-api.mjs', 'backend/m028-evidence-store.mjs', 'backend/m028-existing-budget.mjs',
  'backend/m028-guidance-api.mjs', 'backend/m028-guidance-store.mjs', 'backend/m028-interview-api.mjs',
  'backend/m028-interview-store.mjs', 'backend/m028-online-api.mjs', 'backend/m028-online-store.mjs',
  'backend/m028-provider-response.mjs', 'backend/m028-secret-files.mjs', 'backend/m028-shared-api.mjs',
  'backend/m028-shared-store.mjs', 'backend/nuxt-frontend.mjs',
  'backend/types/classification-providers.ts', 'backend/types/classification-runtime.ts',
  'backend/types/deployment-transport.ts', 'backend/types/existing-budget.ts',
  'backend/types/interview-document.ts', 'backend/types/secret-files.ts', 'backend/types/team-gateway.ts',
  'config/deployment.mjs', 'config/development.mjs', 'config/server.mjs', 'config/site-registration.mjs',
  'fusion/interview-document.mjs', 'scripts/build-m011-local.mjs', 'scripts/serve-iphone-lan.mjs',
  'scripts/serve.mjs', 'scripts/start-collection-worker.mjs', 'scripts/start-m023-deployment.mjs',
  'scripts/start-m024-production.mjs', 'scripts/start-managed-release.mjs',
];
const coreInputs = [...coreModules, ...handoffInputs,
  'scripts/build-interview-websocket.mjs', 'backend/vendor/interview-ws.cjs',
  'backend/vendor/interview-ws.LICENSE.txt', 'backend/vendor/interview-ws.json',
  'backend/types/interview-stream.ts',
  'backend/types/interview-speech.ts',
  'backend/types/asr-first-text-ack.ts',
  'backend/asr/contract.mjs',
  'backend/types/asr-audio.ts', 'backend/types/asr-contract.ts', 'backend/types/asr-http.ts',
  'backend/types/asr-jobs.ts', 'backend/types/asr-providers.ts', 'backend/types/collection-api.ts',
  'backend/types/deployment-entry.ts', 'backend/types/evidence-store.ts', 'backend/types/guidance-store.ts',
  'backend/types/interview-store.ts', 'backend/types/online-evidence.ts', 'backend/types/nuxt-frontend.ts',
  'backend/types/online-store.ts', 'backend/types/persistent-state.ts', 'backend/types/shared-store.ts',
  ...declarationSources,
  'contracts/collection-contracts.ts', 'contracts/selection-sync-contracts.ts', 'data/value.mjs', 'fusion/guidance-catalog.mjs', 'fusion/guidance-prompts.mjs',
  'fusion/online-evidence.mjs', 'package.json', 'package-lock.json',
  'scripts/build-backend-core.mjs', 'scripts/files.mjs', 'tsconfig.backend.json', 'tsconfig.backend-core.json'];
const coreOutputs = [...coreModules.flatMap(path => path.endsWith('.mts') ? [path.replace(/\.mts$/, '.mjs'), path.replace(/\.mts$/, '.d.mts')] : [path.replace(/\.ts$/, '.js'), path.replace(/\.ts$/, '.d.ts')]),
  ...declarationSources.map(path => path.replace(/\.mjs$/, '.d.mts'))];
interface CoreFingerprint { path: string; sha256: string }
export interface ClassroomNitroManifest {
  schema: string; protocol: string; preset: string; baseURL: string; entry: string; release: string;
  files: Record<string, string>; sha256: string; sourceInputs: Record<string, string>;
  sourceInputsHash: string; sourceModules: string[]; dependencies: { nitropack: string; h3: string };
  capabilities: readonly ('classroom' | 'shared-materials' | 'interviews' | 'evidence' | 'guidance' | 'asr' | 'tgmd')[];
}
export interface LoadedClassroomNitro extends ClassroomNitroRuntime { readonly manifest: ClassroomNitroManifest }

function contained(root: string, value: string): boolean {
  const child = relative(root, resolve(value));
  return child !== '' && !child.startsWith('..') && !isAbsolute(child);
}
async function noLinks(root: string, value: string): Promise<void> {
  const child = relative(root, resolve(value));
  if (child.startsWith('..') || isAbsolute(child)) throw Error('CLASSROOM_NITRO_PATH_INVALID');
  let current = root;
  for (const part of child.split(sep).filter(Boolean)) {
    current = resolve(current, part);
    if ((await lstat(current)).isSymbolicLink()) throw Error('CLASSROOM_NITRO_LINK_FORBIDDEN');
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function coreFingerprints(value: unknown, expected: readonly string[]): CoreFingerprint[] {
  if (!Array.isArray(value) || value.length !== expected.length) throw Error('BACKEND_CORE_MANIFEST_INVALID');
  const entries: CoreFingerprint[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const item = record(entry);
    if (!item || typeof item.path !== 'string' || !expected.includes(item.path)
      || seen.has(item.path) || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)
      || Object.keys(item).length !== 2) throw Error('BACKEND_CORE_MANIFEST_INVALID');
    seen.add(item.path);
    entries.push({ path: item.path, sha256: item.sha256 });
  }
  return entries;
}

/** Validate the fixed compiler receipt using only Node built-ins at startup. */
export async function verifyBackendCoreArtifacts(): Promise<void> {
  const manifestPath = resolve(appRoot, 'backend/core-build-manifest.json');
  await noLinks(appRoot, manifestPath);
  const manifest = record(JSON.parse(await readFile(manifestPath, 'utf8')));
  if (!manifest || manifest.schema !== 'kdl.backend.core-build.v1' || manifest.node !== '>=24'
    || typeof manifest.typescript !== 'string' || typeof manifest.sourceInputsHash !== 'string')
    throw Error('BACKEND_CORE_MANIFEST_INVALID');
  const inputs = coreFingerprints(manifest.inputs, coreInputs);
  const outputs = coreFingerprints(manifest.outputs, coreOutputs);
  if (manifest.sourceInputsHash !== hash(JSON.stringify(manifest.inputs))) throw Error('BACKEND_CORE_MANIFEST_INVALID');
  for (const entry of [...inputs, ...outputs]) {
    const path = resolve(appRoot, entry.path);
    await noLinks(appRoot, path);
    if (!(await lstat(path)).isFile() || hash(await readFile(path)) !== entry.sha256)
      throw Error('BACKEND_CORE_BUILD_STALE');
  }
  const packageJson = record(JSON.parse(await readFile(resolve(appRoot, 'package.json'), 'utf8')));
  const lock = record(JSON.parse(await readFile(resolve(appRoot, 'package-lock.json'), 'utf8')));
  const dependencies = record(packageJson?.devDependencies);
  const packages = record(lock?.packages);
  const lockedRoot = record(record(packages?.[''])?.devDependencies);
  const lockedCompiler = record(packages?.['node_modules/typescript']);
  if (dependencies?.typescript !== manifest.typescript || lockedRoot?.typescript !== manifest.typescript
    || lockedCompiler?.version !== manifest.typescript) throw Error('BACKEND_CORE_VERSION_LOCK_MISMATCH');
}
export function validateClassroomNitroOutput(directory: string): string {
  const output = resolve(directory);
  if (!contained(appRoot, output) || !/^dist-classroom-nitro(?:[-A-Za-z0-9_]*)$/.test(relative(appRoot, output)))
    throw Error('CLASSROOM_NITRO_OUTPUT_INVALID');
  return output;
}
export async function classroomNitroSourceInputs(): Promise<Record<string, string>> {
  await verifyBackendCoreArtifacts();
  const names = ['package.json', 'package-lock.json', 'scripts/build-classroom-nitro.mjs', handler, 'frontend-pilot/server/routes/api/tgmd/[...tgmd].ts', ...asrHandlers,
    'backend/core-build-manifest.json',
    'backend/types/collection-api.ts', 'contracts/collection-contracts.ts'];
  const core = record(JSON.parse(await readFile(resolve(appRoot, 'backend/core-build-manifest.json'), 'utf8')));
  for (const entry of [...coreFingerprints(core?.inputs, coreInputs), ...coreFingerprints(core?.outputs, coreOutputs)]) names.push(entry.path);
  for (const directory of ['backend/core', 'backend/nitro']) {
    await noLinks(appRoot, resolve(appRoot, directory));
    for (const entry of await readdir(resolve(appRoot, directory), { withFileTypes: true })) {
      if (entry.isFile() && /\.(?:[cm]?js|[cm]?ts)$/.test(entry.name)) names.push(directory + '/' + entry.name);
    }
  }
  const inputs: Record<string, string> = {};
  for (const name of [...new Set(names)].sort()) {
    const path = resolve(appRoot, name); await noLinks(appRoot, path);
    inputs[name] = hash(await readFile(path));
  }
  return inputs;
}

/** Production loading uses only Node built-ins; it cannot compile or open stores. */
export async function loadClassroomNitro({ outputDirectory = classroomNitroOutput }: { outputDirectory?: string } = {}): Promise<LoadedClassroomNitro> {
  await verifyBackendCoreArtifacts();
  const output = validateClassroomNitroOutput(outputDirectory);
  await noLinks(appRoot, output);
  const manifest = JSON.parse(await readFile(resolve(output, 'build-manifest.json'), 'utf8')) as ClassroomNitroManifest;
  if (manifest.schema !== schema || manifest.protocol !== classroomNitroProtocol || manifest.preset !== 'node-listener'
    || JSON.stringify(manifest.capabilities) !== JSON.stringify(classroomNitroCapabilities)
    || manifest.baseURL !== '/' || typeof manifest.release !== 'string'
    || !/^releases\/[0-9]+-[0-9a-f-]+$/.test(manifest.release)
    || manifest.entry !== manifest.release + '/server/index.mjs'
    || manifest.sourceInputsHash !== hash(JSON.stringify(manifest.sourceInputs))
    || manifest.sha256 !== hash(JSON.stringify(manifest.files))) throw Error('CLASSROOM_NITRO_MANIFEST_INVALID');
  // This first deployment format deliberately requires its matching repository
  // sources. Supporting source-free deployment needs a separately signed release.
  if (JSON.stringify(await classroomNitroSourceInputs()) !== JSON.stringify(manifest.sourceInputs))
    throw Error('CLASSROOM_NITRO_BUILD_SOURCE_CHANGED');
  const release = resolve(output, manifest.release);
  await noLinks(output, release);
  for (const [name, expected] of Object.entries(manifest.files)) {
    const path = resolve(release, name);
    if (!contained(release, path) || !/^[a-f0-9]{64}$/.test(expected)) throw Error('CLASSROOM_NITRO_ARTIFACT_PATH_INVALID');
    await noLinks(release, path);
    if (!(await lstat(path)).isFile() || hash(await readFile(path)) !== expected) throw Error('CLASSROOM_NITRO_ARTIFACT_CHANGED');
  }
  if (!manifest.files['server/index.mjs']) throw Error('CLASSROOM_NITRO_ENTRY_MISSING');
  const runtime = await import(pathToFileURL(resolve(output, manifest.entry)).href) as ClassroomNitroRuntime & {
    classroomNitroProtocol?: unknown; classroomNitroCapabilities?: unknown; handler?: unknown;
  };
  if (runtime.classroomNitroProtocol !== classroomNitroProtocol || typeof runtime.listener !== 'function'
    || JSON.stringify(runtime.classroomNitroCapabilities) !== JSON.stringify(classroomNitroCapabilities)
    || runtime.handler !== runtime.listener || typeof runtime.invokeClassroomNitro !== 'function')
    throw Error('CLASSROOM_NITRO_EXPORTS_INVALID');
  return { listener: runtime.listener, invokeClassroomNitro: runtime.invokeClassroomNitro,
    capabilities: [...classroomNitroCapabilities], manifest };
}
