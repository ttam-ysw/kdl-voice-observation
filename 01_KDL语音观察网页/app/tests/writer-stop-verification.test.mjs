import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { openWriterMaintenance, joinCollectionWriters, withCollectionWrite } from '../backend/core/writer-maintenance.mjs';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { withSqliteStorageFence } from '../backend/core/sqlite-storage-fence.mjs';
import { assessCollectionStop, withVerifiedCollectionStop } from '../backend/core/writer-stop-verification.mjs';

const writerFixture = fileURLToPath(new URL('./fixtures/unmanaged-sqlite-writer.mjs', import.meta.url));
async function fixture(t, { unrelatedId = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'kdl-6d-stop-verification-fictional-'));
  const inventory = { stateDirectory: join(root, 'state') }, origin = 'https://fictional.invalid', dataNamespace = 'fictional-6d-verified-stop';
  const maintenance = openWriterMaintenance({ inventory, origin, dataNamespace });
  const participant = joinCollectionWriters(inventory.stateDirectory, 'fictional-host');
  const store = participant.run(() => openOnlineClassroomStore({ directory: inventory.stateDirectory,
    members: { active(id) { assert.equal(id, 'fictional-observer'); }, list() { return [{ id: 'fictional-observer' }]; } } }));
  participant.run(() => store.initializeAdmin('fictional-observer'));
  const storePath = store.path;
  let storeClosed = false;
  const closeStore = () => { if (!storeClosed) { store.close(); storeClosed = true; } };
  participant.bind({ freezeAdmission() {}, async settle() { closeStore(); } });
  const registryOptions = { directory: join(root, 'inventory-control'), stateDirectory: inventory.stateDirectory, origin, dataNamespace };
  const registry = openWriterInventory(registryOptions);
  registry.register({ operationId: 'enroll-original-runtime', participant: { id: unrelatedId ? 'unrelated-runtime-id' : participant.id,
    kind: 'managed-runtime', protocol: 'collection-writer-v1', resourcePaths: [storePath] } });
  t.after(() => { closeStore(); participant.stopped(); maintenance.close(); registry.close(); });
  const freeze = async operationId => {
    const review = registry.beginReview({ operationId });
    const backendProof = await maintenance.freeze({ operationId, timeoutMs: 2000 });
    assert.equal(storeClosed, true); assert.equal(participant.held, false);
    return { review, backendProof, inventory };
  };
  return { root, inventory, origin, dataNamespace, maintenance, participant, registry, registryOptions, freeze, storePath };
}
function classroomRows(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare('SELECT revision,data FROM online_state ORDER BY id').all(); } finally { db.close(); }
}
async function unmanaged(t, path) {
  const child = spawn(process.execPath, [writerFixture, path], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
  let next = 0, stderr = '', stopped = false;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    child.on('message', message => {
      if (message.ready) resolve();
      else { pending.get(message.id)?.resolve(message); pending.delete(message.id); }
    });
    child.on('error', reject);
    child.on('exit', code => {
      stopped = true; if (code !== 0) reject(Error('unmanaged fixture failed: ' + stderr));
      for (const item of pending.values()) item.reject(Error('unmanaged fixture exited')); pending.clear();
    });
  });
  child.stderr.on('data', bytes => { stderr += bytes; });
  const request = action => new Promise((resolve, reject) => {
    if (!child.connected) { reject(Error('fixture disconnected')); return; }
    const id = ++next; pending.set(id, { resolve, reject }); child.send({ id, action });
  });
  t.after(async () => {
    if (!stopped && child.connected) await request('close');
    if (!stopped) await new Promise(resolve => child.once('close', resolve));
  });
  await ready; return { request, child };
}

test('global protected work accepts only the actual settled runtime identity and its original held backend proof', async t => {
  const f = await fixture(t), proof = await f.freeze('verified-original-runtime'), before = classroomRows(f.storePath); let calls = 0;
  const result = await withVerifiedCollectionStop({ ...proof, async work(report) {
    calls++;
    assert.equal(report.status, 'ENUMERATED_STOP_VERIFIED'); assert.equal(report.scope, 'enumerated-inventory-only');
    assert.equal(report.participants[0].participantId, f.participant.id);
    assert.equal(report.participants[0].state, 'managed-instance-settled');
    assert.equal(report.liveProofHeld, true); assert.equal(report.inspectionOnly, false);
    assert.equal(report.wholeSystemConsistency, false); assert.equal(report.remoteContinuingQuiescence, false);
    assert.equal(report.productionSelected, false); assert.equal(report.automaticRetry, false);
    assert.throws(() => withCollectionWrite(f.inventory.stateDirectory, () => assert.fail('a frozen writer ran')), { code: 'COLLECTION_MAINTENANCE_BUSY' });
    return 'read-only-protected-work';
  } });
  assert.equal(result, 'read-only-protected-work'); assert.equal(calls, 1); assert.deepEqual(classroomRows(f.storePath), before);
});

