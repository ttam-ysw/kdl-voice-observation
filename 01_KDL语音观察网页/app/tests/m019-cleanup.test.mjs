import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore,seed } from './helpers/m017-memory.mjs';
import { createLedgerExportService } from '../data/ledger-export.mjs';
import { createAudioExportService } from '../data/audio-export.mjs';
import { createExportConfirmationService } from '../data/export-confirmation.mjs';
import { createAudioCleanupService } from '../data/audio-cleanup.mjs';
import { checkCleanupCommit } from '../data/audio-cleanup-contract.mjs';
import { DataError } from '../data/value.mjs';
async function setup(version='1.4'){
 const store=memoryStore();store.commitAudioCleanup=async(id,version,next)=>{const old=store.envelopeFor(id);if(old.version!==version)return false;const items=checkCleanupCommit(old,next,[...store.rowsFor(id).values()]);store.testEnvelopes.set(id,structuredClone(next));for(const o of items)store.testRows.delete(o.key);return true;};
 const f=await seed(store,version),l=createLedgerExportService(store),a=createAudioExportService(store),c=createExportConfirmationService(store);
 await l.prepare(f.id,'l');await l.markHandedOff(f.id,'l');await a.prepare(f.id,'a');await a.markHandedOff(f.id,'a');await c.confirm(f.id,'c',await c.inspect(f.id));
 return{...f,store,l,a,c,cleanup:createAudioCleanupService(store)};
}
for(const version of ['1.3','1.4'])test(`M019 ${version}: exact deletion, immutable retained evidence, idempotence and recovery`,async()=>{
 const f=await setup(version),{store,id,cleanup}=f,rows=store.rowsFor(id),before=store.envelopeFor(id),plan=await cleanup.preview(id);
 const foreign=structuredClone([...rows.values()][0]);foreign.key='audio/other-class/one';foreign.sessionId='other-class';store.testRows.set(foreign.key,foreign);
 assert.equal(plan.phase,'ready');assert(plan.objects.some(o=>o.key.startsWith('temp/')));assert(plan.objects.some(o=>o.key===before.audioExport.archive.key));
 assert.deepEqual(store.envelopeFor(id),before);
 const results=await Promise.all([cleanup.remove(id,'left',plan.planHash,'user_confirmed_audio_cleanup'),cleanup.remove(id,'right',plan.planHash,'user_confirmed_audio_cleanup')]);assert.equal(results.filter(r=>r.conflict).length,1);
 const deleted=results.find(r=>!r.conflict);assert.equal(deleted.phase,'deleted');const after=store.envelopeFor(id);
 assert.deepEqual(after.snapshot,before.snapshot);assert.deepEqual(after.exportConfirmation,before.exportConfirmation);assert.deepEqual(after.audioExport,before.audioExport);assert.equal(after.receipts.length,before.receipts.length+1);
 for(const[k,r]of rows)if(plan.objects.some(o=>o.key===k))assert(!store.rowsFor(id).has(k));else assert.deepEqual(store.rowsFor(id).get(k),r);
 assert.deepEqual(store.testRows.get(foreign.key),foreign);assert.deepEqual(await f.data.read(id),before.snapshot);
 await assert.rejects(f.data.readAudio(id,before.snapshot.audioAssets[0].audioId),{code:'AUDIO_DELETED_AFTER_EXPORT'});
 await assert.rejects(f.a.prepare(id,'a'),{code:'AUDIO_DELETED_AFTER_EXPORT'});assert((await f.l.archive(id,'l')).archiveBytes.length>0);
 await cleanup.remove(id,deleted.operationId,plan.planHash,'user_confirmed_audio_cleanup');assert.deepEqual(store.envelopeFor(id),after);
 assert.equal((await createAudioCleanupService(store).inspect(id)).phase,'deleted');
});
test('M019 missing confirmation, stale plan, wrong confirmation and tampered scope fail closed',async()=>{
 const f=await setup(),p=await f.cleanup.preview(f.id),before=f.store.envelopeFor(f.id),rows=f.store.rowsFor(f.id);
 await assert.rejects(f.cleanup.remove(f.id,'op',p.planHash,'not-explicit'));
 await assert.rejects(f.cleanup.remove(f.id,'op','stale','user_confirmed_audio_cleanup'),{code:'CLEANUP_PLAN_CHANGED'});
 f.store.testEnvelopes.get(f.id).exportConfirmation.history[0].userConfirmedAt=null;
  assert.equal((await f.cleanup.inspect(f.id)).phase,'locked');assert.deepEqual(f.store.rowsFor(f.id),rows);
  f.store.testEnvelopes.set(f.id,structuredClone(before));f.store.testEnvelopes.get(f.id).receipts=f.store.envelopeFor(f.id).receipts.filter(r=>!r.operationId.startsWith('m018-confirm-'));
  assert.equal((await f.cleanup.inspect(f.id)).blockedCode,'CLEANUP_CONFIRMATION_RECEIPT_INVALID');assert.deepEqual(f.store.rowsFor(f.id),rows);
 f.store.testEnvelopes.set(f.id,before);f.store.testRows.get(before.audioExport.archive.key).bytes[10]^=1;
 await assert.rejects(f.cleanup.preview(f.id));assert(!f.store.envelopeFor(f.id).audioCleanup);
});
test('M019 lost commit feedback only queries saved deletion; no duplicate event',async()=>{
 const f=await setup(),commit=f.store.commitAudioCleanup;let once=true;
 f.store.commitAudioCleanup=async(...args)=>{const ok=await commit(...args);if(ok&&once){once=false;throw new DataError('STORAGE_WRITE_FAILED');}return ok;};
 const p=await f.cleanup.preview(f.id);await assert.rejects(f.cleanup.remove(f.id,'op',p.planHash,'user_confirmed_audio_cleanup'));const before=f.store.envelopeFor(f.id);
 assert.equal((await f.cleanup.inspect(f.id)).phase,'deleted');await f.cleanup.remove(f.id,'op',p.planHash,'user_confirmed_audio_cleanup');assert.deepEqual(f.store.envelopeFor(f.id),before);
});
