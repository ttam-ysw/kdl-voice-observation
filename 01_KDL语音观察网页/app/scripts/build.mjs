import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, frontendRoot, distRoot, sourceFingerprint, ensureNoLinks } from './files.mjs';

// Dependency-free static ESM build. Only frontend allowlisted files are copied.
// Existing output is not recursively deleted; serve.mjs only serves the new manifest.
export async function build() {
  const manifest = await sourceFingerprint();
  if (!manifest.files['index.html']) throw new Error('缺少前端入口index.html');
  for (const name of Object.keys(manifest.files)) {
    const target = resolve(distRoot, name);
    await ensureNoLinks(appRoot, target, { allowMissing: true });
    await mkdir(dirname(target), { recursive: true });
    await ensureNoLinks(appRoot, target, { allowMissing: true });
    await ensureNoLinks(appRoot, resolve(frontendRoot, name));
    await copyFile(resolve(frontendRoot, name), target);
  }
  await ensureNoLinks(appRoot, resolve(distRoot, 'build-manifest.json'), { allowMissing: true });
  await writeFile(resolve(distRoot, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await build();
  console.log(JSON.stringify({ built: true, files: Object.keys(manifest.files).length, sourceRevision: manifest.sha256 }));
}
