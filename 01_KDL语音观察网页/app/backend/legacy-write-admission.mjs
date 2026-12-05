import { lstatSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertCollectionRecoveryNotIsolated } from './core/recovery-isolation.mjs';

/** Historical gateways do not know how to drain the managed writer protocol.
 * Keep their unrelated directories working, but never let a newly launched or
 * already-open legacy authorization write into a managed namespace.
 * @param {string | undefined} directory */
export function assertUnmanagedLegacyWriteDirectory(directory) {
  if (typeof directory !== 'string') return;
  assertCollectionRecoveryNotIsolated(directory);
  for (let current = resolve(directory); ; current = dirname(current)) {
    try {
      lstatSync(resolve(current, '.collection-write-control.sqlite'));
      throw Object.assign(Error('LEGACY_WRITER_MANAGED_NAMESPACE_UNSUPPORTED'), { code: 'LEGACY_WRITER_MANAGED_NAMESPACE_UNSUPPORTED' });
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
    }
    if (dirname(current) === current) return;
  }
}
