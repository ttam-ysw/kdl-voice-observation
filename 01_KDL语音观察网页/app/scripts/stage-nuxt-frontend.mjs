import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { resolve, dirname, parse, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, ensureNoLinks, validateManifest } from './files.mjs';
import { frontendHash, validFrontendStageName, validateFrontendCompatibility, frontendStageId,
  loadFrontendStage, loadLegacyFrontendStage } from '../backend/core/frontend-stage.mjs';
import { validateNuxtFrontendRelease } from '../backend/core/frontend-release.mjs';

export const frontendStageOutput = resolve(appRoot, 'dist-frontend-stage');
export const legacyFrontendOutput = resolve(appRoot, 'dist-legacy-frontend');
const sourceDefault = resolve(appRoot, 'dist-current-observation-nuxt');
const legacyDefault = resolve(appRoot, 'dist-current-observation');
/** @param {Iterable<[string, string]>} entries */
const sorted = entries => Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b, 'en')));
/** @param {string} directory */
async function bundle(directory) {
  directory = resolve(directory); await ensureNoLinks(parse(directory).root, resolve(directory, 'build-manifest.json'));
  const manifest = validateManifest(JSON.parse(await readFile(resolve(directory, 'build-manifest.json'), 'utf8')));
  /** @type {Map<string, Buffer>} */
  const assets = new Map();
  for (const name of Object.keys(manifest.files)) if (!validFrontendStageName(name)) throw Error('FRONTEND_STAGE_PRIVATE_ASSET');
  for (const [name, hash] of Object.entries(manifest.files)) { const path = resolve(directory, name); await ensureNoLinks(parse(directory).root, path);
    const info = await lstat(path); if (!info.isFile() || info.size > 16 * 1024 * 1024) throw Error('FRONTEND_STAGE_TOO_LARGE');
    const bytes = await readFile(path); if (frontendHash(bytes) !== hash) throw Error('FRONTEND_STAGE_ASSET_CHANGED'); assets.set(name, bytes); }
  return { manifest, assets };
}
/** @param {{outputDirectory:string, descriptor:import('../backend/types/nuxt-frontend.ts').FrontendStageManifest|import('../backend/core/frontend-stage.mjs').LegacyFrontendStageManifest,assets:ReadonlyMap<string,Buffer>,buildBytes:Buffer,metadataName:string,load:(options:{directory:string,expectedId:string,expectedManifestSha256:string})=>Promise<unknown>}} options
 * @returns {Promise<import('../backend/types/nuxt-frontend.ts').FrontendStageReference>} */
