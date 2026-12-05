import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFile, writeFile, mkdir, lstat, unlink, rename, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixture } from './fixtures/recovery-backup.mjs';
import { rehearseCollectionCohortRecovery, verifyCollectionCohortRecovery } from '../backend/core/collection-recovery-rehearsal.mjs';
import { runCollectionMaintenance } from '../scripts/collection-maintenance.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const absent = path => assert.rejects(lstat(path), {code:'ENOENT'});
async function saved(t, options) { const f=await fixture(t,options), backup=await f.create(); return {...f,backup,target:join(f.home,'isolated-rehearsal')}; }
const restore = f => rehearseCollectionCohortRecovery({directory:f.backup.directory,targetDirectory:f.target,expectedManifestSha256:f.backup.manifestSha256});
const verify = (f,r) => verifyCollectionCohortRecovery({directory:f.target,expectedReceiptSha256:r.receiptSha256});

test('pinned partial backup restores exact original browser/audio/unknown-charge bytes and can be reverified without the source',async t=>{
 const f=await saved(t), live=await readFile(join(f.stateDirectory,'online-classrooms.sqlite')), originalBrowser=await readFile(f.filePath), r=await restore(f);
 assert.equal(r.receipt.status,'ISOLATED_RECOVERY_VERIFIED');
 for(const key of ['wholeSystemConsistency','remoteContinuingQuiescence','productionSelected','automaticallyStarted','automaticRetry','authorityRestored','browserStorageModified'])assert.equal(r.receipt[key],false);
 assert.equal(r.receipt.scope,'enumerated-inventory-partial');
 assert.deepEqual(await readFile(join(f.target,'collected-exports',f.backup.manifest.browserSnapshots[0].file)),originalBrowser);
 const external=new DatabaseSync(join(f.target,'collected-exports/external/0001.sqlite'),{readOnly:true});
 try { const row=external.prepare('SELECT * FROM original_calls').get();assert.equal(row.event_id,'original-paid-event');assert.equal(row.status,'unknown');assert.equal(row.charge,.125);assert.deepEqual(Buffer.from(row.audio),Buffer.from([0,255,17])); } finally { external.close(); }
 assert.deepEqual(await readFile(join(f.stateDirectory,'online-classrooms.sqlite')),live);
 assert.equal(sha(await readFile(join(f.target,'recovery-rehearsal.json'))),r.receiptSha256);
 await rename(f.backup.directory,join(f.home,'source-preserved-offline'));
 assert.equal((await verify(f,r)).status,'ISOLATED_RECOVERY_VERIFIED');
});
test('newer live classroom data survives rehearsal of an older backup unchanged',async t=>{
 const f=await saved(t);const db=new DatabaseSync(join(f.stateDirectory,'online-classrooms.sqlite'));
 try { const row=db.prepare('SELECT data FROM online_state WHERE id=1').get(),data=JSON.parse(row.data);data.classes.push({id:'new-after-backup'});db.prepare('UPDATE online_state SET data=?,revision=revision+1 WHERE id=1').run(JSON.stringify(data)); } finally {db.close();}
 const current=await readFile(join(f.stateDirectory,'online-classrooms.sqlite'));await restore(f);assert.deepEqual(await readFile(join(f.stateDirectory,'online-classrooms.sqlite')),current);
 const recovered=new DatabaseSync(join(f.target,'backend-restore/state/online-classrooms.sqlite'),{readOnly:true});try{assert.equal(JSON.parse(recovered.prepare('SELECT data FROM online_state WHERE id=1').get().data).classes.length,0);}finally{recovered.close();}
});
test('wrong source pin refuses before any recovery target is created',async t=>{
 const f=await saved(t);await assert.rejects(rehearseCollectionCohortRecovery({directory:f.backup.directory,targetDirectory:f.target,expectedManifestSha256:'0'.repeat(64)}),/PIN_MISMATCH/);await absent(f.target);
});
test('an existing target and its newer data are never overwritten or resumed',async t=>{
 const f=await saved(t);await mkdir(f.target);await writeFile(join(f.target,'new-data.txt'),'new unique data');await assert.rejects(restore(f));assert.equal(await readFile(join(f.target,'new-data.txt'),'utf8'),'new unique data');assert.deepEqual(await readdir(f.target),['new-data.txt']);
});
test('repeating a successful recovery refuses existing target and leaves the original receipt pinned',async t=>{
 const f=await saved(t),r=await restore(f);await assert.rejects(restore(f));assert.equal((await verify(f,r)).receiptSha256,r.receiptSha256);
});
test('source browser tampering is rejected before target creation',async t=>{
 const f=await saved(t);await writeFile(join(f.backup.directory,f.backup.manifest.browserSnapshots[0].file),'{}');await assert.rejects(restore(f));await absent(f.target);
});
test('restored unknown-charge SQL modification is detected without changing the original ledger',async t=>{
 const f=await saved(t),r=await restore(f),source=await readFile(f.externalPath),db=new DatabaseSync(join(f.target,'collected-exports/external/0001.sqlite'));try{db.prepare('UPDATE original_calls SET status=?').run('charged');}finally{db.close();}
 await assert.rejects(verify(f,r),/PAYLOAD_CHANGED/);assert.deepEqual(await readFile(f.externalPath),source);
});
test('deleting a recovery hold never yields a valid recovery receipt',async t=>{
 const f=await saved(t),r=await restore(f);await unlink(join(f.target,'.collection-recovery-hold.json'));await assert.rejects(verify(f,r));
});
test('extra recovery files and replaced receipt pins are rejected',async t=>{
 const f=await saved(t),r=await restore(f);await writeFile(join(f.target,'unexpected.json'),'{}');await assert.rejects(verify(f,r),/INVENTORY_CHANGED/);
 await assert.rejects(verifyCollectionCohortRecovery({directory:f.target,expectedReceiptSha256:'0'.repeat(64)}),/RECEIPT_PIN_MISMATCH/);
});
test('a backend-only partial bundle preserves missing browser scope without inventing exports',async t=>{
 const f=await saved(t,{browser:false,external:false}),r=await restore(f);assert.equal((await verify(f,r)).receipt.scope,'enumerated-inventory-partial');await absent(join(f.target,'collected-exports'));assert.equal(r.receipt.wholeSystemConsistency,false);
});
test('an extra __proto__ file cannot disappear from the verified recovery inventory',async t=>{
 const f=await saved(t),r=await restore(f);await writeFile(join(f.target,'__proto__'),'unexpected');await assert.rejects(verify(f,r),/INVENTORY_CHANGED/);
});
test('private maintenance actions expose an isolated rehearsal and independent verification',async t=>{
 const f=await saved(t),r=await runCollectionMaintenance({action:'cohort-rehearse',directory:f.backup.directory,targetDirectory:f.target,expectedManifestSha256:f.backup.manifestSha256});
 assert.equal((await runCollectionMaintenance({action:'recovery-verify',directory:f.target,expectedReceiptSha256:r.receiptSha256})).status,'ISOLATED_RECOVERY_VERIFIED');
 const request=join(f.home,'verify-request.json');await writeFile(request,JSON.stringify({action:'recovery-verify',directory:f.target,expectedReceiptSha256:r.receiptSha256}));
 const child=spawnSync(process.execPath,['scripts/collection-maintenance.mjs','--request',request],{cwd:resolve(import.meta.dirname,'..'),encoding:'utf8',windowsHide:true});assert.equal(child.status,0,child.stderr);
 const report=JSON.parse(child.stdout);assert.equal(report.status,'ISOLATED_RECOVERY_VERIFIED');assert.equal(report.liveAuthority,false);assert.equal(report.automaticRetry,false);assert.equal(report.productionSelected,false);
 assert.ok(!child.stdout.includes('虚构原首文'));assert.ok(!child.stdout.includes('original-paid-event'));assert.ok(!child.stdout.includes('members'));
});
