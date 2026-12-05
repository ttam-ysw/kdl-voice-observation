import {openInterviewStreamRepository} from '../../frontend-pilot/src/services/interview-stream-repository.ts';
import {createInterviewSession,interviewHash} from '../../fusion/interview-session.mjs';
import {pcmWaveBytes} from '../../contracts/interview-stream-contracts.ts';
import {interviewAudioParts,readInterviewAudioPart} from '../../frontend-pilot/src/services/interview-stream-audio.ts';
import {createInterviewStreamLocalTranscription} from '../../frontend-pilot/src/services/interview-stream-local.ts';
const check=(condition,message)=>{if(!condition)throw Error(message);};
const until=async condition=>{for(let n=0;n<400;n++){if(await condition())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('local ASR did not settle');};
async function create(id){const store=await openInterviewStreamRepository({scope:'fictional-long',name:'fictional-canonical-long'}),at=new Date().toISOString();await store.saveSession({...createInterviewSession({id,classId:'fictional-class',observerId:'alice'}),captureFormat:'pcm16-stream-v1',status:'recording',segments:[{id:'segment',state:'open',startMs:0,endMs:0,chunkCount:0,startedAt:at}]},{expectedRevision:0});return store;}
async function append(store,id,sequence,samples=3200){const pcm=new Int16Array(samples);pcm[0]=sequence%32767;pcm[samples-1]=-sequence%32767;const blob=new Blob([pcmWaveBytes(pcm.buffer)],{type:'audio/wav'});await store.appendChunk(id,{id:'block-'+sequence,interviewId:id,segmentId:'segment',sequence,segmentSequence:sequence,startMs:(sequence-1)*200,endMs:(sequence-1)*200+samples/16,capturedAt:new Date().toISOString(),mimeType:'audio/wav',byteLength:blob.size,sha256:await interviewHash(blob),blob});}
export async function localAsr(){
  const store=await create('local-asr'),jobs=new Map(),calls={connect:0,reserve:0,upload:0,recover:0},instanceId=crypto.randomUUID();let owner;
  const client={async connect(){calls.connect++;return {ready:true,durable:true,instanceId};},async reserve(metadata){calls.reserve++;const job={...metadata,ticket:crypto.randomUUID(),state:'reserved'};jobs.set(job.ticket,job);return structuredClone(job);},async upload(ticket,bytes){calls.upload++;const job=jobs.get(ticket);check(await interviewHash(new Blob([bytes]))===job.sourceSha256,'ASR bytes differ from canonical range');job.state='succeeded';job.result={text:'虚构首次原话 '+calls.upload};if(calls.upload===2)throw Error('fictional lost upload receipt');return structuredClone(job);},async query(ticket){return structuredClone(jobs.get(ticket));},async recover(ticket){calls.recover++;return structuredClone(jobs.get(ticket));}};
  try{
    owner=createInterviewStreamLocalTranscription({store,sessionId:'local-asr',client,isCurrent:()=>true,changed(){},pollMs:1});await owner.start();
    for(let sequence=1;sequence<=50;sequence++){await append(store,'local-asr',sequence);owner.notifyDurable();}
    await store.updateSession('local-asr',value=>({...value,status:'stopped',segments:value.segments.map(row=>({...row,state:'complete',endedAt:new Date().toISOString()}))}));await owner.finishSegment();
    await until(async()=>{const tasks=(await store.get('local-asr')).liveTranscription?.tasks;return tasks?.length===2&&tasks[0].state==='saved'&&tasks[1].state==='unknown';});await owner.idle();
    const saved=await store.get('local-asr');check(saved.liveTranscription.tasks.every(task=>!task.audio&&task.audioRange),'local ASR duplicated audio in the task journal');check(saved.document.turns.length===1,'uncertain result fabricated a first text');
    await owner.destroy();owner=createInterviewStreamLocalTranscription({store,sessionId:'local-asr',client,isCurrent:()=>true,changed(){}});await owner.recover();
    const recovered=await store.get('local-asr');check(recovered.document.turns.length===2,'original ticket did not recover first text');check(calls.reserve===2&&calls.upload===2&&calls.recover===1,'recovery resubmitted or charged a range');
    return {calls,tasks:recovered.liveTranscription.tasks.map(({state,audioRange,sha256})=>({state,audioRange,sha256})),checks:['local 8s ASR reads canonical ranges without a second capture','short tail is independently submitted','lost upload receipt only reconciles original ticket','first text and audio ranges survive owner restart']};
  }finally{await owner?.destroy();store.close();}
}
export async function longStorage(blockCount=18000){
  const store=await create('long'),latency=[],started=performance.now();let audioReads=0;
  const originalGet=IDBObjectStore.prototype.get,originalAll=IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.get=function(...args){if(this.name==='blocks')audioReads++;return originalGet.apply(this,args);};
  IDBObjectStore.prototype.getAll=function(...args){if(this.name==='blocks')throw Error('unbounded historical audio read');return originalAll.apply(this,args);};
  try{
    for(let sequence=1;sequence<=blockCount;sequence++){const before=performance.now();await append(store,'long',sequence);latency.push(performance.now()-before);if(sequence%100===0)window.longProgress={sequence,elapsedMs:performance.now()-started,lastAppendMs:latency.at(-1)};}
    await append(store,'long',blockCount+1,111);await store.updateSession('long',value=>({...value,status:'stopped',segments:value.segments.map(row=>({...row,state:'complete',endedAt:new Date().toISOString()}))}));
    const samples=blockCount*3200+111,saved=await store.get('long');check(saved.chunkCount===blockCount+1&&saved.durationMs*16===samples,'sample clock mismatch');
    check(audioReads===(blockCount+1)*2,'each append must read only its target slot and just-committed block');
    const parts=interviewAudioParts(saved);check(parts.length===Math.ceil(samples/9600000)&&parts.every(row=>row.endMs-row.startMs<=600000),'long export is not split at ten minutes');
    const last=parts.at(-1),tail=await readInterviewAudioPart(store,'long',last);check(tail.blob.size===(last.endMs-last.startMs)*32+44,'short final export tail lost');
    const percentile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.floor((values.length-1)*p)];
    const width=Math.min(1500,Math.floor(blockCount/4)),middle=Math.floor((blockCount-width)/2);
    const windows=[latency.slice(0,width),latency.slice(middle,middle+width),latency.slice(-width)].map(values=>({medianMs:percentile(values,.5),p95Ms:percentile(values,.95)}));
    check(windows[2].medianMs<Math.max(25,windows[0].medianMs*3),'append cost grows materially with recording length');
    return {samples,blocks:blockCount+1,canonicalBytes:samples*2,elapsedMs:performance.now()-started,audioReads,windows,parts:parts.length,checks:[blockCount/300+' minutes of synthetic PCM stored as '+blockCount+' immutable blocks plus exact tail','historical audio never re-read during append','start/middle/end append timings measured','ten-minute maximum export parts and final 111 samples preserved']};
  }finally{IDBObjectStore.prototype.get=originalGet;IDBObjectStore.prototype.getAll=originalAll;store.close();}
}
