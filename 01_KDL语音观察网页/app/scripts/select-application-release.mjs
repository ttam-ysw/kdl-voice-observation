import { readFile, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectApplicationRelease } from '../backend/core/release-activation.mjs';
import { requireReleasePath } from '../backend/core/release-integrity.mjs';

/** Selection is separate from managed process startup. No CLI JSON field can
 * supply a trusted runtime observation or claim production quiescence.
 * @param {string} requestPath */
export async function selectReleaseFromFile(requestPath) {
  await requireReleasePath(requestPath, 'file');
  const info = await lstat(requestPath);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 16 * 1024) throw Error('RELEASE_SELECTION_REQUEST_FILE_INVALID');
  const request = JSON.parse(await readFile(requestPath, 'utf8'));
  return selectApplicationRelease(request);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--request') throw Error('RELEASE_SELECTION_ARGUMENT_INVALID');
    const result = await selectReleaseFromFile(resolve(process.argv[3]));
    console.log(JSON.stringify(result));
    if (result.phase !== 'SELECTED') process.exitCode = 2;
  } catch (error) {
    console.error(JSON.stringify({ phase: 'NOT_SELECTED', code: /** @type {{code?:string}} */ (error).code ?? /** @type {Error} */ (error).message }));
    process.exitCode = 1;
  }
}
