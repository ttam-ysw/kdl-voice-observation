import { openObservationStore } from '../../data/indexeddb-store.mjs';
import { openSessionNavigation } from '../../data/session-navigation.mjs';
import { openTaskStore } from '../../transcription/task-store.mjs';
import { openFusionStore } from '../../fusion/derived-store.mjs';
import { openGuidanceStore } from '../../fusion/guidance-store.mjs';
import { openFusionPortalStore } from '../../frontend/fusion-portal-store.js';
import { openInterviewStore } from '../../storage/interview-store.mjs';
import { beginOriginQuiescence, assertLiveOriginWriteProof } from '../../frontend-pilot/src/services/origin-write-fence.ts';
import { createConsistentBrowserBackup } from '../../frontend-pilot/src/services/browser-consistent-backup.ts';
import { captureCurrentBrowserParticipant } from '../../frontend-pilot/src/services/browser-participant-roster.ts';
import { describeBrowserParticipants, browserProfileKey } from '../../data/browser-participant-roster.mjs';
import { browserWriteIntentKey } from '../../data/browser-write-intent.mjs';
import { admitLegacyBrowserClient } from '../../data/legacy-write-fence.mjs';
let resources = [], tasks, maintenance, proof, snapshot;
export async function admitLegacyEntry() { await admitLegacyBrowserClient(); return { admitted: true }; }
export async function prepareLegacySeven() {
  resources = [await openObservationStore(), await openSessionNavigation(), tasks = await openTaskStore(), await openFusionStore(),
    await openGuidanceStore('fictional-owner'), await openFusionPortalStore('fictional-owner'), await openInterviewStore({ scope: 'fictional-legacy' })];
  await tasks.write({ sessionId: 'fictional-existing-session', revision: 1, tasks: [] }, 0);
  await resources[5].read(); await resources[5].save({ classes: [], candidates: [], originalOperationId: 'original-legacy-save' });
  return { originalSchemas: (await indexedDB.databases()).filter(row => row.name !== 'kdl-browser-participants-v1').length,
    nativeOwners: (await navigator.locks.query()).held.filter(row => row.name.startsWith('kdl-origin-writer-v1:legacy/')).length,
    inventory: await describeBrowserParticipants(), profileId: localStorage.getItem(browserProfileKey) };
}
export async function begin(scope = 'owned-managed-cohort') { maintenance = await beginOriginQuiescence({ scope }); return { epoch: maintenance.epoch, issues: await maintenance.inspect(), persisted: localStorage.getItem(browserWriteIntentKey) }; }
export async function prove() { try { proof = await maintenance.prove(); return { ok: true, proof }; } catch (error) { return { ok: false, code: error.code, issues: error.issues }; } }
export async function newLegacyWriter() { try { const store = await openTaskStore(); store.close(); return { ok: true }; } catch (error) { return { ok: false, code: error.code }; } }
export async function settleAndClose() {
  // Existing holders can finish their original persistence; no new task is created.
  const before = await tasks.read('fictional-existing-session'); await tasks.write({ ...before, revision: before.revision + 1 }, before.revision);
  for (const resource of resources) resource.close(); resources = [];
  for (let count = 0; count < 100; count++) { if (!(await navigator.locks.query()).held.some(row => row.name.startsWith('kdl-origin-writer-v1:legacy/'))) break; await new Promise(done => setTimeout(done, 5)); }
  return { revision: before.revision + 1, paidRequests: 0 };
}
export async function capture() { snapshot = await captureCurrentBrowserParticipant({ proof, operationId: 'fictional-original-backup-operation' }); return {
  profileId: snapshot.receipt.profileId, receipt: snapshot.receipt, inventory: snapshot.inventory, schema: snapshot.backup.format,
  originalSchemas: snapshot.backup.storage.databases.length, missing: snapshot.backup.storage.missing, sha256: snapshot.backup.sha256,
  hasOriginalOperation: JSON.stringify(snapshot.backup).includes('original-legacy-save'),
}; }
export async function inventory() { return describeBrowserParticipants(); }
export async function forgedProof(value) { try { await captureCurrentBrowserParticipant({ proof: value, operationId: 'fictional-foreign-operation' }); return { ok: true }; } catch (error) { return { ok: false, code: error.code }; } }
export async function release() { await maintenance.release(); return { persisted: localStorage.getItem(browserWriteIntentKey) }; }
export async function readerReleaseProbe() {
  let continueRead, started; const ready = new Promise(done => { started = done; });
  const factory = { databases: async () => { started(); await new Promise(done => { continueRead = done; }); return []; }, open() { throw Error('MUST_NOT_CREATE_MISSING_DATABASE'); } };
  const work = createConsistentBrowserBackup({ proof, factory }); await ready;
  let code; try { await maintenance.release(); } catch (error) { code = error.code; }
  assertLiveOriginWriteProof(proof); continueRead(); await work; return { code, proofRetained: true };
}
