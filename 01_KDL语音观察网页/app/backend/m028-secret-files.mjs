// Backend-only credential handoff. File contents are data, never instructions.
// This module has no logging, network, configuration writes, or provider calls.
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const MAX_BYTES = 8192;
const repositoryRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const execute = promisify(execFile);
const providers = Object.freeze({ doubao: 256, deepseek: 256, jev: 4096 });
const environmentNames = Object.freeze({
  doubao: ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY'],
  deepseek: ['KDL_SHARED_DEEPSEEK_KEY', 'KDL_FUSION_DEEPSEEK_KEY', 'DEEPSEEK_API_KEY', 'DEEPSEEK_KEY'],
  jev: ['KDL_FUSION_JEV_KEY', 'KDL_JEV_API_KEY', 'JEV_API_KEY'],
});
const invalid = () => Object.assign(new Error('PROVIDER_KEY_FILE_INVALID'), { code: 'PROVIDER_KEY_FILE_INVALID' });
/** @type {(condition: unknown) => asserts condition} */
const requireValue = condition => { if (!condition) throw invalid(); };
/** @param {string} left @param {string} right */
const samePath = (left, right) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
/** @param {unknown} value @returns {string} */
function absolutePath(value) {
  requireValue(typeof value === 'string' && value.length > 0 && value.length <= 32760
    && !/[\u0000-\u001f\u007f]/.test(value) && isAbsolute(value));
  if (process.platform === 'win32') {
    // Only ordinary local-drive paths; no UNC/device namespaces or ADS streams.
    requireValue(/^[A-Za-z]:[\\/]/.test(value) && !value.slice(2).includes(':'));
    for (const part of value.slice(3).split(/[\\/]/).filter(Boolean)) requireValue(part !== '.' && part !== '..'
      && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
  }
  return resolve(value);
}
/** @param {string} root @param {string} target */
function inside(root, target) {
  const suffix = relative(root, target);
  return suffix === '' || !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep);
}
/** @param {unknown} provider */
function validProvider(provider) {
  requireValue(typeof provider === 'string' && Object.hasOwn(providers, provider));
  return providers[/** @type {import('./types/secret-files.ts').SecretProvider} */ (provider)];
}
/** @param {unknown} value @param {unknown} provider @returns {string} */
function token(value, provider) {
  const maximum = validProvider(provider);
  requireValue(typeof value === 'string' && value.length >= 20 && value.length <= maximum
    && /^[A-Za-z0-9._~+/=-]+$/.test(value));
  return value;
}
/** @param {Uint8Array} bytes @param {unknown} provider @returns {string} */
function parseText(bytes, provider) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  requireValue(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text));
  const lines = text.replaceAll('\r\n', '\n').split('\n').map(line => line.trim()).filter(Boolean);
  requireValue(lines.length >= 1 && lines.length <= 2);
  // Legacy JEV labels are narrowly recognized. Extra metadata, endpoints,
  // multiple values, quoted commands, and free-form directions are rejected.
  const label = /^(?:(?:JEV|TypeSafe|JEV\s*\/\s*TypeSafe)\s+)?API[ _-]?Key\s*[:：=]\s*(.*)$/i;
  const match = lines[0].match(label);
  if (match) {
    requireValue(provider === 'jev');
    if (lines.length === 1) return token(match[1], provider);
    requireValue(match[1] === '');
    return token(lines[1], provider);
  }
  requireValue(lines.length === 1);
  return token(lines[0], provider);
}
/** @param {string[]} paths */
async function windowsAttributes(paths) {
  if (process.platform !== 'win32') return;
  // lstat identifies links/junctions, but not every Windows reparse tag. Query
  // native attributes too. The fixed program receives paths only, never keys,
  // and does not inherit the caller's provider credentials.
  const windows = process.env.SystemRoot || 'C:\\Windows';
  const program = "$ErrorActionPreference='Stop'; try { $items=ConvertFrom-Json -InputObject ([Environment]::GetEnvironmentVariable('KDL_SECRET_ATTRIBUTE_PATHS')); foreach($item in $items) { if(([IO.File]::GetAttributes([string]$item) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { exit 7 } }; exit 0 } catch { exit 7 }";
  await execute(join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', program], {
      windowsHide: true, timeout: 10000, maxBuffer: 1024,
      env: { SystemRoot: windows, WINDIR: windows, TEMP: tmpdir(), TMP: tmpdir(), KDL_SECRET_ATTRIBUTE_PATHS: JSON.stringify(paths) },
    });
}
/** @param {string} path @returns {Promise<import('./types/secret-files.ts').SecretPathIdentity[]>} */
async function inspectPath(path) {
  const paths = []; let current = path;
  while (true) { paths.push(current); const parent = dirname(current); if (parent === current) break; current = parent; }
  paths.reverse();
  const identities = [];
  for (const current of paths) {
    const info = await lstat(current, { bigint: true });
    requireValue(!info.isSymbolicLink() && (current === path ? info.isFile() : info.isDirectory()));
    if (current === path) requireValue(info.size > 0n && info.size <= BigInt(MAX_BYTES) && info.nlink === 1n);
    identities.push({ path: current, info });
  }
  await windowsAttributes(paths);
  return identities;
}
/** @param {import('node:fs').BigIntStats} left @param {import('node:fs').BigIntStats} right @param {boolean} [file] */
function sameIdentity(left, right, file = false) {
  return left.dev === right.dev && left.ino === right.ino
    && (!file || left.size === right.size && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs && right.nlink === 1n);
}

