import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, dirname, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const receiptName = 'backend/core-build-manifest.json';
// This batch's selected compiler closure is fixed, not accepted from an
// arbitrary receipt. Keep every new authority/storage module in the copied
// source, emitted module and declaration checks below.
const takeoverModules = [
  'browser-stop-verification',
  'collection-backup-source-scope',
  'collection-system-backup',
  'takeover-preparation',
  'supervisor-lease',
  'runtime-admission',
  'recovery-admission',
  'runtime-handoff',
  'native-control-helper',
  'file-storage-fence',
  'managed-external-program',
];
const selectionModules = ['selection-journal', 'selection-stream'];

async function fixture(t) {
  await verifyBackendCoreArtifacts();
  const receipt = await readFile(resolve(app, receiptName));
  const manifest = JSON.parse(receipt);
  const entries = [...manifest.inputs, ...manifest.outputs];
  assert.equal(manifest.inputs.length, 141);
  assert.equal(manifest.outputs.length, 114);
  assert.equal(entries.length, 255);
  assert.equal(new Set(entries.map(item => item.path)).size, 255);
  assert.ok(manifest.inputs.some(item => item.path === 'contracts/selection-sync-contracts.ts'));
  assert.ok(manifest.inputs.some(item => item.path === 'backend/core/asr-journal.mts'));
  assert.ok(manifest.outputs.some(item => item.path === 'backend/core/asr-journal.mjs'));
  assert.ok(manifest.outputs.some(item => item.path === 'backend/core/asr-journal.d.mts'));
  for (const name of [...takeoverModules, ...selectionModules]) {
    assert.ok(manifest.inputs.some(item => item.path === 'backend/core/' + name + '.mts'));
    assert.ok(manifest.outputs.some(item => item.path === 'backend/core/' + name + '.mjs'));
    assert.ok(manifest.outputs.some(item => item.path === 'backend/core/' + name + '.d.mts'));
  }
  const root = await mkdtemp(join(tmpdir(), 'kdl-core-artifacts-fictional-'));
  const copiedApp = join(root, 'app');
  for (const item of entries) {
    const path = resolve(app, item.path), child = relative(app, path);
    assert.ok(child && !isAbsolute(child) && !child.startsWith('..'));
    assert.match(item.path, /\.(?:mts|mjs|ts|json)$/);
    const bytes = await readFile(path);
    assert.equal(hash(bytes), item.sha256, 'Source changed while copying the fixed compiler receipt.');
    const target = resolve(copiedApp, item.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await writeFile(resolve(copiedApp, receiptName), receipt);
  const runtime = await import(pathToFileURL(resolve(copiedApp, 'backend/nitro/load-classroom-nitro.mjs')).href);
  t.diagnostic('Preserved fictional copied fixture: ' + root);
  return {
    app: copiedApp, manifest, verify: runtime.verifyBackendCoreArtifacts,
    async saveManifest() {
      manifest.sourceInputsHash = hash(JSON.stringify(manifest.inputs));
      await writeFile(resolve(copiedApp, receiptName), JSON.stringify(manifest, null, 2) + '\n');
    },
  };
}

test('Node-only production validator accepts the fixed 255-file copied app without Nitro, Nuxt or databases', async t => {
  const f = await fixture(t);
  await assert.doesNotReject(f.verify());
  await assert.rejects(readFile(resolve(f.app, 'dist-classroom-nitro/build-manifest.json')), { code: 'ENOENT' });
});

for (const [label, path] of [
  ['changed TypeScript with old JavaScript', 'backend/core/online-classroom-api.mts'],
  ['changed generated JavaScript', 'backend/core/online-classroom-service.mjs'],
  ['changed generated declaration', 'backend/nitro/bridge.d.mts'],
  ['changed shared material source', 'backend/core/shared-material-store.mts'],
  ['changed interview store source', 'backend/core/interview-store.mts'],
  ['changed interview API JavaScript', 'backend/core/interview-api.mjs'],
  ['changed interview service declaration', 'backend/core/interview-service.d.mts'],
  ['changed evidence store source', 'backend/core/evidence-store.mts'],
  ['changed guidance store JavaScript', 'backend/core/guidance-store.mjs'],
  ['changed classroom guidance declaration', 'backend/core/classroom-guidance.d.mts'],
  ['changed authoritative ASR limits', 'config/asr.mjs'],
  ['changed generated ASR declaration', 'config/asr.d.mts'],
  ['changed release integrity source', 'backend/core/release-integrity.mts'],
  ['changed release activation output', 'backend/core/release-activation.mjs'],
  ['changed frontend publication source', 'backend/core/frontend-publication.mts'],
  ['changed frontend stage output', 'backend/core/frontend-stage.mjs'],
  ['changed frontend release declaration', 'backend/core/frontend-release.d.mts'],
  ['changed durable ASR journal source', 'backend/core/asr-journal.mts'],
  ['changed durable ASR journal output', 'backend/core/asr-journal.mjs'],
  ['changed durable ASR journal declaration', 'backend/core/asr-journal.d.mts'],
  ['changed writer maintenance source', 'backend/core/writer-maintenance.mts'],
  ['changed writer maintenance generated output', 'backend/core/writer-maintenance.mjs'],
  ['changed first-text ACK declaration', 'backend/core/asr-first-text-ack.d.mts'],
  ['changed consistent backup source', 'backend/core/collection-consistent-backup.mts'],
  ['changed consistent backup generated output', 'backend/core/collection-consistent-backup.mjs'],
  ['changed writer inventory source', 'backend/core/writer-inventory.mts'],
  ['changed external writer verification source', 'backend/core/external-writer-verification.mts'],
  ['changed stop verification generated module', 'backend/core/writer-stop-verification.mjs'],
  ['changed SQLite storage fence generated output', 'backend/core/sqlite-storage-fence.mjs'],
  ['changed recovery isolation source', 'backend/core/recovery-isolation.mts'],
  ['changed recovery rehearsal generated module', 'backend/core/collection-recovery-rehearsal.mjs'],
  ['changed cohort backup generated declaration', 'backend/core/collection-cohort-backup.d.mts'],
  ['changed selection snapshot and delta contract', 'contracts/selection-sync-contracts.ts'],
  ...selectionModules.flatMap(name => [
    ['changed ' + name + ' source', 'backend/core/' + name + '.mts'],
    ['changed ' + name + ' generated output', 'backend/core/' + name + '.mjs'],
    ['changed ' + name + ' generated declaration', 'backend/core/' + name + '.d.mts'],
  ]),
  ...takeoverModules.flatMap(name => [
    ['changed ' + name + ' source', 'backend/core/' + name + '.mts'],
    ['changed ' + name + ' generated output', 'backend/core/' + name + '.mjs'],
  ]),
]) test('production validator rejects ' + label, async t => {
  const f = await fixture(t), target = resolve(f.app, path);
  await writeFile(target, Buffer.concat([await readFile(target), Buffer.from('\n// fictional stale artifact\n')]));
  await assert.rejects(f.verify(), /BACKEND_CORE_BUILD_STALE/);
});

test('production validator rejects a missing generated declaration', async t => {
  const f = await fixture(t);
  await unlink(resolve(f.app, 'backend/core/online-classroom-store.d.mts'));
  await assert.rejects(f.verify(), { code: 'ENOENT' });
});

test('production validator rejects a missing generated ASR declaration', async t => {
  const f = await fixture(t);
  await unlink(resolve(f.app, 'config/asr.d.mts'));
  await assert.rejects(f.verify(), { code: 'ENOENT' });
});

test('production validator rejects a missing generated interview store', async t => {
  const f = await fixture(t);
  await unlink(resolve(f.app, 'backend/core/interview-store.mjs'));
  await assert.rejects(f.verify(), { code: 'ENOENT' });
});

test('production validator rejects a missing generated stage rule', async t => {
  const f = await fixture(t);
  await unlink(resolve(f.app, 'backend/core/stage-guidance.mjs'));
  await assert.rejects(f.verify(), { code: 'ENOENT' });
});

for (const name of [...takeoverModules, ...selectionModules]) test('production validator rejects a missing generated ' + name + ' module', async t => {
  const f = await fixture(t);
  await unlink(resolve(f.app, 'backend/core/' + name + '.mjs'));
  await assert.rejects(f.verify(), { code: 'ENOENT' });
});

for (const field of ['inputs', 'outputs']) {
  test('production validator rejects omitted ' + field + ' even after receipt hash is recomputed', async t => {
    const f = await fixture(t);
    f.manifest[field].pop();
    await f.saveManifest();
    await assert.rejects(f.verify(), /BACKEND_CORE_MANIFEST_INVALID/);
  });
  test('production validator rejects escaping ' + field + ' before reading outside the copied app', async t => {
    const f = await fixture(t);
    f.manifest[field][0].path = '../outside-not-read.key';
    await f.saveManifest();
    await assert.rejects(f.verify(), /BACKEND_CORE_MANIFEST_INVALID/);
  });
  test('production validator rejects duplicate ' + field + ' despite unchanged entry count', async t => {
    const f = await fixture(t);
    f.manifest[field][1] = { ...f.manifest[field][0] };
    await f.saveManifest();
    await assert.rejects(f.verify(), /BACKEND_CORE_MANIFEST_INVALID/);
  });
}

test('production validator rejects a compiler version inconsistent with the locked package', async t => {
  const f = await fixture(t), path = 'package-lock.json';
  const lock = JSON.parse(await readFile(resolve(f.app, path), 'utf8'));
  lock.packages['node_modules/typescript'].version = '0.0.0-fictional';
  const bytes = Buffer.from(JSON.stringify(lock));
  await writeFile(resolve(f.app, path), bytes);
  f.manifest.inputs.find(item => item.path === path).sha256 = hash(bytes);
  await f.saveManifest();
  await assert.rejects(f.verify(), /BACKEND_CORE_VERSION_LOCK_MISMATCH/);
});

test('production validator rejects a compiler receipt with a different TypeScript version', async t => {
  const f = await fixture(t);
  f.manifest.typescript = '0.0.0-fictional';
  await f.saveManifest();
  await assert.rejects(f.verify(), /BACKEND_CORE_VERSION_LOCK_MISMATCH/);
});

test('production validator rejects a changed source-input hash', async t => {
  const f = await fixture(t);
  f.manifest.sourceInputsHash = '0'.repeat(64);
  await writeFile(resolve(f.app, receiptName), JSON.stringify(f.manifest));
  await assert.rejects(f.verify(), /BACKEND_CORE_MANIFEST_INVALID/);
});

test('production validator rejects an unsupported compiler receipt schema', async t => {
  const f = await fixture(t);
  f.manifest.schema = 'kdl.backend.core-build.invalid';
  await f.saveManifest();
  await assert.rejects(f.verify(), /BACKEND_CORE_MANIFEST_INVALID/);
});
