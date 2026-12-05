import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { CollectionRecoveryError, createCollectionSnapshot, restoreCollectionSnapshot, verifyCollectionSnapshot } from '../backend/collection-recovery.mjs';

export function runCollectionRecovery(argv) {
  const [action, ...args] = argv, values = {};
  for (let index = 0; index < args.length; index++) {
    const key = args[index];
    if (!['--state-dir', '--snapshot', '--target', '--closed'].includes(key) || Object.hasOwn(values, key))
      throw new CollectionRecoveryError('ARGUMENT_INVALID');
    if (key === '--closed') values[key] = true;
    else {
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new CollectionRecoveryError('ARGUMENT_INVALID');
      values[key] = args[++index];
    }
  }
  const keys = Object.keys(values);
  if (action === 'snapshot' && keys.every(key => ['--state-dir', '--target', '--closed'].includes(key)))
    return createCollectionSnapshot({ stateDirectory: values['--state-dir'], targetDirectory: values['--target'], closed: values['--closed'] });
  if (action === 'verify' && keys.length === 1 && values['--snapshot']) return verifyCollectionSnapshot(values['--snapshot']);
  if (action === 'restore' && keys.length === 2 && values['--snapshot'] && values['--target'])
    return restoreCollectionSnapshot({ snapshotDirectory: values['--snapshot'], targetDirectory: values['--target'] });
  throw new CollectionRecoveryError('ARGUMENT_INVALID');
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { console.log(JSON.stringify(runCollectionRecovery(process.argv.slice(2)))); }
  catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof CollectionRecoveryError ? error.code : 'COLLECTION_RECOVERY_FAILED' }));
    process.exitCode = 1;
  }
}
