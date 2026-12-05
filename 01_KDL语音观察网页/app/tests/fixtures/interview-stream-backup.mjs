import {prepareNine,confirmAndClose} from './browser-write-fence.mjs';
import {openInterviewStreamRepository} from '../../frontend-pilot/src/services/interview-stream-repository.ts';
import {originWriteFence} from '../../frontend-pilot/src/services/origin-write-fence.ts';
import {createExtendedBrowserBackup,decodePrivateValue,encodePrivateValue,privateBackupHash,streamRecoveryBrowserDatabases} from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import {createConsistentBrowserBackup,verifyConsistentBrowserBackup} from '../../frontend-pilot/src/services/browser-consistent-backup.ts';
import {restoreBrowserRecovery,verifyBrowserRecovery} from '../../frontend-pilot/src/services/browser-isolated-recovery.ts';
import {createInterviewSession,interviewHash} from '../../fusion/interview-session.mjs';
import {pcmWaveBytes} from '../../contracts/interview-stream-contracts.ts';
const request=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
const known=new Set(streamRecoveryBrowserDatabases.map(row=>row.name));
const guarded={databases:()=>indexedDB.databases(),cmp:(a,b)=>indexedDB.cmp(a,b),open(name,...args){if(known.has(name))throw Error('ORIGINAL_DATABASE_WRITE_FORBIDDEN');return indexedDB.open(name,...args);}};
const snapshot=async()=>{const backup=await createExtendedBrowserBackup();return JSON.stringify({databases:backup.databases,missing:backup.missing});};
const checks=[];const check=(name,value)=>{if(!value)throw Error(name);checks.push(name);};
export async function run(){
  await prepareNine();await confirmAndClose();const old=await createExtendedBrowserBackup();
  const scope='fictional-stream-backup',id='backup-stream',segmentId='backup-segment',at=new Date().toISOString(),store=await openInterviewStreamRepository({scope});
  await store.saveSession({...createInterviewSession({id,classId:'fictional-class',observerId:scope}),captureFormat:'pcm16-stream-v1',segments:[{id:segmentId,state:'open',startMs:0,endMs:0,chunkCount:0,startedAt:at}]},{expectedRevision:0});
  const pcm=new Int16Array(3200);pcm[0]=1234;pcm[3199]=-2345;const blob=new Blob([pcmWaveBytes(pcm.buffer)],{type:'audio/wav'}),waveHash=await interviewHash(blob);
  await store.appendChunk(id,{id:'backup-block',interviewId:id,segmentId,sequence:1,segmentSequence:1,startMs:0,endMs:200,capturedAt:at,mimeType:'audio/wav',byteLength:blob.size,sha256:waveHash,blob});
  const block=(await store.stream.blocks(id))[0];await store.stream.acknowledge(id,[{sequence:1,sha256:block.sha256,segmentId,startSample:0,sampleCount:3200}]);
  const firstFinal={text:'首次确定原话',provider:'iflytek',eventId:'backup-event'},turn={id:'backup-turn',version:3,effectiveText:'人工修订后的原话',firstFinal,manualOriginal:null,speakerLabel:'epoch-a:role:1',identity:null,identityVersion:0,chunkIds:[block.id],audio:{startMs:0,endMs:200,method:'asr'},source:{materialId:'backup-turn',version:3,text:'人工修订后的原话',sha256:await interviewHash(new Blob(['人工修订后的原话']))},history:[{type:'text',at:Date.now(),actor:scope}],evidence:null};
  await store.updateSession(id,value=>({...value,status:'stopped',segments:value.segments.map(row=>({...row,state:'complete',endedAt:at})),document:{...value.document,turns:[turn]},liveTranscription:{schema:'kdl.interview.live.v1',tasks:[{id:'backup-task',operationId:'first-backup-task',turnId:'turn-backup-task',segmentId,audioRange:{segmentId,startSample:0,endSample:3200},sha256:waveHash,chunkIds:[block.id],startMs:0,endMs:200,durationMs:200,state:'unknown'}]}}));
  await store.stream.saveEvent(id,{interviewId:id,cursor:7,id:'backup-event',kind:'transcript.final',payload:{turn:{...turn,firstFinal},epochId:'epoch-a'}});store.close();
  for(let n=0;n<200&&(await navigator.locks.query()).held.some(row=>row.name.startsWith('kdl-origin-writer-v1:'));n++)await new Promise(resolve=>setTimeout(resolve,10));
  const fence=await originWriteFence().begin(),proof=await fence.prove();
  try{
    const backup=await createConsistentBrowserBackup({proof});await verifyConsistentBrowserBackup(backup);
    check('new independent storage has its own versioned backup catalog',backup.storage.format==='kdl.private-browser-backup.v5'&&old.format==='kdl.private-browser-backup.v2');
    check('first text has independent persisted proof',backup.firstTextReceipts.some(row=>row.sessionId===id&&row.operationId==='backup-event'));
    const baseline=await snapshot(),source=JSON.stringify(backup),manifest=await restoreBrowserRecovery(source,{operationId:'fictional-stream-recovery',factory:guarded});await verifyBrowserRecovery(source,{operationId:manifest.operationId,factory:guarded});
    check('isolated recovery never modifies original databases',baseline===await snapshot());
    const target=await request(indexedDB.open(manifest.mapping['kdl-interview-stream-v1']));
    const tx=target.transaction(['blocks','turns','tasks','receipts','checkpoints'],'readonly'),done=new Promise(resolve=>tx.oncomplete=resolve);
    const restored=await Promise.all(['blocks','turns','tasks','receipts','checkpoints'].map(name=>request(tx.objectStore(name).getAll())));await done;target.close();
    check('canonical bytes survive export and isolated restore',await interviewHash(new Blob([restored[0][0].pcm]))===block.sha256);
    check('first text and manual revision both survive',restored[1][0].firstFinal.text===firstFinal.text&&restored[1][0].effectiveText===turn.effectiveText);
    check('unknown paid task stays unknown and contains no second audio Blob',restored[2][0].state==='unknown'&&!restored[2][0].audio&&restored[2][0].audioRange.endSample===3200);
    check('audio receipt and event cursor survive',restored[3][0].sha256===block.sha256&&restored[4][0].cursor===7);
    for(const kind of ['receipt','cursor','range']){
      const forged=JSON.parse(source),database=forged.storage.databases.find(row=>row.name==='kdl-interview-stream-v1'),table=database.tables.find(row=>row.name===(kind==='receipt'?'receipts':kind==='cursor'?'checkpoints':'tasks'));
      const row=await decodePrivateValue(table.rows[0].value);if(kind==='receipt')row.sha256='f'.repeat(64);else if(kind==='cursor')row.cursor=8;else row.sha256='f'.repeat(64);table.rows[0].value=await encodePrivateValue(row);
      const {sha256:_inner,...inner}=forged.storage;forged.storage.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(inner)));const {sha256:_outer,...outer}=forged;forged.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(outer)));
      let error;try{await verifyConsistentBrowserBackup(forged);}catch(failure){error=failure.code;}check('rehashed corrupt '+kind+' is rejected',!!error);
    }
    check('old private backup is retained byte-for-byte',old.databases.every(database=>JSON.stringify(database)===JSON.stringify(backup.storage.databases.find(row=>row.name===database.name))));return checks;
  }finally{await fence.release();}
}
