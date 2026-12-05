import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, copyFile, access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appRoot } from '../scripts/files.mjs';
import { verifyCollectionWorker } from '../scripts/build-collection-worker.mjs';

async function node(program) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^KDL_|API_KEY|TOKEN|SECRET|PASSWORD/i.test(key)));
  const child = spawn(process.execPath, ['--input-type=module', '-e', program], { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { output += bytes; });
  const code = await new Promise((yes, no) => { child.once('error', no); child.once('close', yes); });
  assert.equal(code, 0, output);
}
async function copied(t) {
  const manifest = await verifyCollectionWorker();
  const directory = await mkdtemp(resolve(appRoot, 'dist-collection-worker-test-'));
  const release = resolve(directory, manifest.release);
  for (const name of [...Object.keys(manifest.files), 'release-manifest.json']) {
    const target = resolve(release, name);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(resolve(appRoot, 'dist-collection-worker', manifest.release, name), target);
  }
  await copyFile(resolve(appRoot, 'dist-collection-worker/build-manifest.json'), resolve(directory, 'build-manifest.json'));
  t.diagnostic('Preserved copied worker release: ' + directory);
  return { directory, release, manifest };
}

test('separate immutable Node worker loads without node_modules, frontend or Nitro output', async t => {
  const f = await copied(t);
  await verifyCollectionWorker({ outputDirectory: f.directory });
  for (const name of ['node_modules', 'dist-classroom-nitro', 'dist-current-observation-nuxt']) await assert.rejects(access(resolve(f.release, name)), { code: 'ENOENT' });
  await node(`import assert from 'node:assert/strict';
    globalThis.fetch=()=>{throw Error('UNEXPECTED_PROVIDER_REQUEST');};
    const before=['uncaughtException','unhandledRejection','SIGINT','SIGTERM'].map(k=>process.listenerCount(k));
    const {verifyBackendCoreArtifacts}=await import(${JSON.stringify(pathToFileURL(resolve(f.release, 'backend/nitro/load-classroom-nitro.mjs')).href)});
    await verifyBackendCoreArtifacts();
    const {startCollectionWorker}=await import(${JSON.stringify(pathToFileURL(resolve(f.release, 'scripts/start-collection-worker.mjs')).href)});
    await assert.rejects(startCollectionWorker({}), /DEPLOYMENT_MODE_REQUIRED/);
    assert.deepEqual(['uncaughtException','unhandledRejection','SIGINT','SIGTERM'].map(k=>process.listenerCount(k)),before);
    console.log('ISOLATED_WORKER_CODE_LOADED');`);
});

test('worker release rejects changed generated executor before any provider or database startup', async t => {
  const f = await copied(t), target = resolve(f.release, 'backend/core/background-worker.mjs');
  await writeFile(target, await readFile(target, 'utf8') + '\n// stale artifact test\n');
  await assert.rejects(verifyCollectionWorker({ outputDirectory: f.directory }), /WORKER_ARTIFACT_CHANGED/);
  await node(`import assert from 'node:assert/strict';
    const {verifyBackendCoreArtifacts}=await import(${JSON.stringify(pathToFileURL(resolve(f.release, 'backend/nitro/load-classroom-nitro.mjs')).href)});
    await assert.rejects(verifyBackendCoreArtifacts(), /BACKEND_CORE_BUILD_STALE/);`);
});

test('worker release rejects extra unlisted runtime files', async t => {
  const f = await copied(t);
  await writeFile(resolve(f.release, 'unexpected.mjs'), 'throw Error("UNLISTED_FILE");\n');
  await assert.rejects(verifyCollectionWorker({ outputDirectory: f.directory }), /WORKER_ARTIFACT_FILES_CHANGED/);
});
