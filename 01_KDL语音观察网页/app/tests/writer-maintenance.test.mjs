import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { openWriterMaintenance, joinCollectionWriters, withCollectionWrite, assertCollectionAdmission, assertCollectionRuntimeBinding, withFrozenRead } from '../backend/core/writer-maintenance.mjs';
import { changeMember } from '../backend/m025-members.mjs';
import { openM024Authorization } from '../backend/m024-authorization.mjs';
import { startBackgroundWorker } from '../backend/core/background-worker.mjs';
import { openSharedClassificationRuntime } from '../backend/m028-classification-runtime.mjs';
const setup = async (t,extra={}) => {
 const directory=await mkdtemp(join(tmpdir(),'kdl-writers-fictional-'));
 const runtime=openWriterMaintenance({inventory:{stateDirectory:directory,...extra},dataNamespace:'fictional-6b',origin:'https://127.0.0.1:9443'});
 t.after(()=>runtime.close());return {directory,runtime};
};
test('historical unconfigured entry keeps ordinary writes without creating coordination files',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'kdl-writers-legacy-fictional-'));
 assert.equal(withCollectionWrite(directory,()=>37),37);
 assert.equal(joinCollectionWriters(directory,'https-host'),undefined);
 await assert.rejects(readFile(join(directory,'.collection-write-control.sqlite')),{code:'ENOENT'});
});
test('empty registry, global scope and JSON proof cannot establish quiescence',async t=>{
 const {runtime}=await setup(t);
 await assert.rejects(runtime.freeze({operationId:'empty'}),{code:'MAINTENANCE_ROSTER_UNPROVEN'});
 await assert.rejects(runtime.freeze({operationId:'all',scope:'all-writers'}),{code:'UNVERIFIED_LEGACY_OR_OFFLINE_WRITERS'});
 await assert.rejects(withFrozenRead({closed:true,epoch:1},async()=>true),{code:'MAINTENANCE_PROOF_INVALID'});
});
test('freeze stops new work, lets original async settlement finish, then holds real exclusive proof',async t=>{
 const {directory,runtime}=await setup(t), participant=joinCollectionWriters(directory,'https-host');
 let finish;const tail=new Promise(done=>finish=done);let committed=false,closed=false;
 const old=participant.run(async()=>{await tail;withCollectionWrite(directory,()=>{committed=true;});});
 participant.bind({freezeAdmission(){},async settle(){await old;closed=true;}});
 const freezing=runtime.freeze({operationId:'original-op',timeoutMs:1000});
 assert.throws(()=>assertCollectionAdmission(directory),{code:'COLLECTION_MAINTENANCE_BUSY'});
 assert.throws(()=>withCollectionWrite(directory,()=>{}),{code:'COLLECTION_MAINTENANCE_BUSY'});
 assert.throws(()=>participant.run(()=>{}),{code:'COLLECTION_MAINTENANCE_BUSY'});
 assert.throws(()=>joinCollectionWriters(directory,'new-host'),{code:'COLLECTION_MAINTENANCE_BUSY'});
 finish();const proof=await freezing;assert.equal(committed,true);assert.equal(closed,true);assert.equal(participant.held,false);
 assert.equal(await runtime.freeze({operationId:'original-op'}),proof);
 await assert.rejects(runtime.freeze({operationId:'replacement-op'}),{code:'MAINTENANCE_OPERATION_CONFLICT'});
 await withFrozenRead(proof,async lease=>{assert.equal(lease.epoch,1);assert.equal(lease.scope,'owned-managed-cohort');
  assert.match(lease.rosterHash,/^[a-f0-9]{64}$/);assert.throws(()=>runtime.release(proof),{code:'MAINTENANCE_BACKUP_IN_PROGRESS'});lease.assertCurrent();});
 runtime.release(proof);
 await assert.rejects(withFrozenRead(proof,async()=>{}),{code:'MAINTENANCE_LIVE_PROOF_LOST'});
 assert.throws(()=>assertCollectionAdmission(directory),{code:'COLLECTION_MAINTENANCE_BUSY'});
});
test('unresolved tail keeps durable draining and original operation; timeout does not clear owner',async t=>{
 const {directory,runtime}=await setup(t),p=joinCollectionWriters(directory,'background-worker');
 t.after(()=>p.stopped());let done;const pending=new Promise(resolve=>done=resolve);
 p.bind({freezeAdmission(){},async settle(){await pending;}});
 await assert.rejects(runtime.freeze({operationId:'keep-original',timeoutMs:1}),{code:'MAINTENANCE_WRITERS_UNRESOLVED'});
 assert.equal(p.held,true);assert.equal(runtime.status().phase,'draining');
 assert.equal(runtime.status().participants[0].status,'active');
 done();const proof=await runtime.freeze({operationId:'keep-original',timeoutMs:1000});runtime.release(proof);
});
test('settlement failure cannot become safe stop or clear durable roster',async t=>{
 const {directory,runtime}=await setup(t),p=joinCollectionWriters(directory,'https-host');t.after(()=>p.stopped());
 p.bind({freezeAdmission(){},async settle(){throw Error('fictional-idb-tail-not-saved');}});
 await assert.rejects(runtime.freeze({operationId:'failed-tail',timeoutMs:60}),{code:'MAINTENANCE_WRITERS_UNRESOLVED'});
 assert.equal(p.held,true);assert.equal(runtime.status().phase,'draining');
});
test('external shared budget is unknown even when collection participants have stopped',async t=>{
 const external=join(await mkdtemp(join(tmpdir(),'kdl-external-budget-fictional-')),'budget.sqlite');
 const {directory,runtime}=await setup(t,{budgetPath:external});const p=joinCollectionWriters(directory,'https-host');p.stopped();
 await assert.rejects(runtime.freeze({operationId:'external-ledger'}),{code:'UNVERIFIED_EXTERNAL_BUDGET_WRITERS'});
 assert.equal(runtime.status().phase,'running');
});
test('members and dispatch numbering refuse writes under the held freeze without overwriting existing data',async t=>{
 const {directory,runtime}=await setup(t);changeMember(directory,'create','observer');
 const before=await readFile(join(directory,'team-members.json'));
 const now=Date.now();await writeFile(join(directory,'authorization.json'),JSON.stringify({version:'kdl.m024.authorization.v1',authorized:true,
 scope:'fictional-deployment-validation',batchId:randomUUID(),issuedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+3600000).toISOString(),maxCalls:2,maxDurationMs:25000}));
 const auth=openM024Authorization(directory),p=joinCollectionWriters(directory,'https-host');p.stopped();
 const proof=await runtime.freeze({operationId:'freeze-admin'});
 assert.throws(()=>changeMember(directory,'revoke','observer'),{code:'COLLECTION_MAINTENANCE_BUSY'});
 assert.throws(()=>auth.allow('b'.repeat(32),{sourceSha256:'c'.repeat(64),durationMs:1200}),{code:'COLLECTION_MAINTENANCE_BUSY'});
 assert.deepEqual(await readFile(join(directory,'team-members.json')),before);assert.equal(auth.remaining(),2);runtime.release(proof);
});
test('every real business Store constructor is fenced, including compatibility .mjs entries',async t=>{
 const {directory,runtime}=await setup(t),p=joinCollectionWriters(directory,'https-host');p.stopped();const proof=await runtime.freeze({operationId:'freeze-stores'});
 for(const [path,fn] of [['m028-online-store','openOnlineClassroomStore'],['m028-shared-store','openSharedMaterialStore'],['m028-interview-store','openInterviewStore'],['m028-evidence-store','openEvidenceStore'],['m028-guidance-store','openClassroomGuidanceStore']]){
  const mod=await import(`../backend/${path}.mjs`);assert.throws(()=>mod[fn]({directory}),{code:'COLLECTION_MAINTENANCE_BUSY'},path);
 }runtime.release(proof);
});
test('crashed real Node participant remains unresolved; no PID or timeout inference unlocks it',async t=>{
 const {directory,runtime}=await setup(t);
 const module=new URL('../backend/core/writer-maintenance.mjs',import.meta.url).href;
 const code=`import {joinCollectionWriters} from ${JSON.stringify(module)}; const p=joinCollectionWriters(process.argv[1],'crashed-worker');console.log(p.id);setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',code,directory],{stdio:['ignore','pipe','pipe'],windowsHide:true});
 let stderr='';child.stderr.on('data',b=>stderr+=b);await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('exit',()=>reject(Error(stderr)));});
 child.kill('SIGKILL');await new Promise(resolve=>child.once('close',resolve));
 await assert.rejects(runtime.freeze({operationId:'crash-unresolved',timeoutMs:50}),{code:'MAINTENANCE_WRITERS_UNRESOLVED'});
 assert.equal(runtime.status().participants[0].status,'active');assert.equal(runtime.status().phase,'draining');
});
test('lost live proof requires fresh exclusion of the same frozen operation; explicit resume starts no work',async t=>{
 const {directory,runtime}=await setup(t),p=joinCollectionWriters(directory,'https-host');p.stopped();
 const proof=await runtime.freeze({operationId:'same-after-close'});runtime.release(proof);runtime.close();
 const reopened=openWriterMaintenance({inventory:{stateDirectory:directory},dataNamespace:'fictional-6b',origin:'https://127.0.0.1:9443'});t.after(()=>reopened.close());
 await assert.rejects(reopened.freeze({operationId:'same-after-close'}),{code:'MAINTENANCE_LIVE_PROOF_LOST'});
 await assert.rejects(reopened.freeze({operationId:'different-after-close',reconcileFrozen:true}),{code:'MAINTENANCE_OPERATION_CONFLICT'});
 const fresh=await reopened.freeze({operationId:'same-after-close',reconcileFrozen:true});assert.notEqual(fresh,proof);
 reopened.resume(fresh);assert.equal(reopened.status().phase,'running');assertCollectionAdmission(directory);
 assert.equal(reopened.status().participants.filter(row=>row.status==='active').length,0);
 await assert.rejects(withFrozenRead(fresh,async()=>{}),{code:'MAINTENANCE_LIVE_PROOF_LOST'});
});
test('an independent operator reopens the existing gate while a real shared participant still holds it',async t=>{
 const {directory,runtime}=await setup(t),p=joinCollectionWriters(directory,'https-host');runtime.close();
 const operator=openWriterMaintenance({inventory:{stateDirectory:directory},dataNamespace:'fictional-6b',origin:'https://127.0.0.1:9443'});t.after(()=>operator.close());
 p.bind({freezeAdmission(){},async settle(){}});
 const proof=await operator.freeze({operationId:'reopened-live-participant',timeoutMs:1000});assert.equal(p.held,false);operator.release(proof);
});
test('an external manual worker stop keeps its original settlement authority when maintenance starts mid-wait',async t=>{
 const {directory,runtime}=await setup(t),p=joinCollectionWriters(directory,'background-worker');
 let releaseIdle,committed=false,leaseHeld=true;const idle=new Promise(done=>releaseIdle=done);
 const controllers=[{start(){},async drainQueued(){},stopClaiming(){},async idle(){await idle;}}];
 const worker=p.run(()=>startBackgroundWorker({lease:{get held(){return leaseHeld;},release(){leaseHeld=false;}},controllers,pollMs:10,
  async close(){withCollectionWrite(directory,()=>{committed=true;});}}));await worker.activated;
 const stop=worker.stop.bind(worker);worker.stop=options=>p.held?p.runSettlement(()=>stop(options)):stop(options);
 p.bind({freezeAdmission(){controllers[0].stopClaiming();},async settle(){const result=await worker.stop({timeoutMs:1000});assert.equal(result.state,'stopped');await worker.finished;}});
 const outsideStop=worker.stop({timeoutMs:1000});const freezing=runtime.freeze({operationId:'manual-stop-overlap',timeoutMs:2000});
 releaseIdle();assert.equal((await outsideStop).state,'stopped');const proof=await freezing;
 assert.equal(committed,true);assert.equal(worker.state,'stopped');assert.equal(p.held,false);assert.equal(leaseHeld,false);runtime.release(proof);
});
test('actual host origin and parsed original budget binding cannot disagree with the maintenance inventory',async t=>{
 const {directory,runtime}=await setup(t);
 assertCollectionRuntimeBinding(directory,{origin:'https://127.0.0.1:9443'});
 assert.throws(()=>assertCollectionRuntimeBinding(directory,{origin:'https://wrong-origin.invalid'}),{code:'MAINTENANCE_RUNTIME_BINDING_MISMATCH'});
 const databasePath=join(directory,'fixture-original-budget.sqlite'),authorizationPath=join(directory,'fixture-budget-auth.json'),activationPath=join(directory,'fixture-activation.json');
 for(const path of [databasePath,authorizationPath,activationPath])await writeFile(path,'{}');
 const configPath=join(directory,'fixture-classification.json');await writeFile(configPath,JSON.stringify({databasePath,authorizationPath,activationPath,approvalRef:'fictional-maintenance-binding',model:'deepseek-flash'}));
 let opened=0;const openBudget=()=>{opened++;return{status:()=>({modelRoute:'disabled'}),reserve(){},settle(){},close(){}};};
 await assert.rejects(openSharedClassificationRuntime({KDL_SHARED_CLASSIFICATION:'1',KDL_SHARED_CLASSIFICATION_CONFIG:configPath},
  {check:true,maintenanceDirectory:directory,openBudget}),{code:'DEPLOYMENT_SHARED_CLASSIFICATION_BUDGET_INVALID'});
 assert.equal(opened,0,'Do not open an undeclared actual ledger, even when check-only.');
 runtime.close();
 const matching=openWriterMaintenance({inventory:{stateDirectory:directory},dataNamespace:'fictional-6b',origin:'https://127.0.0.1:9443'});matching.close();
 assert.equal(opened,0);
});
