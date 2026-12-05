import {createApp, h, nextTick, shallowRef} from 'vue';
import Conversation from '../../frontend-pilot/src/components/InterviewConversation.vue';
import {createInterviewStreamClient} from '../../frontend-pilot/src/services/interview-stream-client.ts';
import {createInterviewStreamLocalTranscription} from '../../frontend-pilot/src/services/interview-stream-local.ts';
import {openInterviewStreamRepository} from '../../frontend-pilot/src/services/interview-stream-repository.ts';
import {createInterviewSession,interviewHash} from '../../fusion/interview-session.mjs';
import {INTERVIEW_STREAM_SCHEMA,pcmWaveBytes,wavePcmBytes} from '../../contracts/interview-stream-contracts.ts';

const words=shallowRef([]), partial=shallowRef('');
const box=()=>document.querySelector('[data-testid="interview-live-transcript"]');
const draft=()=>document.querySelector('[data-testid="interview-partial"]');
createApp({setup:()=>()=>h(Conversation,{turns:words.value,partial:partial.value,listening:true,resolveSpeaker:()=>'虚构声音'})}).mount('#app');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
async function visible(check) {
  const deadline=performance.now()+35000;
  while(!check()){if(performance.now()>deadline)throw Error('fixture visibility timeout');await frame();}
  await frame();
  return performance.now();
}
function containsDraft(text){return draft()?.textContent.includes(text);}
const segmentId='fictional-segment',epochId='fictional-epoch';
let socket;
window.WebSocket=class {
  static OPEN=1;readyState=1;bufferedAmount=0;
  constructor(){socket=this;queueMicrotask(()=>this.onopen?.());}
  message(value){this.onmessage?.({data:JSON.stringify(value)});}
  send(){} close(){this.readyState=3;this.onclose?.();}
};
async function setup(){
  words.value=[];partial.value='';
  const id='fictional-'+crypto.randomUUID(),store=await openInterviewStreamRepository({scope:id});
  const at=new Date().toISOString();
  await store.saveSession({...createInterviewSession({id,classId:'fictional-class',observerId:'fictional-observer'}),captureFormat:'pcm16-stream-v1',status:'recording',
    segments:[{id:segmentId,state:'open',startMs:0,endMs:0,chunkCount:0,startedAt:at}]},{expectedRevision:0});
  return {id,store};
}
async function block(store,id,sequence,voiced){
  const samples=new Int16Array(3200);
  if(voiced)for(let i=0;i<samples.length;i++)samples[i]=Math.round(900*Math.sin(i*2*Math.PI*225/16000));
  const blob=new Blob([pcmWaveBytes(samples.buffer)],{type:'audio/wav'});
  await store.appendChunk(id,{id:'block-'+sequence,interviewId:id,segmentId,sequence,segmentSequence:sequence,startMs:(sequence-1)*200,endMs:sequence*200,
    capturedAt:new Date().toISOString(),mimeType:'audio/wav',byteLength:blob.size,sha256:await interviewHash(blob),blob});
}
async function online(backlogMs,race=false){
  const {id,store}=await setup();await block(store,id,1,true);
  let hold=0,updates=0;
  const realAck=store.stream.acknowledge;
  store.stream.acknowledge=async(...args)=>{const wait=hold;hold=0;if(wait)await delay(wait);return realAck(...args);};
  const client=createInterviewStreamClient({store,sessionId:id,isCurrent:()=>true,changed(){const next=client.snapshot().partial;if(next!==partial.value)updates++;partial.value=next;},
    async onFirstText(saved){words.value=(saved??await store.get(id)).document.turns;},
    strategy:{classId:'fictional-class',async streamRequest(){return {schema:INTERVIEW_STREAM_SCHEMA,path:'/api/online/interviews/stream',ticket:'fictional'};}}});
  await client.start({segmentId,startMs:0});
  while(client.snapshot().transport!=='connected')await delay(1);
  const first='虚构的第一句';
  const turn={id:'turn-1',version:1,identityVersion:0,speakerLabel:'role-one',effectiveText:first,firstFinal:{provider:'iflytek',text:first,eventId:'event-1'},
    chunkIds:['block-1'],audio:{segmentId,startMs:0,endMs:200},identity:null,source:{materialId:'turn-1',version:1,text:first,sha256:await interviewHash(new Blob([first]))}};
  const final={type:'transcript.final',event:{interviewId:id,cursor:1,id:'event-1',payload:{epochId,turn}}};
  const push=text=>socket.message({type:'transcript.partial',epochId,text});
  try {
    hold=backlogMs;
    socket.message({type:'audio.persisted',receipts:[]});
    if(race){
      push(first);socket.message(final);
      const newer='下一位正在回答';push(newer);
      for(let i=1;i<=12;i++)push(newer+i);
      const immediate=client.snapshot().partial, immediateUpdates=updates;
      await visible(()=>containsDraft(newer+'12'));await client.idle();await nextTick();
      const afterFinal=containsDraft(newer+'12'), cursor=await store.stream.cursor(id);
      socket.message(final);
      socket.message({type:'recognition',event:{interviewId:id,cursor:2,id:'recognition-2',payload:{epochId}}});
      await client.idle();await nextTick();
      const afterReplay=containsDraft(newer+'12');
      socket.close();await nextTick();const disconnected=!draft();
      return {immediate,immediateUpdates,afterFinal,afterReplay,disconnected,cursor,turns:(await store.get(id)).document.turns.length};
    }
    const endOfSpeech=performance.now();
    let partialReceived,finalReceived;
    setTimeout(()=>{partialReceived=performance.now();push('虚构的第');},180);
    setTimeout(()=>{finalReceived=performance.now();socket.message(final);},850);
    const firstPaint=await visible(()=>containsDraft('虚构的第'));
    const confirmPaint=await visible(()=>{const row=document.querySelector('[data-turn="turn-1"]');return row?.textContent.includes(first)&&!row.disabled;});
    return {endToVisibleMs:Math.round(firstPaint-endOfSpeech),endToConfirmableMs:Math.round(confirmPaint-endOfSpeech),
      receiptToVisibleMs:Math.round(firstPaint-partialReceived),finalReceiptToConfirmableMs:Math.round(confirmPaint-finalReceived),cleared:!draft(),cursor:await store.stream.cursor(id)};
  } finally {await client.destroy();store.close();}
}
async function local() {
  const {id,store}=await setup(),jobs=new Map();let uploadAt,origin;let clock=0;
  const service=createInterviewStreamLocalTranscription({store,sessionId:id,isCurrent:()=>true,
    async onFirstText(saved){words.value=(saved??await store.get(id)).document.turns;},
    client:{async connect(){return {ready:true,durable:true,instanceId:crypto.randomUUID()};},
      async reserve(meta){const job={...meta,ticket:crypto.randomUUID(),state:'reserved'};jobs.set(job.ticket,job);return job;},
      async upload(ticket){uploadAt??=performance.now();await delay(120);const job=jobs.get(ticket);return {...job,state:'succeeded',result:{text:'好'}};}}});
  try{
    await service.start({segmentId,startMs:0});origin=performance.now();
    const seen=visible(()=>document.querySelector('[data-turn]')?.textContent==='好');
    // Both versions receive the same 8.2 s recording, with replies at 0–0.4 and 7.4–8.0 s.
    // Stop is independent of UI/IndexedDB speed, including on desktop WebKit.
    for(let i=1;i<=41;i++){
      await delay(Math.max(0,origin+i*200-performance.now()));clock=i*200;
      await block(store,id,i,i<=2 || (i>=38 && i<=40));service.notifyDurable();
    }
    const paint=await seen.catch(async error=>{const s=await store.get(id);throw Error(error.message+JSON.stringify({clock,uploadAt,chunkCount:s.chunkCount,tasks:s.liveTranscription?.tasks.map(t=>[t.state,t.error]),view:service.snapshot().notice}));});
    await store.updateSession(id,s=>({...s,status:'paused',segments:s.segments.map(seg=>({...seg,state:'complete',endedAt:new Date().toISOString()}))}));
    await service.finishSegment(); await service.idle();
    const tasks=(await store.get(id)).liveTranscription.tasks;
    const ranges=tasks.map(t=>[t.audioRange.startSample,t.audioRange.endSample]);
    let readback=true;
    for(const task of tasks){
      const originals=await store.getChunks(id,{segmentId,startMs:task.startMs,endMs:task.endMs});
      const bytes=new Uint8Array(task.durationMs*32);let written=0;
      for(const row of originals){
        const b=new Uint8Array(wavePcmBytes(await row.blob.arrayBuffer())),lo=Math.max(0,(task.startMs-row.startMs)*32),hi=Math.min(b.length,(task.endMs-row.startMs)*32);
        bytes.set(b.subarray(lo,hi),written);written+=hi-lo;
      }
      readback&&=written===bytes.length && await interviewHash(new Blob([pcmWaveBytes(bytes)]))===task.sha256;
    }
    return {endToUploadMs:Math.round(uploadAt-origin-400),endToVisibleMs:Math.round(paint-origin-400),endToConfirmableMs:Math.round(paint-origin-400),
      firstRangeMs:ranges[0][1]/16,ranges,clock,readback,uploads:jobs.size,shortTail:tasks.at(-1).state==='short'};
  } finally {await service.destroy();store.close();}
}
async function recovery(){
  const {id,store}=await setup(),submitted=[],tickets=new Map();
  const client={async connect(){return {ready:true,durable:true,instanceId:crypto.randomUUID()};},
    async reserve(meta){const job={...meta,ticket:crypto.randomUUID(),state:'reserved'};tickets.set(job.ticket,job);return job;},
    async upload(ticket){const job=tickets.get(ticket);submitted.push(job.draftId);return {...job,state:'succeeded',result:{text:'回答'+submitted.length}};}};
  const owner=()=>createInterviewStreamLocalTranscription({store,sessionId:id,isCurrent:()=>true,client});
  let service=owner();
  try{
    for(let i=1;i<=40;i++)await block(store,id,i,true);
    await service.start({segmentId,startMs:0});await service.idle();await service.destroy();
    // The original 8-second task already has a provider receipt when the page reopens.
    service=owner();await service.recover();
    for(let i=41;i<=51;i++)await block(store,id,i,[41,42,46,47].includes(i));
    await service.recover();const beforeResume=submitted.length;
    const realBlocks=store.stream.blocks;
    store.stream.blocks=async(...args)=>{await delay(8);return realBlocks(...args);};
    await service.start({segmentId,startMs:0});service.notifyDurable();
    await store.updateSession(id,s=>({...s,status:'paused',segments:s.segments.map(seg=>({...seg,state:'complete',endedAt:new Date().toISOString()}))}));
    await Promise.all([service.finishSegment(),service.finishSegment()]);await service.idle();
    const saved=await store.get(id),tasks=saved.liveTranscription.tasks;
    return {beforeResume,submissions:submitted.length,distinct:new Set(submitted).size,words:saved.document.turns.map(t=>t.effectiveText),
      ranges:tasks.map(t=>[t.startMs,t.endMs,t.state])};
  } finally {await service.destroy();store.close();}
}
async function scrolling(){
  words.value=Array.from({length:35},(_,i)=>({id:'turn-scroll-'+i,speakerLabel:'voice-'+i,effectiveText:'用于时间线滚动的虚构发言 '+i,
    version:1,identityVersion:0,identity:null,audio:null}));partial.value='';await nextTick();
  const el=box();el.scrollTop=el.scrollHeight;
  partial.value='正在说的一句'.repeat(20);await nextTick();await frame();
  const follows=el.scrollHeight-el.clientHeight-el.scrollTop<=2;
  el.scrollTop=30;const before=el.scrollTop;
  partial.value+='新字'.repeat(30);await nextTick();await frame();
  const holds=Math.abs(el.scrollTop-before)<=1;
  return {follows,holds,overflow:el.scrollHeight>el.clientHeight};
}
window.captions={online,local,recovery,scrolling};
