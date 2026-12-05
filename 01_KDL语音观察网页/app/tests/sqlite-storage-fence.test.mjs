import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdtemp, mkdir, readFile, link, symlink, lstat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withSqliteStorageFence, withSqliteStorageFenceRead, assertSqliteStorageFenceCurrent } from '../backend/core/sqlite-storage-fence.mjs';

const writerFixture = fileURLToPath(new URL('./fixtures/unmanaged-sqlite-writer.mjs', import.meta.url));
async function fixture(t, name = 'original-budget.sqlite', mode = 'WAL') {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-6c-sql-fence-fictional-'));
  const path = join(directory, name), db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=${mode}; PRAGMA wal_autocheckpoint=0; PRAGMA user_version=7;
    CREATE TABLE fixture_budget(id INTEGER PRIMARY KEY,reserved_usd REAL,status TEXT);
    INSERT INTO fixture_budget VALUES(1,0.125,'unknown')`);
  t.after(() => db.close());
  return { directory, path, db };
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

for (const mode of ['WAL', 'DELETE']) test(`real unmodified external SQLite writer is excluded while readonly backup works (${mode})`, async t => {
  const f = await fixture(t, 'original-budget.sqlite', mode), old = await unmanaged(t, f.path);
  const before = rows(f.db), schema = f.db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').all(); let proof;
  const result = await withSqliteStorageFence({ paths: [f.path], async work(lease) {
    proof = lease; lease.assertCurrent(); assert.equal(lease.wholeSystemConsistency, false);
    assert.equal(lease.scope, 'enumerated-sqlite-files'); assert.equal(lease.mode, 'sqlite-begin-immediate');
    assert.deepEqual(assertSqliteStorageFenceCurrent(lease), [f.path]);
    assert.throws(() => assertSqliteStorageFenceCurrent({ ...lease }), { code: 'SQLITE_STORAGE_FENCE_PROOF_INVALID' });
    const attempted = await old.request('attempt'); assert.equal(attempted.ok, false); assert.equal(attempted.busy, true);
    const source = new DatabaseSync(f.path, { readOnly: true });
    try { await backup(source, join(f.directory, 'backup.sqlite')); } finally { source.close(); }
    const copied = new DatabaseSync(join(f.directory, 'backup.sqlite'), { readOnly: true });
    try { assert.deepEqual(rows(copied), before); } finally { copied.close(); }
    lease.assertCurrent(); return 'original-only';
  } });
  assert.equal(result, 'original-only'); assert.deepEqual(rows(f.db), before);
  assert.deepEqual(f.db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').all(), schema);
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 7);
  assert.equal(f.db.prepare('PRAGMA journal_mode').get().journal_mode, mode.toLowerCase());
  assert.throws(() => assertSqliteStorageFenceCurrent(proof), { code: 'SQLITE_STORAGE_FENCE_PROOF_LOST' });
});

test('an already active uncommitted external transaction prevents admission and does not invoke backup work', async t => {
  const f = await fixture(t), old = await unmanaged(t, f.path), before = rows(f.db);
  assert.equal((await old.request('begin')).ok, true); let called = false;
  await assert.rejects(withSqliteStorageFence({ paths: [f.path], async work() { called = true; } }), { code: 'SQLITE_STORAGE_FENCE_BUSY' });
  assert.equal(called, false); assert.deepEqual(rows(f.db), before);
  assert.equal((await old.request('rollback')).ok, true);
  await withSqliteStorageFence({ paths: [f.path], async work(lease) { lease.assertCurrent(); } });
  assert.deepEqual(rows(f.db), before);
});

test('acquisition failure on a later database releases earlier reservations without committing changes', async t => {
  const a = await fixture(t, 'a-first.sqlite'), b = await fixture(t, 'z-last.sqlite'), old = await unmanaged(t, b.path);
  assert.equal((await old.request('begin')).ok, true);
  await assert.rejects(withSqliteStorageFence({ paths: [a.path, b.path], async work() { assert.fail('must not run'); } }), { code: 'SQLITE_STORAGE_FENCE_BUSY' });
  const check = new DatabaseSync(a.path); try { check.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE; ROLLBACK'); } finally { check.close(); }
  assert.equal((await old.request('rollback')).ok, true);
});

test('failed work releases its real lock and a pre-existing external connection can write again', async t => {
  const f = await fixture(t), old = await unmanaged(t, f.path);
  await assert.rejects(withSqliteStorageFence({ paths: [f.path], async work() { throw Error('fictional-copy-failed'); } }), /fictional-copy-failed/);
  assert.equal((await old.request('attempt')).ok, true);
  assert.equal(rows(f.db)[0].reserved_usd, 1.125);
});

test('registered async readers retain exclusion while the owning work unwinds', async t => {
  const f = await fixture(t), old = await unmanaged(t, f.path); let finish, reading, lease, settled = false;
  const tail = new Promise(resolve => { finish = resolve; });
  const work = withSqliteStorageFence({ paths: [f.path], async work(value) {
    lease = value;
    reading = withSqliteStorageFenceRead(value, async live => { await tail; live.assertCurrent(); return 'kept'; });
    throw Error('fictional-parent-failed');
  } }).catch(error => { settled = true; return error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false); assert.equal((await old.request('attempt')).busy, true);
  await assert.rejects(withSqliteStorageFenceRead(lease, async () => true), { code: 'SQLITE_STORAGE_FENCE_CLOSING' });
  finish(); assert.equal(await reading, 'kept'); assert.match((await work).message, /fictional-parent-failed/);
  assert.equal((await old.request('attempt')).ok, true);
});

test('invalid/missing/duplicate original files never create a database or run the callback', async t => {
  const f = await fixture(t), missing = join(f.directory, 'missing.sqlite');
  for (const [paths, code] of [[[], 'SQLITE_STORAGE_FENCE_ARGUMENT_INVALID'], [['relative.sqlite'], 'SQLITE_STORAGE_FENCE_PATH_INVALID'],
    [[missing], 'SQLITE_STORAGE_FENCE_PATH_INVALID'], [[f.path, f.path], 'SQLITE_STORAGE_FENCE_DUPLICATE_PATH'], [[f.directory], 'SQLITE_STORAGE_FENCE_PATH_INVALID']]) {
    await assert.rejects(withSqliteStorageFence({ paths, async work() { assert.fail('invalid source admitted'); } }), { code });
  }
  await assert.rejects(lstat(missing), { code: 'ENOENT' });
  for (const fake of [null, false, {}, { held: true }, { schema: 'kdl.collection.sqlite-storage-fence.v1', canonicalPaths: [f.path] }]) {
    assert.throws(() => assertSqliteStorageFenceCurrent(fake), { code: 'SQLITE_STORAGE_FENCE_PROOF_INVALID' });
  }
});

test('hardlinks and directory junction aliases cannot redirect a live storage fence', async t => {
  const f = await fixture(t), hard = join(f.directory, 'alias.sqlite'); await link(f.path, hard);
  await assert.rejects(withSqliteStorageFence({ paths: [hard], async work() {} }), { code: 'SQLITE_STORAGE_FENCE_PATH_INVALID' });
  const other = await fixture(t), alias = join(f.directory, 'directory-alias');
  await symlink(other.directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(withSqliteStorageFence({ paths: [join(alias, 'original-budget.sqlite')], async work() {} }), { code: 'SQLITE_STORAGE_FENCE_PATH_INVALID' });
});

test('a SQLite fence deliberately cannot certify or stop an unknown direct dispatch-file writer', async t => {
  const f = await fixture(t), old = await unmanaged(t, f.path);
  await withSqliteStorageFence({ paths: [f.path], async work(lease) {
    assert.equal((await old.request('new-dispatch')).ok, true);
    assert.deepEqual(JSON.parse(await readFile(join(f.directory, 'dispatch/2.json'), 'utf8')), { fictional: true, outcome: 'unknown' });
    assert.equal(lease.wholeSystemConsistency, false); lease.assertCurrent();
  } });
});

test('a hardlinked SQLite sidecar is rejected before any callback or database write', async t => {
  const f = await fixture(t, 'original-budget.sqlite', 'DELETE'), target = join(f.directory, 'fictional-sidecar-source');
  await writeFile(target, 'fictional-sidecar-never-a-database'); await link(target, f.path + '-journal');
  await assert.rejects(withSqliteStorageFence({ paths: [f.path], async work() { assert.fail('hardlink sidecar admitted'); } }), { code: 'SQLITE_STORAGE_FENCE_PATH_INVALID' });
  assert.equal(await readFile(target, 'utf8'), 'fictional-sidecar-never-a-database');
});
