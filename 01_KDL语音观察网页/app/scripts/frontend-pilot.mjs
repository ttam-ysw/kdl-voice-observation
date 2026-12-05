import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, ensureNoLinks, hash, validFrontendName, validateManifest } from './files.mjs';
import { buildCurrentObservation } from './current-observation.mjs';
import { localAssets } from './m014-local.mjs';

export const pilotOutput = resolve(appRoot, 'dist-current-observation-frontend-pilot');
// The existing server deliberately permits only known entry paths. An isolated
// artifact set uses that path; the ordinary legacy build/production are untouched.
export async function buildFrontendPilot({ outputDirectory = pilotOutput } = {}) {
  // Direct browser helpers must exercise current Vue sources, not a prior Vite artifact.
  execFileSync(process.execPath, [resolve(appRoot, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.pilot.config.mjs'], { cwd: appRoot, encoding: 'utf8', stdio: 'pipe' });
  const manifest = await buildCurrentObservation({ outputDirectory });
  const files = { ...manifest.files }, generated = resolve(appRoot, 'dist-frontend-pilot');
  async function put(name, bytes) {
    if (!validFrontendName(name)) throw Error('PILOT_INVALID_ASSET');
    const destination = resolve(outputDirectory, name); await ensureNoLinks(appRoot, destination, { allowMissing: true });
    await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, bytes); files[name] = hash(bytes);
  }
  await put('legacy.html', await readFile(resolve(outputDirectory, 'fusion-live.html')));
  const viteManifestPath = resolve(generated, 'pilot-vite-manifest.json'); await ensureNoLinks(appRoot, viteManifestPath);
  const viteManifest = JSON.parse(await readFile(viteManifestPath, 'utf8')), activeAssets = new Set(['index.html']);
  for (const entry of Object.values(viteManifest)) for (const name of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) activeAssets.add(name);
  for (const name of [...activeAssets].sort()) { if (!validFrontendName(name)) throw Error('PILOT_INVALID_ASSET'); const path = resolve(generated, name); await ensureNoLinks(appRoot, path); await put(name, await readFile(path)); }
  await put('fusion-live.html', await readFile(resolve(generated, 'index.html')));
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b, 'en')));
  const result = { files: sorted, sha256: hash(JSON.stringify(sorted)), entry: 'frontend-pilot', legacyEntry: 'legacy.html' };
  validateManifest(result); await writeFile(resolve(outputDirectory, 'build-manifest.json'), JSON.stringify(result, null, 2) + '\n'); return result;
}
export const pilotAssets = async options => localAssets({ outputDirectory: options?.outputDirectory ?? pilotOutput });
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await buildFrontendPilot(), null, 2));
