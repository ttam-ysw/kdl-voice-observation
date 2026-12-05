import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { withSqliteStorageFence } from '../backend/core/sqlite-storage-fence.mjs';
import { assessExternalWriterStop, withVerifiedExternalWriterStop } from '../backend/core/external-writer-verification.mjs';

const writerFixture = fileURLToPath(new URL('./fixtures/unmanaged-sqlite-writer.mjs', import.meta.url));
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'kdl-6d-external-stop-fictional-'));
  const stateDirectory = join(root, 'state'); await mkdir(stateDirectory);
  const path = join(stateDirectory, 'original-budget.sqlite'), db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=9; CREATE TABLE fixture_budget(id INTEGER PRIMARY KEY,reserved_usd REAL,status TEXT); INSERT INTO fixture_budget VALUES(1,0.125,'unknown')");
  const options = { directory: join(root, 'control'), stateDirectory, dataNamespace: 'fictional-external-stop-6d', origin: 'https://fictional.invalid' };
  const registry = openWriterInventory(options);
  t.after(() => registry.close()); t.after(() => db.close());
  const enroll = (id, protocol = 'sqlite-only', resourcePaths = [path]) => registry.register({ operationId: 'enroll-' + id,
    participant: { id, kind: 'external-process', protocol, ...(resourcePaths === undefined ? {} : { resourcePaths }) } });
  return { root, stateDirectory, path, db, registry, options, enroll, review: operationId => registry.beginReview({ operationId }) };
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
const rows = db => db.prepare('SELECT * FROM fixture_budget').all();
const allCodes = assessment => assessment.participants.flatMap(participant => participant.codes);

test('only enumerated SQL writes are excluded: an actual external child still writes dispatch files', async t => {
  const f = await fixture(t), child = await unmanaged(t, f.path); f.enroll('external-sql'); const review = f.review('verify-sql-only');
  const before = rows(f.db), schema = f.db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').all(); let saved;
  const result = await withSqliteStorageFence({ paths: [f.path], async work(sqliteProof) {
    saved = sqliteProof;
    return withVerifiedExternalWriterStop({ review, sqliteProof, async work(assessment) {
      assert.equal(assessment.blocked, false); assert.equal(assessment.sqlWritesBlocked, true);
      assert.equal(assessment.processStopped, false); assert.equal(assessment.arbitraryFileWritesBlocked, false);
      assert.equal(assessment.wholeSystemConsistency, false); assert.equal(assessment.scope, 'enumerated-external-sqlite-files');
      assert.equal(assessment.participants[0].processStopped, false);
      assert.equal((await child.request('attempt')).busy, true);
      assert.equal((await child.request('new-dispatch')).ok, true);
      assert.deepEqual(JSON.parse(await readFile(join(f.stateDirectory, 'dispatch/2.json'), 'utf8')), { fictional: true, outcome: 'unknown' });
      assert.throws(() => assessExternalWriterStop({ review, sqliteProof: JSON.parse(JSON.stringify(sqliteProof)) }), { code: 'SQLITE_STORAGE_FENCE_PROOF_INVALID' });
      assert.ok(Object.isFrozen(assessment.participants[0].resources));
      return 'enumerated-sql-only';
    } });
  } });
  assert.equal(result, 'enumerated-sql-only'); assert.deepEqual(rows(f.db), before);
  assert.deepEqual(f.db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').all(), schema);
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 9);
  assert.throws(() => assessExternalWriterStop({ review, sqliteProof: saved }), { code: 'SQLITE_STORAGE_FENCE_PROOF_LOST' });
});

test('an unfenced original database remains unresolved and never executes protected work', async t => {
  const f = await fixture(t); f.enroll('missing-proof'); const review = f.review('verify-missing-proof'), before = rows(f.db); let called = false;
  const assessment = assessExternalWriterStop({ review });
  assert.equal(assessment.blocked, true); assert.equal(assessment.sqlWritesBlocked, false);
  assert.ok(allCodes(assessment).includes('EXTERNAL_FILE_WRITES_UNPROVEN'));
  assert.ok(assessment.participants[0].nextActions.length > 0);
  await assert.rejects(withVerifiedExternalWriterStop({ review, async work() { called = true; } }), error => error.code === 'EXTERNAL_WRITERS_UNRESOLVED' && error.assessment.blocked);
  assert.equal(called, false); assert.deepEqual(rows(f.db), before);
});

