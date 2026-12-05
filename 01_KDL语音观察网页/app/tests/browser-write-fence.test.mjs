import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createOriginWriteFence, assertLiveOriginWriteProof, createRetainedOriginCaptureWriters, withLiveOriginWriteProof } from '../frontend-pilot/src/services/origin-write-fence.ts';
import { browserWriteIntentKey } from '../data/browser-write-intent.mjs';
import { createConsistentBrowserBackup, verifyConsistentBrowserBackup } from '../frontend-pilot/src/services/browser-consistent-backup.ts';

class Locks {
  held = [];
  async request(name, options, run) {
    const mode = options.mode ?? 'exclusive';
    if (this.held.some(lock => lock.name === name && (lock.mode === 'exclusive' || mode === 'exclusive'))) return run(null);
    const lock = { name, mode, clientId: 'fictional-native-client' }; this.held.push(lock);
    try { return await run(lock); } finally { this.held.splice(this.held.indexOf(lock), 1); }
  }
  async query() { return { held: this.held.map(lock => ({ ...lock })), pending: [] }; }
}
class Storage {
  rows = new Map(); constructor(rows = []) { this.rows = new Map(rows); }
  get length() { return this.rows.size; } key(index) { return [...this.rows.keys()][index] ?? null; }
  getItem(key) { return this.rows.get(key) ?? null; }
  setItem(key, value) { this.rows.set(key, String(value)); } removeItem(key) { this.rows.delete(key); }
}
const next = () => new Promise(resolve => setTimeout(resolve, 0));
const fixture = () => { const locks = new Locks(), fence = createOriginWriteFence({ locks, channel: null }); return { locks, fence }; };
const emptyFactory = { databases: async () => [], open() { assert.fail('A backup must not create a missing database.'); } };

test('the default native Node channel does not retain a settled fake-browser process', () => {
  const source = new URL('../frontend-pilot/src/services/origin-write-fence.ts', import.meta.url).href;
  const program = `globalThis.window = {}; const { createOriginWriteFence } = await import(${JSON.stringify(source)}); createOriginWriteFence(); process.stdout.write('settled');`;
  const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '--eval', program], { encoding: 'utf8', timeout: 5000 });
  assert.equal(child.error, undefined, child.error?.message); assert.equal(child.status, 0, child.stderr); assert.equal(child.signal, null); assert.equal(child.stdout, 'settled');
});

