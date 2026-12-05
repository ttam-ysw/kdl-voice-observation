import { readFile, writeFile, mkdir, stat, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, relative, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { appRoot, ensureNoLinks } from './files.mjs';
import { buildBackendCore } from './build-backend-core.mjs';
import { interviewWebsocketAssets } from './build-interview-websocket.mjs';
import { verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { verifyRuntimeRelease } from '../backend/core/release-integrity.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const slash = path => path.replaceAll('\\', '/');
const entry = 'scripts/start-collection-worker.mjs';
const assetNames = [...interviewWebsocketAssets, 'backend/shared-classification-rules.json', 'config/asr-hotwords.kdl.json',
  'scripts/helpers/hold-collection-files.ps1', 'scripts/helpers/run-collection-job.ps1',
  'scripts/helpers/managed-external-bootstrap.mjs'];

export async function collectRuntimeClosure({ entries = [entry, 'scripts/start-managed-release.mjs'], assets = assetNames } = {}) {
  const pending = [...entries, ...assets], names = new Set();
  while (pending.length) {
    const name = pending.pop();
    if (names.has(name)) continue;
    const path = resolve(appRoot, name);
    await ensureNoLinks(appRoot, path);
    if (!(await stat(path)).isFile()) throw Error('WORKER_SOURCE_NOT_FILE');
    names.add(name);
    if (!name.endsWith('.mjs')) continue;
    const tree = ts.createSourceFile(name, await readFile(path, 'utf8'), ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
    const imports = [];
    function visit(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        // The shared Node-only validator is in the production Nitro loader.
        // Its separate loadClassroomNitro() function is never called by a worker;
        // an isolated release test proves startup needs no Nitro output/package.
        if (name === 'backend/nitro/load-classroom-nitro.mjs' && node.arguments.length === 1
          && ['pathToFileURL(resolve(output, manifest.entry)).href',
            '__rewriteRelativeImportExtension(pathToFileURL(resolve(output, manifest.entry)).href)'].includes(node.arguments[0].getText(tree))) return;
        // Managed startup imports only the entry returned by the full-package
        // verifier. The role's actual entry is an explicit collector seed.
        if (name === 'scripts/start-managed-release.mjs' && node.arguments.length === 1
          && node.arguments[0].getText(tree) === 'pathToFileURL(verified.selected.entry).href') return;
        // Only the private Job bootstrap may import the operator-pinned external
        // entry, after checking its exact bytes. It is not a public module loader.
        if (name === 'scripts/helpers/managed-external-bootstrap.mjs' && node.arguments.length === 1
          && node.arguments[0].getText(tree) === 'pathToFileURL(definition.entryPath).href') return;
        if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) throw Error('WORKER_NON_LITERAL_IMPORT');
        imports.push(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
    for (const specifier of imports) {
      if (specifier.startsWith('node:')) continue;
      if (!specifier.startsWith('.')) throw Error('WORKER_EXTERNAL_RUNTIME_DEPENDENCY');
      const child = slash(relative(appRoot, resolve(dirname(path), specifier)));
      if (child.startsWith('../') || isAbsolute(child)) throw Error('WORKER_SOURCE_OUTSIDE_APP');
      pending.push(child);
    }
  }
  return [...names].sort();
}

/** Build a separate Node release without starting a process, Store or provider. */
export async function buildCollectionWorker() {
  const sourceOnly = new Set();
  buildBackendCore({ checkOnly: true });
  await verifyBackendCoreArtifacts();
  const core = JSON.parse(await readFile(resolve(appRoot, 'backend/core-build-manifest.json'), 'utf8'));
  const runtimeFiles = await collectRuntimeClosure();
  const names = [...new Set([...runtimeFiles, 'backend/core-build-manifest.json',
    ...core.inputs.map(x => x.path), ...core.outputs.map(x => x.path)])].sort();
  for (const item of names) if (!runtimeFiles.includes(item)) sourceOnly.add(item);
  const files = {};
  const bytesByName = new Map();
  for (const name of names) {
    const bytes = await readFile(resolve(appRoot, name));
    files[name] = hash(bytes); bytesByName.set(name, bytes);
  }
  const root = resolve(appRoot, 'dist-collection-worker');
  const release = 'releases/' + new Date().toISOString().replaceAll(/[^0-9]/g, '') + '-' + randomUUID();
  const target = resolve(root, release);
  await ensureNoLinks(appRoot, target, { allowMissing: true });
  await mkdir(target, { recursive: true });
  for (const [name, bytes] of bytesByName) {
    const destination = resolve(target, name);
    if (slash(relative(target, destination)).startsWith('../')) throw Error('WORKER_OUTPUT_OUTSIDE_RELEASE');
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: 'wx' });
  }
  const manifest = { schema: 'kdl.collection-worker.release.v1', node: '>=24', entry: release + '/' + entry,
    release, files, sha256: hash(JSON.stringify(files)), runtimeFiles, sourceOnlyFiles: [...sourceOnly].sort(),
    coreSourceInputsHash: core.sourceInputsHash, configuration: 'Existing external environment, private state, original authorization and original budget; no configuration or credentials copied.' };
  await writeFile(resolve(target, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  for (const [name, expected] of Object.entries(files)) {
    if (hash(await readFile(resolve(appRoot, name))) !== expected || hash(await readFile(resolve(target, name))) !== expected)
      throw Error('WORKER_SOURCE_CHANGED_DURING_BUILD');
  }
  await writeFile(resolve(root, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await verifyCollectionWorker();
  return manifest;
}

/** Inspect the immutable release without importing its executable entry. */
export async function verifyCollectionWorker({ outputDirectory = resolve(appRoot, 'dist-collection-worker') } = {}) {
  const root = resolve(outputDirectory), child = slash(relative(appRoot, root));
  if (!/^dist-collection-worker(?:[-A-Za-z0-9_]*)$/.test(child)) throw Error('WORKER_OUTPUT_INVALID');
  await ensureNoLinks(appRoot, root);
  const manifest = JSON.parse(await readFile(resolve(root, 'build-manifest.json'), 'utf8'));
  if (manifest.schema !== 'kdl.collection-worker.release.v1' || manifest.node !== '>=24'
    || !/^releases\/[0-9]+-[a-f0-9-]{36}$/.test(manifest.release)
    || manifest.entry !== manifest.release + '/' + entry
    || manifest.sha256 !== hash(JSON.stringify(manifest.files))
    || !Array.isArray(manifest.runtimeFiles) || !manifest.runtimeFiles.includes(entry)
    || !manifest.files['backend/core-build-manifest.json']
    || assetNames.some(name => !manifest.files[name])) throw Error('WORKER_MANIFEST_INVALID');
  const releaseRoot = resolve(root, manifest.release), discovered = [];
  async function walk(directory, prefix = '') {
    await ensureNoLinks(appRoot, directory);
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, item.name), name = prefix + item.name;
      await ensureNoLinks(appRoot, path);
      if (item.isDirectory()) await walk(path, name + '/');
      else if (item.isFile()) discovered.push(name);
      else throw Error('WORKER_ARTIFACT_TYPE_INVALID');
    }
  }
  await walk(releaseRoot);
  if (JSON.stringify(discovered.filter(name => name !== 'release-manifest.json').sort()) !== JSON.stringify(Object.keys(manifest.files).sort()))
    throw Error('WORKER_ARTIFACT_FILES_CHANGED');
  if (JSON.stringify(JSON.parse(await readFile(resolve(releaseRoot, 'release-manifest.json'), 'utf8'))) !== JSON.stringify(manifest))
    throw Error('WORKER_MANIFEST_INVALID');
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (!name || isAbsolute(name) || slash(name).startsWith('../') || !/^[a-f0-9]{64}$/.test(expected)
      || hash(await readFile(resolve(releaseRoot, name))) !== expected) throw Error('WORKER_ARTIFACT_CHANGED');
  }
  await verifyRuntimeRelease({ releaseHome: root, releaseId: manifest.release.slice('releases/'.length),
    manifestSha256: hash(await readFile(resolve(releaseRoot, 'release-manifest.json'))), role: 'worker' });
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw Error('WORKER_BUILD_ARGUMENT_INVALID');
  const manifest = await buildCollectionWorker();
  console.log(JSON.stringify({ status: 'COLLECTION_WORKER_BUILT', files: Object.keys(manifest.files).length,
    runtimeFiles: manifest.runtimeFiles.length, sha256: manifest.sha256, entry: manifest.entry }));
}
