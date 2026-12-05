import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, ensureNoLinks } from './files.mjs';
import { collectRuntimeClosure } from './build-collection-worker.mjs';
import { loadFrontendStage } from '../backend/core/frontend-stage.mjs';
import { loadClassroomNitro, verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { requireReleasePath, runtimeReleasePath, verifyRuntimeRelease } from '../backend/core/release-integrity.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const slash = value => value.replaceAll('\\', '/');
const runtimeEntry = 'scripts/start-m024-production.mjs';

async function inventory(root, directory = root, prefix = '') {
  const found = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + item.name, path = resolve(directory, item.name);
    await ensureNoLinks(root, path);
    if (item.isDirectory()) found.push(...await inventory(root, path, name + '/'));
    else if (item.isFile()) found.push(name);
    else throw Error('API_RELEASE_FILE_TYPE_INVALID');
  }
  return found.sort();
}

/** Copy one already verified frontend stage and actual Nitro into a complete
 * Node host release. This function never compiles, opens state or starts a host.
 * @param {{frontendDirectory:string,frontendManifestSha256:string,outputDirectory?:string}} options */
export async function buildApiRelease({ frontendDirectory, frontendManifestSha256,
  outputDirectory = resolve(appRoot, 'dist-collection-api') }) {
  await verifyBackendCoreArtifacts();
  const frontend = await loadFrontendStage({ directory: frontendDirectory, expectedManifestSha256: frontendManifestSha256 });
  const nitro = await loadClassroomNitro();
  const coreBytes = await readFile(resolve(appRoot, 'backend/core-build-manifest.json')), core = JSON.parse(coreBytes);
  const nitroManifestBytes = await readFile(resolve(appRoot, 'dist-classroom-nitro/build-manifest.json'));
  const nitroRoot = resolve(appRoot, 'dist-classroom-nitro', nitro.manifest.release);
  const nitroNames = await inventory(nitroRoot);
  if (JSON.stringify(nitroNames) !== JSON.stringify([...Object.keys(nitro.manifest.files), 'release-manifest.json'].sort())) throw Error('API_NITRO_FILE_SET_MISMATCH');
  const hostNames = await collectRuntimeClosure({ entries: [runtimeEntry, 'scripts/start-managed-release.mjs', 'scripts/collection-maintenance.mjs'] });
  const sourceNames = [...new Set([...hostNames, 'backend/core-build-manifest.json', ...core.inputs.map(row => row.path),
    ...core.outputs.map(row => row.path), ...Object.keys(nitro.manifest.sourceInputs)])].sort();
  const bytesByName = new Map(), sourceFiles = new Map();
  async function put(name, bytes) {
    if (!runtimeReleasePath(name) || name === 'release-manifest.json') throw Error('API_RELEASE_PATH_INVALID');
    if (bytesByName.has(name) && !bytesByName.get(name).equals(bytes)) throw Error('API_RELEASE_FILE_COLLISION');
    bytesByName.set(name, bytes);
  }
  for (const name of sourceNames) {
    await ensureNoLinks(appRoot, resolve(appRoot, name)); const bytes = await readFile(resolve(appRoot, name));
    const expected = nitro.manifest.sourceInputs[name] ?? core.inputs.find(row => row.path === name)?.sha256 ?? core.outputs.find(row => row.path === name)?.sha256;
    if (expected && hash(bytes) !== expected) throw Error('API_RELEASE_SOURCE_STALE');
    sourceFiles.set(name, hash(bytes)); await put(name, bytes);
  }
  await put('dist-classroom-nitro/build-manifest.json', nitroManifestBytes);
  for (const name of nitroNames) await put(`dist-classroom-nitro/${nitro.manifest.release}/${name}`, await readFile(resolve(nitroRoot, name)));
  const publicNames = await inventory(frontendDirectory);
  for (const name of publicNames) await put('public/' + name, await readFile(resolve(frontendDirectory, name)));
  // Revalidate all three receipts after reading bytes; concurrent rebuilds must
  // produce a rejected candidate, never a mixed sealed release.
  const frontendAfter = await loadFrontendStage({ directory: frontendDirectory, expectedManifestSha256: frontendManifestSha256 });
  if (frontendAfter.id !== frontend.id || !coreBytes.equals(await readFile(resolve(appRoot, 'backend/core-build-manifest.json')))
    || !nitroManifestBytes.equals(await readFile(resolve(appRoot, 'dist-classroom-nitro/build-manifest.json')))) throw Error('API_RELEASE_SOURCE_CHANGED_DURING_BUILD');
  for (const [name, expected] of sourceFiles) if (hash(await readFile(resolve(appRoot, name))) !== expected) throw Error('API_RELEASE_SOURCE_CHANGED_DURING_BUILD');
  const root = resolve(outputDirectory);
  if (!isAbsolute(outputDirectory) || !/^dist-collection-api(?:[-A-Za-z0-9_]*)$/.test(slash(relative(appRoot, root)))) throw Error('API_RELEASE_OUTPUT_INVALID');
  await ensureNoLinks(appRoot, root, { allowMissing: true }); await mkdir(root, { recursive: true }); await requireReleasePath(root, 'directory');
  const releaseId = new Date().toISOString().replaceAll(/[^0-9]/g, '') + '-' + randomUUID(), release = 'releases/' + releaseId, target = resolve(root, release);
  await ensureNoLinks(root, target, { allowMissing: true }); await mkdir(target, { recursive: true });
  if ((await readdir(target)).length) throw Error('API_RELEASE_ALREADY_EXISTS');
  const files = Object.fromEntries([...bytesByName].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, bytes]) => [name, hash(bytes)]));
  const runtimeFiles = [...new Set([...hostNames, 'dist-classroom-nitro/build-manifest.json',
    ...nitroNames.map(name => `dist-classroom-nitro/${nitro.manifest.release}/${name}`), ...publicNames.map(name => 'public/' + name)])].sort();
  const manifest = { schema: 'kdl.collection-api.release.v1', node: '>=24', release, entry: release + '/' + runtimeEntry,
    files, sha256: hash(JSON.stringify(files)), runtimeFiles, sourceOnlyFiles: Object.keys(files).filter(name => !runtimeFiles.includes(name)).sort(),
    coreSourceInputsHash: core.sourceInputsHash, publicDirectory: 'public', frontendManifestSha256, frontendStageId: frontend.id,
    nitroManifestSha256: hash(nitroManifestBytes), configuration: 'External private TLS, member, original authorization/state/budget and decoder paths only. No secrets or live state are packaged.' };
  for (const [name, bytes] of bytesByName) {
    const path = resolve(target, name); await ensureNoLinks(target, path, { allowMissing: true }); await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { flag: 'wx' });
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(resolve(target, 'release-manifest.json'), manifestBytes, { flag: 'wx' });
  await verifyRuntimeRelease({ releaseHome: root, releaseId, manifestSha256: hash(manifestBytes), role: 'api' });
  await writeFile(resolve(root, 'build-manifest.json'), manifestBytes);
  return manifest;
}

