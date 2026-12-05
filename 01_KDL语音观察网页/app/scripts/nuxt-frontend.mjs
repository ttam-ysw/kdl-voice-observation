import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { appRoot, ensureNoLinks, hash, validFrontendName, validateManifest } from './files.mjs';
import { buildCurrentObservation } from './current-observation.mjs';
import { localAssets } from './m014-local.mjs';

export const nuxtOutput = resolve(appRoot, 'dist-current-observation-nuxt');
export const frontendRelease = Object.freeze({
  schema: 'kdl.nuxt.frontend-release.v1', appShell: '/app/index.html',
  pages: ['/app/tgmd', '/app/', '/app/recovery', '/app/management', '/app/rosters', '/app/accounts'],
  pagePatterns: ['/app/classes/:classId', '/app/classes/:classId/manage', '/app/classes/:classId/handoff', '/app/classes/:classId/materials', '/app/local/:classId'],
  rootShell: '/pairing-root.html',
  pairingShell: '/m027-connect.html', pairingScript: '/m025-connect.js',
});

// Source receipts contain hashes only. Generated folders, environment files,
// private browser state and server data cannot enter this list or public Map.
async function sourceInputs() {
  const files = ['package.json', 'package-lock.json', '.node-version', 'tsconfig.pilot.json', 'tsconfig.entries.json',
    'tsconfig.contracts-build.json', 'contracts/interview-stream-contracts.ts', 'contracts/interview-speech-contracts.ts', 'contracts/tgmd-contracts.ts', 'contracts/tgmd-collaboration-contracts.ts', 'contracts/teacher-account-contracts.ts', 'vite.pilot.config.mjs', 'scripts/nuxt-frontend.mjs',
    'scripts/files.mjs', 'scripts/current-observation.mjs', 'scripts/m014-local.mjs', 'contracts/collection-contracts.ts', 'contracts/selection-sync-contracts.ts'];
  async function walk(directory) {
    await ensureNoLinks(appRoot, resolve(appRoot, directory));
    for (const entry of await readdir(resolve(appRoot, directory), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['node_modules', 'dist'].includes(entry.name)) continue;
      const path = directory + '/' + entry.name;
      await ensureNoLinks(appRoot, resolve(appRoot, path));
      if (entry.isDirectory()) await walk(path);
      else if (/\.(?:[cm]?js|ts|vue|css|html|json|png|svg)$/.test(entry.name)) files.push(path);
    }
  }
  for (const directory of ['frontend-pilot', 'frontend', 'data', 'fusion', 'recording', 'storage', 'transcription', 'config']) await walk(directory);
  const inputs = {};
  for (const name of files.sort()) {
    await ensureNoLinks(appRoot, resolve(appRoot, name));
    inputs[name] = hash(await readFile(resolve(appRoot, name)));
  }
  return inputs;
}

