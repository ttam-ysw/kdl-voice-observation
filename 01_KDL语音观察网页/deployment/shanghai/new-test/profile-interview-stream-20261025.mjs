// Private copied SQLite only, fake provider, no network and no credentials.
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const [apiRoot, directory] = process.argv.slice(2);
assert(directory.startsWith('/root/kdl-preview-updates/') && directory.endsWith('/benchmark-data'));
const load = p => import(pathToFileURL(resolve(apiRoot, p)).href);
const { openMembers, changeMember } = await load('backend/m025-members.mjs');
const { openOnlineClassroomStore } = await load('backend/m028-online-store.mjs');
const { openInterviewStore } = await load('backend/m028-interview-store.mjs');
const actor = 'fictional-profile-' + randomUUID(); changeMember(directory, 'create', actor);
const online = openOnlineClassroomStore({ directory, members: openMembers(directory) });
const copiedDb = new DatabaseSync(join(directory,'online-classrooms.sqlite'),{readOnly:true});
const admin = JSON.parse(copiedDb.prepare('SELECT data FROM online_state WHERE id=1').get().data).roles.find(r=>r.role==='admin').memberId;
copiedDb.close();
online.execute(admin,{command:'setRole',payload:{memberId:actor,role:'admin',displayName:'Fictional profile'},operationId:randomUUID(),expectedRevision:online.workspace(admin).revision});
const command = (command, payload) => online.execute(actor, { command, payload, operationId: randomUUID(), expectedRevision: online.workspace(actor).revision }).result;
const roster = command('saveRoster', { schoolName: 'Fictional', className: 'Profile', students: [{ name: 'Fictional', number: 1 }] });
const classroom = command('createClass', { title: 'Fictional profile', rosterId: roster.id, studentIds: roster.students.map(s => s.id),
  plannedStartAt: new Date(Date.now()-60000).toISOString(), plannedEndAt: new Date(Date.now()+3600000).toISOString(), indicatorIds: ['U001'], visibility: 'public' });
command('joinClass', { classId: classroom.id }); command('claimStudents', { classId: classroom.id, studentIds: roster.students.map(s=>s.id) });
command('observationAction', { classId: classroom.id, action: 'start', localSessionId: 'profile-local' });
command('beginCapture', { classId: classroom.id, deviceId: 'profile-device', captureId: 'profile-capture', studentIds: roster.students.map(s=>s.id) });
const time = {}, count = {};
for (const key of ['materialContext', 'classDetails', 'captureContext']) if (online[key]) { const f=online[key]; online[key]=(...args)=>{ const t=performance.now();try{return f(...args);}finally{time[key]=(time[key]??0)+performance.now()-t;count[key]=(count[key]??0)+1;}}; }
const sent = [], epochs = []; let deadline;
const provider = { authorization: { id: 'profile-' + randomUUID(), approvalRef: 'fictional', expiresAt: new Date(Date.now()+3600000).toISOString() },
  limits: { audioMs: 1000000, voiceprintRequests: 100 }, isv: { available: false }, realtime: { available: true,
    async openStream(input) { epochs.push(input.offsetMs); return {
      async sendPcm(bytes) { for(let i=0;i<bytes.length;i+=1280) { const pause=(deadline??performance.now())-performance.now(); if(pause>0)await new Promise(r=>setTimeout(r,pause));deadline=performance.now()+Math.min(1280,bytes.length-i)/32;} sent.push(performance.now()); },
      async finish(){}, close(){}
    }; }
  } };
const store=openInterviewStore({directory,onlineClassrooms:online,speechProvider:provider,executionRole:'enqueue-only'});
const binding={actor,classId:classroom.id,interviewId:'profile-interview'};
store.execute(actor,{schema:'kdl.interview.v1',action:'create',operationId:randomUUID(),payload:{classId:classroom.id,interviewId:binding.interviewId,deviceId:'profile-device',captureId:'profile-capture',localSessionId:'profile-local',segmentId:'profile-segment',startedAt:new Date().toISOString()}});
const pcm=Buffer.alloc(6400), sha256=createHash('sha256').update(pcm).digest('hex'),start=performance.now();const costs=[];
for(let i=0;i<79;i++){
  await new Promise(r=>setTimeout(r,Math.max(0,start+i*200-performance.now())));
  const t=performance.now();store.stream.authorize(binding);
  store.stream.append(binding,{interviewId:binding.interviewId,segmentId:'profile-segment',id:'profile-'+i,sequence:i+1,segmentSequence:i+1,startSample:i*3200,sampleCount:3200,capturedAt:new Date().toISOString(),format:'pcm16-stream-v1',sha256,pcm:Uint8Array.from(pcm).buffer});
  store.stream.authorize(binding);store.stream.live(binding,'profile-segment',i+1);costs.push(performance.now()-t);
}
store.stream.seal(binding,{segmentId:'profile-segment',firstSequence:1,lastSequence:79,startSample:0,endSample:79*3200,reason:'stop',endedAt:new Date().toISOString()});
for(let i=0;i<30&&sent.length<79;i++)await new Promise(r=>setTimeout(r,1000));
console.log(JSON.stringify({cloudCalls:0,time,count,epochs,sent:sent.length,totalWallMs:performance.now()-start,handlerMedianMs:costs.sort((a,b)=>a-b)[39],handlerMaxMs:Math.max(...costs),finalSendMs:sent.at(-1)-start}));
store.close();online.close();