/** Inspect a sealed API release without importing a host or development tool. */
export async function verifyApiRelease({ outputDirectory = resolve(appRoot, 'dist-collection-api') } = {}) {
  const root = resolve(outputDirectory); await requireReleasePath(root, 'directory');
  const bytes = await readFile(resolve(root, 'build-manifest.json')), manifest = JSON.parse(bytes);
  if (typeof manifest.release !== 'string' || !manifest.release.startsWith('releases/')) throw Error('API_RELEASE_MANIFEST_INVALID');
  const verified = await verifyRuntimeRelease({ releaseHome: root, releaseId: manifest.release.slice('releases/'.length), manifestSha256: hash(bytes), role: 'api' });
  return verified.manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv.find(value => value.startsWith('--frontend='))?.slice('--frontend='.length);
  const pin = process.argv.find(value => value.startsWith('--frontend-sha256='))?.slice('--frontend-sha256='.length);
  if (!directory || !pin || process.argv.length !== 4) throw Error('API_RELEASE_ARGUMENT_INVALID');
  const manifest = await buildApiRelease({ frontendDirectory: directory, frontendManifestSha256: pin });
  console.log(JSON.stringify({ status: 'COLLECTION_API_BUILT', files: Object.keys(manifest.files).length, entry: manifest.entry, sha256: manifest.sha256 }));
}
