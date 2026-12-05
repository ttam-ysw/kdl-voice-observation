import { lstatSync, realpathSync } from 'node:fs';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { collectionRuntimeResourceAllowed } from './runtime-admission.mjs';

export const collectionRecoveryHoldName = '.collection-recovery-hold.json';
export interface CollectionRecoveryHold {
  schema: 'kdl.collection.recovery-hold.v1'; kind: 'backend' | 'cohort';
  sourceManifestSha256: string; createdAt: string; status: 'ISOLATED';
  automaticallyStarted: false; authorityRestored: false; productionSelected: false;
}
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const key = (value: string) => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
function fail(code: string): never { throw Object.assign(Error(code), { code }); }

/** A restored data tree is cold, even if its original authorization is still
 * valid. Presence of a hold, including a damaged hold, denies all activation.
 * There is deliberately no deletion, retirement or release function. */
export function assertCollectionRecoveryNotIsolated(target: string | undefined): void {
  if (target === undefined) return;
  if (typeof target !== 'string' || target.includes('\0')) fail('RECOVERY_ISOLATION_PATH_INVALID');
  if (collectionRuntimeResourceAllowed(target)) return;
  const pending = [resolve(target)], seen = new Set<string>();
  while (pending.length) {
    let current = pending.pop()!;
    for (;;) {
      if (seen.has(key(current))) break; seen.add(key(current));
      try {
        lstatSync(resolve(current, collectionRecoveryHoldName));
        fail('COLLECTION_RECOVERY_ISOLATED');
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(String((error as NodeJS.ErrnoException).code))) throw error;
      }
      // Existing aliases must inspect their physical ancestors as well as the
      // caller's spelling. This reads metadata only and never follows the hold.
      try {
        const actual = realpathSync(current);
        if (!seen.has(key(actual))) pending.push(actual);
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(String((error as NodeJS.ErrnoException).code))) throw error;
      }
      const parent = dirname(current); if (parent === current) break; current = parent;
    }
  }
}

/** First file in a newly created restore directory. An enclosing cohort hold
 * is allowed: a nested backend restore receives its own permanent hold. */
export async function createCollectionRecoveryHold(options: {
  directory: string; sourceManifestSha256: string; kind: 'backend' | 'cohort';
}): Promise<CollectionRecoveryHold> {
  if (!options || Object.keys(options).some(name => !['directory', 'sourceManifestSha256', 'kind'].includes(name))
    || !isAbsolute(options.directory) || !digest(options.sourceManifestSha256) || !['backend', 'cohort'].includes(options.kind)) fail('RECOVERY_ISOLATION_ARGUMENT_INVALID');
  const directory = resolve(options.directory), info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || key(realpathSync(directory)) !== key(directory)
    || (await readdir(directory)).length) fail('RECOVERY_ISOLATION_NEW_DIRECTORY_REQUIRED');
  const hold: CollectionRecoveryHold = { schema: 'kdl.collection.recovery-hold.v1', kind: options.kind,
    sourceManifestSha256: options.sourceManifestSha256, createdAt: new Date().toISOString(), status: 'ISOLATED',
    automaticallyStarted: false, authorityRestored: false, productionSelected: false };
  const handle = await open(resolve(directory, collectionRecoveryHoldName), 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(hold) + '\n'); await handle.sync(); } finally { await handle.close(); }
  return hold;
}

/** Descriptive validation only. A valid or invalid hold never grants startup. */
export async function verifyCollectionRecoveryHold(options: {
  directory: string; sourceManifestSha256: string; kind: 'backend' | 'cohort';
}): Promise<CollectionRecoveryHold> {
  if (!options || !isAbsolute(options.directory) || !digest(options.sourceManifestSha256)) fail('RECOVERY_ISOLATION_ARGUMENT_INVALID');
  const file = resolve(options.directory, collectionRecoveryHoldName), before = await lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 4096) fail('RECOVERY_ISOLATION_HOLD_INVALID');
  const bytes = await readFile(file), after = await lstat(file);
  if (after.dev !== before.dev || after.ino !== before.ino || after.mtimeMs !== before.mtimeMs || after.size !== before.size) fail('RECOVERY_ISOLATION_HOLD_CHANGED');
  const hold: unknown = JSON.parse(bytes.toString('utf8'));
  if (!hold || typeof hold !== 'object' || Array.isArray(hold)) fail('RECOVERY_ISOLATION_HOLD_INVALID');
  const value = hold as Record<string, unknown>;
  if (Object.keys(value).sort().join(',') !== ['schema', 'kind', 'sourceManifestSha256', 'createdAt', 'status', 'automaticallyStarted', 'authorityRestored', 'productionSelected'].sort().join(',')
    || value.schema !== 'kdl.collection.recovery-hold.v1' || value.kind !== options.kind || value.sourceManifestSha256 !== options.sourceManifestSha256
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) || value.status !== 'ISOLATED'
    || value.automaticallyStarted !== false || value.authorityRestored !== false || value.productionSelected !== false) fail('RECOVERY_ISOLATION_HOLD_INVALID');
  return Object.freeze(value) as unknown as CollectionRecoveryHold;
}