test('an actual child can still create dispatch while a registered directory or JSON resource blocks protected work', async t => {
  const f = await fixture(t), child = await unmanaged(t, f.path), dispatch = join(f.stateDirectory, 'dispatch'), auth = join(f.stateDirectory, 'authorization.json');
  await mkdir(dispatch); await writeFile(auth, '{"fictional":true,"authorized":false}');
  f.enroll('external-mixed', 'sqlite-only', [f.path, dispatch, auth]); const review = f.review('verify-mixed'); let called = false;
  await withSqliteStorageFence({ paths: [f.path], async work(sqliteProof) {
    const assessment = assessExternalWriterStop({ review, sqliteProof });
    assert.equal(assessment.blocked, true);
    assert.ok(allCodes(assessment).includes('EXTERNAL_DIRECTORY_WRITES_UNPROVEN'));
    assert.ok(allCodes(assessment).includes('EXTERNAL_FILE_WRITES_UNPROVEN'));
    await assert.rejects(withVerifiedExternalWriterStop({ review, sqliteProof, async work() { called = true; } }), { code: 'EXTERNAL_WRITERS_UNRESOLVED' });
    assert.equal((await child.request('attempt')).busy, true);
    assert.equal((await child.request('new-dispatch')).ok, true);
  } });
  assert.equal(called, false); assert.equal(await readFile(auth, 'utf8'), '{"fictional":true,"authorized":false}');
  assert.deepEqual(JSON.parse(await readFile(join(dispatch, '2.json'), 'utf8')), { fictional: true, outcome: 'unknown' });
});

test('unmanaged declarations, unproven owner protocols and empty resource lists cannot authorize work', async t => {
  const f = await fixture(t); f.enroll('unmanaged', 'unmanaged'); f.enroll('unproven-owner', 'collection-writer-v1'); f.enroll('empty', 'sqlite-only', []);
  const review = f.review('verify-protocols'); let called = false;
  await withSqliteStorageFence({ paths: [f.path], async work(sqliteProof) {
    const assessment = assessExternalWriterStop({ review, sqliteProof });
    assert.equal(assessment.blocked, true);
    for (const code of ['EXTERNAL_WRITER_UNMANAGED', 'EXTERNAL_WRITER_OWNER_PROOF_REQUIRED', 'EXTERNAL_WRITER_RESOURCES_UNENUMERATED']) assert.ok(allCodes(assessment).includes(code));
    assert.equal(assessment.participants.find(row => row.participantId === 'unmanaged').sqlWritesBlocked, true);
    assert.equal(assessment.participants.find(row => row.participantId === 'unmanaged').blocked, true);
    await assert.rejects(withVerifiedExternalWriterStop({ review, sqliteProof, async work() { called = true; } }), { code: 'EXTERNAL_WRITERS_UNRESOLVED' });
  } });
  assert.equal(called, false);
});

test('every original resource must be covered; a lock on one database does not cover its neighbor', async t => {
  const f = await fixture(t), other = join(f.stateDirectory, 'another.sqlite'), db = new DatabaseSync(other);
  db.exec('CREATE TABLE preserved(value INTEGER); INSERT INTO preserved VALUES(11)'); db.close();
  f.enroll('two-databases', 'sqlite-only', [f.path, other]); const review = f.review('verify-partial'); let called = false;
  await withSqliteStorageFence({ paths: [f.path], async work(sqliteProof) {
    const assessment = assessExternalWriterStop({ review, sqliteProof });
    assert.equal(assessment.blocked, true); assert.equal(assessment.participants[0].resources.filter(value => value.sqlWritesBlocked).length, 1);
    await assert.rejects(withVerifiedExternalWriterStop({ review, sqliteProof, async work() { called = true; } }), { code: 'EXTERNAL_WRITERS_UNRESOLVED' });
  } });
  assert.equal(called, false);
});

test('serialized, inspect-only and stale review identities are rejected without running work', async t => {
  const f = await fixture(t); f.enroll('external'); const review = f.review('verify-live'); let called = false;
  for (const fake of [JSON.parse(JSON.stringify(review)), f.registry.inspectReview({ operationId: review.operationId }), { ...review, stopped: true }, { pid: 0, stopped: true }]) {
    assert.throws(() => assessExternalWriterStop({ review: fake }), { code: 'WRITER_INVENTORY_PROOF_INVALID' });
    await assert.rejects(withVerifiedExternalWriterStop({ review: fake, async work() { called = true; } }), { code: 'WRITER_INVENTORY_PROOF_INVALID' });
  }
  f.review('verify-new-round');
  assert.throws(() => assessExternalWriterStop({ review }), { code: 'WRITER_INVENTORY_REVIEW_STALE' });
  await assert.rejects(withVerifiedExternalWriterStop({ review, async work() { called = true; } }), { code: 'WRITER_INVENTORY_REVIEW_STALE' });
  assert.equal(called, false);
});

