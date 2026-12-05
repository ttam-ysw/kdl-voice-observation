import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { withVerifiedCollectionStop } from './writer-stop-verification.mjs';
import { assertCurrentWriterInventoryReview } from './writer-inventory.mjs';
import { createVerifiedCollectionSystemBackup, verifyCollectionSystemBackup,
  restoreCollectionSystemBackup, verifyRestoredCollectionSystemBackup } from './collection-system-backup.mjs';
import type { CollectionCohortCaptureOptions } from './collection-cohort-backup.mjs';
import type { CollectionStopOptions } from './runtime-admission.mjs';
import { verifyApplicationRelease } from './release-activation.mjs';
import type { ReleaseSelectionRequest } from './release-activation.mjs';

export interface CollectionTakeoverPreparationReport {
  status: 'TAKEOVER_BACKUP_AND_RECOVERY_VERIFIED'; operationId: string; epoch: number; revision: number; rosterSha256: string;
  backupDirectory: string; backupManifestSha256: string; recoveryDirectory: string; recoveryReceiptSha256: string;
  targetManifestSha256: string; liveAuthority: false; productionSelected: false; automaticRetry: false;
}
interface Preparation {
  stop: CollectionStopOptions; selection: string; report: CollectionTakeoverPreparationReport; pins: readonly [string, string][];
}
const preparations = new WeakMap<object, Preparation>();
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const canonical = (value: unknown): string => JSON.stringify(value, (_key, child: unknown) =>
  child && typeof child === 'object' && !Array.isArray(child)
    ? Object.fromEntries(Object.entries(child).sort(([a], [b]) => a.localeCompare(b))) : child);
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
function treePin(directory: string): string {
  if (!isAbsolute(directory)) fail('TAKEOVER_PREPARATION_PATH_INVALID');
  for (let at = resolve(directory);;) {
    const info = lstatSync(at);
    if (info.isSymbolicLink() || key(realpathSync(at)) !== key(at)) fail('TAKEOVER_PREPARATION_PATH_INVALID');
    const parent = dirname(at); if (parent === at) break; at = parent;
  }
  const result: [string, string][] = [];
  function walk(at: string, prefix: string) {
    for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = resolve(at, entry.name), name = prefix + entry.name, before = lstatSync(path);
      if (before.isSymbolicLink()) fail('TAKEOVER_PREPARATION_PATH_INVALID');
      if (before.isDirectory()) { result.push([name + '/', 'directory']); walk(path, name + '/'); }
      else {
        if (!before.isFile() || before.nlink !== 1) fail('TAKEOVER_PREPARATION_PATH_INVALID');
        const bytes = readFileSync(path), after = lstatSync(path);
        if (after.isSymbolicLink() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino
          || before.size !== after.size || before.mtimeMs !== after.mtimeMs) fail('TAKEOVER_PREPARATION_CHANGED');
        result.push([name, hash(bytes)]);
      }
    }
  }
  walk(resolve(directory), ''); return hash(JSON.stringify(result));
}
function value(capability: unknown): Preparation {
  const prepared = capability && typeof capability === 'object' ? preparations.get(capability) : undefined;
  if (!prepared) fail('TAKEOVER_PREPARATION_REQUIRED'); return prepared;
}
/** These pins may still be checked after the old frozen gate has transferred.
 * They cannot create runtime authority or reinstate the former writer proof. */
