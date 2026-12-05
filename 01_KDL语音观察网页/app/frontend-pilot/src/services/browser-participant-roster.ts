import { browserProfileIdentity, recordBrowserSnapshotDescription, describeBrowserParticipants } from '../../../data/browser-participant-roster.mjs';
import type { BrowserSnapshotDescription } from '../../../data/browser-participant-roster.mjs';
import { withLiveOriginWriteProof } from './origin-write-fence.ts';
import type { OriginWriteProof } from './origin-write-fence.ts';
import { createConsistentBrowserBackup, verifyConsistentBrowserBackup } from './browser-consistent-backup.ts';

/** This records a local description; imported JSON never becomes a stop proof. */
export async function captureCurrentBrowserParticipant({ proof, operationId, factory = globalThis.indexedDB, storage = globalThis.localStorage }:
  { proof: OriginWriteProof; operationId: string; factory?: IDBFactory; storage?: Storage }) {
  if (!operationId || operationId.length > 200 || /[\0\r\n]/.test(operationId)) throw Object.assign(Error('BROWSER_PARTICIPANT_OPERATION_INVALID'), { code: 'BROWSER_PARTICIPANT_OPERATION_INVALID' });
  return withLiveOriginWriteProof(proof, async () => {
    const profileId = await browserProfileIdentity({ storage, origin: proof.origin });
    const backup = await createConsistentBrowserBackup({ proof, factory, storage }); await verifyConsistentBrowserBackup(backup);
    const description: BrowserSnapshotDescription = { schema: 'kdl.browser-snapshot-description.v1', profileId, origin: proof.origin, epoch: proof.epoch,
      operationId, backupSha256: backup.sha256, firstTextCount: backup.firstTextReceipts.length, recordedAt: backup.createdAt };
    const receipt = await recordBrowserSnapshotDescription({ factory, description });
    return { backup, receipt, inventory: await describeBrowserParticipants({ factory, origin: proof.origin }) };
  });
}
export { describeBrowserParticipants };
