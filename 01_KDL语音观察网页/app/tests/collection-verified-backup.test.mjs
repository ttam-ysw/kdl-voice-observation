import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { openWriterMaintenance, joinCollectionWriters, withCollectionWrite } from '../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { createCollectionCohortBackup, createVerifiedCollectionCohortBackup, verifyCollectionCohortBackup, restoreCollectionCohortBackup } from '../backend/core/collection-cohort-backup.mjs';
import { collectionRecoveryHoldName, verifyCollectionRecoveryHold } from '../backend/core/recovery-isolation.mjs';
import { runCollectionMaintenance } from '../scripts/collection-maintenance.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const origin = 'https://fictional.invalid', dataNamespace = 'fictional-verified-capture-6e';
const writerFixture = fileURLToPath(new URL('./fixtures/unmanaged-sqlite-writer.mjs', import.meta.url));
const schemas = {
  'online-classrooms.sqlite': 'CREATE TABLE online_state(id INTEGER PRIMARY KEY,revision INTEGER,data TEXT)',
  'shared-materials.sqlite': 'CREATE TABLE shared_materials(capture_id TEXT PRIMARY KEY,class_id TEXT,author_id TEXT,source_key TEXT UNIQUE,metadata TEXT,audio BLOB,source_signature TEXT);CREATE TABLE shared_revision_receipts(capture_id TEXT,actor TEXT,operation_id TEXT,signature TEXT,PRIMARY KEY(capture_id,actor,operation_id))',
  'online-interviews.sqlite': 'CREATE TABLE interviews(id TEXT PRIMARY KEY,class_id TEXT,author_id TEXT,data TEXT);CREATE TABLE interview_chunks(interview_id TEXT,id TEXT,sequence INTEGER,metadata TEXT,audio BLOB,PRIMARY KEY(interview_id,id));CREATE TABLE interview_receipts(actor TEXT,operation_id TEXT,signature TEXT,response TEXT,PRIMARY KEY(actor,operation_id));CREATE TABLE interview_voiceprints(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE interview_outline(id INTEGER PRIMARY KEY,data TEXT);CREATE TABLE interview_provider_events(interview_id TEXT,event_id TEXT,data TEXT,PRIMARY KEY(interview_id,event_id));CREATE TABLE interview_classification_jobs(id TEXT PRIMARY KEY,interview_id TEXT,turn_id TEXT,binding TEXT,status TEXT,data TEXT);CREATE TABLE interview_followup_jobs(id TEXT PRIMARY KEY,interview_id TEXT,binding TEXT,status TEXT,data TEXT)',
  'online-evidence.sqlite': 'CREATE TABLE evidence_heads(material_id TEXT PRIMARY KEY,revision INTEGER,current_batch_id TEXT);CREATE TABLE evidence_batches(id TEXT PRIMARY KEY,material_id TEXT,revision INTEGER,payload TEXT);CREATE TABLE evidence_receipts(material_id TEXT,actor_id TEXT,operation_id TEXT,signature TEXT,PRIMARY KEY(material_id,actor_id,operation_id));CREATE TABLE evidence_jobs(id TEXT PRIMARY KEY,material_id TEXT,actor_id TEXT,status TEXT,payload TEXT)',
  'classroom-guidance.sqlite': 'CREATE TABLE guidance_states(class_id TEXT,actor_id TEXT,data TEXT,PRIMARY KEY(class_id,actor_id));CREATE TABLE guidance_jobs(id TEXT PRIMARY KEY,class_id TEXT,actor_id TEXT,binding TEXT,status TEXT,data TEXT);CREATE TABLE guidance_receipts(class_id TEXT,actor_id TEXT,operation_id TEXT,signature TEXT,PRIMARY KEY(class_id,actor_id,operation_id))',
  '.collection-asr-jobs.sqlite': 'CREATE TABLE asr_jobs(ticket TEXT PRIMARY KEY,client_key TEXT UNIQUE,generation_key TEXT UNIQUE,payload TEXT)',
};
async function absent(path) { await assert.rejects(lstat(path), { code: 'ENOENT' }); }
async function fixture(t, { mismatchedRuntime = false, device, externalPaths = 0, externalFile = false, frozen = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'kdl-6e-strict-capture-fictional-')), stateDirectory = join(home, 'state'); await mkdir(stateDirectory);
  for (const [name, sql] of Object.entries(schemas)) {
    const db = new DatabaseSync(join(stateDirectory, name)); db.exec('PRAGMA journal_mode=WAL;' + sql);
    if (name === 'online-classrooms.sqlite') db.prepare('INSERT INTO online_state VALUES(1,0,?)').run(JSON.stringify({ schema: 'kdl.online.store.v1', classes: [], roles: [], rosters: [], invitations: [], receipts: [], audit: [] }));
    db.close();
  }
  await writeFile(join(stateDirectory, 'team-members.json'), JSON.stringify({ version: 1, members: [] }));
  await writeFile(join(stateDirectory, 'authorization.json'), JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true, scope: 'kdl-team-classroom-trial', batchId: randomUUID(), issuedAt: '2020-01-01T00:00:00.000Z', expiresAt: '2020-01-02T00:00:00.000Z', maxCalls: 5, maxDurationMs: 25000 }));
  await mkdir(join(stateDirectory, 'dispatch'));
  const inventory = { stateDirectory }, maintenance = openWriterMaintenance({ inventory, dataNamespace, origin });
  const participant = joinCollectionWriters(stateDirectory, 'fictional-capture-runtime');
  participant.stopped();
  const registryOptions = { directory: join(home, 'inventory-control'), stateDirectory, dataNamespace, origin };
  const registry = openWriterInventory(registryOptions);
  registry.register({ operationId: 'register-original-owner', participant: { id: mismatchedRuntime ? 'unrelated-owner' : participant.id, kind: 'managed-runtime', protocol: 'collection-writer-v1' } });
  if (device) registry.register({ operationId: 'register-device', participant: { id: 'original-device', kind: device, protocol: device === 'legacy-client' ? 'legacy-bridge-v1' : 'nuxt-fence-v1', origin, profileId: 'original-profile' } });
  const paths = [];
  for (let i = 0; i < externalPaths; i++) {
    const path = join(home, `original-external-${i}.sqlite`), db = new DatabaseSync(path);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE fixture_budget(id INTEGER PRIMARY KEY,reserved_usd REAL,status TEXT); INSERT INTO fixture_budget VALUES(1,0.125,'unknown')"); db.close(); paths.push(path);
  }
  if (paths.length) registry.register({ operationId: 'register-external', participant: { id: 'original-external', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: paths } });
  if (externalFile) registry.register({ operationId: 'register-external-file', participant: { id: 'external-file-owner', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [join(stateDirectory, 'authorization.json')] } });
  const operationId = 'original-verified-capture', review = registry.beginReview({ operationId }), proof = frozen ? await maintenance.freeze({ operationId, timeoutMs: 2000 }) : undefined;
  t.after(() => { maintenance.close(); registry.close(); });
  return { home, inventory, stateDirectory, maintenance, registry, registryOptions, participant, review, proof, paths,
    request: { proof, review, targetDirectory: join(home, 'verified-backup'), externalSqlitePaths: paths } };
}
async function unmanaged(t, path) {
  const child = spawn(process.execPath, [writerFixture, path], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
  let next = 0, stderr = '', stopped = false; const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    child.on('message', message => {
      if (message.ready) resolve();
      else { pending.get(message.id)?.resolve(message); pending.delete(message.id); }
    });
    child.on('error', reject); child.on('exit', code => {
      stopped = true; if (code !== 0) reject(Error('unmanaged fixture failed: ' + stderr));
      for (const item of pending.values()) item.reject(Error('unmanaged fixture exited')); pending.clear();
    });
  });
  child.stderr.on('data', bytes => { stderr += bytes; });
  const request = action => new Promise((resolve, reject) => {
    if (!child.connected) { reject(Error('fixture disconnected')); return; }
    const id = ++next; pending.set(id, { resolve, reject }); child.send({ id, action });
  });
  t.after(async () => { if (!stopped && child.connected) await request('close'); if (!stopped) await new Promise(resolve => child.once('close', resolve)); });
  await ready; return { request, child };
}

