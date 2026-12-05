import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile, access } from 'node:fs/promises';
import { runtimeHandoffFixture } from './fixtures/runtime-handoff.mjs';
import { prepareCollectionTakeover, assertCollectionTakeoverPreparation, assertCollectionTakeoverPreparationArtifacts } from '../backend/core/takeover-preparation.mjs';
import { runCollectionMaintenance } from '../scripts/collection-maintenance.mjs';

async function prepared(t) {
  const fixture = await runtimeHandoffFixture(t), selection = await fixture.selection();
  const value = await prepareCollectionTakeover({ stop: fixture.stop, selection,
    backupDirectory: join(fixture.home, 'final-backup'), recoveryDirectory: join(fixture.home, 'isolated-recovery') });
  return { ...fixture, selection, ...value };
}
test('takeover requires a real final backup plus actual isolated recovery, retaining original state and unknown budget', async t => {
  const f = await runtimeHandoffFixture(t), before = f.ledger(), selection = await f.selection();
  const { preparation, report } = await prepareCollectionTakeover({ stop: f.stop, selection,
    backupDirectory: join(f.home, 'final-backup'), recoveryDirectory: join(f.home, 'isolated-recovery') });
  assert.equal(report.status, 'TAKEOVER_BACKUP_AND_RECOVERY_VERIFIED');
  assert.equal(report.productionSelected, false); assert.deepEqual(f.ledger(), before);
  assert.deepEqual(await assertCollectionTakeoverPreparation(preparation, { stop: f.stop, selection }), report);
  assert.equal((await runCollectionMaintenance({ action: 'system-verify', directory: report.backupDirectory, expectedManifestSha256: report.backupManifestSha256 })).manifestSha256, report.backupManifestSha256);
  assert.equal((await runCollectionMaintenance({ action: 'system-recovery-verify', directory: report.recoveryDirectory, expectedReceiptSha256: report.recoveryReceiptSha256 })).status, 'ISOLATED_RECOVERY_VERIFIED');
  await assert.rejects(access(join(f.controlDirectory, 'active-release.json')));
  await assert.rejects(assertCollectionTakeoverPreparation(JSON.parse(JSON.stringify(preparation)), { stop: f.stop, selection }), { code: 'TAKEOVER_PREPARATION_REQUIRED' });
  await assert.rejects(assertCollectionTakeoverPreparation(report, { stop: f.stop, selection }), { code: 'TAKEOVER_PREPARATION_REQUIRED' });
});
test('preparation binds the original live writer proofs and exact requested target generation', async t => {
  const f = await prepared(t);
  await assert.rejects(assertCollectionTakeoverPreparation(f.preparation, { stop: { ...f.stop, review: { ...f.review } }, selection: f.selection }), { code: 'TAKEOVER_PREPARATION_BINDING_MISMATCH' });
  await assert.rejects(assertCollectionTakeoverPreparation(f.preparation, { stop: f.stop, selection: { ...f.selection, expectedGeneration: 1 } }), { code: 'TAKEOVER_PREPARATION_BINDING_MISMATCH' });
  assert.equal(assertCollectionTakeoverPreparationArtifacts(f.preparation).operationId, f.operationId);
});
test('changing a verified backup payload or adding an empty recovery directory revokes preparation', async t => {
  const f = await prepared(t), path = join(f.report.backupDirectory, 'collection-system-backup.json');
  const original = await readFile(path); await writeFile(path, Buffer.concat([original, Buffer.from(' ')]));
  assert.throws(() => assertCollectionTakeoverPreparationArtifacts(f.preparation), { code: 'TAKEOVER_PREPARATION_CHANGED' });
  await writeFile(path, original);
  const { mkdir } = await import('node:fs/promises'); await mkdir(join(f.report.recoveryDirectory, 'unexpected-empty'));
  await assert.rejects(assertCollectionTakeoverPreparation(f.preparation, { stop: f.stop, selection: f.selection }), { code: 'TAKEOVER_PREPARATION_CHANGED' });
});
test('system maintenance rejects caller assertions and cannot turn a JSON request into takeover', async () => {
  await assert.rejects(runCollectionMaintenance({ action: 'system-restore', directory: 'C:/fictional', targetDirectory: 'C:/fictional-new',
    expectedManifestSha256: 'a'.repeat(64), stopped: true }), /MAINTENANCE_REQUEST_INVALID/);
  await assert.rejects(runCollectionMaintenance({ action: 'takeover', productionApproved: true }), /MAINTENANCE_REQUEST_INVALID/);
});
