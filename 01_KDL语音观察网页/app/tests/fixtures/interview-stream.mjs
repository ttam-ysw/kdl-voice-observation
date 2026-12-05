import {openCompatibleInterviewRepository} from '../../frontend-pilot/src/services/interview-stream-repository.ts';
import {createInterviewRecorder} from '../../frontend-pilot/src/services/interview-recorder.ts';
import {InterviewPcmCapture} from '../../frontend-pilot/src/services/interview-stream-capture.ts';
import {createInterviewSession,interviewHash} from '../../fusion/interview-session.mjs';
import {pcmWaveBytes,wavePcmBytes} from '../../contracts/interview-stream-contracts.ts';
import {interviewAudioParts,readInterviewAudioPart,exportInterviewAudioPart} from '../../frontend-pilot/src/services/interview-stream-audio.ts';
const name='fictional-interview-stream-real',scope='fictional-stream-owner';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const checks=[];const check=(name,value)=>{if(!value)throw Error(name);checks.push(name);};
const open=()=>openCompatibleInterviewRepository({scope,name});
export async function checkpoint(){const store=await open();try{const session=await store.get('capture');const blocks=await store.stream.blocks('capture');return {session,blocks:await Promise.all(blocks.map(async block=>({...block,pcm:await interviewHash(new Blob([block.pcm]))})))};}finally{store.close();}}
async function source(){const context=new AudioContext(),oscillator=context.createOscillator(),destination=context.createMediaStreamDestination();oscillator.frequency.value=440;oscillator.connect(destination);oscillator.start();await context.resume();return {context,stream:destination.stream};}
export async function run(){
  const store=await open(),at=new Date().toISOString();let recorder;const sources=[];
  try{
    await store.saveSession(createInterviewSession({id:'legacy',classId:'fictional-class',observerId:scope}),{expectedRevision:0});
    await store.saveSession({...createInterviewSession({id:'capture',classId:'fictional-class',observerId:scope}),captureFormat:'pcm16-stream-v1'},{expectedRevision:0});
    check('legacy and canonical sessions coexist without conversion',(await store.list()).length===2 && !(await store.get('legacy')).captureFormat);
    recorder=createInterviewRecorder({store,sessionId:'capture',captureFormat:'pcm16-stream-v1',getUserMedia:async()=>{const audio=await source();sources.push(audio);return audio.stream;}});
    await recorder.recover();await recorder.start({segmentId:'first'});
    await pause(6100);check('capture remains recording past six seconds',recorder.snapshot().phase==='recording');
    await pause(2000);check('capture remains recording past eight seconds',recorder.snapshot().phase==='recording');
    await pause(2100);await recorder.pause();const saved=await store.get('capture'),blocks=await store.stream.blocks('capture');
    check('stop confirms native tail before returning',recorder.snapshot().pendingCount===0&&!recorder.snapshot().canRetrySave&&saved.segments[0].state==='complete');
    check('exact sample clock equals canonical PCM length',saved.durationMs===blocks.reduce((sum,row)=>sum+row.sampleCount,0)/16);
    check('200ms blocks and final short tail retain continuous samples',blocks.length>=40&&blocks.every((row,index)=>row.sequence===index+1&&row.startSample===(index?blocks[index-1].startSample+blocks[index-1].sampleCount:0)&&row.sampleCount<=3200));
    check('capture owns one microphone stream',sources.length===1);
    check('canonical blocks contain ArrayBuffers, no duplicate source Blob',blocks.every(row=>row.pcm instanceof ArrayBuffer && !('blob' in row)));
    const chunk=(await store.getChunks('capture',{chunkIds:[blocks[0].id]}))[0],duplicate=await store.appendChunk('capture',chunk);
    check('lost local receipt can retry exact block without another write',duplicate.duplicate&&duplicate.session.chunkCount===saved.chunkCount);
    const get=IDBObjectStore.prototype.get,getAll=IDBObjectStore.prototype.getAll,put=IDBObjectStore.prototype.put,add=IDBObjectStore.prototype.add;
    let oldAudioReads=0,audioWrites=0;
    IDBObjectStore.prototype.get=function(...args){if(this.name==='blocks')oldAudioReads++;return get.apply(this,args);};
    IDBObjectStore.prototype.getAll=function(...args){if(this.name==='blocks')oldAudioReads++;return getAll.apply(this,args);};
    IDBObjectStore.prototype.put=function(...args){if(this.name==='blocks')audioWrites++;return put.apply(this,args);};
    IDBObjectStore.prototype.add=function(...args){if(this.name==='blocks')audioWrites++;return add.apply(this,args);};
    try{await store.updateSession('capture',value=>({...value,document:{...value.document,outline:['保存音频不重写历史块']}}));}finally{Object.assign(IDBObjectStore.prototype,{get,getAll,put,add});}
    check('metadata edits never read or rewrite historical PCM',oldAudioReads===0&&audioWrites===0);
    const part=await readInterviewAudioPart(store,'capture',interviewAudioParts(saved)[0]);
    check('playback WAV uses exact canonical sample count',wavePcmBytes(await part.blob.arrayBuffer()).byteLength===saved.durationMs*32);
    const expected=new Blob([pcmWaveBytes(new Uint8Array(blocks.flatMap(row=>Array.from(new Uint8Array(row.pcm)))))],{type:'audio/wav'});
    check('playback bytes equal original samples',await interviewHash(part.blob)===await interviewHash(expected));
    const exported=await exportInterviewAudioPart(store,saved,true);
    check('bounded export has independently verified audio hash',exported.index.includedAudio.sha256===await interviewHash(expected));
    const text=await exportInterviewAudioPart(store,saved,false);check('text-only export never claims audio completeness',text.index.includedAudio===null);
    await recorder.resume({segmentId:'second'});await pause(1200);window.dispatchEvent(new PageTransitionEvent('pagehide'));
    for(let i=0;i<100&&recorder.snapshot().phase!=='interrupted';i++)await pause(25);
    check('page hide records interruption and releases capture',recorder.snapshot().phase==='interrupted'&&recorder.snapshot().activeSegmentId===null);
    const interrupted=await store.get('capture');check('resume uses another segment under the same interview',interrupted.segments.length===2&&interrupted.id===saved.id&&interrupted.durationMs>saved.durationMs);
    check('interruption does not reopen microphone',sources.length===2&&interrupted.interruptions.some(row=>row.reason==='INTERVIEW_PAGE_HIDDEN'));
    await recorder.dispose();
    const pressureSource=await source();sources.push(pressureSource);const driver=new InterviewPcmCapture(pressureSource.stream,'pressure');let captured=0,pressure=false;
    driver.addEventListener('dataavailable',event=>{captured+=event.sampleCount;});driver.addEventListener('error',event=>{if(event.code==='INTERVIEW_STORAGE_BACKPRESSURE')pressure=true;});
    const stopped=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('backpressure did not stop')),8000);driver.addEventListener('stop',()=>{clearTimeout(timer);resolve();},{once:true});});driver.start();await stopped;
    check('five seconds without a durable ACK safely stops capture',pressure&&driver.state==='inactive');
    check('unsaved PCM stays below the ten second memory boundary',captured>=80000&&captured<=160000);
    return checks;
  }finally{await recorder?.dispose();store.close();for(const audio of sources){audio.stream.getTracks().forEach(track=>track.stop());await audio.context.close();}}
}
