import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createConsistentCollectionBackup, restoreConsistentCollectionBackup, verifyRestoredConsistentCollectionBackup } from './collection-consistent-backup.mjs';
import { withFrozenRead } from './writer-maintenance.mjs';
import { canonicalAsrAck } from './asr-first-text-ack.mjs';
import type { ReleaseBinding } from './release-activation.mjs';

interface RecoveryAdmission {
  binding: ReleaseBinding; candidateDirectory: string; currentManifestSha256: string;
  pins: readonly { path: string; sha256: string; dev: number; ino: number }[];
  assertSource(): void; report: RecoveryReconciliationReport;
}
export interface RecoveryReconciliationReport {
  schema: 'kdl.collection.recovery-reconciliation.v1'; status: 'CURRENT_DATA_PRESERVED' | 'RECOVERY_RECONCILIATION_BLOCKED';
  recoveredManifestSha256: string; currentManifestSha256: string; comparisons: { resource: string; currentRows: number; recoveredRows: number; codes: string[] }[];
  originalBudgetUsed: true; archivedBudgetActivated: false; automaticallyResubmitted: false; productionSelected: false;
}
const admissions = new WeakMap<object, RecoveryAdmission>();
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
function fail(code: string, report?: RecoveryReconciliationReport): never { throw Object.assign(Error(code), { code, ...(report ? { report } : {}) }); }
function database(path: string): DatabaseSync { const value = new DatabaseSync(path, { readOnly: true }); value.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=0'); return value; }

/** Compare archived rows with the actual freshly frozen current data. A newer
 * current row is never overwritten. Ambiguous updates/deletions are blockers;
 * additive current records are retained. Ledger outcomes may advance in place,
 * but original request/amount/operation binding must still exist unchanged. */
function compareDatabase(recovered: string, current: string, budget: boolean) {
  const old = database(recovered), now = database(current); let oldCount = 0, newCount = 0; const codes: string[] = [];
  try {
    const schema = (db: DatabaseSync) => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    if (canonicalAsrAck(schema(old)) !== canonicalAsrAck(schema(now))) return { currentRows: 0, recoveredRows: 0, codes: ['SCHEMA_REQUIRES_EXPLICIT_RECONCILIATION'] };
    for (const row of schema(old).filter(value => value.type === 'table')) {
      const name = String(row.name), columns = old.prepare(`PRAGMA table_info(${quote(name)})`).all();
      const pk = columns.filter(value => Number(value.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map(value => String(value.name));
      const prior = old.prepare(`SELECT * FROM ${quote(name)}`).all(), latest = now.prepare(`SELECT * FROM ${quote(name)}`).all();
      oldCount += prior.length; newCount += latest.length;
      const signature = (value: Record<string, unknown>) => canonicalAsrAck(pk.length ? pk.map(field => value[field]) : value);
      const currentRows = new Map(latest.map(value => [signature(value), value]));
      for (const original of prior) {
        const present = currentRows.get(signature(original));
        if (!present) { codes.push('ARCHIVED_ROW_ABSENT_FROM_CURRENT'); continue; }
        if (!budget) { if (canonicalAsrAck(original) !== canonicalAsrAck(present)) codes.push('ARCHIVED_ROW_CHANGED_IN_CURRENT'); }
        else {
          // Status/result/settlements may advance; never roll them back. The
          // immutable reservation/request binding remains an exact comparison.
          const mutable = new Set(['status','result','outcome','usage_json']);
          const stable = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([field]) => !mutable.has(field)));
          if (canonicalAsrAck(stable(original)) !== canonicalAsrAck(stable(present))) codes.push('ORIGINAL_LEDGER_BINDING_CHANGED');
        }
      }
    }
    return { currentRows: newCount, recoveredRows: oldCount, codes: [...new Set(codes)] };
  } finally { old.close(); now.close(); }
}

/** Builds a new cold candidate from CURRENT frozen data, never by overwriting
 * the source or promoting the archived budget. Both originals remain intact.
 * Old-only/conflicting rows remain in their old recovery tree and block
 * activation rather than inventing merge semantics or new charge IDs. */
export async function prepareCollectionRecoveryAdmission(options: {
  currentProof: unknown; recoveredDirectory: string; recoveredManifestPath: string; recoveredManifestSha256: string;
  currentSnapshotDirectory: string; candidateDirectory: string;
  sourceScope?: unknown;
}): Promise<{ admission: object; report: RecoveryReconciliationReport; stateDirectory: string; budgetPath: string }> {
  const restored = await verifyRestoredConsistentCollectionBackup({ directory: options.recoveredDirectory, sourceManifestPath: options.recoveredManifestPath,
    expectedManifestSha256: options.recoveredManifestSha256 });
  return withFrozenRead(options.currentProof, async lease => {
    const source = restored.manifest.sourceInventory;
    if (restored.manifest.origin !== lease.origin || restored.manifest.dataNamespace !== lease.dataNamespace
      || !source.budgetPath || !lease.inventory.budgetPath || key(source.budgetPath) !== key(lease.inventory.budgetPath)) fail('COLLECTION_RECOVERY_ORIGINAL_BINDING_REQUIRED');
    const current = await createConsistentCollectionBackup({ proof: options.currentProof, targetDirectory: options.currentSnapshotDirectory, sourceScope: options.sourceScope });
    const report: RecoveryReconciliationReport = { schema: 'kdl.collection.recovery-reconciliation.v1', status: 'CURRENT_DATA_PRESERVED',
      recoveredManifestSha256: options.recoveredManifestSha256, currentManifestSha256: current.manifestSha256, comparisons: [],
      originalBudgetUsed: true, archivedBudgetActivated: false, automaticallyResubmitted: false, productionSelected: false };
    for (const [name, entry] of Object.entries(restored.manifest.files)) {
      const latest = current.manifest.files[name];
      if (!latest) { report.comparisons.push({ resource: name, currentRows: 0, recoveredRows: 0, codes: ['ARCHIVED_RESOURCE_ABSENT_FROM_CURRENT'] }); continue; }
      if (entry.database) report.comparisons.push({ resource: name, ...compareDatabase(resolve(restored.directory, name), resolve(current.directory, name), entry.role === 'budget') });
      else report.comparisons.push({ resource: name, currentRows: 0, recoveredRows: 0, codes: entry.sha256 === latest.sha256 ? [] : ['ARCHIVED_FILE_CHANGED_IN_CURRENT'] });
    }
    lease.assertCurrent();
    if (report.comparisons.some(row => row.codes.length)) { report.status = 'RECOVERY_RECONCILIATION_BLOCKED'; fail('COLLECTION_RECOVERY_RECONCILIATION_REQUIRED', report); }
    const candidate = await restoreConsistentCollectionBackup({ directory: current.directory, targetDirectory: options.candidateDirectory, expectedManifestSha256: current.manifestSha256 });
    const pins = Object.entries(current.manifest.files).map(([name, entry]) => {
      const path = resolve(candidate.directory, name), info = lstatSync(path);
      return { path, sha256: entry.sha256, dev: info.dev, ino: info.ino };
    });
    for (const name of ['.collection-recovery-hold.json', 'restore-receipt.json']) {
      const path = resolve(candidate.directory, name), info = lstatSync(path);
      pins.push({ path, sha256: hash(readFileSync(path)), dev: info.dev, ino: info.ino });
    }
    const admission = Object.freeze({ schema: 'kdl.collection.recovery-admission.v1' });
    admissions.set(admission, { binding: { origin: lease.origin, stateDirectory: candidate.stateDirectory, budgetPath: lease.inventory.budgetPath },
      candidateDirectory: candidate.directory, currentManifestSha256: current.manifestSha256, pins, assertSource: () => lease.assertCurrent(), report });
    return { admission, report, stateDirectory: candidate.stateDirectory, budgetPath: lease.inventory.budgetPath };
  });
}
/** This capability is consumed before constructors mutate the candidate. The
 * copied archived ledger stays inside the permanent hold and is never selected. */
export function assertCollectionRecoveryAdmissionCurrent(proof: unknown, binding: ReleaseBinding): void {
  const value = proof && typeof proof === 'object' ? admissions.get(proof) : undefined;
  if (!value || value.binding.origin !== binding.origin || key(value.binding.stateDirectory) !== key(binding.stateDirectory)
    || key(value.binding.budgetPath) !== key(binding.budgetPath)) fail('COLLECTION_RECOVERY_ADMISSION_INVALID');
  value.assertSource();
  for (const pin of value.pins) {
    const info = lstatSync(pin.path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || key(realpathSync(pin.path)) !== key(pin.path)
      || info.dev !== pin.dev || info.ino !== pin.ino || hash(readFileSync(pin.path)) !== pin.sha256) fail('COLLECTION_RECOVERY_CANDIDATE_CHANGED');
  }
}
