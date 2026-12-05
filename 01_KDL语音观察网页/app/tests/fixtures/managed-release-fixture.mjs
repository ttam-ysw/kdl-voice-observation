import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function fictionalRuntimeRelease(role, { entrySource = 'throw Error("FICTIONAL_HOST_MUST_NOT_IMPORT");\n' } = {}) {
  const releaseHome = await mkdtemp(join(tmpdir(), 'kdl-5-runtime-fictional-'));
  const releaseId = '20261018010101000-' + randomUUID(), root = join(releaseHome, 'releases', releaseId);
  const entryName = `scripts/${role === 'worker' ? 'start-collection-worker' : 'start-m024-production'}.mjs`;
  const bytes = new Map([
    [entryName, Buffer.from(entrySource)], ['backend/core-build-manifest.json', Buffer.from('{}\n')],
    ['backend/shared-classification-rules.json', Buffer.from('{"fictional":true}\n')],
    ['config/asr-hotwords.kdl.json', Buffer.from('{"fictional":true}\n')],
    ['contracts/collection-contracts.ts', Buffer.from('// fictional shared contract\n')],
  ]);
  if (role === 'api') {
    bytes.set('public/frontend-stage.json', Buffer.from('{"fictional":"stage"}\n'));
    bytes.set('public/build-manifest.json', Buffer.from('{}\n'));
    bytes.set('public/index.html', Buffer.from('<!doctype html><title>fictional</title>'));
    bytes.set('dist-classroom-nitro/build-manifest.json', Buffer.from('{}\n'));
  }
  for (const [name, data] of bytes) { await mkdir(dirname(join(root, name)), { recursive: true }); await writeFile(join(root, name), data); }
  const files = Object.fromEntries([...bytes].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, data]) => [name, hash(data)]));
  const manifest = { schema: role === 'api' ? 'kdl.collection-api.release.v1' : 'kdl.collection-worker.release.v1', node: '>=24',
    release: 'releases/' + releaseId, entry: `releases/${releaseId}/${entryName}`, files, sha256: hash(JSON.stringify(files)),
    runtimeFiles: Object.keys(files), sourceOnlyFiles: [], coreSourceInputsHash: hash('fictional-common-core'), configuration: 'Fictional test files only.',
    ...(role === 'api' ? { publicDirectory: 'public', frontendManifestSha256: files['public/frontend-stage.json'], frontendStageId: hash('fictional-stage'),
      nitroManifestSha256: files['dist-classroom-nitro/build-manifest.json'] } : {}) };
  const manifestPath = join(root, 'release-manifest.json');
  const save = async () => { const data = Buffer.from(JSON.stringify(manifest, null, 2) + '\n'); await writeFile(manifestPath, data); return hash(data); };
  const ref = { releaseHome, releaseId, manifestSha256: await save() };
  return { role, ref, root, manifest, entryName, manifestPath, async reseal() { manifest.sha256 = hash(JSON.stringify(manifest.files)); ref.manifestSha256 = await save(); } };
}
export async function fictionalSelection({ metadata = true } = {}) {
  const api = await fictionalRuntimeRelease('api'), worker = await fictionalRuntimeRelease('worker');
  const privateRoot = await mkdtemp(join(tmpdir(), 'kdl-5-private-fictional-')), stateDirectory = join(privateRoot, 'state');
  await mkdir(stateDirectory);
  const binding = { origin: 'https://localhost:7443', stateDirectory, budgetPath: join(privateRoot, 'fictional-ledger.sqlite') };
  const pointer = { schema: 'kdl.managed-release.active.v1', api: api.ref, worker: worker.ref,
    ...(metadata ? { releaseId: '20261018010101000-' + randomUUID(), applicationManifestSha256: hash('fictional-application-manifest'),
      generation: 1, operationId: randomUUID(), selection: 'SELECTED', binding } : {}) };
  const pointerPath = join(privateRoot, 'active.json'), configPath = join(privateRoot, 'classification-paths.json');
  await writeFile(configPath, JSON.stringify({ databasePath: binding.budgetPath }));
  let pointerSha256;
  const save = async () => { const bytes = Buffer.from(JSON.stringify(pointer, null, 2) + '\n'); await writeFile(pointerPath, bytes); pointerSha256 = hash(bytes); return pointerSha256; };
  await save();
  const env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TASK_EXECUTION: 'external', KDL_TEAM_MODE: '1', KDL_ONLINE_CLASSROOMS: '1',
    KDL_CLASSROOM_NITRO: '1', KDL_DEPLOYMENT_ORIGIN: binding.origin, KDL_DEPLOYMENT_STATE_DIR: binding.stateDirectory, KDL_SHARED_CLASSIFICATION_CONFIG: configPath };
  return { api, worker, privateRoot, binding, pointer, pointerPath, configPath, env, get pointerSha256() { return pointerSha256; }, save,
    async config() { return JSON.parse(await readFile(configPath, 'utf8')); } };
}