test('maintenance freezes new admission while existing native lifetime owners can finish without reacquiring a lock', async () => {
  const { fence } = fixture(), writer = await fence.register('fictional-original-command'), session = await fence.begin();
  assert.equal(fence.frozen, true); assert.throws(() => fence.assertAdmission(), { code: 'ORIGIN_WRITES_FROZEN' });
  await assert.rejects(fence.register('fictional-new-command'), { code: 'ORIGIN_WRITES_FROZEN' });
  writer.assertWritable(); assert.ok((await session.inspect()).some(issue => issue.code === 'ORIGIN_WRITER_BUSY'));
  await assert.rejects(session.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  await writer.release(); const proof = await session.prove(); assertLiveOriginWriteProof(proof); await session.release();
  assert.equal(fence.frozen, false); assert.throws(() => assertLiveOriginWriteProof(proof), { code: 'ORIGIN_WRITE_PROOF_INVALID' });
});

test('another realm is fenced by native admission even without broadcast delivery', async () => {
  const locks = new Locks(), a = createOriginWriteFence({ locks, channel: null }), b = createOriginWriteFence({ locks, channel: null });
  const writer = await b.register('remote-repository'), session = await a.begin();
  await assert.rejects(b.register('late-repository'), { code: 'ORIGIN_WRITES_FROZEN' });
  await assert.rejects(session.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  writer.assertWritable(); await writer.release(); assertLiveOriginWriteProof(await session.prove()); await session.release();
});

test('a real transaction lifecycle holds repository ownership after close until complete or abort', async () => {
  for (const event of ['complete', 'abort']) {
    const { fence } = fixture(), guard = await fence.repository('fictional-nine-db'), transaction = new EventTarget();
    let closed = 0; const calls = [], db = { transaction(...args) { calls.push(args); return transaction; }, close() { closed++; } };
    const session = await fence.begin();
    assert.equal(guard.transaction(db, ['sessions', 'bytes'], 'readwrite', { durability: 'strict' }), transaction);
    guard.close(db); assert.equal(closed, 1); assert.deepEqual(calls, [[['sessions', 'bytes'], 'readwrite', { durability: 'strict' }]]);
    await assert.rejects(session.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
    transaction.dispatchEvent(new Event(event)); await next(); assertLiveOriginWriteProof(await session.prove());
    assert.throws(() => guard.transaction(db, 'sessions', 'readwrite'), { code: 'ORIGIN_WRITER_CLOSED' }); await session.release();
  }
});

test('RAM tails and unknown original receipts keep a closed repository lease until explicit reconciliation', async () => {
  const { fence } = fixture(), guard = await fence.repository('fictional-interviews'); let pending = true;
  const remove = fence.blocker('fictional-original-tail', () => pending ? [{ code: 'INTERVIEW_SAVE_UNCONFIRMED' }] : []);
  const session = await fence.begin(); guard.close({ close() {} }); remove();
  assert.ok((await session.inspect()).some(issue => issue.code === 'INTERVIEW_SAVE_UNCONFIRMED'));
  await assert.rejects(session.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  pending = false; remove(); await next(); assertLiveOriginWriteProof(await session.prove()); await session.release();
});

test('full scope and explicit unknown or offline participants cannot manufacture a managed proof', async () => {
  const { fence } = fixture(); let session = await fence.begin({ scope: 'full' });
  assert.ok((await session.inspect()).some(issue => issue.code === 'UNVERIFIED_LEGACY_CLIENTS'));
  await assert.rejects(session.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' }); assert.equal(fence.frozen, true); await session.release();
  session = await fence.begin({ unknownParticipants: ['fictional-offline-device'] });
  assert.ok((await session.inspect()).some(issue => issue.code === 'ORIGIN_PARTICIPANT_UNKNOWN'));
  await assert.rejects(session.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' }); await session.release();
});

test('JSON copies, invented objects and released receipts cannot replace the live native proof', async () => {
  const { fence } = fixture(), session = await fence.begin(), proof = await session.prove();
  assertLiveOriginWriteProof(proof);
  for (const copy of [structuredClone(proof), JSON.parse(JSON.stringify(proof)), {}]) assert.throws(() => assertLiveOriginWriteProof(copy), { code: 'ORIGIN_WRITE_PROOF_INVALID' });
  await session.release(); assert.throws(() => assertLiveOriginWriteProof(proof), { code: 'ORIGIN_WRITE_PROOF_INVALID' });
});

test('unsupported ordinary storage does not become a memory-only quiescence proof', async () => {
  const fence = createOriginWriteFence({ locks: null, channel: null }), guard = await fence.repository('fictional-v1-storage');
  const tx = new EventTarget(), db = { transaction: () => tx, close() {} }; guard.transaction(db, 'sessions', 'readwrite');
  tx.dispatchEvent(new Event('complete')); guard.close(db);
  await assert.rejects(fence.begin(), { code: 'ORIGIN_FENCE_LOCKS_UNAVAILABLE' });
});

test('v3 retains the native fence for complete capture and hashing, excludes secrets, and remains a descriptive archive after release', async () => {
  const { fence } = fixture(), session = await fence.begin(), proof = await session.prove();
  const local = new Storage([['kdl-online-device-id', 'device-fictional-original'], ['unrelated-auth-token', 'MUST_NOT_BE_INCLUDED']]);
  const backup = await createConsistentBrowserBackup({ proof, factory: emptyFactory, storage: local });
  assert.equal(backup.format, 'kdl.private-browser-backup.v3'); assert.equal(backup.storage.format, 'kdl.private-browser-backup.v2');
  assert.equal(backup.storage.missing.length, 9); assert.equal(backup.consistency, 'owned-managed-cohort-quiescent');
  assert.equal(backup.localMetadata.length, 1); assert.equal(JSON.stringify(backup).includes('MUST_NOT_BE_INCLUDED'), false);
  assertLiveOriginWriteProof(proof); await session.release();
  const serialized = JSON.parse(JSON.stringify(backup)); assert.deepEqual(await verifyConsistentBrowserBackup(serialized), serialized);
  assert.throws(() => assertLiveOriginWriteProof(serialized.proof), { code: 'ORIGIN_WRITE_PROOF_INVALID' });
});

test('backup failure leaves maintenance frozen and requires explicit release', async () => {
  const { fence } = fixture(), session = await fence.begin(), proof = await session.prove();
  await assert.rejects(createConsistentBrowserBackup({ proof, factory: emptyFactory, storage: new Storage([['kdl-online-capture:class:member', '{malformed']]) }));
  assert.equal(fence.frozen, true); assertLiveOriginWriteProof(proof);
  await assert.rejects(fence.register('new-recording'), { code: 'ORIGIN_WRITES_FROZEN' }); await session.release();
});

test('original capture operation identifiers are retained verbatim and tampered metadata fails verification', async () => {
  const { fence } = fixture(), session = await fence.begin(), proof = await session.prove();
  const value = JSON.stringify({ captureId: 'capture-fictional', beginOperationId: 'original-begin', finishOperationId: 'original-finish',
    studentIds: ['fictional-student'], deviceId: 'device-fictional-original', state: 'rejected', finishRejected: true });
  const archive = await createConsistentBrowserBackup({ proof, factory: emptyFactory, storage: new Storage([['kdl-online-capture:class:member', value]]) });
  assert.equal(archive.localMetadata[0].value, value);
  const corrupt = structuredClone(archive); corrupt.localMetadata[0].value = value.replace('original-finish', 'another-finish');
  await assert.rejects(verifyConsistentBrowserBackup(corrupt), { code: 'PRIVATE_BACKUP_LOCAL_METADATA_INVALID' }); await session.release();
});

test('a closed online surface keeps its old native owner until the same original finish operation is reconciled', async () => {
  const { fence } = fixture(), writer = await fence.register('original-online-view'), retained = createRetainedOriginCaptureWriters();
  const identity = { captureId: 'original-capture', beginOperationId: 'original-begin', finishOperationId: 'original-finish' }, key = 'kdl-online-capture:class:member';
  retained.retain(key, identity, writer); const maintenance = await fence.begin();
  await retained.resolve(key, { ...identity, finishOperationId: 'foreign-finish' }, null);
  await retained.resolve('other-key', identity, null);
  await retained.resolve(key, identity, JSON.stringify({ ...identity, state: 'reserved' }));
  await assert.rejects(maintenance.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  await retained.resolve(key, identity, null); assertLiveOriginWriteProof(await maintenance.prove()); await maintenance.release();
});

test('only an exact original rejected admission can release a retained writer without a cleared capture key', async () => {
  const { fence } = fixture(), writer = await fence.register('original-refused-view'), retained = createRetainedOriginCaptureWriters();
  const identity = { captureId: 'original-capture', beginOperationId: 'original-begin', finishOperationId: 'original-finish' }, key = 'capture-key';
  retained.retain(key, identity, writer); const maintenance = await fence.begin();
  await retained.resolve(key, identity, JSON.stringify({ ...identity, beginOperationId: 'foreign-begin', state: 'rejected' }));
  await retained.resolve(key, identity, '{malformed');
  await assert.rejects(maintenance.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  await retained.resolve(key, identity, JSON.stringify({ ...identity, state: 'rejected' }));
  assertLiveOriginWriteProof(await maintenance.prove()); await maintenance.release();
});

test('an explicitly replaced rejected finish retains the same owner until its authorized successor is actually cleared', async () => {
  const { fence } = fixture(), writer = await fence.register('original-rejected-finish-view'), retained = createRetainedOriginCaptureWriters();
  const original = { captureId: 'original-capture', beginOperationId: 'original-begin', finishOperationId: 'rejected-finish', finishRejected: true };
  const next = { ...original, finishOperationId: 'explicit-successor-finish', finishRejected: false }, key = 'capture-key';
  retained.retain(key, original, writer); const maintenance = await fence.begin();
  retained.advanceRejectedFinish(key, { ...original, finishRejected: false }, next, JSON.stringify(next));
  retained.advanceRejectedFinish(key, original, next, JSON.stringify({ ...next, beginOperationId: 'foreign-begin' }));
  await retained.resolve(key, next, null); await assert.rejects(maintenance.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  retained.advanceRejectedFinish(key, original, next, JSON.stringify(next));
  await retained.resolve(key, original, null); await assert.rejects(maintenance.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  await retained.resolve(key, next, JSON.stringify({ ...next, state: 'reserved' })); await assert.rejects(maintenance.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  await retained.resolve(key, next, null); assertLiveOriginWriteProof(await maintenance.prove()); await maintenance.release();
});

test('a persisted maintenance intent survives a lost realm and requires native ownership before explicit resume', async () => {
  const locks = new Locks(), storage = new Storage(), origin = 'https://fictional.invalid';
  const first = createOriginWriteFence({ locks, storage, origin, channel: null }), frozen = await first.begin();
  const saved = JSON.parse(storage.getItem(browserWriteIntentKey)); assert.equal(saved.epoch, frozen.epoch);
  const next = createOriginWriteFence({ locks, storage, origin, channel: null });
  assert.equal(next.frozen, true); await assert.rejects(next.register('reloaded-new-writer'), { code: 'ORIGIN_WRITES_FROZEN' });
  await assert.rejects(next.begin(), { code: 'ORIGIN_MAINTENANCE_OWNED' });
  // Browser termination releases native locks, but cannot clear the persistent intent.
  locks.held.splice(0); const recovered = await next.begin(); assert.equal(recovered.epoch, frozen.epoch);
  const proof = await recovered.prove(); assertLiveOriginWriteProof(proof, origin);
  await recovered.release(); assert.equal(storage.getItem(browserWriteIntentKey), null);
  const writer = await next.register('explicit-resumed-writer'); await writer.release();
});

test('native maintenance cannot release while an asynchronous snapshot reader is active', async () => {
  const { fence } = fixture(), maintenance = await fence.begin(), proof = await maintenance.prove();
  let finish; const pending = new Promise(resolve => { finish = resolve; });
  const reader = withLiveOriginWriteProof(proof, async () => { await pending; return 'original-snapshot'; });
  await assert.rejects(maintenance.release(), { code: 'ORIGIN_BACKUP_READER_BUSY' }); assertLiveOriginWriteProof(proof);
  await assert.rejects(fence.register('new-writer-during-backup'), { code: 'ORIGIN_WRITES_FROZEN' });
  finish(); assert.equal(await reader, 'original-snapshot'); await maintenance.release();
});

test('a malformed or foreign persistent intent blocks admission and is never silently discarded', async () => {
  const storage = new Storage([[browserWriteIntentKey, '{malformed']]), fence = createOriginWriteFence({ locks: new Locks(), storage, channel: null });
  await assert.rejects(fence.register('new-writer'), { code: 'ORIGIN_MAINTENANCE_INTENT_INVALID' });
  await assert.rejects(fence.begin(), { code: 'ORIGIN_MAINTENANCE_INTENT_INVALID' });
  assert.equal(storage.getItem(browserWriteIntentKey), '{malformed');
});

test('reload retains full scope and every unknown device instead of accepting a weaker caller scope', async () => {
  const locks = new Locks(), storage = new Storage(), origin = 'https://fictional.invalid';
  const original = createOriginWriteFence({ locks, storage, origin, channel: null });
  const round = await original.begin({ scope: 'full', unknownParticipants: ['offline-original-device'] });
  const saved = storage.getItem(browserWriteIntentKey); assert.equal(JSON.parse(saved).schema, 'kdl.origin-maintenance-intent.v2');
  locks.held.splice(0);
  const reloaded = createOriginWriteFence({ locks, storage, origin, channel: null });
  await assert.rejects(reloaded.begin({ scope: 'owned-managed-cohort', unknownParticipants: [] }), { code: 'ORIGIN_MAINTENANCE_SCOPE_CHANGED' });
  const recovered = await reloaded.begin(); assert.equal(recovered.epoch, round.epoch); assert.equal(recovered.scope, 'full');
  const issues = await recovered.inspect(); assert.ok(issues.some(row => row.code === 'UNVERIFIED_LEGACY_CLIENTS'));
  assert.ok(issues.some(row => row.writer === 'offline-original-device')); await assert.rejects(recovered.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' });
  assert.equal(storage.getItem(browserWriteIntentKey), saved); await recovered.release();
});

test('an existing v1 maintenance round remains blocked when its original scope was never recorded', async () => {
  const origin = 'https://fictional.invalid', old = { schema: 'kdl.origin-maintenance-intent.v1', origin, epoch: 'original-v1-round', preparedAt: new Date().toISOString() };
  const storage = new Storage([[browserWriteIntentKey, JSON.stringify(old)]]), fence = createOriginWriteFence({ locks: new Locks(), storage, origin, channel: null });
  await assert.rejects(fence.begin({ scope: 'full' }), { code: 'ORIGIN_MAINTENANCE_SCOPE_CHANGED' });
  const recovered = await fence.begin(); assert.equal(recovered.epoch, old.epoch); assert.equal(recovered.scope, 'owned-managed-cohort');
  assert.ok((await recovered.inspect()).some(row => row.writer === 'legacy-maintenance-scope-unrecorded'));
  await assert.rejects(recovered.prove(), { code: 'ORIGIN_WRITERS_NOT_QUIESCENT' }); assert.equal(storage.getItem(browserWriteIntentKey), JSON.stringify(old)); await recovered.release();
});

test('changing a persisted scope invalidates the still-held native proof and never authorizes snapshot work', async () => {
  const storage = new Storage(), origin = 'https://fictional.invalid', fence = createOriginWriteFence({ locks: new Locks(), storage, origin, channel: null });
  const session = await fence.begin(), proof = await session.prove(), original = storage.getItem(browserWriteIntentKey);
  storage.setItem(browserWriteIntentKey, JSON.stringify({ ...JSON.parse(original), unknownParticipants: ['late-offline-device'] }));
  assert.throws(() => assertLiveOriginWriteProof(proof, origin), { code: 'ORIGIN_MAINTENANCE_INTENT_CHANGED' });
  await assert.rejects(session.inspect(), { code: 'ORIGIN_MAINTENANCE_INTENT_CHANGED' });
  storage.setItem(browserWriteIntentKey, original); await session.release();
});