test('namespace and protocol coincidence do not substitute an unrelated runtime id for the original owner', async t => {
  const f = await fixture(t, { unrelatedId: true }), proof = await f.freeze('unrelated-runtime'); let calls = 0;
  const report = await assessCollectionStop(proof);
  assert.equal(report.status, 'STOP_VERIFICATION_BLOCKED');
  assert.ok(report.participants[0].codes.includes('ORIGINAL_RUNTIME_INSTANCE_PROOF_REQUIRED'));
  await assert.rejects(withVerifiedCollectionStop({ ...proof, async work() { calls++; } }), error => error.code === 'STOP_VERIFICATION_BLOCKED' && error.report.participants[0].state === 'blocked');
  assert.equal(calls, 0); assert.equal(f.maintenance.status().participants[0].status, 'stopped');
});

for (const [kind, protocol, expectedCode] of [
  ['managed-browser', 'nuxt-fence-v1', 'BROWSER_LOCAL_LOCK_AND_AUTHENTICATED_BINDING_REQUIRED'],
  ['offline-device', 'nuxt-fence-v1', 'OFFLINE_DEVICE_REQUIRES_RETURN_AND_LOCAL_CHECK'],
  ['legacy-client', 'legacy-bridge-v1', 'BROWSER_LOCAL_LOCK_AND_AUTHENTICATED_BINDING_REQUIRED'],
]) test(`${kind} in the same inventory stays a blocker despite a correctly stopped backend`, async t => {
  const f = await fixture(t);
  f.registry.register({ operationId: 'enroll-device', participant: { id: 'unverified-device', kind, protocol, origin: f.origin, profileId: 'unverified-profile' } });
  const proof = await f.freeze('backend-and-device'), report = await assessCollectionStop(proof); let calls = 0;
  assert.equal(report.status, 'STOP_VERIFICATION_BLOCKED');
  assert.ok(report.participants.find(value => value.participantId === 'unverified-device').codes.includes(expectedCode));
  await assert.rejects(withVerifiedCollectionStop({ ...proof, async work() { calls++; } }), { code: 'STOP_VERIFICATION_BLOCKED' });
  assert.equal(calls, 0);
});

test('serialized assessment reports, copied reviews and fake backend proofs never authorize protected work', async t => {
  const f = await fixture(t), proof = await f.freeze('serial-claims'), report = await assessCollectionStop(proof); let calls = 0;
  for (const review of [JSON.parse(JSON.stringify(proof.review)), JSON.parse(JSON.stringify(report)), { stopped: true, wholeSystemConsistency: true }]) {
    await assert.rejects(withVerifiedCollectionStop({ ...proof, review, async work() { calls++; } }), { code: 'WRITER_INVENTORY_PROOF_INVALID' });
  }
  for (const backendProof of [JSON.parse(JSON.stringify(proof.backendProof)), report, { frozen: true, epoch: proof.review.epoch }]) {
    await assert.rejects(withVerifiedCollectionStop({ ...proof, backendProof, async work() { calls++; } }), { code: 'MAINTENANCE_PROOF_INVALID' });
  }
  await assert.rejects(withVerifiedCollectionStop({ ...proof, backendProof: undefined, async work() { calls++; } }), { code: 'STOP_VERIFICATION_BLOCKED' });
  assert.equal(calls, 0);
});

test('a new review epoch invalidates the original review and cannot rebind an older backend operation', async t => {
  const f = await fixture(t), old = await f.freeze('original-epoch'), review = f.registry.beginReview({ operationId: 'new-epoch' }); let calls = 0;
  await assert.rejects(withVerifiedCollectionStop({ ...old, async work() { calls++; } }), { code: 'WRITER_INVENTORY_REVIEW_STALE' });
  await assert.rejects(withVerifiedCollectionStop({ ...old, review, async work() { calls++; } }), { code: 'STOP_REVIEW_BINDING_MISMATCH' });
  assert.equal(calls, 0);
});

test('released backend capability remains invalid even when its durable state still says frozen', async t => {
  const f = await fixture(t), proof = await f.freeze('lost-live-lock'); let calls = 0;
  f.maintenance.release(proof.backendProof); assert.equal(f.maintenance.status().phase, 'frozen');
  await assert.rejects(withVerifiedCollectionStop({ ...proof, async work() { calls++; } }), { code: 'MAINTENANCE_LIVE_PROOF_LOST' });
  assert.equal(calls, 0);
});

test('global work rejects serialized and expired SQL capabilities instead of trusting saved lock descriptions', async t => {
  const f = await fixture(t), proof = await f.freeze('serialized-sql-proof'); let calls = 0, original;
  await withSqliteStorageFence({ paths: [f.storePath], async work(sqliteProof) {
    original = sqliteProof;
    for (const fake of [JSON.parse(JSON.stringify(sqliteProof)), { ...sqliteProof }, { held: true, canonicalPaths: [f.storePath] }]) {
      await assert.rejects(withVerifiedCollectionStop({ ...proof, sqliteProof: fake, async work() { calls++; } }), { code: 'SQLITE_STORAGE_FENCE_PROOF_INVALID' });
    }
  } });
  await assert.rejects(withVerifiedCollectionStop({ ...proof, sqliteProof: original, async work() { calls++; } }), { code: 'SQLITE_STORAGE_FENCE_PROOF_LOST' });
  assert.equal(calls, 0);
});

