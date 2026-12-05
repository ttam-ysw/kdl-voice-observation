import { readFile, readdir, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, parse, resolve, relative, sep, posix, extname } from 'node:path';
import { validateNuxtFrontendRelease, createNuxtFrontendPublication } from './frontend-release.mjs';
import type { FrontendAsset, FrontendCompatibility, FrontendStageManifest, ValidatedFrontendStage } from '../types/nuxt-frontend.ts';

export const frontendStageSchema = 'kdl.frontend.stage.v1';
export const frontendHash = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const hashPattern = /^[a-f0-9]{64}$/;
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const validated = new WeakMap<ValidatedFrontendStage, ValidatedFrontendStage>();
function fail(code: string): never { throw Error(code); }
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail('FRONTEND_STAGE_INVALID');
export function validFrontendStageName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 240 && !isAbsolute(name) && !/[\\:%?#\s\0]/.test(name)
    && name.split('/').every(part => part && !part.startsWith('.')) && Object.hasOwn(mime, extname(name))
    && !/^(?:backend|config|scripts|evidence|tests|revisions|node_modules|server|\.output)\//i.test(name);
}
export function validateFrontendCompatibility(value: unknown): FrontendCompatibility {
  const input = record(value);
  if (Object.keys(input).sort().join(',') !== 'cohort,collectionContractSha256,mediaOwnerVersion,schema,storageVersion'
    || input.schema !== 'kdl.frontend.compatibility.v1' || input.cohort !== 'nuxt-3c-v1' || input.storageVersion !== 1
    || input.mediaOwnerVersion !== '3c-v1' || typeof input.collectionContractSha256 !== 'string' || !hashPattern.test(input.collectionContractSha256)) fail('FRONTEND_COMPATIBILITY_INVALID');
  return input as unknown as FrontendCompatibility;
}
function fingerprints(value: unknown): Record<string, string> {
  const input = record(value), entries = Object.entries(input);
  if (!entries.length || entries.length > 2000) fail('FRONTEND_STAGE_FILES_INVALID');
  const lower = new Set<string>();
  for (const [name, hash] of entries) {
    if (!validFrontendStageName(name) || typeof hash !== 'string' || !hashPattern.test(hash) || lower.has(name.toLowerCase())) fail('FRONTEND_STAGE_FILES_INVALID');
    lower.add(name.toLowerCase());
  }
  return input as Record<string, string>;
}
export function frontendStageId(value: Omit<FrontendStageManifest, 'id'>): string { return frontendHash(JSON.stringify(value)); }
export function validateFrontendStageManifest(value: unknown): FrontendStageManifest {
  const input = record(value);
  if (Object.keys(input).sort().join(',') !== 'buildManifestSha256,buildSha256,compatibility,files,id,legacyFiles,pairingScript,release,schema'
    || input.schema !== frontendStageSchema || typeof input.id !== 'string' || !hashPattern.test(input.id)
    || typeof input.buildSha256 !== 'string' || !hashPattern.test(input.buildSha256)
    || typeof input.buildManifestSha256 !== 'string' || !hashPattern.test(input.buildManifestSha256)
    || typeof input.pairingScript !== 'string' || !/^\/app\/_pairing\/[a-f0-9]{64}\.js$/.test(input.pairingScript)) fail('FRONTEND_STAGE_INVALID');
  const files = fingerprints(input.files), legacyFiles = fingerprints(input.legacyFiles), release = validateNuxtFrontendRelease(input.release), compatibility = validateFrontendCompatibility(input.compatibility);
  if (frontendHash(JSON.stringify(files)) !== input.buildSha256 || !files[input.pairingScript.slice(1)]
    || Object.entries(legacyFiles).some(([name, hash]) => files[name] !== hash || name.startsWith('app/'))
    || !files['local-transcription.html'] || !files['index.html']) fail('FRONTEND_STAGE_INVALID');
  const descriptor = { schema: frontendStageSchema, files, buildSha256: input.buildSha256, buildManifestSha256: input.buildManifestSha256,
    release, compatibility, legacyFiles, pairingScript: input.pairingScript } as const;
  if (frontendStageId(descriptor) !== input.id) fail('FRONTEND_STAGE_ID_INVALID');
  return { ...descriptor, id: input.id };
}
async function noLinks(target: string): Promise<void> {
  const root = parse(target).root; let current = root;
  for (const part of ['', ...relative(root, target).split(sep)]) {
    if (part) current = resolve(current, part);
    const info = await lstat(current); if (info.isSymbolicLink()) fail('FRONTEND_STAGE_LINK_INVALID');
  }
}
function jsTokens(source: string): { text: string; string?: boolean }[] {
  const tokens: { text: string; string?: boolean }[] = []; let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    if (/\s/.test(char)) { index++; continue; }
    if (char === '/' && source[index + 1] === '/') { index = source.indexOf('\n', index + 2); if (index < 0) break; continue; }
    if (char === '/' && source[index + 1] === '*') { index = source.indexOf('*/', index + 2); if (index < 0) break; index += 2; continue; }
    if (char === '"' || char === "'" || char === '`') {
      const quote = char; let value = ''; index++;
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\' && index + 1 < source.length) { index++; value += source[index]; index++; } else value += source[index++];
      }
      index++; tokens.push({ text: value, ...(quote !== '`' ? { string: true } : {}) }); continue;
    }
    if (/[A-Za-z_$]/.test(char)) { const start = index++; while (index < source.length && /[A-Za-z0-9_$]/.test(source[index]!)) index++; tokens.push({ text: source.slice(start, index) }); continue; }
    tokens.push({ text: char }); index++;
  }
  return tokens;
}
/** Resolve literal resources exactly as the browser does, without a directory fallback. */
export function verifyFrontendDependencyClosure(assets: ReadonlyMap<string, FrontendAsset>, _release?: ReturnType<typeof validateNuxtFrontendRelease>): void {
  const check = (reference: string, path: string, allowData = false) => {
    if (!reference || reference.startsWith('#') || allowData && reference.startsWith('data:')) return;
    if (/^[a-z][a-z0-9+.-]*:|^\/\/|[\\%?#\s\0]/i.test(reference)) fail('FRONTEND_RESOURCE_REFERENCE_INVALID');
    const target = reference.startsWith('/') ? reference : posix.resolve(posix.dirname(path), reference);
    if (!assets.has(target)) throw Error('FRONTEND_RESOURCE_MISSING:' + path + ':' + reference);
  };
  for (const [path, asset] of assets) {
    const extension = extname(path), source = ['.html', '.js', '.mjs', '.css'].includes(extension) ? asset.bytes.toString('utf8') : '';
    if (extension === '.html') {
      for (const match of source.matchAll(/<(script|link|img|source)\b([^>]*)>/gi)) {
        const attributes = match[2]!, name = match[1]!.toLowerCase();
        const field = name === 'link' ? 'href' : 'src'; const value = new RegExp('\\b' + field + '\\s*=\\s*["\']([^"\']+)["\']', 'i').exec(attributes)?.[1];
        if (value) check(value, path, name === 'img' || name === 'source');
      }
      for (const match of source.matchAll(/<script\b[^>]*\btype=["']importmap["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
        const map = record(JSON.parse(match[1]!)); for (const target of Object.values(record(map.imports))) { if (typeof target !== 'string') fail('FRONTEND_RESOURCE_REFERENCE_INVALID'); check(target, path); }
      }
    }
    if (extension === '.css') {
      for (const match of source.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)|@import\s*["']([^"']+)["']/gi)) check(match[1] ?? match[2]!, path, true);
    }
    if (extension === '.js' || extension === '.mjs') {
      const tokens = jsTokens(source);
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!, next = tokens[i + 1];
        if (token.string) continue;
        if ((token.text === 'from' || token.text === 'import') && next?.string) check(next.text, path);
        if (token.text === 'import' && next?.text === '(' && tokens[i + 2]?.string) check(tokens[i + 2]!.text, path);
        if (token.text === 'URL' && next?.text === '(' && tokens[i + 2]?.string
          && tokens.slice(i + 3, i + 10).map(part => part.text).join('') === ',import.meta.url)') check(tokens[i + 2]!.text, path, true);
      }
    }
  }
}
function cloneStage(stage: ValidatedFrontendStage): ValidatedFrontendStage {
  const manifest = JSON.parse(JSON.stringify(stage.manifest)) as FrontendStageManifest;
  return { ...stage, manifest, release: manifest.release, compatibility: manifest.compatibility,
    assets: new Map([...stage.assets].map(([path, asset]) => [path, { bytes: Buffer.from(asset.bytes), type: asset.type }])) };
}
/** The registry uses the private verified copy, never caller-mutated public buffers. */
export function frontendStageData(value: ValidatedFrontendStage): ValidatedFrontendStage {
  const stage = validated.get(value); if (!stage) fail('FRONTEND_STAGE_NOT_VALIDATED'); return cloneStage(stage);
}
export function assertValidatedFrontendStage(value: ValidatedFrontendStage): void {
  if (!validated.has(value)) fail('FRONTEND_STAGE_NOT_VALIDATED');
}
export async function loadFrontendStage({ directory, expectedId, expectedManifestSha256 }: {
  directory: string; expectedId?: string; expectedManifestSha256?: string;
}): Promise<ValidatedFrontendStage> {
  if (typeof directory !== 'string' || !isAbsolute(directory) || /[\0\r\n]/.test(directory)) fail('FRONTEND_STAGE_DIRECTORY_INVALID');
  directory = resolve(directory); await noLinks(directory); await noLinks(resolve(directory, 'frontend-stage.json'));
  const metadata = await readFile(resolve(directory, 'frontend-stage.json'));
  if (metadata.length > 2 * 1024 * 1024 || expectedManifestSha256 !== undefined
    && (!hashPattern.test(expectedManifestSha256) || frontendHash(metadata) !== expectedManifestSha256)) fail('FRONTEND_STAGE_MANIFEST_CHANGED');
  const manifest = validateFrontendStageManifest(JSON.parse(metadata.toString('utf8')));
  if (expectedId !== undefined && expectedId !== manifest.id) fail('FRONTEND_STAGE_ID_INVALID');
  const allowed = new Set([...Object.keys(manifest.files), 'frontend-stage.json', 'build-manifest.json']), seen = new Set<string>();
  async function walk(path: string, prefix = ''): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name, child = resolve(path, entry.name); await noLinks(child);
      if (entry.isDirectory()) { if (![...allowed].some(file => file.startsWith(name + '/'))) fail('FRONTEND_STAGE_EXTRA_FILE'); await walk(child, name + '/'); }
      else { if (!entry.isFile() || !allowed.has(name) || seen.has(name.toLowerCase())) fail('FRONTEND_STAGE_EXTRA_FILE'); seen.add(name.toLowerCase()); }
    }
  }
  await walk(directory); if (seen.size !== allowed.size) fail('FRONTEND_STAGE_FILES_INVALID');
  const buildBytes = await readFile(resolve(directory, 'build-manifest.json')), build = record(JSON.parse(buildBytes.toString('utf8')));
  if (frontendHash(buildBytes) !== manifest.buildManifestSha256 || build.sha256 !== manifest.buildSha256 || build.entry !== 'nuxt-static-v1'
    || JSON.stringify(build.files) !== JSON.stringify(manifest.files) || JSON.stringify(build.frontendRelease) !== JSON.stringify(manifest.release)) fail('FRONTEND_STAGE_BUILD_INVALID');
  const assets = new Map<string, FrontendAsset>(); let total = 0;
  for (const [name, hash] of Object.entries(manifest.files)) {
    const path = resolve(directory, name); await noLinks(path); const info = await lstat(path);
    if (!info.isFile() || info.size > 16 * 1024 * 1024 || (total += info.size) > 128 * 1024 * 1024) fail('FRONTEND_STAGE_TOO_LARGE');
    const bytes = await readFile(path); if (frontendHash(bytes) !== hash) fail('FRONTEND_STAGE_ASSET_CHANGED');
    assets.set('/' + name, { bytes, type: mime[extname(name)]! + '; charset=utf-8' });
  }
  const pairing = assets.get(manifest.pairingScript);
  if (!pairing || manifest.pairingScript !== '/app/_pairing/' + frontendHash(pairing.bytes) + '.js') fail('FRONTEND_STAGE_PAIRING_INVALID');
  verifyFrontendDependencyClosure(assets, manifest.release);
  createNuxtFrontendPublication({ assets, release: manifest.release, pairingScript: manifest.pairingScript, contentSecurityPolicy: "script-src 'self';" });
  const stage = Object.freeze({ directory, id: manifest.id, manifestSha256: frontendHash(metadata), manifest,
    assets, release: manifest.release, compatibility: manifest.compatibility });
  validated.set(stage, cloneStage(stage)); return stage;
}