test('strict capture uses the actual original owner and one SQL fence, preserves v1 and returns no reusable authority', async t => {
  const f = await fixture(t, { externalPaths: 1 }), child = await unmanaged(t, f.paths[0]), before = (await child.request('read')).result;
  const saved = await createVerifiedCollectionCohortBackup(f.request), checked = await verifyCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  assert.equal(checked.manifest.schema, 'kdl.collection.cohort-backup.v1'); assert.equal(checked.manifest.scope, 'enumerated-inventory-partial');
  assert.equal(checked.manifest.wholeSystemConsistency, false); assert.equal(checked.manifest.remoteContinuingQuiescence, false);
  assert.equal(Object.hasOwn(checked.manifest, 'captureVerification'), false);
  assert.equal(saved.captureVerification.status, 'ENUMERATED_CAPTURE_VERIFIED');
  assert.equal(saved.captureVerification.operationId, f.review.operationId); assert.equal(saved.captureVerification.epoch, f.review.epoch);
  assert.equal(saved.captureVerification.rosterSha256, f.review.rosterSha256);
  assert.equal(saved.captureVerification.verifiedWhileLocked, true); assert.equal(saved.captureVerification.proofLifetime, 'capture-callback-only');
  for (const field of ['liveProofHeld', 'liveAuthority', 'wholeSystemConsistency', 'remoteContinuingQuiescence', 'productionSelected', 'automaticRetry']) assert.equal(saved.captureVerification[field], false);
  assert.equal(saved.captureVerification.inspectionOnly, true); assert.equal(f.maintenance.status().phase, 'frozen');
  assert.deepEqual((await child.request('read')).result, before); assert.equal((await child.request('attempt')).ok, true);
});

