import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { openWriterInventory, assertCurrentWriterInventoryReview, withWriterInventoryReview } from '../backend/core/writer-inventory.mjs';

const origin='https://127.0.0.1:8443';
async function fixture(){const root=await mkdtemp(resolve(tmpdir(),'kdl-fictional-inventory-6c-'));const stateDirectory=resolve(root,'state');await mkdir(stateDirectory);const options={directory:resolve(root,'control'),stateDirectory,dataNamespace:'fictional-6c',origin};return {options,open:()=>openWriterInventory(options)};}
const browser=(id='device-a',profileId='profile-a')=>({id,profileId,origin,kind:'offline-device',protocol:'unmanaged'});
const enroll=(store,participant=browser(),operationId='enroll-a')=>store.register({operationId,participant});

test('inventory preserves original participant across duplicate operation and rejects changed identity',async()=>{
 const f=await fixture(),s=f.open();try{const first=enroll(s);assert.deepEqual(enroll(s),first);assert.equal(s.status().revision,1);assert.throws(()=>enroll(s,browser('device-b'),'enroll-a'),/OPERATION_CONFLICT/);assert.throws(()=>enroll(s,{...browser(),protocol:'nuxt-fence-v1'},'enroll-b'),/PARTICIPANT_CONFLICT/);}finally{s.close();}
});
test('offline and unmanaged never expire or gain a stopped assertion',async()=>{
 const f=await fixture();let s=f.open();enroll(s);s.close();s=f.open();try{const plan=s.beginReview({operationId:'backup-a'});assert.equal(plan.unresolved[0].code,'UNMANAGED_WRITER');assert.equal(s.status().wholeSystemConsistency,false);assert.throws(()=>enroll(s,{...browser('device-b','profile-b'),stopped:true},'bad'),/PARTICIPANT_INVALID/);assert.throws(()=>enroll(s,{...browser('device-c','profile-c'),lastSeen:0},'expired'),/PARTICIPANT_INVALID/);assert.equal(s.status().participants.length,1);}finally{s.close();}
});
test('same profile cannot acquire a replacement identity while another profile is separate',async()=>{
 const f=await fixture(),s=f.open();try{enroll(s);assert.throws(()=>enroll(s,browser('replacement'),'replace'),/PROFILE_CONFLICT/);enroll(s,browser('device-b','profile-b'),'b');assert.equal(s.status().participants.length,2);assert.throws(()=>enroll(s,{...browser('device-c','profile-c'),origin:'https://elsewhere.invalid'},'c'),/PARTICIPANT_INVALID/);}finally{s.close();}
});
test('new participant invalidates old review and operation cannot silently rebind',async()=>{
 const f=await fixture(),s=f.open();try{enroll(s);const plan=s.beginReview({operationId:'cut-a',expectedRevision:1});assert.equal(plan.epoch,1);assert.equal(s.beginReview({operationId:'cut-a'}).epoch,1);enroll(s,browser('device-b','profile-b'),'b');assert.throws(()=>assertCurrentWriterInventoryReview(plan),/REVIEW_STALE/);assert.throws(()=>s.beginReview({operationId:'cut-a'}),/REVIEW_STALE/);const next=s.beginReview({operationId:'cut-b',expectedRevision:2});assert.equal(next.epoch,2);assert.notEqual(next.rosterSha256,plan.rosterSha256);}finally{s.close();}
});
test('serialized and inspected plans describe evidence but do not grant live authority',async()=>{
 const f=await fixture(),s=f.open();try{enroll(s);const plan=s.beginReview({operationId:'cut-a'});assertCurrentWriterInventoryReview(plan);assert.throws(()=>assertCurrentWriterInventoryReview(JSON.parse(JSON.stringify(plan))),/PROOF_INVALID/);assert.throws(()=>assertCurrentWriterInventoryReview(s.inspectReview({operationId:'cut-a'})),/PROOF_INVALID/);assert.throws(()=>{plan.participants[0].id='tampered';},TypeError);await assert.rejects(withWriterInventoryReview({...plan},async()=>true),/PROOF_INVALID/);}finally{s.close();}
});
test('real shared review transaction holds across await and prevents another inventory commit',async()=>{
 const f=await fixture(),s=f.open(),other=f.open();try{enroll(s);const plan=s.beginReview({operationId:'cut-a'});let release;const pending=new Promise(done=>{release=done;});const frozen=withWriterInventoryReview(plan,async()=>{assert.throws(()=>s.close(),/REVIEW_IN_PROGRESS/);assert.throws(()=>enroll(s,browser('device-b','profile-b'),'b'),/REVIEW_IN_PROGRESS/);assert.throws(()=>enroll(other,browser('device-c','profile-c'),'c'),/BUSY/);await pending;return 'done';});release();assert.equal(await frozen,'done');assert.equal(s.status().participants.length,1);enroll(other,browser('device-c','profile-c'),'c');assert.throws(()=>assertCurrentWriterInventoryReview(plan),/REVIEW_STALE/);}finally{other.close();s.close();}
});
test('review failure releases only its read transaction and keeps all unresolved participants',async()=>{
 const f=await fixture(),s=f.open();try{enroll(s);const plan=s.beginReview({operationId:'cut-a'});await assert.rejects(withWriterInventoryReview(plan,async()=>{throw Error('fixture failure');}),/fixture failure/);assert.equal(s.status().participants.length,1);assert.equal(s.inspectReview({operationId:'cut-a'}).unresolved.length,1);s.close();assert.throws(()=>assertCurrentWriterInventoryReview(plan),/CLOSED/);}finally{s.close();}
});
test('bindings and private paths cannot overlap or point at a different data root',async()=>{
 const f=await fixture(),s=f.open();s.close();assert.throws(()=>openWriterInventory({...f.options,dataNamespace:'other'}),/BINDING_MISMATCH/);assert.throws(()=>openWriterInventory({...f.options,directory:f.options.stateDirectory}),/OVERLAP/);assert.throws(()=>openWriterInventory({...f.options,origin:origin+'/path'}),/ORIGIN_INVALID/);
});
test('external resource paths are recorded without asserting process exit or budget reset',async()=>{
 const f=await fixture(),s=f.open();try{const resource=resolve(f.options.stateDirectory,'budget.sqlite');enroll(s,{id:'external-a',kind:'external-process',protocol:'sqlite-only',resourcePaths:[resource]},'ext');const plan=s.beginReview({operationId:'cut-a'});assert.deepEqual(plan.participants[0].resourcePaths,[resource]);assert.equal(plan.unresolved[0].code,'LIVE_WRITER_PROOF_REQUIRED');assert.throws(()=>enroll(s,{id:'external-b',kind:'external-process',protocol:'sqlite-only',resourcePaths:[resource,resource]},'bad'),/PARTICIPANT_INVALID/);}finally{s.close();}
});
test('empty inventory and stale compare revisions cannot produce review authority',async()=>{
 const f=await fixture(),s=f.open();try{assert.throws(()=>s.beginReview({operationId:'empty'}),/EMPTY/);enroll(s);assert.throws(()=>s.beginReview({operationId:'cut-a',expectedRevision:0}),/REVISION_CONFLICT/);assert.throws(()=>s.inspectReview({operationId:'unknown'}),/NOT_FOUND/);}finally{s.close();}
});
test('a later round invalidates earlier live authority even when the roster is unchanged',async()=>{
 const f=await fixture(),s=f.open();try{enroll(s);const prior=s.beginReview({operationId:'cut-a'}),next=s.beginReview({operationId:'cut-b'});assert.equal(next.epoch,prior.epoch+1);assert.equal(next.rosterSha256,prior.rosterSha256);assert.throws(()=>assertCurrentWriterInventoryReview(prior),/REVIEW_STALE/);await assert.rejects(withWriterInventoryReview(prior,async()=>true),/REVIEW_STALE/);assert.throws(()=>s.beginReview({operationId:'cut-a'}),/REVIEW_STALE/);assertCurrentWriterInventoryReview(next);}finally{s.close();}
});