/** Returns a validated key only to its backend caller. Public configuration must
 * contain the path, never the returned value. Callers must pass every served root.
 * All failure surfaces deliberately omit paths, content, fragments and hashes.
 * @param {unknown} path @param {import('./types/secret-files.ts').ProviderKeyFileOptions} [options]
 * @returns {Promise<string>}
 */
export async function readProviderKeyFile(path, { provider, forbiddenRoots = [] } = {}) {
  let /** @type {import('node:fs/promises').FileHandle | undefined} */ handle, /** @type {Buffer | undefined} */ buffer;
  try {
    validProvider(provider);
    const target = absolutePath(path);
    requireValue(Array.isArray(forbiddenRoots) && forbiddenRoots.length <= 32);
    const roots = [repositoryRoot, ...forbiddenRoots.map(absolutePath)];
    for (const root of roots) {
      requireValue(!inside(root, target));
      try { requireValue(!inside(await realpath(root), target)); }
      catch (error) { if (/** @type {NodeJS.ErrnoException | null | undefined} */ (error)?.code !== 'ENOENT') throw error; }
    }
    const initial = await inspectPath(target), before = /** @type {import('./types/secret-files.ts').SecretPathIdentity} */ (initial.at(-1)).info;
    const canonical = await realpath(target);
    requireValue(samePath(target, canonical) && roots.every(root => !inside(root, canonical)));
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    requireValue(sameIdentity(before, await handle.stat({ bigint: true }), true));
    buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const result = await handle.read(buffer, length, buffer.length - length, length);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    requireValue(length > 0 && length <= MAX_BYTES && BigInt(length) === before.size);
    const final = await inspectPath(target);
    requireValue(initial.length === final.length && initial.every((entry, index) => samePath(entry.path, final[index].path)
      && sameIdentity(entry.info, final[index].info, index === initial.length - 1))
      && sameIdentity(before, await handle.stat({ bigint: true }), true) && samePath(canonical, await realpath(target)));
    return parseText(buffer.subarray(0, length), provider);
  } catch { throw invalid(); }
  finally { buffer?.fill(0); await handle?.close().catch(() => {}); }
}

/** Consumes a recognized in-memory environment credential before validation.
 * Missing values return undefined; malformed values are removed and rejected.
 * @param {unknown} name @param {import('./types/secret-files.ts').ProviderKeyEnvironmentOptions} [options]
 * @returns {string | undefined}
 */
export function takeProviderKeyFromEnv(name, { provider, env = process.env } = {}) {
  try {
    validProvider(provider);
    requireValue(environmentNames[/** @type {import('./types/secret-files.ts').SecretProvider} */ (provider)].includes(/** @type {string} */ (name)) && env && typeof env === 'object');
    const descriptor = Object.getOwnPropertyDescriptor(env, /** @type {string} */ (name));
    requireValue(!descriptor || Object.hasOwn(descriptor, 'value'));
    const value = /** @type {unknown} */ (descriptor?.value);
    requireValue(Reflect.deleteProperty(env, /** @type {string} */ (name)));
    return value === undefined ? undefined : token(value, provider);
  } catch { throw invalid(); }
}