test('strict capture refuses an unrelated runtime before target creation while the original partial API stays compatible', async t => {
  const f = await fixture(t, { mismatchedRuntime: true });
  await assert.rejects(createVerifiedCollectionCohortBackup(f.request), { code: 'STOP_VERIFICATION_BLOCKED' }); await absent(f.request.targetDirectory);
  const old = await createCollectionCohortBackup({ ...f.request, targetDirectory: join(f.home, 'original-partial-backup') });
  assert.equal(old.manifest.wholeSystemConsistency, false); assert.equal(Object.hasOwn(old, 'captureVerification'), false);
  await verifyCollectionCohortBackup({ directory: old.directory, expectedManifestSha256: old.manifestSha256 });
});

for (const device of ['managed-browser', 'offline-device', 'legacy-client']) test(`strict capture does not discard an unresolved ${device} to make backup pass`, async t => {
  const f = await fixture(t, { device });
  await assert.rejects(createVerifiedCollectionCohortBackup(f.request), error => error.code === 'STOP_VERIFICATION_BLOCKED' && error.report.participants.some(value => value.participantId === 'original-device' && value.state === 'blocked'));
  await absent(f.request.targetDirectory); assert.equal(f.registry.status().participants.length, 2);
});

test('every registered external database must be included; an omitted original resource prevents output', async t => {
  const f = await fixture(t, { externalPaths: 2 });
  await assert.rejects(createVerifiedCollectionCohortBackup({ ...f.request, externalSqlitePaths: [f.paths[0]] }), { code: 'STOP_VERIFICATION_BLOCKED' });
  await absent(f.request.targetDirectory);
  const first = new DatabaseSync(f.paths[0]); try { first.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE; ROLLBACK'); } finally { first.close(); }
});

test('an existing external child write transaction prevents capture without creating a backup target', async t => {
  const f = await fixture(t, { externalPaths: 1 }), child = await unmanaged(t, f.paths[0]);
  assert.equal((await child.request('begin')).ok, true);
  await assert.rejects(createVerifiedCollectionCohortBackup(f.request), { code: 'SQLITE_STORAGE_FENCE_BUSY' }); await absent(f.request.targetDirectory);
  assert.equal((await child.request('rollback')).ok, true);
  const saved = await createVerifiedCollectionCohortBackup(f.request); assert.equal(saved.captureVerification.verifiedWhileLocked, true);
});

test('an arbitrary authorization-file writer is not certified by SQL locks on neighboring databases', async t => {
  const f = await fixture(t, { externalFile: true }), before = await readFile(join(f.stateDirectory, 'authorization.json'));
  await assert.rejects(createVerifiedCollectionCohortBackup(f.request), error => error.code === 'STOP_VERIFICATION_BLOCKED' && error.report.participants.some(value => value.codes.includes('EXTERNAL_FILE_WRITES_UNPROVEN')));
  await absent(f.request.targetDirectory); assert.deepEqual(await readFile(join(f.stateDirectory, 'authorization.json')), before);
});

test('strict capture rejects copied, stale and released capabilities without creating an output', async t => {
  const f = await fixture(t);
  await assert.rejects(createVerifiedCollectionCohortBackup({ ...f.request, review: JSON.parse(JSON.stringify(f.review)) }), { code: 'WRITER_INVENTORY_PROOF_INVALID' }); await absent(f.request.targetDirectory);
  await assert.rejects(createVerifiedCollectionCohortBackup({ ...f.request, proof: JSON.parse(JSON.stringify(f.proof)) }), { code: 'MAINTENANCE_PROOF_INVALID' }); await absent(f.request.targetDirectory);
  f.maintenance.release(f.proof);
  await assert.rejects(createVerifiedCollectionCohortBackup(f.request), { code: 'MAINTENANCE_LIVE_PROOF_LOST' }); await absent(f.request.targetDirectory);
  f.registry.beginReview({ operationId: 'new-review-round' });
  await assert.rejects(createVerifiedCollectionCohortBackup(f.request), { code: 'WRITER_INVENTORY_REVIEW_STALE' }); await absent(f.request.targetDirectory);
});

test('strict capture runtime input refuses stopped flags and alternate proof descriptions', async t => {
  const f = await fixture(t);
  for (const input of [null, [], {}, { ...f.request, stopped: true }, { ...f.request, liveProofHeld: true }]) {
    await assert.rejects(createVerifiedCollectionCohortBackup(input), { code: 'COHORT_BACKUP_ARGUMENT_INVALID' });
  }
  await absent(f.request.targetDirectory);
});

test('cohort restore persists outer and backend isolation before any restored data can run', async t => {
  const f = await fixture(t), saved = await createVerifiedCollectionCohortBackup(f.request), targetDirectory = join(f.home, 'isolated-restoration');
  const restored = await restoreCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory });
  await verifyCollectionRecoveryHold({ directory: targetDirectory, sourceManifestSha256: saved.manifestSha256, kind: 'cohort' });
  await verifyCollectionRecoveryHold({ directory: join(targetDirectory, 'backend-restore'), sourceManifestSha256: saved.manifest.backend.manifestSha256, kind: 'backend' });
  assert.equal(restored.automaticallyStarted, false); assert.equal(restored.authorityRestored, false); assert.equal(restored.browserStorageModified, false);
  assert.throws(() => withCollectionWrite(restored.backendStateDirectory, () => assert.fail('restored state became writable')), { code: 'COLLECTION_RECOVERY_ISOLATED' });
  const authorization = JSON.parse(await readFile(join(restored.backendStateDirectory, 'authorization.json'), 'utf8')); assert.equal(authorization.authorized, true);
  const before = sha(await readFile(join(restored.backendStateDirectory, 'online-classrooms.sqlite')));
  await assert.rejects(restoreCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory }));
  assert.equal(sha(await readFile(join(restored.backendStateDirectory, 'online-classrooms.sqlite'))), before);
  const hold = JSON.parse(await readFile(join(targetDirectory, collectionRecoveryHoldName), 'utf8')); assert.equal(hold.status, 'ISOLATED');
});

