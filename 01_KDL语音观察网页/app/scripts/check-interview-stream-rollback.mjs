import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyApplicationRelease } from '../backend/core/release-activation.mjs';

/** Read-only precondition for selecting any rollback after canonical recordings
 * exist. An old legacy frontend is never a substitute for the retained reader. */
export async function checkInterviewStreamRollback(reference) {
  const verified = await verifyApplicationRelease(reference), manifest = verified.manifest;
  const api = manifest.components.api, front = manifest.components.frontend;
  const apiPrefix = api.home + '/releases/' + api.releaseId + '/';
  for (const path of ['backend/core/interview-stream.mjs', 'backend/core/interview-store.mjs', 'contracts/interview-stream-contracts.js', 'backend/vendor/interview-ws.cjs'])
    if (!manifest.files[apiPrefix + path]) throw Error('INTERVIEW_STREAM_ROLLBACK_READER_REQUIRED');
  const frontend = JSON.parse(await readFile(resolve(reference.directory, front.home, front.directory, 'build-manifest.json'), 'utf8'));
  for (const path of ['frontend-pilot/src/services/interview-stream-repository.ts', 'frontend-pilot/src/services/interview-stream-audio.ts', 'frontend-pilot/src/services/browser-isolated-recovery.ts'])
    if (!frontend.sourceInputs?.[path]) throw Error('INTERVIEW_STREAM_ROLLBACK_FRONTEND_REQUIRED');
  return { schema: 'kdl.interview.stream.rollback.v1', releaseId: manifest.releaseId, manifestSha256: reference.manifestSha256,
    captureFormat: 'pcm16-stream-v1', legacyFrontendAllowed: false, compatibleReadersRetained: true,
    scope: 'PACKAGE_COMPATIBILITY_ONLY_NOT_RUNNING_OR_DATA_RECOVERY_PROOF',
    requirements: ['Stop and reconcile original capture owners before changing a running service.',
      'Retain this compatible Nuxt/API package and the current data directory; never restore an older backup over new recordings.',
      'Disable provider execution before recovery; preserve original authorization, usage and unknown requests.',
      'Retain new IDB databases and SQLite tables; verify playback/export in an isolated copy before selecting the rollback.'] };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const referencePath = process.argv[2];
  if (!referencePath || process.argv.length !== 3) throw Error('INTERVIEW_STREAM_ROLLBACK_REFERENCE_REQUIRED');
  console.log(JSON.stringify(await checkInterviewStreamRollback(JSON.parse(await readFile(resolve(referencePath), 'utf8'))), null, 2));
}
