import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { appRoot, ensureNoLinks } from './files.mjs';
import { verifyRuntimeRelease } from '../backend/core/release-integrity.mjs';
import { loadFrontendStage, loadLegacyFrontendStage } from '../backend/core/frontend-stage.mjs';
import { verifyApplicationRelease } from '../backend/core/release-activation.mjs';
import { buildFrontendStage, buildLegacyFrontendRelease } from './stage-nuxt-frontend.mjs';
import { buildApiRelease } from './build-api-release.mjs';
import { buildCollectionWorker } from './build-collection-worker.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
/** Compose immutable, already compiled components. Preparation never reads
 * private runtime configuration or opens data, providers or task executors. */
export async function buildApplicationRelease({ frontend, api, worker, legacy, outputDirectory = resolve(appRoot, 'dist-application') } = {}) {
  frontend ??= await buildFrontendStage({ bundleDirectory: resolve(appRoot, 'dist-current-observation-nuxt'), outputDirectory: resolve(appRoot, 'dist-frontend-stage') });
  legacy ??= await buildLegacyFrontendRelease({ bundleDirectory: resolve(appRoot, 'dist-current-observation'), outputDirectory: resolve(appRoot, 'dist-legacy-frontend') });
  const frontendDirectory = frontend.directory ?? resolve(frontend.releaseHome, 'releases', frontend.releaseId, 'public');
  const legacyDirectory = legacy.directory ?? resolve(legacy.releaseHome, 'releases', legacy.releaseId, 'public');
  const front = await loadFrontendStage({ directory: frontendDirectory, expectedManifestSha256: frontend.manifestSha256 });
  const old = await loadLegacyFrontendStage({ directory: legacyDirectory, expectedManifestSha256: legacy.manifestSha256 });
  if (!api) {
    const built = await buildApiRelease({ frontendDirectory, frontendManifestSha256: frontend.manifestSha256 });
    api = { releaseHome: resolve(appRoot, 'dist-collection-api'), releaseId: built.release.slice('releases/'.length),
      manifestSha256: hash(await readFile(resolve(appRoot, 'dist-collection-api', built.release, 'release-manifest.json'))) };
  }
  if (!worker) {
    const built = await buildCollectionWorker();
    worker = { releaseHome: resolve(appRoot, 'dist-collection-worker'), releaseId: built.release.slice('releases/'.length),
      manifestSha256: hash(await readFile(resolve(appRoot, 'dist-collection-worker', built.release, 'release-manifest.json'))) };
  }
  const apiPackage = await verifyRuntimeRelease({ ...api, role: 'api' }), workerPackage = await verifyRuntimeRelease({ ...worker, role: 'worker' });
  const releaseId = new Date().toISOString().replaceAll(/[^0-9]/g, '') + '-' + randomUUID(), root = resolve(outputDirectory, 'releases', releaseId);
  await ensureNoLinks(appRoot, root, { allowMissing: true }); await mkdir(root, { recursive: true });
  const files = {}, fileSizes = {}, components = {};
  async function put(name, data) {
    const target = resolve(root, name); await ensureNoLinks(appRoot, target, { allowMissing: true });
    await mkdir(dirname(target), { recursive: true }); await writeFile(target, data, { flag: 'wx' }); files[name] = hash(data); fileSizes[name] = data.length;
  }
  for (const [role, reference, value] of [['api', api, apiPackage], ['worker', worker, workerPackage]]) {
    const home = 'components/' + role, prefix = home + '/releases/' + reference.releaseId + '/';
    for (const [name, expected] of Object.entries(value.manifest.files)) {
      const data = await readFile(resolve(value.root, name)); if (hash(data) !== expected) throw Error('APPLICATION_COMPONENT_CHANGED'); await put(prefix + name, data);
    }
    const raw = await readFile(resolve(value.root, 'release-manifest.json')); if (hash(raw) !== reference.manifestSha256) throw Error('APPLICATION_COMPONENT_CHANGED');
    await put(prefix + 'release-manifest.json', raw);
    components[role] = { home, releaseId: reference.releaseId, manifestSha256: reference.manifestSha256, entry: value.manifest.entry };
  }
  for (const [role, reference, value, name] of [['frontend', frontend, front, 'frontend-stage.json'], ['legacy', legacy, old, 'legacy-stage.json']]) {
    const home = 'components/' + role, prefix = home + '/releases/' + reference.releaseId + '/public/';
    for (const [file, expected] of Object.entries(value.manifest.files)) {
      const data = await readFile(resolve(value.directory, file)); if (hash(data) !== expected) throw Error('APPLICATION_COMPONENT_CHANGED'); await put(prefix + file, data);
    }
    for (const file of ['build-manifest.json', name]) await put(prefix + file, await readFile(resolve(value.directory, file)));
    components[role] = { home, releaseId: reference.releaseId, manifestSha256: reference.manifestSha256, directory: 'releases/' + reference.releaseId + '/public' };
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b, 'en')));
  const manifest = { schema: 'kdl.application.release.v1', node: '>=24', releaseId, createdAt: new Date().toISOString(), components,
    compatibility: { collectionContractSha256: front.compatibility.collectionContractSha256, coreSourceInputsHash: apiPackage.manifest.coreSourceInputsHash, taskExecution: 'external' },
    tuple: Object.fromEntries(Object.entries(components).map(([role, value]) => [role, value.manifestSha256])),
    files: sorted, fileSizes: Object.fromEntries(Object.keys(sorted).map(name => [name, fileSizes[name]])), sha256: hash(JSON.stringify(sorted)) };
  const raw = Buffer.from(JSON.stringify(manifest, null, 2) + '\n'); await writeFile(resolve(root, 'application-release.json'), raw, { flag: 'wx' });
  const reference = { directory: root, releaseId, manifestSha256: hash(raw) }; await verifyApplicationRelease(reference);
  await writeFile(resolve(outputDirectory, 'build-manifest.json'), JSON.stringify(reference, null, 2) + '\n');
  return { ...reference, manifest };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw Error('APPLICATION_BUILD_ARGUMENT_INVALID');
  const result = await buildApplicationRelease(); console.log(JSON.stringify({ ...result, manifest: undefined }));
}
