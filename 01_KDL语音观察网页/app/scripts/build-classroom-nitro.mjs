import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNitro, prepare, build } from 'nitropack';
import { appRoot, ensureNoLinks } from './files.mjs';
import { buildBackendCore } from './build-backend-core.mjs';
import { loadClassroomNitro, classroomNitroSourceInputs as sources, classroomNitroOutput,
  validateClassroomNitroOutput } from '../backend/nitro/load-classroom-nitro.mjs';

export { loadClassroomNitro, classroomNitroOutput };
const protocol = 'kdl.classroom.nitro.v1';
const schema = 'kdl.classroom.nitro.release.v1';
const capabilities = Object.freeze(['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
const hash = value => createHash('sha256').update(value).digest('hex');
const slash = value => value.replaceAll('\\', '/');
const handler = 'frontend-pilot/server/routes/api/online/[...classroom].ts';
const asrHandlers = ['frontend-pilot/server/routes/api/m014/[...asr].ts',
  'frontend-pilot/server/routes/api/v1/asr/[...asr].ts'];

function contained(root, value) {
  const child = relative(root, resolve(value));
  return child !== '' && !child.startsWith('..') && !isAbsolute(child);
}
async function checkedOutput(directory) {
  const output = validateClassroomNitroOutput(directory);
  await ensureNoLinks(appRoot, output, { allowMissing: true });
  return output;
}
async function artifactFiles(root, directory = root, prefix = '') {
  const files = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name, path = resolve(directory, entry.name);
    await ensureNoLinks(root, path);
    if (entry.isDirectory()) Object.assign(files, await artifactFiles(root, path, name + '/'));
    else if (entry.isFile()) files[name] = hash(await readFile(path));
    else throw Error('CLASSROOM_NITRO_ARTIFACT_TYPE_INVALID');
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b, 'en')));
}