export interface LegacyFrontendStageManifest {
  schema: 'kdl.frontend.legacy-stage.v1'; id: string; files: Record<string, string>; buildSha256: string; buildManifestSha256: string;
}
export async function loadLegacyFrontendStage({ directory, expectedId, expectedManifestSha256 }: {
  directory: string; expectedId?: string; expectedManifestSha256?: string;
}): Promise<{ directory: string; id: string; manifestSha256: string; manifest: LegacyFrontendStageManifest; assets: ReadonlyMap<string, FrontendAsset> }> {
  if (typeof directory !== 'string' || !isAbsolute(directory) || /[\0\r\n]/.test(directory)) fail('FRONTEND_STAGE_DIRECTORY_INVALID');
  directory = resolve(directory); await noLinks(directory); await noLinks(resolve(directory, 'legacy-stage.json'));
  const metadata = await readFile(resolve(directory, 'legacy-stage.json'));
  if (metadata.length > 2 * 1024 * 1024 || expectedManifestSha256 !== undefined && (!hashPattern.test(expectedManifestSha256) || frontendHash(metadata) !== expectedManifestSha256)) fail('FRONTEND_STAGE_MANIFEST_CHANGED');
  const input = record(JSON.parse(metadata.toString('utf8')));
  if (Object.keys(input).sort().join(',') !== 'buildManifestSha256,buildSha256,files,id,schema' || input.schema !== 'kdl.frontend.legacy-stage.v1'
    || typeof input.id !== 'string' || !hashPattern.test(input.id) || typeof input.buildManifestSha256 !== 'string' || !hashPattern.test(input.buildManifestSha256)
    || typeof input.buildSha256 !== 'string' || !hashPattern.test(input.buildSha256)) fail('FRONTEND_STAGE_INVALID');
  const files = fingerprints(input.files), descriptor = { schema: 'kdl.frontend.legacy-stage.v1', files, buildSha256: input.buildSha256, buildManifestSha256: input.buildManifestSha256 } as const;
  if (frontendHash(JSON.stringify(descriptor)) !== input.id || expectedId !== undefined && expectedId !== input.id || frontendHash(JSON.stringify(files)) !== input.buildSha256 || !files['local-transcription.html'] || !files['fusion-live.html']) fail('FRONTEND_STAGE_ID_INVALID');
  const manifest = { ...descriptor, id: input.id }, allowed = new Set([...Object.keys(files), 'legacy-stage.json', 'build-manifest.json']);
  const seen = new Set<string>();
  async function walk(path: string, prefix = ''): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) { const name = prefix + entry.name, child = resolve(path, entry.name); await noLinks(child);
      if (entry.isDirectory()) { if (![...allowed].some(file => file.startsWith(name + '/'))) fail('FRONTEND_STAGE_EXTRA_FILE'); await walk(child, name + '/'); }
      else { if (!entry.isFile() || !allowed.has(name) || seen.has(name.toLowerCase())) fail('FRONTEND_STAGE_EXTRA_FILE'); seen.add(name.toLowerCase()); }
    }
  }
  await walk(directory); if (seen.size !== allowed.size) fail('FRONTEND_STAGE_FILES_INVALID');
  const buildBytes = await readFile(resolve(directory, 'build-manifest.json')), build = record(JSON.parse(buildBytes.toString('utf8')));
  if (frontendHash(buildBytes) !== manifest.buildManifestSha256 || build.sha256 !== manifest.buildSha256 || JSON.stringify(build.files) !== JSON.stringify(files)) fail('FRONTEND_STAGE_BUILD_INVALID');
  const assets = new Map<string, FrontendAsset>(); let total = 0;
  for (const [name, hash] of Object.entries(files)) { const path = resolve(directory, name); await noLinks(path); const info = await lstat(path);
    if (!info.isFile() || info.size > 16 * 1024 * 1024 || (total += info.size) > 128 * 1024 * 1024) fail('FRONTEND_STAGE_TOO_LARGE');
    const bytes = await readFile(path); if (frontendHash(bytes) !== hash) fail('FRONTEND_STAGE_ASSET_CHANGED'); assets.set('/' + name, { bytes, type: mime[extname(name)]! + '; charset=utf-8' }); }
  verifyFrontendDependencyClosure(assets);
  return { directory, id: manifest.id, manifestSha256: frontendHash(metadata), manifest, assets };
}
