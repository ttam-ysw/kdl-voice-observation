import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, frontendRoot, hash, ensureNoLinks, validateManifest } from './files.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';

export const outputRoot = resolve(appRoot, 'dist-m015-local');
export async function buildM015Local() {
  const files = {}, assets = new Map(), visited = new Set();
  async function visit(file) {
    if (visited.has(file)) return; visited.add(file); await ensureNoLinks(appRoot, file);
    const name = relative(file.startsWith(frontendRoot) ? frontendRoot : appRoot, file).replaceAll('\\', '/');
    if (/mock|m015-main|m014-main|m012-main|diagnostic/i.test(name)) throw new Error('NON_PRODUCT_DEPENDENCY_IN_REAL_ENTRY');
    const bytes = await readFile(file); assets.set(name, bytes);
    if (['.js','.mjs','.html','.css'].includes(extname(file))) for (const match of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*|new URL\(\s*|(?:href|src)=|@import\s*)['"](\.{1,2}\/[^'"?#]+)['"]/g)) await visit(resolve(dirname(file), match[1]));
  }
  await visit(resolve(frontendRoot, 'm015-local.html'));
  assets.set('index.html', assets.get('m015-local.html'));
  // The inherited local gateway maps / to this legacy entry name. Keep the
  // accepted M014 server unchanged while giving M015 its own build directory.
  assets.set('local-transcription.html', assets.get('m015-local.html'));
  for (const name of [...assets.keys()].sort()) {
    const path = resolve(outputRoot, name); await ensureNoLinks(appRoot, path, { allowMissing: true }); await mkdir(dirname(path), { recursive: true });
    await writeFile(path, assets.get(name)); files[name] = hash(assets.get(name));
  }
  const manifest = { files, sha256: hash(JSON.stringify(files)) }; validateManifest(manifest);
  await writeFile(resolve(outputRoot, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n'); return manifest;
}
export async function m015LocalAssets() {
  const manifest = validateManifest(JSON.parse(await readFile(resolve(outputRoot, 'build-manifest.json'), 'utf8'))), assets = new Map();
  const types = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.png':'image/png', '.svg':'image/svg+xml' };
  for (const [name, sha] of Object.entries(manifest.files)) {
    const file = resolve(outputRoot, name); await ensureNoLinks(appRoot, file); const bytes = await readFile(file);
    if (hash(bytes) !== sha) throw new Error('BUILD_CHANGED'); assets.set('/' + name, { bytes, type: types[extname(name)] + '; charset=utf-8' });
  }
  return { manifest, assets };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--build')) console.log(JSON.stringify(await buildM015Local()));
  else {
    const port = Number(process.argv.find(value => value.startsWith('--port='))?.slice(7) ?? 4196);
    const authorization = process.argv.find(value => value.startsWith('--authorization='))?.slice(16);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('INVALID_PORT');
    const configuration = asrConfiguration(authorization ? process.env : {});
    delete process.env.KDL_ASR_API_KEY; delete process.env.KDL_ASR_CLIENT_TOKEN;
    const bundled = await m015LocalAssets();
    const runtime = createM014Server({ port, ...bundled, authorization: openM014Authorization(authorization), configuration });
    runtime.server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/`, mode: 'M015-local-revision', pid: process.pid, paidChannel: Boolean(authorization), sourceSha256: bundled.manifest.sha256 })));
  }
}