/** Build actual Nitro, without opening a socket, a store or a supplier. */
export async function buildClassroomNitro({ outputDirectory = classroomNitroOutput } = {}) {
  buildBackendCore({ checkOnly: true });
  const output = await checkedOutput(outputDirectory), inputs = await sources();
  const id = new Date().toISOString().replaceAll(/[^0-9]/g, '') + '-' + randomUUID();
  // prepare() recursively clears its output. Its only target here is a new,
  // checked child; existing releases and evidence are never its target.
  const releaseName = 'releases/' + id, release = resolve(output, releaseName);
  if (!contained(output, release)) throw Error('CLASSROOM_NITRO_RELEASE_INVALID');
  await ensureNoLinks(appRoot, release, { allowMissing: true });
  await mkdir(release, { recursive: true });
  if ((await readdir(release)).length) throw Error('CLASSROOM_NITRO_RELEASE_EXISTS');
  const buildDirectory = resolve(output, 'build-inputs', id);
  await mkdir(buildDirectory, { recursive: true });
  const entry = resolve(buildDirectory, 'entry.mjs');
  // The official preset's standalone entry installs process-wide error traps.
  // Embedding owns only an H3 listener; the existing host keeps its fatal policy.
  await writeFile(entry, `import '#nitro-internal-pollyfills';\n`
    + `import { toNodeListener } from 'h3';\nimport { useNitroApp } from 'nitropack/runtime';\n`
    + `export const listener = toNodeListener(useNitroApp().h3App);\nexport const handler = listener;\n`
    + `export { invokeClassroomNitro } from ${JSON.stringify(slash(resolve(appRoot, 'backend/nitro/bridge.mjs')))};\n`
    + `export const classroomNitroProtocol = ${JSON.stringify(protocol)};\n`
    + `export const classroomNitroCapabilities = Object.freeze(${JSON.stringify(capabilities)});\n`);
  let nitro;
  const modules = new Set();
  try {
    nitro = await createNitro({ rootDir: slash(appRoot), srcDir: slash(buildDirectory),
      scanDirs: [], handlers: [
        { route: '/api/online/**', handler: slash(resolve(appRoot, handler)), lazy: false },
        { route: '/api/tgmd/**', handler: slash(resolve(appRoot, 'frontend-pilot/server/routes/api/tgmd/[...tgmd].ts')), lazy: false },
        { route: '/api/m014/**', handler: slash(resolve(appRoot, asrHandlers[0])), lazy: false },
        { route: '/api/v1/asr/**', handler: slash(resolve(appRoot, asrHandlers[1])), lazy: false },
      ],
      preset: 'node-listener', entry, baseURL: '/', compatibilityDate: '2026-10-17', buildDir: resolve(buildDirectory, '.nitro'),
      output: { dir: release, serverDir: resolve(release, 'server'), publicDir: resolve(release, 'public') },
      dev: false, debug: false, serveStatic: false, noPublicDir: true, publicAssets: [], serverAssets: [],
      imports: false, plugins: [], modules: [], prerender: { routes: [], crawlLinks: false },
      experimental: { tasks: false, websocket: false, asyncContext: false },
      hooks: { 'rollup:before'(_nitro, config) {
        config.plugins ??= [];
        config.plugins.push({ name: 'kdl-classroom-source-closure', moduleParsed(info) {
          const name = slash(relative(appRoot, info.id));
          if (!name.startsWith('../') && !name.startsWith('node_modules/') && !name.startsWith('dist-')
            && !name.startsWith('\u0000') && !name.includes('?')) modules.add(name);
        } });
      } },
    }, { dotenv: false });
    await prepare(nitro);
    await build(nitro);
  } finally { await nitro?.close(); }
  if (JSON.stringify(await sources()) !== JSON.stringify(inputs)) throw Error('CLASSROOM_NITRO_SOURCE_CHANGED_DURING_BUILD');
  const files = await artifactFiles(release), entryName = releaseName + '/server/index.mjs';
  const manifest = { schema, protocol, capabilities, preset: 'node-listener', baseURL: '/', entry: entryName,
    release: releaseName, files, sha256: hash(JSON.stringify(files)), sourceInputs: inputs,
    sourceInputsHash: hash(JSON.stringify(inputs)), sourceModules: [...modules].sort(),
    dependencies: { nitropack: JSON.parse(await readFile(resolve(appRoot, 'node_modules/nitropack/package.json'))).version,
      h3: JSON.parse(await readFile(resolve(appRoot, 'node_modules/h3/package.json'))).version } };
  if (!files['server/index.mjs'] || !manifest.sourceModules.includes(handler)
    || asrHandlers.some(name => !manifest.sourceModules.includes(name))
    || !manifest.sourceModules.includes('frontend-pilot/server/handlers/asr.ts')
    || !manifest.sourceModules.includes('backend/nitro/bridge.mjs')
    || !manifest.sourceModules.includes('backend/core/online-classroom-service.mjs')
    || !manifest.sourceModules.includes('backend/core/shared-material-api.mjs')
    || !manifest.sourceModules.includes('backend/core/shared-material-service.mjs')
    || !manifest.sourceModules.includes('backend/core/interview-api.mjs')
    || !manifest.sourceModules.includes('backend/core/interview-service.mjs')
    || !manifest.sourceModules.includes('backend/core/evidence-api.mjs')
    || !manifest.sourceModules.includes('backend/core/evidence-service.mjs')
    || !manifest.sourceModules.includes('backend/core/guidance-api.mjs')
    || !manifest.sourceModules.includes('backend/core/guidance-service.mjs')
    || !manifest.sourceModules.includes('backend/core/asr-api.mjs')
    || !manifest.sourceModules.includes('backend/core/asr-service.mjs')
    || manifest.sourceModules.some(name => /(?:^|\/)(?:m025-server|m014-server|asr-server|asr-jobs|asr-journal|asr-first-text-ack|writer-maintenance|writer-inventory|sqlite-storage-fence|collection-cohort-backup|collection-consistent-backup|jobs|asr-fair-gate|fair-gate|aliyun|doubao|audio|background-worker|background-lease|shared-material-store|m028-shared-store|interview-store|m028-interview-store|evidence-store|m028-evidence-store|guidance-store|m028-guidance-store|classroom-guidance|m028-classroom-guidance|stage-guidance|m028-stage-guidance|m028-classification-runtime|m028-existing-budget)\.mjs$/.test(name)))
    throw Error('CLASSROOM_NITRO_BUILD_CLOSURE_INVALID');
  await writeFile(resolve(release, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(resolve(output, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await loadClassroomNitro({ outputDirectory: output });
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await buildClassroomNitro();
  console.log(JSON.stringify({ mode: 'CLASSROOM_NITRO_BUILD', outputDirectory: classroomNitroOutput,
    sha256: manifest.sha256, sourceInputsHash: manifest.sourceInputsHash, entry: manifest.entry }));
}
