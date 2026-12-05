import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runtimeHandoffFixture } from './fixtures/runtime-handoff.mjs';
import { createConsistentCollectionBackup, restoreConsistentCollectionBackup } from '../backend/core/collection-consistent-backup.mjs';
import { prepareCollectionRecoveryAdmission, assertCollectionRecoveryAdmissionCurrent } from '../backend/core/recovery-admission.mjs';
import { assertCollectionRecoveryNotIsolated, collectionRecoveryHoldName } from '../backend/core/recovery-isolation.mjs';

async function recovered(t) {
  const f = await runtimeHandoffFixture(t);
  const archive = await createConsistentCollectionBackup({ proof: f.proof, targetDirectory: join(f.home, 'archived') });
  const restored = await restoreConsistentCollectionBackup({ directory: archive.directory, expectedManifestSha256: archive.manifestSha256, targetDirectory: join(f.home, 'old-restored') });
  return { f, archive, restored,
    prepare() { return prepareCollectionRecoveryAdmission({ currentProof: f.proof, recoveredDirectory: restored.directory,
      recoveredManifestPath: join(archive.directory, 'collection-consistent-backup.json'), recoveredManifestSha256: archive.manifestSha256,
      currentSnapshotDirectory: join(f.home, 'current-snapshot'), candidateDirectory: join(f.home, 'candidate') }); } };
}
function mutate(path, action) { const db = new DatabaseSync(path); try { action(db); } finally { db.close(); } }

test('exact recovery creates a fresh cold candidate, preserves original unknown budget and grants no plain startup', async t => {
  const { f, restored, prepare } = await recovered(t), original = f.ledger(), archived = await readFile(join(restored.directory, 'budget/ledger.sqlite'));
  const result = await prepare(), binding = { origin: f.origin, stateDirectory: result.stateDirectory, budgetPath: f.budgetPath };
  assert.equal(result.report.status, 'CURRENT_DATA_PRESERVED'); assert.equal(result.report.archivedBudgetActivated, false);
  assert.equal(result.budgetPath, f.budgetPath); assert.notEqual(result.budgetPath, join(restored.directory, 'budget/ledger.sqlite'));
  assertCollectionRecoveryAdmissionCurrent(result.admission, binding);
  assert.throws(() => assertCollectionRecoveryNotIsolated(result.stateDirectory), { code: 'COLLECTION_RECOVERY_ISOLATED' });
  assert.ok((await lstat(join(f.home, 'candidate', collectionRecoveryHoldName))).isFile());
  assert.deepEqual(f.ledger(), original); assert.deepEqual(await readFile(join(restored.directory, 'budget/ledger.sqlite')), archived);
  for (const invalid of [{}, JSON.parse(JSON.stringify(result.admission)), result.report]) assert.throws(() => assertCollectionRecoveryAdmissionCurrent(invalid, binding), { code: 'COLLECTION_RECOVERY_ADMISSION_INVALID' });
});

test('newer current reservations stay in the original ledger and the fresh candidate without reissuing the old unknown event', async t => {
  const { f, prepare } = await recovered(t);
  mutate(f.budgetPath, db => db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)').run('fictional-handoff', 'newer-unknown-event', 'deepseek', 'b'.repeat(64), .25, 'unknown', null, Date.now()));
  const original = f.ledger(), result = await prepare(); assert.equal(result.report.status, 'CURRENT_DATA_PRESERVED');
  assert.deepEqual(f.ledger(), original); assert.equal(f.ledger().length, 2); assert.ok(f.ledger().every(row => row.status === 'unknown'));
  const db = new DatabaseSync(join(f.home, 'candidate/budget/ledger.sqlite'), { readOnly: true });
  try { assert.deepEqual(db.prepare('SELECT * FROM fusion_live_calls ORDER BY event_id').all(), original); } finally { db.close(); }
});

test('an archived unknown charge missing in the current ledger blocks recovery instead of silently restoring its archived budget', async t => {
  const { f, restored, prepare } = await recovered(t), archiveBytes = await readFile(join(restored.directory, 'budget/ledger.sqlite'));
  mutate(f.budgetPath, db => db.exec('DELETE FROM fusion_live_calls'));
  await assert.rejects(prepare(), error => error.code === 'COLLECTION_RECOVERY_RECONCILIATION_REQUIRED'
    && error.report.status === 'RECOVERY_RECONCILIATION_BLOCKED' && error.report.comparisons.some(row => row.codes.includes('ARCHIVED_ROW_ABSENT_FROM_CURRENT')));
  assert.deepEqual(f.ledger(), []); assert.deepEqual(await readFile(join(restored.directory, 'budget/ledger.sqlite')), archiveBytes);
  await assert.rejects(lstat(join(f.home, 'candidate')), { code: 'ENOENT' }); assert.equal(f.maintenance.status().phase, 'frozen');
});

test('changed current classroom state is retained and requires explicit reconciliation; no automatic merge overwrites either copy', async t => {
  const { f, restored, prepare } = await recovered(t), source = join(f.stateDirectory, 'online-classrooms.sqlite');
  mutate(source, db => db.prepare('UPDATE online_state SET revision=revision+1').run());
  const archived = await readFile(join(restored.directory, 'state/online-classrooms.sqlite'));
  await assert.rejects(prepare(), error => error.code === 'COLLECTION_RECOVERY_RECONCILIATION_REQUIRED' && error.report.comparisons.some(row => row.codes.includes('ARCHIVED_ROW_CHANGED_IN_CURRENT')));
  const db = new DatabaseSync(source, { readOnly: true }); try { assert.equal(db.prepare('SELECT revision FROM online_state').get().revision, 2); } finally { db.close(); }
  assert.deepEqual(await readFile(join(restored.directory, 'state/online-classrooms.sqlite')), archived);
});

test('candidate mutation and released source proof revoke an otherwise valid recovery capability', async t => {
  const { f, prepare } = await recovered(t), result = await prepare(), binding = { origin: f.origin, stateDirectory: result.stateDirectory, budgetPath: f.budgetPath };
  mutate(join(result.stateDirectory, 'online-classrooms.sqlite'), db => db.prepare('UPDATE online_state SET revision=revision+1').run());
  assert.throws(() => assertCollectionRecoveryAdmissionCurrent(result.admission, binding), { code: 'COLLECTION_RECOVERY_CANDIDATE_CHANGED' });
  f.maintenance.release(f.proof);
  assert.throws(() => assertCollectionRecoveryAdmissionCurrent(result.admission, binding), { code: 'MAINTENANCE_LIVE_PROOF_LOST' });
});