test('global async work prevents resume, release and newly committed inventory registrations until it finishes', async t => {
  const f = await fixture(t), second = openWriterInventory(f.registryOptions); t.after(() => second.close());
  const proof = await f.freeze('async-global-proof'); let finish, enter, resolved = false;
  const tail = new Promise(resolve => { finish = resolve; }), entered = new Promise(resolve => { enter = resolve; });
  const action = withVerifiedCollectionStop({ ...proof, async work() { enter(); await tail; return 'protected-read-complete'; } }).then(result => { resolved = true; return result; });
  try {
    await entered;
    assert.equal(resolved, false);
    assert.throws(() => f.maintenance.resume(proof.backendProof), { code: 'MAINTENANCE_BACKUP_IN_PROGRESS' });
    assert.throws(() => f.maintenance.release(proof.backendProof), { code: 'MAINTENANCE_BACKUP_IN_PROGRESS' });
    assert.throws(() => second.register({ operationId: 'late-device', participant: { id: 'late-device', kind: 'offline-device', protocol: 'nuxt-fence-v1', origin: f.origin, profileId: 'late-profile' } }), { code: 'WRITER_INVENTORY_BUSY' });
    assert.equal(second.status().participants.length, 1);
    assert.throws(() => withCollectionWrite(f.inventory.stateDirectory, () => assert.fail('a new writer ran')), { code: 'COLLECTION_MAINTENANCE_BUSY' });
    assert.equal(f.maintenance.status().phase, 'frozen');
  } finally { finish(); }
  assert.equal(await action, 'protected-read-complete');
  f.maintenance.resume(proof.backendProof); assert.equal(f.maintenance.status().phase, 'running');
  second.register({ operationId: 'late-device', participant: { id: 'late-device', kind: 'offline-device', protocol: 'nuxt-fence-v1', origin: f.origin, profileId: 'late-profile' } });
  assert.equal(second.status().participants.length, 2);
});

test('global work retains the actual SQL reservation when its enclosing SQL callback returns early', async t => {
  const f = await fixture(t), path = join(f.inventory.stateDirectory, 'original-external-budget.sqlite'), db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE fixture_budget(id INTEGER PRIMARY KEY,reserved_usd REAL,status TEXT); INSERT INTO fixture_budget VALUES(1,0.125,'unknown')"); db.close();
  const child = await unmanaged(t, path);
  f.registry.register({ operationId: 'enroll-sql', participant: { id: 'original-external-sql', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [path] } });
  const proof = await f.freeze('global-sql-async'); let finish, enter, action, ownerSettled = false;
  const tail = new Promise(resolve => { finish = resolve; }), entered = new Promise(resolve => { enter = resolve; });
  const owner = withSqliteStorageFence({ paths: [path], async work(sqliteProof) {
    action = withVerifiedCollectionStop({ ...proof, sqliteProof, async work(report) {
      assert.equal(report.participants.find(value => value.participantId === 'original-external-sql').state, 'sql-writes-blocked');
      enter(); await tail; assert.equal((await child.request('attempt')).busy, true); return 'sql-read-complete';
    } });
    await entered; return 'enclosing-owner-returned';
  } }).then(value => { ownerSettled = true; return value; });
  try {
    await entered; await new Promise(resolve => setImmediate(resolve));
    assert.equal(ownerSettled, false); assert.equal((await child.request('attempt')).busy, true);
    assert.throws(() => f.maintenance.release(proof.backendProof), { code: 'MAINTENANCE_BACKUP_IN_PROGRESS' });
  } finally { finish(); }
  assert.equal(await action, 'sql-read-complete'); assert.equal(await owner, 'enclosing-owner-returned');
  assert.equal((await child.request('attempt')).ok, true);
});

test('global protected work failure unwinds read leases without reopening admission or retrying a command', async t => {
  const f = await fixture(t), proof = await f.freeze('global-failure'), before = classroomRows(f.storePath); let calls = 0;
  await assert.rejects(withVerifiedCollectionStop({ ...proof, async work() { calls++; throw Error('fictional-protected-read-failed'); } }), /fictional-protected-read-failed/);
  assert.equal(calls, 1); assert.deepEqual(classroomRows(f.storePath), before); assert.equal(f.maintenance.status().phase, 'frozen');
  f.maintenance.release(proof.backendProof);
  await assert.rejects(withVerifiedCollectionStop({ ...proof, async work() { calls++; } }), { code: 'MAINTENANCE_LIVE_PROOF_LOST' });
  assert.equal(calls, 1);
});
