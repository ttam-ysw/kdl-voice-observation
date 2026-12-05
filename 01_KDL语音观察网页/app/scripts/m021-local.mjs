import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, frontendRoot, hash, ensureNoLinks, validateManifest } from './files.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { registration, registrationMarkup } from '../config/site-registration.mjs';

// Keep the earlier real-entry snapshot and the accepted Demo immutable.
export const outputRoot = resolve(appRoot, 'dist-m024-android-final-data-local');

export async function buildM021Local(destination = outputRoot, { team = false, siteRegistration = false } = {}) {
  if (siteRegistration && !team) throw new Error('SITE_REGISTRATION_REQUIRES_TEAM_BUILD');
  const files = {}, assets = new Map(), visited = new Set();
  async function visit(file) {
    if (visited.has(file)) return;
    visited.add(file); await ensureNoLinks(appRoot, file);
    const name = relative(file.startsWith(frontendRoot) ? frontendRoot : appRoot, file).replaceAll('\\', '/');
    if (/mock|m016-main|m016-export-demo|m021-main|m021-export-demo|m015-main|m014-main|m012-main|diagnostic/i.test(name)) throw new Error('NON_PRODUCT_DEPENDENCY_IN_REAL_ENTRY');
    const bytes = await readFile(file); assets.set(name, bytes);
    if (['.js', '.mjs', '.html', '.css'].includes(extname(file))) {
      for (const match of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*|new URL\(\s*|(?:href|src)=|@import\s*)['"](\.{1,2}\/[^'"?#]+)['"]/g)) {
        await visit(resolve(dirname(file), match[1]));
      }
    }
  }
  await visit(resolve(frontendRoot, 'm021-local.html'));
  if (team) assets.set('m021-local.html', Buffer.from(assets.get('m021-local.html').toString().replace('<html ', '<html data-team="true" ').replace('M021 真实接入测试', '团队课堂观察')));
  if (siteRegistration) assets.set('m021-local.html', Buffer.from(assets.get('m021-local.html').toString()
    .replace('<html ', `<html data-site-registration="${registration.hostname}" `)
    .replace('</body>', `<template id="site-registration-template">${registrationMarkup}</template></body>`)));
  assets.set('index.html', assets.get('m021-local.html'));
  assets.set('local-transcription.html', assets.get('m021-local.html'));
  for (const name of [...assets.keys()].sort()) {
    const path = resolve(destination, name); await ensureNoLinks(appRoot, path, { allowMissing: true });
    await mkdir(dirname(path), { recursive: true }); await writeFile(path, assets.get(name)); files[name] = hash(assets.get(name));
  }
  const manifest = { files, sha256: hash(JSON.stringify(files)) }; validateManifest(manifest);
  await writeFile(resolve(destination, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export async function m021LocalAssets(root = outputRoot) {
  const manifest = validateManifest(JSON.parse(await readFile(resolve(root, 'build-manifest.json'), 'utf8'))), assets = new Map();
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
  for (const [name, sha] of Object.entries(manifest.files)) {
    const file = resolve(root, name); await ensureNoLinks(appRoot, file); const bytes = await readFile(file);
    if (hash(bytes) !== sha) throw new Error('BUILD_CHANGED');
    assets.set('/' + name, { bytes, type: `${types[extname(name)]}; charset=utf-8` });
  }
  return { manifest, assets };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--build')) console.log(JSON.stringify(await buildM021Local()));
  else {
    const port = Number(process.argv.find(value => value.startsWith('--port='))?.slice(7) ?? 4210);
    const authorization = process.argv.find(value => value.startsWith('--authorization='))?.slice(16);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('INVALID_PORT');
    const configuration = asrConfiguration(authorization ? process.env : {});
    delete process.env.KDL_ASR_API_KEY; delete process.env.KDL_ASR_CLIENT_TOKEN;
    const bundled = await m021LocalAssets();
    const runtime = createM014Server({ port, ...bundled, authorization: openM014Authorization(authorization), configuration });
    runtime.server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/`, mode: 'M021-local-ledger-export',
      pid: process.pid, paidChannel: Boolean(authorization), sourceSha256: bundled.manifest.sha256 }))); 
  }
}
