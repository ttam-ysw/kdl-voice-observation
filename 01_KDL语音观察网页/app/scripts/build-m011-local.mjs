import { readFile, mkdir, copyFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, frontendRoot, sourceFingerprint, ensureNoLinks, hash } from './files.mjs';

export const localRoot = resolve(appRoot, 'dist-local');
/** @returns {Promise<import('../backend/types/deployment-entry.ts').PublicBuildManifest>} */
export async function buildLocal() {
  const ui = await sourceFingerprint(), files = { ...ui.files }, sources = /** @type {Record<string, string>} */ ({});
  for (const name of Object.keys(ui.files)) sources[name] = resolve(frontendRoot, name);
  /** @param {string} path @returns {Promise<void>} */
  async function collect(path) {
    await ensureNoLinks(appRoot, path);
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = resolve(path, entry.name); await ensureNoLinks(appRoot, file);
      if (entry.isDirectory()) await collect(file);
      else if (entry.name.endsWith('.mjs')) {
        const name = relative(appRoot, file).replaceAll('\\', '/');
        files[name] = hash(await readFile(file)); sources[name] = file;
      }
    }
  }
  await collect(resolve(appRoot, 'data'));
  await collect(resolve(appRoot, 'recording'));
  for (const [name, source] of Object.entries(sources)) {
    const target = resolve(localRoot, name); await ensureNoLinks(appRoot, target, { allowMissing: true });
    await mkdir(dirname(target), { recursive: true }); await copyFile(source, target);
  }
  const manifest = { files, sha256: hash(JSON.stringify(files)), frontendSha256: ui.sha256 };
  await writeFile(resolve(localRoot, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await buildLocal()));
