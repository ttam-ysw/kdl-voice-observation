import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openWriterMaintenance,joinCollectionWriters,assertCollectionAdmission,withCollectionWrite,withFrozenRead } from '../backend/core/writer-maintenance.mjs';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import { changeMember,openMembers } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { config } from './m013/helpers.mjs';
import { metadata,until } from './m013/helpers.mjs';
import { DatabaseSync } from 'node:sqlite';

test('real HTTPS and Nitro stop admission before five Stores and durable ASR relinquish a held cohort',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'kdl-6b-http-fictional-'));
 const {token}=changeMember(directory,'create','admin');
 let cert=process.env.KDL_M023_CERT_CONFIG;
 if(!cert)cert=JSON.parse(execFileSync('pwsh.exe',['-NoProfile','-File',resolve('scripts/prepare-m023-certificate.ps1')],{encoding:'utf8',windowsHide:true})).configPath;
 const certificate=await rehearsalCertificate(cert),nitro=await loadClassroomNitro();
 const maintenance=openWriterMaintenance({inventory:{stateDirectory:directory},dataNamespace:'fictional-http-cohort',origin:'https://localhost:9443'});
 const p=joinCollectionWriters(directory,'https-host');let runtime,stores=[],journal,tailRelease,tailSettled=false;
 let closed=false;
 t.after(async()=>{tailRelease?.();finishProvider?.();if(runtime&&!closed){await runtime.stop();for(const s of stores.reverse())s.close();journal?.close();}p.stopped();maintenance.close();});
 let allow=0,provider=0,finishProvider;const providerTail=new Promise(done=>finishProvider=done);
 await p.run(async()=>{
  const classrooms=openOnlineClassroomStore({directory,members:openMembers(directory)});classrooms.initializeAdmin('admin');
  const materials=openSharedMaterialStore({directory,onlineClassrooms:classrooms});
  const executionRole='enqueue-only';
  const evidence=openEvidenceStore({directory,onlineClassrooms:classrooms,onlineMaterials:materials,executionRole});
  const interviews=openInterviewStore({directory,onlineClassrooms:classrooms,executionRole});
  const guidance=openClassroomGuidanceStore({directory,onlineClassrooms:classrooms,onlineMaterials:materials,onlineEvidence:evidence,onlineInterviews:interviews,executionRole});
  stores=[classrooms,materials,evidence,interviews,guidance];journal=await openAsrJournal({directory});
  runtime=await createTeamServer({certificate,assets:new Map([['/fusion-live.html',{bytes:Buffer.from('<!doctype html><title>fictional</title>'),type:'text/html'}]]),manifest:{sha256:'f'.repeat(64)},
   members:openMembers(directory),configuration:{...config(),ready:true,code:null},authorization:{enabled:true,expiresAt:new Date(Date.now()+3600000).toISOString(),remaining:()=>5,allow(){allow++;}},
   onlineClassrooms:classrooms,onlineMaterials:materials,onlineEvidence:evidence,onlineInterviews:interviews,onlineGuidance:guidance,classroomNitro:nitro,
   dependencies:{journal,validateAudio:async(bytes,input)=>({bytes:Buffer.from(bytes),format:'webm',mimeType:input.mimeType,evidence:{
    sourceSha256:input.sourceSha256,sourceBytes:input.byteLength,sourceMimeType:input.mimeType,codec:'opus',measuredDurationMs:input.durationMs,
    durationDeltaMs:0,durationToleranceMs:250,converted:false,uploadSha256:input.sourceSha256,uploadBytes:input.byteLength,uploadFormat:'webm'}}),
    transcribe:async()=>{provider++;await providerTail;return{text:'  虚构维护期间原供应商首文😀。\n'};}},writeAdmission:()=>assertCollectionAdmission(directory)});
 });
 const request=(path,{method='GET',body,raw,nonce,mimeType}={})=>new Promise((resolve,reject)=>{const bytes=raw??(body===undefined?undefined:Buffer.from(JSON.stringify(body)));
  const r=https.request(runtime.origin+path,{method,ca:certificate.ca,headers:{origin:runtime.origin,'x-kdl-request':'1','sec-fetch-site':'same-origin',cookie:'kdl_team='+token,
   ...(nonce?{'x-kdl-page':nonce}:{}),...(bytes?{'content-length':bytes.length,'content-type':mimeType??'application/json'}:{})}},res=>{
  const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks))}));});r.on('error',reject);r.end(bytes);});
 const ordinary=await request('/api/online/workspace');assert.equal(ordinary.status,200);
 const access=await request('/api/m014/connect',{method:'POST',body:{sessionId:'fictional-maintenance-asr',createdAt:new Date().toISOString()}});
 assert.equal(access.status,200);assert.equal(access.body.ready,true);
 const originalAudio=Buffer.from('FICTIONAL_MAINTENANCE_ORIGINAL_ASR_AUDIO_ONLY'),input=metadata(access.body.instanceId,originalAudio,{sessionId:'fictional-maintenance-asr'});
 const reserved=await request('/api/v1/asr/jobs',{method:'POST',body:input,nonce:access.body.pageNonce});assert.equal(reserved.status,201);
 const ticket=reserved.body.job.ticket;
 assert.equal((await request('/api/v1/asr/jobs/'+ticket+'/audio',{method:'PUT',raw:originalAudio,nonce:access.body.pageNonce,mimeType:input.mimeType})).status,202);
 await until(()=>provider===1);assert.equal(allow,1);
 const original=p.run(async()=>{await new Promise(done=>tailRelease=done);withCollectionWrite(directory,()=>{tailSettled=true;});});
 p.bind({freezeAdmission(){runtime.inner.manager.beginDrain();for(const s of stores)s.execution?.stopClaiming();},async settle(){
  await original;await runtime.inner.manager.drain({timeoutMs:1000});await runtime.stop();
  await Promise.all(stores.map(s=>s.execution?.idle()));for(const s of [...stores].reverse())s.close();journal.close();closed=true;
 }});
 const freezing=maintenance.freeze({operationId:'fictional-host-freeze',timeoutMs:3000});
 const denied=await request('/api/online/workspace');assert.equal(denied.status,503);assert.equal(denied.body.error.code,'COLLECTION_MAINTENANCE_BUSY');
 assert.equal(denied.body.error.automaticRetry,false);assert.equal(runtime.server.listening,true);
 tailRelease();finishProvider();const proof=await freezing;
 assert.equal(tailSettled,true);assert.equal(closed,true);assert.equal(runtime.server.listening,false);
 await withFrozenRead(proof,async lease=>{lease.assertCurrent();assert.equal((await readFile(join(directory,'team-members.json'))).length>0,true);});
 const saved=new DatabaseSync(join(directory,'.collection-asr-jobs.sqlite'),{readOnly:true});
 try {const row=JSON.parse(saved.prepare('SELECT payload FROM asr_jobs WHERE ticket=?').get(ticket).payload);assert.equal(row.state,'succeeded');assert.equal(row.result.text,'  虚构维护期间原供应商首文😀。\n');assert.equal(row.ticket,ticket);}finally{saved.close();}
 assert.equal(provider,1);assert.equal(allow,1);maintenance.release(proof);
});
