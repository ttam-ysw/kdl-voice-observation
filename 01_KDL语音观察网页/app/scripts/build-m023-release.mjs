import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, hash, ensureNoLinks } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';

// Only the entry's source dependencies and approved public assets enter a release.
// Never copy a workspace tree, runtime state, evidence, environment or secrets.
export async function buildDeploymentRelease(output, { production = false, frontendDirectory } = {}) {
  const root = resolve(output), files = {}, visited = new Set();
  if (!root.startsWith(resolve(appRoot, production ? 'release-m024' : 'release-m023') + '/'.replace('/', process.platform === 'win32' ? '\\' : '/')))
    throw Error('M023_RELEASE_ROOT_INVALID');
  await ensureNoLinks(appRoot, root, { allowMissing: true });
  await mkdir(root, { recursive: false });
  async function put(name, bytes) {
    const path = resolve(root, name); await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { flag: 'wx' }); files[name] = hash(bytes);
  }
  async function visit(path) {
    await ensureNoLinks(appRoot, path);
    if (visited.has(path)) return; visited.add(path);
    const name = relative(appRoot, path).replaceAll('\\', '/');
    if (!/^(backend|config|adapters|scripts)\/[A-Za-z0-9_./-]+\.mjs$/.test(name)) throw Error('M023_RELEASE_SOURCE_INVALID');
    const bytes = await readFile(path); await put(name, bytes);
    for (const match of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*)['"](\.{1,2}\/[^'"]+\.mjs)['"]/g))
      await visit(resolve(dirname(path), match[1]));
  }
  await visit(resolve(appRoot, production ? 'scripts/start-m024-production.mjs' : 'scripts/start-m023-deployment.mjs'));
  await put('config/asr-hotwords.kdl.json', await readFile(resolve(appRoot, 'config/asr-hotwords.kdl.json')));
  await put('package.json', Buffer.from('{"name":"kdl-private-rehearsal","private":true,"type":"module","engines":{"node":">=22"}}\n'));
  const bundled = await m021LocalAssets(frontendDirectory);
  for (const [name, asset] of bundled.assets) await put('public' + name, asset.bytes);
  await put('public/build-manifest.json', Buffer.from(JSON.stringify(bundled.manifest, null, 2) + '\n'));
  const manifest = { schemaVersion: 1, mode: production ? 'controlled-production' : 'private-predeployment', createdAt: new Date().toISOString(),
    frontendSha256: bundled.manifest.sha256, files, sha256: hash(JSON.stringify(files)) };
  await writeFile(resolve(root, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).length) throw Error('M023_RELEASE_ARGUMENT_INVALID');
  const parent = resolve(appRoot, 'release-m023'); await mkdir(parent, { recursive: true });
  const root = resolve(parent, new Date().toISOString().replaceAll(/[:.]/g, '-'));
  const manifest = await buildDeploymentRelease(root);
  console.log(JSON.stringify({ directory: root, sha256: manifest.sha256, frontendSha256: manifest.frontendSha256, files: Object.keys(manifest.files).length }));
}
