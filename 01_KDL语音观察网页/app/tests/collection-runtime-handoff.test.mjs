import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import https from 'node:https';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { runtimeHandoffFixture, denyFictionalExternalRequests } from './fixtures/runtime-handoff.mjs';
import { createCollectionRuntimeAdmission, withCollectionRuntimeAdmission, collectionRuntimeAdmissionStatus, transferCollectionRuntimeAdmission,
  assertCollectionRuntimeActive, claimCollectionRuntimeRole, stopCollectionRuntimeAdmission } from '../backend/core/runtime-admission.mjs';
import { collectionRuntimeAdmissionPort, collectionRuntimeBusinessAllowed } from '../backend/core/runtime-admission.mjs';
import { handoffCollectionRuntime, assertCommittedHandoff, readLiveCommittedHandoff } from '../backend/core/runtime-handoff.mjs';
import { beginCollectionWrite, withFrozenRead, assertCollectionAdmission, joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';
import { prepareCollectionTakeover } from '../backend/core/takeover-preparation.mjs';

async function prepare(f, selection) {
  return prepareCollectionTakeover({ stop: f.stop, selection, backupDirectory: join(f.home, 'final-backup'), recoveryDirectory: join(f.home, 'final-recovery') });
}

function request(f, path) {
  return new Promise((resolve, reject) => {
    const url = new URL(f.origin), req = https.get({ host: '127.0.0.1', port: Number(url.port), servername: 'localhost', ca: f.certificate.ca, agent: false, path,
      headers: { host: url.host, origin: f.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie: 'kdl_team=' + f.account.token } }, res => {
      const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    }); req.on('error', reject); req.setTimeout(10000, () => req.destroy(Error('FICTIONAL_HANDOFF_HTTPS_TIMEOUT')));
  });
}

test('copied reports and capabilities cannot mint or invoke runtime admission; unknown inventory rows remain blockers', async t => {
  const f = await runtimeHandoffFixture(t, { freeze: false });
  f.registry.register({ operationId: 'offline-enroll', participant: { id: 'offline-original', kind: 'offline-device', protocol: 'unmanaged', origin: f.origin, profileId: 'old-profile' } });
  await f.prepare(); const selection = await f.selection();
  await assert.rejects(createCollectionRuntimeAdmission({ stop: f.stop, binding: selection.binding, expectedGeneration: 0 }), { code: 'STOP_VERIFICATION_BLOCKED' });
  for (const fake of [{}, { schema: 'kdl.collection.runtime-admission.v1' }, { status: 'ENUMERATED_STOP_VERIFIED' }]) {
    assert.throws(() => withCollectionRuntimeAdmission(fake, () => assertCollectionAdmission(f.stateDirectory)), { code: 'COLLECTION_RUNTIME_ADMISSION_INVALID' });
    assert.throws(() => assertCommittedHandoff(fake, { operationId: f.operationId }), { code: 'COLLECTION_HANDOFF_COMPLETION_INVALID' });
  }
  assert.equal(f.maintenance.status().phase, 'frozen'); assert.equal(f.ledger()[0].status, 'unknown');
});

test('a foreign state root and raw file/SQL fences cannot bypass recovery admission or qualify as stopped owners', async t => {
  const f = await runtimeHandoffFixture(t), selection = await f.selection();
  await assert.rejects(createCollectionRuntimeAdmission({ stop: f.stop, binding: { ...selection.binding, stateDirectory: join(f.home, 'foreign-state') }, expectedGeneration: 0 }), { code: 'COLLECTION_RECOVERY_ADMISSION_INVALID' });
  await assert.rejects(createCollectionRuntimeAdmission({ stop: { ...f.stop, sqliteProof: {} }, binding: selection.binding, expectedGeneration: 0 }), { code: 'COLLECTION_TAKEOVER_REQUIRES_STOPPED_OWNERS' });
});

test('missing or JSON-copied final backup preparation leaves the source frozen and cannot select a release', async t => {
  const f = await runtimeHandoffFixture(t), selection = await f.selection(), original = f.ledger();
  for (const preparation of [undefined, { schema: 'kdl.collection.takeover-preparation.v1' }, { status: 'TAKEOVER_BACKUP_AND_RECOVERY_VERIFIED' }]) {
    await assert.rejects(handoffCollectionRuntime({ selection, stop: f.stop, env: f.env, preparation }), { code: 'TAKEOVER_PREPARATION_REQUIRED' });
    assert.equal(f.maintenance.status().phase, 'frozen'); assert.deepEqual(f.ledger(), original);
  }
  await assert.rejects(readFile(join(f.controlDirectory, 'active.json')), { code: 'ENOENT' });
});

test('handoff never exposes a running gap; frozen readers block transfer and plain old entry admission remains closed', async t => {
  const f = await runtimeHandoffFixture(t), selection = await f.selection();
  const { preparation } = await prepare(f, selection);
  const admission = await createCollectionRuntimeAdmission({ stop: f.stop, binding: selection.binding, expectedGeneration: 0, selection, preparation });
  await withFrozenRead(f.proof, async () => { assert.throws(() => transferCollectionRuntimeAdmission(admission, 'a'.repeat(64)), { code: 'MAINTENANCE_BACKUP_IN_PROGRESS' }); });
  assert.equal(f.maintenance.status().phase, 'frozen'); transferCollectionRuntimeAdmission(admission, 'a'.repeat(64));
  assert.equal(f.maintenance.status().phase, 'handoff');
  assert.throws(() => beginCollectionWrite(f.stateDirectory), { code: 'COLLECTION_MAINTENANCE_BUSY' });
  assert.throws(() => assertCollectionRuntimeActive(admission), { code: 'COLLECTION_RUNTIME_NOT_ACTIVE' });
  const port = collectionRuntimeAdmissionPort(admission, { role: 'worker', root: f.home, manifestSha256: 'b'.repeat(64), pointerSha256: 'a'.repeat(64), generation: 1 });
  const originalRealpath = fs.realpathSync; let filesystemChecks = 0;
  fs.realpathSync = (...args) => { filesystemChecks++; return originalRealpath(...args); }; syncBuiltinESMExports();
  try {
    withCollectionRuntimeAdmission(admission, () => {
      filesystemChecks = 0;
      for (let index = 0; index < 32; index++) assert.throws(() => collectionRuntimeBusinessAllowed(f.stateDirectory), { code: 'COLLECTION_RUNTIME_NOT_ACTIVE' });
      assert.equal(filesystemChecks, 0, 'preparing business admission is already forbidden and must not run native proof checks');
    });
    filesystemChecks = 0;
    for (let index = 0; index < 32; index++) assert.throws(() => port.business(f.stateDirectory), { code: 'COLLECTION_RUNTIME_NOT_ACTIVE' });
    assert.equal(filesystemChecks, 0, 'the verified package bridge must also reject preparing claims before native proof checks');
  } finally { fs.realpathSync = originalRealpath; syncBuiltinESMExports(); }
  claimCollectionRuntimeRole(admission, 'api'); assert.throws(() => claimCollectionRuntimeRole(admission, 'api'), { code: 'COLLECTION_RUNTIME_ROLE_CONFLICT' });
  assert.throws(() => assertCollectionAdmission(f.stateDirectory), { code: 'COLLECTION_MAINTENANCE_BUSY' });
  await stopCollectionRuntimeAdmission(admission); assert.equal(f.ledger().length, 1);
});

test('real immutable packages prepare both actual roles, commit once, serve the existing HTTPS contract and retain original unknown budget', async t => {
  const f = await runtimeHandoffFixture(t), selection = await f.selection(), original = f.ledger();
  const calls = denyFictionalExternalRequests(t);
  const { preparation } = await prepare(f, selection);
  const result = await handoffCollectionRuntime({ selection, stop: f.stop, env: f.env, preparation,
    onStage: stage => process.stderr.write(JSON.stringify({ fixtureStage: stage }) + '\n') }); t.after(() => result.stop());
  assert.equal(result.status, 'OWNED_COLLECTION_RUNTIME_ACTIVE'); assert.equal(result.api.status, 'MANAGED_RELEASE_PREPARED'); assert.equal(result.worker.status, 'MANAGED_RELEASE_PREPARED');
  assert.equal(result.api.liveReceipt, undefined); assert.equal(result.worker.liveReceipt, undefined);
  assert.equal((await request(f, '/api/online/workspace')).status, 200);
  assert.equal(f.maintenance.status().phase, 'handoff'); assert.throws(() => joinCollectionWriters(f.stateDirectory, 'old-unapproved-entry'), { code: 'COLLECTION_MAINTENANCE_BUSY' });
  assert.deepEqual(f.ledger(), original); assert.equal(calls.total, 0); assert.equal(calls.providerSubmit, 0); assert.equal(calls.providerQuery, 0);
  const committed = assertCommittedHandoff(result.completion, { operationId: f.operationId, generation: 1, origin: f.origin, budgetPath: f.budgetPath });
  assert.match(committed.completionId, /^[a-f0-9]{48}$/); assert.match(committed.completionSha256, /^[a-f0-9]{64}$/); assert.equal(committed.targetManifestSha256, selection.target.manifestSha256);
  assert.equal(readLiveCommittedHandoff({ controlDirectory: f.controlDirectory, operationId: f.operationId }), result.completion);
  assert.throws(() => assertCommittedHandoff(JSON.parse(JSON.stringify(result.completion)), { operationId: f.operationId }), { code: 'COLLECTION_HANDOFF_COMPLETION_INVALID' });
  await assert.rejects(handoffCollectionRuntime({ selection, stop: f.stop, env: f.env, preparation }), { code: 'COLLECTION_HANDOFF_NEEDS_RECONCILE' });
  await result.stop(); assert.throws(() => readLiveCommittedHandoff({ controlDirectory: f.controlDirectory, operationId: f.operationId }), { code: 'COLLECTION_RUNTIME_ADMISSION_INVALID' });
  assert.deepEqual(f.ledger(), original); assert.equal(calls.total, 0);
});

test('worker readiness failure closes the prepared API, preserves the original operation and unknown charge, and never reopens old admission', async t => {
  const calls = denyFictionalExternalRequests(t);
  const f = await runtimeHandoffFixture(t), selection = await f.selection(), original = f.ledger(), { preparation } = await prepare(f, selection);
  const env = { ...f.env }; delete env.KDL_SHARED_DEEPSEEK_KEY;
  await assert.rejects(handoffCollectionRuntime({ selection, stop: f.stop, env, preparation }), { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_KEY_REQUIRED' });
  assert.equal(f.maintenance.status().phase, 'handoff'); assert.ok(f.maintenance.status().participants.every(row => row.status === 'stopped'));
  assert.throws(() => assertCollectionAdmission(f.stateDirectory), { code: 'COLLECTION_MAINTENANCE_BUSY' }); assert.deepEqual(f.ledger(), original);
  const db = new DatabaseSync(join(f.controlDirectory, '.collection-runtime-handoff.sqlite'), { readOnly: true });
  try { assert.equal(db.prepare('SELECT phase FROM handoffs WHERE operation_id=?').get(f.operationId).phase, 'NEEDS_RECONCILE'); } finally { db.close(); }
  assert.throws(() => readLiveCommittedHandoff({ controlDirectory: f.controlDirectory, operationId: f.operationId }), { code: 'COLLECTION_HANDOFF_LIVE_OWNER_REQUIRED' });
  await assert.rejects(request(f, '/readyz'), error => ['ECONNREFUSED','ECONNRESET'].includes(error.code));
  assert.equal(calls.total, 0);
});
