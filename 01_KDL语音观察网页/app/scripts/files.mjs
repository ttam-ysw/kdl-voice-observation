import { readdir, lstat, readFile } from 'node:fs/promises';
import { resolve, relative, sep, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const appRoot = fileURLToPath(new URL('../', import.meta.url));
export const frontendRoot = resolve(appRoot, 'frontend');
export const distRoot = resolve(appRoot, 'dist');
export const permittedExtensions = new Set(['.html', '.css', '.js', '.mjs', '.png', '.svg']);
/** @param {import('node:crypto').BinaryLike} bytes */
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');

/** @param {unknown} name */
export function validFrontendName(name) {
  return typeof name === 'string' && !isAbsolute(name) && !name.includes('\\') && !name.includes(':') && !name.includes('%') && name.split('/').every(part => part && !part.startsWith('.')) && permittedExtensions.has(extname(name));
}

/** @param {unknown} value @returns {import('../backend/types/deployment-entry.ts').PublicBuildManifest} */
export function validateManifest(value) {
  const candidate = /** @type {{files?: unknown, sha256?: unknown}} */ (value);
  if (!value || !candidate.files || Array.isArray(candidate.files) || typeof candidate.files !== 'object') throw new Error('无效构建清单');
  for (const [name, fingerprint] of Object.entries(candidate.files)) {
    if (!validFrontendName(name) || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('构建清单含不允许的资源');
  }
  if (!/** @type {Record<string, unknown>} */ (candidate.files)['index.html'] || hash(JSON.stringify(candidate.files)) !== candidate.sha256) throw new Error('构建清单校验失败');
  return /** @type {import('../backend/types/deployment-entry.ts').PublicBuildManifest} */ (value);
}

// Check root, every ancestor below it, and final file; reject Windows junctions too.
/** @param {string} root @param {string} target @param {{allowMissing?: boolean}} [options] */
export async function ensureNoLinks(root, target, { allowMissing = false } = {}) {
  const suffix = relative(root, target);
  if (isAbsolute(suffix) || suffix === '..' || suffix.startsWith('..' + sep)) throw new Error('资源超出允许目录');
  let current = resolve(root);
  const paths = [current];
  for (const segment of suffix.split(sep).filter(Boolean)) { current = join(current, segment); paths.push(current); }
  for (const path of paths) {
    try { if ((await lstat(path)).isSymbolicLink()) throw new Error('不允许文件或目录链接'); }
    catch (error) { if (allowMissing && /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return; throw error; }
  }
}

/** @param {string} [root] @param {string} [directory] @returns {Promise<string[]>} */
export async function frontendFiles(root = frontendRoot, directory = root) {
  await ensureNoLinks(appRoot, directory);
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) throw new Error('前端目录中不得包含隐藏配置文件');
    const path = resolve(directory, entry.name);
    if ((await lstat(path)).isSymbolicLink()) throw new Error('前端不允许目录或文件链接');
    if (entry.isDirectory()) files.push(...await frontendFiles(root, path));
    else {
      const name = relative(root, path).split(sep).join('/');
      if (!validFrontendName(name)) throw new Error(`前端构建不允许此资源：${entry.name}`);
      files.push(name);
    }
  }
  return files.sort();
}

export async function sourceFingerprint() {
  const files = await frontendFiles();
  /** @type {Record<string, string>} */
  const manifest = {};
  for (const name of files) manifest[name] = hash(await readFile(resolve(frontendRoot, name)));
  return { files: manifest, sha256: hash(JSON.stringify(manifest)) };
}
