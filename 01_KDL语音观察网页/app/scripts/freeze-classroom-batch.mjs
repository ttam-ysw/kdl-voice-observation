import { readFile, writeFile, mkdir, copyFile, access } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { appRoot, ensureNoLinks } from './files.mjs';
import { checkBackendTypes } from './check-backend-types.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { nuxtAssets } from './nuxt-frontend.mjs';
import { classroomRegressionFiles } from './verify-classroom-backend.mjs';

const output = resolve(appRoot, 'evidence/nuxt-classroom-4a-20261017');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async path => JSON.parse(await readFile(resolve(appRoot, path), 'utf8'));
const own = 'scripts/freeze-classroom-batch.mjs';
const safe = path => {
  const value = relative(appRoot, resolve(appRoot, path));
  if (!value || value.startsWith('..') || isAbsolute(value)) throw Error('BATCH_ARCHIVE_PATH_INVALID');
  return value.replaceAll('\\', '/');
};

// Explicit selected code and fixed build resources only. This is deliberately
// unrelated to database, browser-profile or private operational-state backup.
export async function freezeClassroomBatch() {
  const backend = checkBackendTypes();
  const api = await loadClassroomNitro();
  const frontend = await nuxtAssets();
  const regression = await json('evidence/nuxt-classroom-4a-20261017/regression-final.json');
  if (regression.success !== true && regression.passed !== true) throw Error('BATCH_REGRESSION_REQUIRED');
  const previous = await json('evidence/nuxt-shells-3c-20261017/selected-source-final2.json');
  const core = await json('backend/core-build-manifest.json');
  const names = new Set([...previous.files.map(entry => entry.path),
    ...backend.inputs.map(entry => entry.path), ...Object.keys(frontend.manifest.sourceInputs),
    ...Object.keys(api.manifest.sourceInputs), ...core.inputs.map(entry => entry.path),
    ...core.outputs.map(entry => entry.path), ...classroomRegressionFiles,
    ...(regression.dependencies ?? []).map(entry => entry.path),
    ...Object.keys(regression.before?.dependencyFiles ?? {}),
    own, 'scripts/verify-classroom-backend.mjs', 'scripts/open-frontend-pilot.mjs',
    'scripts/legacy-frontend-contract-checks.mjs', 'scripts/fixture-route-fetch.mjs',
    'scripts/build-backend-core.mjs', 'scripts/build-classroom-nitro.mjs',
    'tsconfig.backend-core.json', 'backend/core-build-manifest.json']);
  const files = [];
  for (const path of [...names].map(safe).sort()) {
    await ensureNoLinks(appRoot, resolve(appRoot, path));
    const bytes = await readFile(resolve(appRoot, path));
    files.push({ path, sha256: hash(bytes), base64: bytes.toString('base64') });
  }
  const createdAt = new Date().toISOString();
  const archive = { createdAt, coverage: 'SELECTED_CODE_ONLY_NO_USER_DATA',
    frontendHash: frontend.manifest.sha256, apiHash: api.manifest.sha256, files };
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, 'selected-source-final2.json'), JSON.stringify(archive), { flag: 'wx' });
  const inputs = { createdAt, frontend: frontend.manifest.sourceInputs, backend: backend.inputs,
    core: { inputs: core.inputs, outputs: core.outputs, sourceInputsHash: core.sourceInputsHash },
    api: api.manifest, selected: files.map(({ path, sha256 }) => ({ path, sha256 })) };
  await writeFile(resolve(output, 'dependencies-final2.json'), JSON.stringify(inputs, null, 2) + '\n', { flag: 'wx' });
  const frozenFrontend = resolve(appRoot, 'dist-current-observation-nuxt-classroom-4a-release2-20261017');
  safe(frozenFrontend); await ensureNoLinks(appRoot, frozenFrontend, { allowMissing: true });
  let exists = false; try { await access(frozenFrontend); exists = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (exists) throw Error('BATCH_FROZEN_RELEASE_ALREADY_EXISTS');
  await mkdir(frozenFrontend);
  for (const [path, expected] of Object.entries(frontend.manifest.files)) {
    const source = resolve(appRoot, 'dist-current-observation-nuxt', path), target = resolve(frozenFrontend, path);
    const child = relative(frozenFrontend, target);
    if (!child || child.startsWith('..') || isAbsolute(child)) throw Error('BATCH_FROZEN_ASSET_PATH_INVALID');
    const bytes = await readFile(source); if (hash(bytes) !== expected) throw Error('BATCH_FRONTEND_CHANGED');
    await mkdir(dirname(target), { recursive: true }); await copyFile(source, target);
    if (hash(await readFile(target)) !== expected) throw Error('BATCH_FROZEN_ASSET_CHANGED');
  }
  await copyFile(resolve(appRoot, 'dist-current-observation-nuxt/build-manifest.json'), resolve(frozenFrontend, 'build-manifest.json'));
  const apiFiles = [];
  for (const [path, expected] of Object.entries(api.manifest.files)) {
    const bytes = await readFile(resolve(appRoot, 'dist-classroom-nitro', api.manifest.release, path));
    if (hash(bytes) !== expected) throw Error('BATCH_API_CHANGED');
    apiFiles.push({ path, sha256: expected, base64: bytes.toString('base64') });
  }
  await writeFile(resolve(output, 'api-artifact-final2.json'), JSON.stringify({ createdAt,
    coverage: 'SELECTED_NITRO_BUILD_ONLY_NO_DATABASE_OR_CONFIGURATION', manifest: api.manifest, files: apiFiles }), { flag: 'wx' });
  for (const entry of files) if (hash(await readFile(resolve(appRoot, entry.path))) !== entry.sha256) throw Error('BATCH_SOURCE_CHANGED');
  const result = { status: 'CLASSROOM_BATCH_FROZEN', createdAt, selectedFiles: files.length,
    selectedArchiveSha256: hash(await readFile(resolve(output, 'selected-source-final2.json'))),
    frontendHash: frontend.manifest.sha256, frontendSourceInputsHash: frontend.manifest.sourceInputsHash,
    frontendResources: Object.keys(frontend.manifest.files).length, frozenFrontend: safe(frozenFrontend),
    apiHash: api.manifest.sha256, apiSourceInputsHash: api.manifest.sourceInputsHash,
    apiResources: apiFiles.length, apiEntry: api.manifest.entry,
    coreSourceInputsHash: core.sourceInputsHash, backendJavaScript: backend.checkedJavaScript.length,
    backendTypeScript: backend.checkedTypeScript.length,
    limitations: ['Selected source bytes and build resources only, not runtime environment or user data.',
      'No atomic all-writer data backup, deployment activation, real device, real provider or human acceptance.'] };
  await writeFile(resolve(output, 'frozen-proof2.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await freezeClassroomBatch()));
}