test('the inventory transaction and real SQL reservation survive async work even when its enclosing owner fails', async t => {
  const f = await fixture(t), child = await unmanaged(t, f.path); f.enroll('external'); const review = f.review('verify-async');
  const secondRegistry = openWriterInventory(f.options); t.after(() => secondRegistry.close());
  let finish, enter, reading, ownerSettled = false;
  const tail = new Promise(resolve => { finish = resolve; }), entered = new Promise(resolve => { enter = resolve; });
  const owner = withSqliteStorageFence({ paths: [f.path], async work(sqliteProof) {
    reading = withVerifiedExternalWriterStop({ review, sqliteProof, async work() { enter(); await tail; assert.equal((await child.request('attempt')).busy, true); return 'held-until-read-finishes'; } });
    await entered; throw Error('fictional-enclosing-work-failed');
  } }).catch(error => { ownerSettled = true; return error; });
  try {
    await entered; await new Promise(resolve => setImmediate(resolve));
    assert.equal(ownerSettled, false); assert.equal((await child.request('attempt')).busy, true);
    assert.throws(() => secondRegistry.register({ operationId: 'late-enroll', participant: { id: 'late', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [f.path] } }), { code: 'WRITER_INVENTORY_BUSY' });
    assert.equal(secondRegistry.status().participants.length, 1);
  } finally { finish(); }
  assert.equal(await reading, 'held-until-read-finishes'); assert.match((await owner).message, /fictional-enclosing-work-failed/);
  assert.equal((await child.request('attempt')).ok, true);
  secondRegistry.register({ operationId: 'late-enroll', participant: { id: 'late', kind: 'external-process', protocol: 'sqlite-only', resourcePaths: [f.path] } });
  assert.equal(secondRegistry.status().participants.length, 2);
});

test('protected work failure releases read leases and does not erase unresolved original operations', async t => {
  const f = await fixture(t), child = await unmanaged(t, f.path); f.enroll('external'); const review = f.review('verify-failure'), before = rows(f.db);
  await assert.rejects(withSqliteStorageFence({ paths: [f.path], async work(sqliteProof) {
    return withVerifiedExternalWriterStop({ review, sqliteProof, async work() { throw Error('fictional-protected-work-failed'); } });
  } }), /fictional-protected-work-failed/);
  assert.deepEqual(rows(f.db), before); assert.equal((await child.request('attempt')).ok, true);
  f.enroll('later-external'); assert.equal(f.registry.status().participants.length, 2);
});

test('missing resources remain explicit blockers and are not silently created or retired', async t => {
  const f = await fixture(t), missing = join(f.stateDirectory, 'lost-original.json'); f.enroll('lost-resource', 'sqlite-only', [missing]);
  const review = f.review('verify-lost'), assessment = assessExternalWriterStop({ review });
  assert.ok(allCodes(assessment).includes('EXTERNAL_RESOURCE_NOT_FOUND'));
  await assert.rejects(readFile(missing), { code: 'ENOENT' });
  assert.equal(f.registry.status().participants.length, 1); assert.equal(assessment.processStopped, false);
});

test('absence of registered external rows makes no affirmative SQL or process-stop claim', async t => {
  const f = await fixture(t);
  f.registry.register({ operationId: 'enroll-runtime', participant: { id: 'known-runtime', kind: 'managed-runtime', protocol: 'collection-writer-v1' } });
  const review = f.review('verify-no-external'), assessment = assessExternalWriterStop({ review });
  assert.equal(assessment.participants.length, 0); assert.equal(assessment.blocked, false); assert.equal(assessment.sqlWritesBlocked, false);
  assert.equal(assessment.wholeSystemConsistency, false); assert.equal(assessment.processStopped, false);
});

test('runtime input rejects stopped, alternate proof fields and malformed argument envelopes', async t => {
  const f = await fixture(t); f.enroll('external'); const review = f.review('verify-arguments'); let called = false;
  for (const input of [null, [], {}, { review, stopped: true }, { review, proof: { stopped: true } }]) {
    assert.throws(() => assessExternalWriterStop(input), { code: 'EXTERNAL_WRITER_ARGUMENT_INVALID' });
    await assert.rejects(withVerifiedExternalWriterStop(input), { code: 'EXTERNAL_WRITER_ARGUMENT_INVALID' });
  }
  for (const extra of [{ stopped: true }, { proof: { stopped: true } }, { pid: 0 }, { ttlExpired: true }]) {
    await assert.rejects(withVerifiedExternalWriterStop({ review, ...extra, async work() { called = true; } }), { code: 'EXTERNAL_WRITER_ARGUMENT_INVALID' });
  }
  assert.equal(called, false);
});