export function assertCollectionTakeoverPreparationArtifacts(capability: unknown): CollectionTakeoverPreparationReport {
  const prepared = value(capability);
  for (const [directory, expected] of prepared.pins) if (treePin(directory) !== expected) fail('TAKEOVER_PREPARATION_CHANGED');
  return prepared.report;
}
export async function assertCollectionTakeoverPreparation(capability: unknown, expected: {
  stop: CollectionStopOptions; selection: ReleaseSelectionRequest;
}): Promise<CollectionTakeoverPreparationReport> {
  const prepared = value(capability), original = prepared.stop;
  if (canonical(expected.selection) !== prepared.selection || expected.stop.review !== original.review
    || expected.stop.backendProof !== original.backendProof || expected.stop.browserProof !== original.browserProof
    || expected.stop.programProof !== original.programProof || expected.stop.sqliteProof !== original.sqliteProof
    || expected.stop.fileProof !== original.fileProof || canonical(expected.stop.inventory) !== canonical(original.inventory))
    fail('TAKEOVER_PREPARATION_BINDING_MISMATCH');
  return withVerifiedCollectionStop({ ...expected.stop, work: async () => {
    const report = assertCollectionTakeoverPreparationArtifacts(capability);
    await verifyCollectionSystemBackup({ directory: report.backupDirectory, expectedManifestSha256: report.backupManifestSha256 });
    await verifyRestoredCollectionSystemBackup({ directory: report.recoveryDirectory, expectedReceiptSha256: report.recoveryReceiptSha256 });
    return assertCollectionTakeoverPreparationArtifacts(capability);
  } });
}
/** Explicitly creates new private directories. Every registered writer must be
 * held throughout capture and isolated restore; no saved success report counts.
 * This operation does not select a release, start a provider or overwrite data. */
export async function prepareCollectionTakeover(options: {
  stop: CollectionStopOptions; selection: ReleaseSelectionRequest; backupDirectory: string; recoveryDirectory: string;
  browserSnapshots?: CollectionCohortCaptureOptions['browserSnapshots']; externalSqlitePaths?: readonly string[];
}): Promise<{ preparation: object; report: CollectionTakeoverPreparationReport }> {
  const review = assertCurrentWriterInventoryReview(options.stop.review);
  if (options.selection.mode !== 'operator-production' || options.selection.operationId !== review.operationId
    || options.selection.binding.origin !== review.origin) fail('TAKEOVER_PREPARATION_BINDING_MISMATCH');
  await verifyApplicationRelease(options.selection.target);
  return withVerifiedCollectionStop({ ...options.stop, work: async () => {
    const backup = await createVerifiedCollectionSystemBackup({ proof: options.stop.backendProof, review,
      targetDirectory: options.backupDirectory, browserSnapshots: options.browserSnapshots, externalSqlitePaths: options.externalSqlitePaths,
      browserProof: options.stop.browserProof, programProof: options.stop.programProof, fileProof: options.stop.fileProof });
    await verifyCollectionSystemBackup({ directory: backup.directory, expectedManifestSha256: backup.manifestSha256 });
    const recovery = await restoreCollectionSystemBackup({ directory: backup.directory, targetDirectory: options.recoveryDirectory,
      expectedManifestSha256: backup.manifestSha256 });
    await verifyRestoredCollectionSystemBackup({ directory: recovery.directory, expectedReceiptSha256: recovery.receiptSha256 });
    const report: CollectionTakeoverPreparationReport = Object.freeze({ status: 'TAKEOVER_BACKUP_AND_RECOVERY_VERIFIED',
      operationId: review.operationId, epoch: review.epoch, revision: review.revision, rosterSha256: review.rosterSha256,
      backupDirectory: backup.directory, backupManifestSha256: backup.manifestSha256,
      recoveryDirectory: recovery.directory, recoveryReceiptSha256: recovery.receiptSha256,
      targetManifestSha256: options.selection.target.manifestSha256, liveAuthority: false, productionSelected: false, automaticRetry: false });
    const preparation = Object.freeze({ schema: 'kdl.collection.takeover-preparation.v1' });
    preparations.set(preparation, { stop: Object.freeze({ ...options.stop, inventory: Object.freeze({ ...options.stop.inventory }) }),
      selection: canonical(options.selection), report, pins: [[backup.directory, treePin(backup.directory)], [recovery.directory, treePin(recovery.directory)]] });
    return { preparation, report };
  } });
}