// This is an isolated publication bundle. No production activation or running
// server Map is changed by building it. The old resources remain hash-verified.
export async function buildNuxtFrontend({ outputDirectory = nuxtOutput } = {}) {
  await ensureNoLinks(appRoot, resolve(outputDirectory, 'build-manifest.json'), { allowMissing: true });
  const inputs = await sourceInputs();
  // Shared wire contracts are currently type-only. Emit ESM and declarations
  // outside the public map, ready for later Node/Nitro composition.
  execFileSync(process.execPath, [resolve(appRoot, 'node_modules/typescript/bin/tsc'),
    '-p', resolve(appRoot, 'tsconfig.contracts-build.json')], { cwd: appRoot, stdio: 'inherit', windowsHide: true });
  execFileSync(process.execPath, [resolve(appRoot, 'node_modules/nuxt/bin/nuxt.mjs'),
    'generate', resolve(appRoot, 'frontend-pilot')], { cwd: appRoot, stdio: 'inherit', windowsHide: true });
  const old = await buildCurrentObservation({ outputDirectory });
  const files = { ...old.files };
  async function put(name, bytes) {
    if (!validFrontendName(name)) throw Error(`NUXT_UNAPPROVED_PUBLIC_ASSET:${name}`);
    // The desktop preview keeps a logical phone viewport in the top-level page.
    // Production has no override variables and retains the original viewport units.
    if (name.startsWith('app/') && name.endsWith('.css')) bytes = Buffer.from(bytes.toString('utf8')
      .replace(/(\d+(?:\.\d+)?)(dvh|vh|vw)\b/g, (_match, amount, unit) =>
        `calc(var(--kdl-viewport-${unit === 'vw' ? 'width' : 'height'},100${unit}) * ${Number(amount) / 100})`), 'utf8');
    const destination = resolve(outputDirectory, name);
    await ensureNoLinks(appRoot, destination, { allowMissing: true });
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes); files[name] = hash(bytes);
  }
  await put('legacy.html', await readFile(resolve(outputDirectory, 'fusion-live.html')));
  const generated = resolve(appRoot, 'frontend-pilot/.output/public');
  async function collect(directory, prefix = '') {
    await ensureNoLinks(appRoot, directory);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = prefix + entry.name, path = resolve(directory, entry.name);
      await ensureNoLinks(appRoot, path);
      if (entry.isDirectory()) await collect(path, name + '/');
      else {
        if (['200.html', '404.html'].includes(name)) continue;
        await put('app/' + name, await readFile(path));
      }
    }
  }
  await collect(generated);
  if (!files['app/index.html']) throw Error('NUXT_APP_SHELL_MISSING');
  const pairingPath = resolve(appRoot, 'frontend-pilot/entries/pairing.ts');
  await ensureNoLinks(appRoot, pairingPath);
  const compiled = ts.transpileModule(await readFile(pairingPath, 'utf8'), {
    fileName: 'pairing.ts', reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true },
  });
  if (compiled.diagnostics?.some(item => item.category === ts.DiagnosticCategory.Error)) throw Error('NUXT_PAIRING_COMPILE_FAILED');
  if (/^\s*(?:import|export)\s/m.test(compiled.outputText)) throw Error('NUXT_PAIRING_MUST_REMAIN_CLASSIC_SCRIPT');
  await put('m025-connect.js', Buffer.from(compiled.outputText));
  for (const [source, target] of [['pairing-root.html', 'pairing-root.html'], ['pairing.html', 'm027-connect.html']]) {
    const path = resolve(appRoot, 'frontend-pilot/entries', source); await ensureNoLinks(appRoot, path);
    await put(target, await readFile(path));
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b, 'en')));
  if (JSON.stringify(await sourceInputs()) !== JSON.stringify(inputs)) throw Error('NUXT_SOURCE_CHANGED_DURING_BUILD');
  const manifest = { files: sorted, sha256: hash(JSON.stringify(sorted)), entry: 'nuxt-static-v1', frontendRelease,
    sourceInputs: inputs, sourceInputsHash: hash(JSON.stringify(inputs)) };
  validateManifest(manifest);
  await writeFile(resolve(outputDirectory, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await nuxtAssets({ outputDirectory });
  return manifest;
}

export async function nuxtAssets({ outputDirectory = nuxtOutput } = {}) {
  await ensureNoLinks(appRoot, resolve(outputDirectory, 'build-manifest.json'));
  const bundle = await localAssets({ outputDirectory });
  const currentInputs = await sourceInputs();
  if (bundle.manifest.entry !== 'nuxt-static-v1' || bundle.manifest.sourceInputsHash !== hash(JSON.stringify(currentInputs))
    || JSON.stringify(bundle.manifest.sourceInputs) !== JSON.stringify(currentInputs)) throw Error('NUXT_BUILD_SOURCE_CHANGED');
  // The manifest stays the only public asset authority, including legacy code.
  for (const name of bundle.assets.keys()) if (!['.html', '.css', '.js', '.mjs', '.png', '.svg'].includes(extname(name)))
    throw Error('NUXT_UNAPPROVED_PUBLIC_ASSET');
  return { ...bundle, frontendRelease };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await buildNuxtFrontend();
  console.log(JSON.stringify({ mode: 'NUXT_ISOLATED_BUILD', outputDirectory: nuxtOutput,
    files: Object.keys(manifest.files).length, sha256: manifest.sha256 }));
}
