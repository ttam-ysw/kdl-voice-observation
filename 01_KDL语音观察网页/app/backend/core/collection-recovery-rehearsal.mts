import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, parse, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { restoreCollectionCohortBackup, verifyCollectionCohortBackup, verifyCollectedBrowserSnapshot } from './collection-cohort-backup.mjs';
import type { CollectionCohortBackupManifest } from './collection-cohort-backup.mjs';
import { verifyRestoredConsistentCollectionBackup } from './collection-consistent-backup.mjs';
import { verifyCollectionRecoveryHold } from './recovery-isolation.mjs';
import { restoreCollectionSystemBackup,verifyRestoredCollectionSystemBackup } from './collection-system-backup.mjs';

const RECEIPT = 'recovery-rehearsal.json';
const COHORT_SOURCE = 'recovery-source/cohort-manifest.json';
const BACKEND_SOURCE = 'recovery-source/backend-manifest.json';
const HOLD = '.collection-recovery-hold.json';
const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function need(value: unknown, code = 'COLLECTION_RECOVERY_INVALID'): asserts value { if (!value) throw Object.assign(Error(code), { code }); }
function exact(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> { need(object(value) && Object.keys(value).sort().join(',') === [...fields].sort().join(',')); }
function safe(name: string): boolean { return name.length > 0 && !name.includes('\\') && !name.startsWith('/') && name.split('/').every(part => part && part !== '.' && part !== '..' && !/[\x00-\x1f<>:"|?*]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)); }
async function noLinks(path: string): Promise<void> {
  need(isAbsolute(path)); let at = parse(path).root;
  for (const part of relative(at, path).split(/[\\/]/).filter(Boolean)) { at = resolve(at, part); need(!(await lstat(at)).isSymbolicLink(), 'COLLECTION_RECOVERY_PATH_INVALID'); }
}
async function bytes(path: string): Promise<Buffer> {
  await noLinks(path); const before = await lstat(path); need(before.isFile() && before.nlink === 1, 'COLLECTION_RECOVERY_PATH_INVALID');
  const data = await readFile(path), after = await lstat(path);
  need(!after.isSymbolicLink() && after.nlink === 1 && before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeMs === after.mtimeMs, 'COLLECTION_RECOVERY_CHANGED'); return data;
}
async function writeNew(path: string, data: Uint8Array): Promise<void> {
  await noLinks(dirname(path)); const handle = await open(path, 'wx', 0o600); try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
}
interface FilePin { sha256: string; size: number }
async function tree(directory: string): Promise<Record<string, FilePin>> {
  await noLinks(directory); const result = Object.create(null) as Record<string, FilePin>;
  async function walk(at: string): Promise<void> {
    for (const entry of await readdir(resolve(directory, at), { withFileTypes: true })) {
      const name = at ? at + '/' + entry.name : entry.name; need(safe(name), 'COLLECTION_RECOVERY_PATH_INVALID'); await noLinks(resolve(directory, name));
      if (entry.isDirectory()) await walk(name); else { const data = await bytes(resolve(directory, name)); result[name] = { sha256: hash(data), size: data.length }; }
    }
  }
  await walk(''); return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
interface RecoveryReceipt {
  schema: 'kdl.collection.recovery-rehearsal.v1'; status: 'ISOLATED_RECOVERY_VERIFIED'; createdAt: string;
  sourceManifestSha256: string; backendManifestSha256: string; files: Record<string, FilePin>;
  scope: 'enumerated-inventory-partial'; wholeSystemConsistency: false; remoteContinuingQuiescence: false;
  productionSelected: false; automaticallyStarted: false; automaticRetry: false; authorityRestored: false; browserStorageModified: false;
}
/** A pinned description is evidence of preserved bytes, never permission to run recovered tasks. */
async function inspectRestored(root: string, sourcePin: string): Promise<{ files: Record<string, FilePin>; backendManifestSha256: string }> {
  const cohortBytes = await bytes(resolve(root, COHORT_SOURCE)); need(hash(cohortBytes) === sourcePin, 'COLLECTION_RECOVERY_SOURCE_PIN_MISMATCH');
  const raw: unknown = JSON.parse(cohortBytes.toString('utf8'));
  need(object(raw) && raw.schema === 'kdl.collection.cohort-backup.v1' && raw.scope === 'enumerated-inventory-partial' && raw.wholeSystemConsistency === false && raw.productionSelected === false && raw.remoteContinuingQuiescence === false && object(raw.backend) && digest(raw.backend.manifestSha256) && object(raw.files) && Array.isArray(raw.browserSnapshots) && Array.isArray(raw.externalSnapshots));
  const cohort = raw as unknown as CollectionCohortBackupManifest;
  const backend = await verifyRestoredConsistentCollectionBackup({ directory: resolve(root, 'backend-restore'), sourceManifestPath: resolve(root, BACKEND_SOURCE), expectedManifestSha256: cohort.backend.manifestSha256 });
  const expected = new Map<string, FilePin>();
  for (const [name, entry] of Object.entries(backend.manifest.files)) { need(safe(name)); expected.set('backend-restore/' + name, { sha256: entry.sha256, size: entry.size }); }
  const ids = new Set<string>();
  for (const item of cohort.browserSnapshots) {
    need(object(item) && typeof item.file === 'string' && /^browsers\/[a-f0-9]{64}\.json$/.test(item.file) && !ids.has(item.file)); ids.add(item.file);
    const data = await bytes(resolve(root, 'collected-exports', item.file)), pin = cohort.files[item.file];
    need(pin && hash(data) === pin.sha256 && data.length === pin.size && hash(data) === item.sourceSha256, 'COLLECTION_RECOVERY_PAYLOAD_CHANGED');
    const checked = verifyCollectedBrowserSnapshot(JSON.parse(data.toString('utf8')));
    need(checked.sha256 === item.archiveSha256 && checked.epoch === item.snapshotEpoch && checked.origin === item.origin && same(checked.missing, item.missing));
    expected.set('collected-exports/' + item.file, pin);
  }
  for (const item of cohort.externalSnapshots) {
    need(object(item) && typeof item.file === 'string' && /^external\/\d{4}\.sqlite$/.test(item.file) && !ids.has(item.file)); ids.add(item.file);
    const path = resolve(root, 'collected-exports', item.file), data = await bytes(path), pin = cohort.files[item.file];
    need(pin && hash(data) === pin.sha256 && data.length === pin.size, 'COLLECTION_RECOVERY_PAYLOAD_CHANGED');
    const db = new DatabaseSync(path, { readOnly: true }); try { db.exec('PRAGMA query_only=ON'); need(db.prepare('PRAGMA integrity_check').all().every(row => row.integrity_check === 'ok') && db.prepare('PRAGMA foreign_key_check').all().length === 0, 'COLLECTION_RECOVERY_DATABASE_INVALID'); } finally { db.close(); }
    expected.set('collected-exports/' + item.file, pin);
  }
  for (const name of [HOLD, 'backend-restore/' + HOLD, 'cohort-restore-receipt.json', 'backend-restore/restore-receipt.json', COHORT_SOURCE, BACKEND_SOURCE]) {
    const data = await bytes(resolve(root, name)); expected.set(name, { sha256: hash(data), size: data.length });
  }
  await verifyCollectionRecoveryHold({directory:root,sourceManifestSha256:sourcePin,kind:'cohort'});
  const actual = await tree(root); delete actual[RECEIPT];
  need(actual && same(actual, Object.fromEntries([...expected.entries()].sort(([a], [b]) => a.localeCompare(b)))), 'COLLECTION_RECOVERY_INVENTORY_CHANGED');
  return { files: actual, backendManifestSha256: cohort.backend.manifestSha256 };
}
/** New directory only. A failed attempt remains isolated; no cleanup or startup occurs. */
export async function rehearseCollectionCohortRecovery({ directory, targetDirectory, expectedManifestSha256 }: { directory: string; targetDirectory: string; expectedManifestSha256: string }): Promise<{ directory: string; receiptSha256: string; receipt: RecoveryReceipt }> {
  need(isAbsolute(directory) && isAbsolute(targetDirectory) && digest(expectedManifestSha256));
  const source = await verifyCollectionCohortBackup({ directory, expectedManifestSha256 });
  const cohortBytes = await bytes(resolve(source.directory, 'collection-cohort-backup.json'));
  const backendBytes = await bytes(resolve(source.directory, 'backend/collection-consistent-backup.json'));
  need(hash(cohortBytes) === expectedManifestSha256 && hash(backendBytes) === source.manifest.backend.manifestSha256, 'COLLECTION_RECOVERY_SOURCE_PIN_MISMATCH');
  const restored = await restoreCollectionCohortBackup({ directory: source.directory, targetDirectory, expectedManifestSha256 });
  await mkdir(resolve(restored.directory, 'recovery-source'), { mode: 0o700 });
  await writeNew(resolve(restored.directory, COHORT_SOURCE), cohortBytes); await writeNew(resolve(restored.directory, BACKEND_SOURCE), backendBytes);
  const checked = await inspectRestored(restored.directory, expectedManifestSha256);
  await verifyCollectionCohortBackup({ directory: source.directory, expectedManifestSha256 });
  need(same(checked, await inspectRestored(restored.directory, expectedManifestSha256)), 'COLLECTION_RECOVERY_CHANGED');
  const receipt: RecoveryReceipt = { schema: 'kdl.collection.recovery-rehearsal.v1', status: 'ISOLATED_RECOVERY_VERIFIED', createdAt: new Date().toISOString(), sourceManifestSha256: expectedManifestSha256, backendManifestSha256: checked.backendManifestSha256, files: checked.files,
    scope: 'enumerated-inventory-partial', wholeSystemConsistency: false, remoteContinuingQuiescence: false, productionSelected: false, automaticallyStarted: false, automaticRetry: false, authorityRestored: false, browserStorageModified: false };
  const encoded = Buffer.from(JSON.stringify(receipt, null, 2) + '\n'); await writeNew(resolve(restored.directory, RECEIPT), encoded);
  await verifyCollectionCohortRecovery({ directory: restored.directory, expectedReceiptSha256: hash(encoded) });
  return { directory: restored.directory, receiptSha256: hash(encoded), receipt };
}
/** Does not require the original source directory. Requires an independently retained receipt pin. */
export async function verifyCollectionCohortRecovery({ directory, expectedReceiptSha256 }: { directory: string; expectedReceiptSha256: string }): Promise<{ status: 'ISOLATED_RECOVERY_VERIFIED'; receiptSha256: string; receipt: RecoveryReceipt; productionSelected: false; automaticRetry: false }> {
  need(isAbsolute(directory) && digest(expectedReceiptSha256)); const root = resolve(directory), encoded = await bytes(resolve(root, RECEIPT)); need(hash(encoded) === expectedReceiptSha256, 'COLLECTION_RECOVERY_RECEIPT_PIN_MISMATCH');
  const raw: unknown = JSON.parse(encoded.toString('utf8'));
  exact(raw, ['schema','status','createdAt','sourceManifestSha256','backendManifestSha256','files','scope','wholeSystemConsistency','remoteContinuingQuiescence','productionSelected','automaticallyStarted','automaticRetry','authorityRestored','browserStorageModified']);
  need(raw.schema === 'kdl.collection.recovery-rehearsal.v1' && raw.status === 'ISOLATED_RECOVERY_VERIFIED' && Number.isFinite(Date.parse(String(raw.createdAt))) && digest(raw.sourceManifestSha256) && digest(raw.backendManifestSha256) && object(raw.files) && raw.scope === 'enumerated-inventory-partial' && ['wholeSystemConsistency','remoteContinuingQuiescence','productionSelected','automaticallyStarted','automaticRetry','authorityRestored','browserStorageModified'].every(name => raw[name] === false));
  const checked = await inspectRestored(root, raw.sourceManifestSha256);
  need(same(raw.files, checked.files) && raw.backendManifestSha256 === checked.backendManifestSha256, 'COLLECTION_RECOVERY_PAYLOAD_CHANGED');
  const finalFiles = await tree(root); delete finalFiles[RECEIPT]; need(same(finalFiles, checked.files) && hash(await bytes(resolve(root, RECEIPT))) === expectedReceiptSha256, 'COLLECTION_RECOVERY_CHANGED');
  return { status: 'ISOLATED_RECOVERY_VERIFIED', receiptSha256: expectedReceiptSha256, receipt: raw as unknown as RecoveryReceipt, productionSelected: false, automaticRetry: false };
}

/** Explicit v2 sibling. The v1 entrypoints and receipt format remain unchanged. */
export async function rehearseCollectionSystemRecovery(options:{directory:string;targetDirectory:string;expectedManifestSha256:string}):Promise<Awaited<ReturnType<typeof restoreCollectionSystemBackup>>&{status:'ISOLATED_RECOVERY_VERIFIED';productionSelected:false;automaticRetry:false}>{
  const restored=await restoreCollectionSystemBackup(options);
  await verifyRestoredCollectionSystemBackup({directory:restored.directory,expectedReceiptSha256:restored.receiptSha256});
  return{...restored,status:'ISOLATED_RECOVERY_VERIFIED',productionSelected:false,automaticRetry:false};
}
export const verifyCollectionSystemRecovery=verifyRestoredCollectionSystemBackup;
