import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {runCollectionMaintenance} from '../scripts/collection-maintenance.mjs';
import {openWriterMaintenance} from '../backend/core/writer-maintenance.mjs';

const origin='https://fictional.invalid';
async function fixture(){const root=await mkdtemp(resolve(tmpdir(),'kdl-fictional-maintenance-6c-'));const stateDirectory=resolve(root,'state');await mkdir(stateDirectory);return {root,registry:{directory:resolve(root,'registry'),stateDirectory,dataNamespace:'fictional-6c',origin},inventory:{stateDirectory}};}
const participant={id:'old-device',kind:'offline-device',protocol:'unmanaged',origin,profileId:'original-profile'};

test('original private tool can register, replay and inspect offline devices without claiming they stopped',async()=>{
 const f=await fixture(),request={action:'inventory-enroll',registry:f.registry,operationId:'original-enrollment',participant};
 const first=await runCollectionMaintenance(request);assert.deepEqual(await runCollectionMaintenance(request),first);
 const status=await runCollectionMaintenance({action:'inventory-status',registry:f.registry});assert.equal(status.revision,1);assert.equal(status.wholeSystemConsistency,false);assert.equal(status.participants.length,1);
 const review=await runCollectionMaintenance({action:'inventory-review',registry:f.registry,operationId:'review-a',expectedRevision:1});assert.equal(review.review.unresolved.length,1);assert.equal(review.wholeSystemConsistency,false);
 assert.deepEqual(await readdir(f.inventory.stateDirectory),[]);
 await assert.rejects(runCollectionMaintenance({...request,participant:{...participant,stopped:true}}),/PARTICIPANT_INVALID/);
});
test('wrong cohort binding is rejected before creating or draining the original runtime',async()=>{
 const f=await fixture();await runCollectionMaintenance({action:'inventory-enroll',registry:f.registry,operationId:'enroll',participant});
 const maintenance=openWriterMaintenance({inventory:f.inventory,dataNamespace:'fictional-6c',origin});
 try{assert.equal(maintenance.status().phase,'running');await assert.rejects(runCollectionMaintenance({action:'cohort-backup',inventory:f.inventory,registry:f.registry,dataNamespace:'wrong-namespace',origin,operationId:'backup-a',targetDirectory:resolve(f.root,'backup')}),/MISMATCH/);assert.equal(maintenance.status().phase,'running');assert.equal(maintenance.status().epoch,0);}finally{maintenance.close();}
});
test('invalid device snapshot and all-system scope never initialize a runtime as a side effect',async()=>{
 const f=await fixture();await runCollectionMaintenance({action:'inventory-enroll',registry:f.registry,operationId:'enroll',participant});
 const request={action:'cohort-backup',inventory:f.inventory,registry:f.registry,dataNamespace:'fictional-6c',origin,operationId:'backup-a',targetDirectory:resolve(f.root,'backup')};
 await assert.rejects(runCollectionMaintenance({...request,scope:'all-writers'}),/UNVERIFIED_LEGACY_OR_OFFLINE_WRITERS/);
 await assert.rejects(runCollectionMaintenance({...request,browserSnapshots:[{participantId:'old-device',filePath:resolve(f.root,'missing.json'),expectedSha256:'x'}]}));
 assert.deepEqual(await readdir(f.inventory.stateDirectory),[]);
});