test('cohort verification rechecks payload bytes that change after the first tree hash and SQL validation', async t => {
  const f = await fixture(t, { externalPaths: 1 }), saved = await createVerifiedCollectionCohortBackup(f.request);
  const backendManifest = join(saved.directory, 'backend', 'collection-consistent-backup.json');
  const externalPayload = join(saved.directory, 'external', '0001.sqlite');
  const originalReadFile = fsPromises.readFile; let backendReads = 0, mutated = false;
  const reader = t.mock.method(fsPromises, 'readFile', async (path, ...options) => {
    const data = await originalReadFile(path, ...options);
    // Initial tree hashing reads this manifest first. The next read starts the
    // nested backend verification after the external SQL payload was validated.
    if (String(path) === backendManifest && ++backendReads === 2) {
      const db = new DatabaseSync(externalPayload);
      try { db.exec("UPDATE fixture_budget SET status='changed-after-initial-verification' WHERE id=1"); mutated = true; } finally { db.close(); }
    }
    return data;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(verifyCollectionCohortBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 }), { code: 'COHORT_BACKUP_FILES_CHANGED' });
    assert.equal(mutated, true);
  } finally { reader.mock.restore(); syncBuiltinESMExports(); }
});

test('strict maintenance CLI preserves the original operation, review epoch and expected revision', async t => {
  const f = await fixture(t, { frozen: false, externalPaths: 1 }), child = await unmanaged(t, f.paths[0]);
  const request = { action: 'cohort-backup-verified', registry: f.registryOptions, inventory: f.inventory, dataNamespace, origin,
    operationId: f.review.operationId, expectedRevision: f.review.revision, targetDirectory: f.request.targetDirectory, externalSqlitePaths: f.paths };
  await assert.rejects(runCollectionMaintenance({ ...request, expectedRevision: f.review.revision + 1 }), { code: 'WRITER_INVENTORY_REVISION_CONFLICT' });
  await absent(request.targetDirectory); assert.equal(f.maintenance.status().phase, 'running');
  const saved = await runCollectionMaintenance(request);
  assert.equal(saved.manifest.review.operationId, f.review.operationId); assert.equal(saved.manifest.review.epoch, f.review.epoch);
  assert.equal(saved.manifest.review.revision, f.review.revision); assert.equal(saved.manifest.review.rosterSha256, f.review.rosterSha256);
  assert.equal(saved.captureVerification.liveProofHeld, false); assert.equal(saved.captureVerification.liveAuthority, false);
  assert.equal(saved.captureVerification.verifiedWhileLocked, true); assert.equal(f.maintenance.status().phase, 'frozen');
  assert.equal((await child.request('attempt')).ok, true);
});

test('strict maintenance CLI cannot silently omit one of a registered external writer\'s original databases', async t => {
  const f = await fixture(t, { frozen: false, externalPaths: 2 });
  await assert.rejects(runCollectionMaintenance({ action: 'cohort-backup-verified', registry: f.registryOptions, inventory: f.inventory, dataNamespace, origin,
    operationId: f.review.operationId, expectedRevision: f.review.revision, targetDirectory: f.request.targetDirectory, externalSqlitePaths: [f.paths[0]] }), { code: 'STOP_VERIFICATION_BLOCKED' });
  await absent(f.request.targetDirectory); assert.equal(f.registry.status().participants.length, 2);
  assert.equal(f.maintenance.status().operationId, f.review.operationId);
});
