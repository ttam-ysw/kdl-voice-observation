import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../../backend/m028-online-store.mjs';
import { openInterviewStore } from '../../backend/core/interview-store.mjs';
import { encodeAudioBlock,decodeAudioBlock,pcmWaveBytes } from '../../contracts/interview-stream-contracts.js';
const sha=value=>createHash('sha256').update(value).digest('hex');
export function streamFixture(t,enabled=true){
  const directory=mkdtempSync(join(tmpdir(),'kdl-stream-fictional-')),created={};for(const actor of ['admin','alice','bob'])created[actor]=changeMember(directory,'create',actor);
  let time=Date.parse('2026-10-25T01:00:00Z');const advance=ms=>{time+=ms;},now=()=>time,members=openMembers(directory);
  const online=openOnlineClassroomStore({directory,members,now});online.initializeAdmin('admin');
  const command=(actor,command,payload)=>online.execute(actor,{operationId:randomUUID(),expectedRevision:online.workspace(actor).revision,command,payload}).result;
  const roster=command('admin','saveRoster',{schoolName:'虚构学校',className:'虚构班',students:[{name:'虚构甲',number:1}]});
  const classroom=command('admin','createClass',{title:'虚构访谈',rosterId:roster.id,studentIds:roster.students.map(row=>row.id),plannedStartAt:'2026-10-25T02:00:00Z',plannedEndAt:'2026-10-25T03:00:00Z',indicatorIds:['U001'],visibility:'public'});
  for(const actor of ['alice','bob'])command(actor,'joinClass',{classId:classroom.id});
  command('alice','claimStudents',{classId:classroom.id,studentIds:classroom.students.map(row=>row.id)});
  command('alice','observationAction',{classId:classroom.id,action:'start',localSessionId:'local-a'});
  command('alice','beginCapture',{classId:classroom.id,deviceId:'phone-a',captureId:'capture-a',studentIds:classroom.students.map(row=>row.id)});
  const calls=[],callbacks=new Map();let sendFailure=false;
  const provider={authorization:{id:'fictional-stream',approvalRef:'fictional-only',expiresAt:'2027-01-01T00:00:00Z'},limits:{audioMs:3600000,voiceprintRequests:20},matchThreshold:.8,matchMargin:.1,allowStitchedSamples:false,
    realtime:{available:enabled,async openStream(input){calls.push(['open',input.connectionId,input.offsetMs]);callbacks.set(input.connectionId,input.onEvent);return {
      async sendPcm(bytes){calls.push(['send',input.connectionId,bytes.length]);if(sendFailure)throw Error('fictional lost reply');},async finish(){calls.push(['finish',input.connectionId]);},close(){calls.push(['close',input.connectionId]);}};}},isv:{available:false}};
  const stores=[],open=()=>{const store=openInterviewStore({directory,onlineClassrooms:online,speechProvider:provider,now,executionRole:'enqueue-only'});stores.push(store);return store;};
  const store=open(),binding={actor:'alice',classId:classroom.id,interviewId:'interview-a'};
  const exec=(action,payload={})=>store.execute('alice',{schema:'kdl.interview.v1',operationId:randomUUID(),action,payload:{classId:classroom.id,...(action==='voiceprint'?{}:{interviewId:'interview-a'}),...payload}});
  exec('create',{deviceId:'phone-a',localSessionId:'local-a',captureId:'capture-a',segmentId:'segment-a',startedAt:new Date(now()).toISOString()});
  t.after(()=>{for(const entry of stores)entry.close();online.close();});
  const block=(sequence,samples=3200)=>{const pcm=new Int16Array(samples);for(let i=0;i<samples;i++)pcm[i]=(i+sequence)%32000;return {interviewId:'interview-a',segmentId:'segment-a',id:'block-'+sequence,sequence,segmentSequence:sequence,startSample:(sequence-1)*3200,sampleCount:samples,capturedAt:new Date(now()).toISOString(),format:'pcm16-stream-v1',sha256:sha(new Uint8Array(pcm.buffer)),pcm:pcm.buffer};};
  const db=()=>new DatabaseSync(store.path),seal=(lastSequence,endSample=lastSequence*3200)=>({segmentId:'segment-a',lastSequence,endSample,reason:'stop',endedAt:new Date(now()).toISOString()});
  return {store,open,binding,advance,members,directory,created,online,block,db,calls,callbacks,exec,seal,command,classroom,provider,set sendFailure(value){sendFailure=value;}};
}