async function emit({ outputDirectory, descriptor, assets, buildBytes, metadataName, load }) {
  if (!isAbsolute(outputDirectory)) throw Error('FRONTEND_STAGE_DIRECTORY_INVALID');
  const directory = resolve(outputDirectory, 'releases', descriptor.id, 'public'), metadata = Buffer.from(JSON.stringify(descriptor, null, 2) + '\n');
  const manifestSha256 = frontendHash(metadata), reference = { releaseHome: resolve(outputDirectory), releaseId: descriptor.id, manifestSha256, directory };
  await ensureNoLinks(parse(directory).root, directory, { allowMissing: true });
  let exists = false; try { await lstat(directory); exists = true; } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
  if (exists) { await load({ directory, expectedId: descriptor.id, expectedManifestSha256: manifestSha256 }); return reference; }
  await mkdir(dirname(directory), { recursive: true }); await mkdir(directory);
  for (const [name, bytes] of assets) { const target = resolve(directory, name); await ensureNoLinks(directory, target, { allowMissing: true }); await mkdir(dirname(target), { recursive: true }); await writeFile(target, bytes, { flag: 'wx' }); }
  await writeFile(resolve(directory, 'build-manifest.json'), buildBytes, { flag: 'wx' });
  await writeFile(resolve(directory, metadataName), metadata, { flag: 'wx' });
  await load({ directory, expectedId: descriptor.id, expectedManifestSha256: manifestSha256 }); return reference;
}
/** Freeze an existing verified Nuxt bundle. This never recompiles or activates. */
/** @param {{bundleDirectory?:string,outputDirectory?:string,legacyDirectory?:string,compatibility?:import('../backend/types/nuxt-frontend.ts').FrontendCompatibility}} [options] */
export async function buildFrontendStage({ bundleDirectory = sourceDefault, outputDirectory = frontendStageOutput, legacyDirectory = bundleDirectory, compatibility } = {}) {
  const current = await bundle(bundleDirectory), legacy = legacyDirectory === bundleDirectory ? current : await bundle(legacyDirectory);
  if (current.manifest.entry !== 'nuxt-static-v1') throw Error('FRONTEND_STAGE_NUXT_REQUIRED');
  const release = validateNuxtFrontendRelease(current.manifest.frontendRelease);
  compatibility = validateFrontendCompatibility(compatibility ?? { schema: 'kdl.frontend.compatibility.v1', cohort: 'nuxt-3c-v1',
    collectionContractSha256: /** @type {Record<string,unknown>|undefined} */ (current.manifest.sourceInputs)?.['contracts/collection-contracts.ts'], storageVersion: 1, mediaOwnerVersion: '3c-v1' });
  const assets = new Map([...legacy.assets].filter(([name]) => !name.startsWith('app/')));
  for (const [name, bytes] of current.assets) if (name.startsWith('app/')) assets.set(name, bytes);
  const script = current.assets.get(release.pairingScript.slice(1)); if (!script) throw Error('FRONTEND_STAGE_PAIRING_INVALID');
  const pairingScript = '/app/_pairing/' + frontendHash(script) + '.js'; assets.set(pairingScript.slice(1), script);
  if (!assets.has('m025-connect.js')) assets.set('m025-connect.js', script);
  for (const path of [release.rootShell, release.pairingShell]) {
    const original = current.assets.get(path.slice(1)); if (!original) throw Error('FRONTEND_STAGE_PAIRING_INVALID');
    const html = original.toString('utf8'); if (html.split('src="/m025-connect.js"').length !== 2) throw Error('FRONTEND_STAGE_PAIRING_INVALID');
    assets.set(path.slice(1), Buffer.from(html.replace('src="/m025-connect.js"', `src="${pairingScript}"`)));
  }
  const files = sorted([...assets].map(([name, bytes]) => [name, frontendHash(bytes)]));
  const changing = new Set(['index.html', 'fusion-live.html', 'm027-connect.html', 'pairing-root.html', 'm025-connect.js']);
  const legacyFiles = sorted(Object.entries(files).filter(([name]) => !name.startsWith('app/') && !changing.has(name)));
  const buildSha256 = frontendHash(JSON.stringify(files));
  const build = { ...current.manifest, files, sha256: buildSha256, frontendRelease: release }, buildBytes = Buffer.from(JSON.stringify(build, null, 2) + '\n');
  const descriptor = { schema: /** @type {const} */ ('kdl.frontend.stage.v1'), files, buildSha256, buildManifestSha256: frontendHash(buildBytes), release, compatibility, legacyFiles, pairingScript };
  return emit({ outputDirectory: resolve(outputDirectory), descriptor: { ...descriptor, id: frontendStageId(descriptor) }, assets, buildBytes, metadataName: 'frontend-stage.json', load: loadFrontendStage });
}
/** An independent rollback resource closure, never an instruction to resume old writers. */
/** @param {{bundleDirectory?:string,outputDirectory?:string}} [options] */
export async function buildLegacyFrontendRelease({ bundleDirectory = legacyDefault, outputDirectory = legacyFrontendOutput } = {}) {
  const original = await bundle(bundleDirectory);
  if (!original.assets.has('fusion-live.html') || !original.assets.has('local-transcription.html') || [...original.assets.keys()].some(name => name.startsWith('app/'))) throw Error('LEGACY_FRONTEND_BUNDLE_REQUIRED');
  const files = sorted(Object.entries(original.manifest.files)), buildSha256 = frontendHash(JSON.stringify(files));
  const build = { ...original.manifest, files, sha256: buildSha256 }, buildBytes = Buffer.from(JSON.stringify(build, null, 2) + '\n');
  const descriptor = { schema: /** @type {const} */ ('kdl.frontend.legacy-stage.v1'), files, buildSha256, buildManifestSha256: frontendHash(buildBytes) };
  return emit({ outputDirectory: resolve(outputDirectory), descriptor: { ...descriptor, id: frontendHash(JSON.stringify(descriptor)) }, assets: original.assets, buildBytes, metadataName: 'legacy-stage.json', load: loadLegacyFrontendStage });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).length) throw Error('FRONTEND_STAGE_ARGUMENT_INVALID');
  console.log(JSON.stringify({ mode: 'FRONTEND_STAGED_NOT_ACTIVATED', frontend: await buildFrontendStage(), legacy: await buildLegacyFrontendRelease() }));
}
