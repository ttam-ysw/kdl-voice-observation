import test from 'node:test';
import {streamFixture as fixture} from './fixtures/interview-stream-server.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { encodeAudioBlock,decodeAudioBlock,pcmWaveBytes } from '../contracts/interview-stream-contracts.js';
const sha=value=>createHash('sha256').update(value).digest('hex');
const until=async check=>{for(let i=0;i<500;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('stream did not settle');};

test('binary protocol rejects malformed frames and preserves exact PCM samples',()=>{
  const pcm=new Int16Array([1,-2,32767,-32768]);const block={interviewId:'visit',segmentId:'segment',id:'block',sequence:1,segmentSequence:1,startSample:0,sampleCount:4,capturedAt:new Date().toISOString(),format:'pcm16-stream-v1',sha256:sha(new Uint8Array(pcm.buffer)),pcm:pcm.buffer};
  assert.deepEqual(decodeAudioBlock(encodeAudioBlock(block)),block);assert.throws(()=>decodeAudioBlock(new ArrayBuffer(10501)));assert.throws(()=>encodeAudioBlock({...block,sampleCount:5}));
});
test('append receipts survive reopen; duplicates, gaps, short tail and compatibility playback',t=>{
  const f=fixture(t,false);const second=f.block(2),first=f.block(1),tail=f.block(3,111);
  const proof=f.store.stream.append(f.binding,second);assert.deepEqual(f.store.stream.append(f.binding,second),proof);
  const bad={...second,pcm:second.pcm.slice(0)};new Uint8Array(bad.pcm)[0]^=1;bad.sha256=sha(new Uint8Array(bad.pcm));assert.throws(()=>f.store.stream.append(f.binding,bad),error=>error.code==='ONLINE_INTERVIEW_CONFLICT');
  assert.throws(()=>f.store.stream.append({...f.binding,actor:'bob'},first),error=>error.code==='ONLINE_INTERVIEW_FORBIDDEN');
  assert.equal(f.store.stream.seal(f.binding,f.seal(3,6511)).complete,false);
  f.store.stream.append(f.binding,first);f.store.stream.append(f.binding,tail);assert.equal(f.store.stream.seal(f.binding,f.seal(3,6511)).complete,true);
  assert.deepEqual(f.store.audio('alice',f.binding.classId,'interview-a','block-3').bytes,Buffer.from(pcmWaveBytes(tail.pcm)));
  const db=f.db();assert.equal(db.prepare('SELECT count(*) n FROM interview_stream_blocks').get().n,3);assert.equal(db.prepare('SELECT count(*) n FROM interview_chunks WHERE audio IS NOT NULL').get().n,0);db.close();
  f.store.close();const reopened=f.open();assert.equal(reopened.stream.state(f.binding).receipts.length,3);assert.equal(f.calls.length,0);
});
test('current speech wins over gaps; paused backfill submits only never-sent audio with one owner',async t=>{
  const f=fixture(t);for(let i=1;i<=40;i++)if(i!==20)f.store.stream.append(f.binding,f.block(i));
  f.store.stream.live(f.binding,'segment-a',40);await until(()=>f.calls.filter(row=>row[0]==='send').length===5);
  assert.equal(f.calls[0][2],7000);const firstOpens=f.calls.filter(row=>row[0]==='open').length;
  f.store.stream.live(f.binding,'segment-a',40);assert.equal(f.calls.filter(row=>row[0]==='open').length,firstOpens);
  const other=f.open();other.stream.live(f.binding,'segment-a',40);await new Promise(resolve=>setTimeout(resolve,30));assert.equal(f.calls.filter(row=>row[0]==='open').length,firstOpens);
  other.stream.stopClaiming();f.store.stream.append(f.binding,f.block(20));f.store.stream.seal(f.binding,f.seal(40));
  await until(()=>f.calls.filter(row=>row[0]==='send').length===40);assert.equal(f.store.stream.state(f.binding).pendingSamples,0);
  const db=f.db();assert.equal(JSON.parse(db.prepare('SELECT data FROM interview_speech_usage').get().data).audioMs,8000);assert.equal(db.prepare('SELECT count(*) n FROM interview_stream_submissions').get().n,40);db.close();
});
test('partial is volatile; final and revision keep immutable first text and replayable cursor',async t=>{
  const f=fixture(t),messages=[];f.store.stream.subscribe(f.binding,value=>messages.push(value));for(let i=1;i<=20;i++)f.store.stream.append(f.binding,f.block(i));
  f.store.stream.live(f.binding,'segment-a',1);await until(()=>f.calls.filter(row=>row[0]==='send').length===20);
  const epoch=f.calls.find(row=>row[0]==='open')[1],receive=f.callbacks.get(epoch);
  await receive({type:'transcript',final:false,text:'正在讲话'});assert.equal(f.store.stream.state(f.binding).events.length,0);
  const final={type:'transcript',final:true,segmentId:'sentence-1',revision:false,turns:[{speakerKey:epoch+':role:1',text:'首次原话。',startMs:0,endMs:3200}]};
  await receive(final);await receive(final);let state=f.store.stream.state(f.binding);assert.equal(state.events.length,1);assert.equal(state.events[0].payload.turn.audio.endMs,3200);
  await receive({...final,revision:true,turns:[{...final.turns[0],text:'供应商修订。'}]});state=f.store.stream.state(f.binding,state.cursor);assert.equal(state.events.length,1);
  const turn=f.store.interview('alice',f.binding.classId,'interview-a').turns[0];assert.equal(turn.firstFinal.text,'首次原话。');assert.equal(turn.effectiveText,'供应商修订。');
  assert.ok(messages.some(value=>value.type==='transcript.partial'));
});
test('unknown send survives restart and is never automatically charged or submitted again',async t=>{
  const f=fixture(t);f.sendFailure=true;f.store.stream.append(f.binding,f.block(1));f.store.stream.live(f.binding,'segment-a',1);
  await until(()=>f.store.stream.state(f.binding).unknownSamples===3200);assert.equal(f.calls.filter(row=>row[0]==='send').length,1);
  f.store.close();const reopened=f.open();f.sendFailure=false;reopened.stream.seal(f.binding,f.seal(1));await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(f.calls.filter(row=>row[0]==='send').length,1);assert.equal(reopened.stream.state(f.binding).unknownSamples,3200);
  const db=f.db();assert.equal(JSON.parse(db.prepare('SELECT data FROM interview_speech_usage').get().data).audioMs,200);db.close();
});

test('explicit unknown retry is idempotent, keeps the old attempt and reserves additional usage only once',async t=>{
  const f=fixture(t);f.sendFailure=true;f.store.stream.append(f.binding,f.block(1));f.store.stream.live(f.binding,'segment-a',1);
  await until(()=>f.store.stream.state(f.binding).unknownSamples===3200);
  const epochId=f.store.stream.state(f.binding).unknownEpochs[0].id,input={epochId,operationId:'retry-fictional',confirmed:true};
  assert.throws(()=>f.store.stream.retryUnknown(f.binding,{...input,confirmed:false}));
  assert.throws(()=>f.store.stream.retryUnknown(f.binding,input),error=>error.code==='ONLINE_INTERVIEW_NOT_READY');
  f.store.stream.seal(f.binding,f.seal(1));f.sendFailure=false;
  assert.throws(()=>f.store.stream.retryUnknown({...f.binding,actor:'bob'},input),error=>error.code==='ONLINE_INTERVIEW_FORBIDDEN');
  const receipt=f.store.stream.retryUnknown(f.binding,input).retryReceipt;
  assert.deepEqual(f.store.stream.retryUnknown(f.binding,input).retryReceipt,receipt);
  await until(()=>f.calls.filter(row=>row[0]==='send').length===2);await f.store.stream.idle();
  const db=f.db();assert.equal(db.prepare('SELECT count(*) n FROM interview_stream_attempts').get().n,2);
  assert.equal(db.prepare('SELECT state FROM interview_stream_attempts WHERE epoch_id=?').get(epochId).state,'unknown');
  assert.equal(JSON.parse(db.prepare('SELECT data FROM interview_speech_usage').get().data).audioMs,400);db.close();
  assert.throws(()=>f.store.stream.retryUnknown(f.binding,{...input,epochId:'different-epoch'}),error=>error.code==='ONLINE_INTERVIEW_CONFLICT');
  f.store.close();const reopened=f.open();assert.deepEqual(reopened.stream.retryUnknown(f.binding,input).retryReceipt,receipt);
  await new Promise(resolve=>setTimeout(resolve,30));assert.equal(f.calls.filter(row=>row[0]==='send').length,2);
});

test('sealed never-submitted work resumes from durable targets after server restart without a browser',async t=>{
  const f=fixture(t,false);for(let i=1;i<=8;i++)f.store.stream.append(f.binding,f.block(i));f.store.stream.seal(f.binding,f.seal(8));
  assert.equal(f.calls.length,0);f.store.close();f.provider.realtime.available=true;const reopened=f.open();
  await until(()=>f.calls.filter(row=>row[0]==='send').length===8);await reopened.stream.idle();
  assert.equal(reopened.stream.state(f.binding).pendingSamples,0);assert.equal(reopened.stream.state(f.binding).unknownSamples,0);
});

test('invalid seals cannot poison recovery; empty segments and a short final tail are sealed exactly',t=>{
  const f=fixture(t,false);f.store.stream.append(f.binding,f.block(1));
  assert.throws(()=>f.store.stream.seal(f.binding,f.seal(1,3199)),error=>error.code==='ONLINE_INTERVIEW_CONFLICT');
  const db=f.db();assert.equal(db.prepare('SELECT count(*) n FROM interview_stream_seals').get().n,0);db.close();
  const tail=f.block(2,111);f.store.stream.append(f.binding,tail);
  const illegal={...f.block(3),startSample:3311};assert.throws(()=>f.store.stream.append(f.binding,illegal),error=>error.code==='ONLINE_INTERVIEW_CONFLICT');
  assert.equal(f.store.stream.seal(f.binding,{...f.seal(2,3311),firstSequence:1,startSample:0}).complete,true);
  const empty=fixture(t,false);assert.equal(empty.store.stream.seal(empty.binding,{...empty.seal(0,0),firstSequence:1,startSample:0}).complete,true);
  assert.throws(()=>empty.store.stream.append(empty.binding,empty.block(1)),error=>error.code==='ONLINE_INTERVIEW_CONFLICT');
});

test('canonical PCM feeds existing ISV registration and epoch-scoped cached identification without copying source audio',async t=>{
  const f=fixture(t),features=new Set(),isv=[];
  f.provider.isv={available:true,async createGroup(input){return {groupId:input.groupId};},async register(input){isv.push(['register',input]);features.add(input.featureId);return {featureId:input.featureId};},async search(input){isv.push(['search',input]);return {scores:[...features].map(featureId=>({featureId,score:.96}))};},async remove(input){features.delete(input.featureId);return {featureId:input.featureId};}};
  for(let i=1;i<=120;i++)f.store.stream.append(f.binding,f.block(i));
  f.exec('addManualTurn',{turnId:'registration-source',text:'虚构登记语句',speakerLabel:'confirmed-sample',chunkIds:Array.from({length:50},(_,i)=>'block-'+(i+1)),audio:{startMs:0,endMs:10000,method:'manual'}});
  const identity={kind:'student',id:f.classroom.students[0].id};f.exec('bindSpeaker',{turnIds:['registration-source'],identity,expectedIdentityVersions:{'registration-source':0}});
  f.exec('voiceprint',{operation:'prepare',profileId:'profile-a',expectedVersion:0,identity});
  const registered=await f.store.speech('alice',{schema:'kdl.interview.speech.v1',action:'register',classId:f.binding.classId,interviewId:'interview-a',operationId:'register-canonical',profileId:'profile-a',turnIds:['registration-source'],confirmedClean:true});
  assert.equal(registered.profiles[0].providerRegistered,true);assert.equal(isv[0][1].wav.length,320044);
  f.store.stream.live(f.binding,'segment-a',1);await until(()=>f.calls.filter(row=>row[0]==='send').length===120);
  const epoch=f.calls.find(row=>row[0]==='open')[1];
  await f.callbacks.get(epoch)({type:'transcript',final:true,segmentId:'waiting-sentence',turns:[{text:'等待中的新语句',speakerKey:'role:1',startMs:10000,endMs:13200}]});
  await f.store.idle();assert.equal(isv.filter(row=>row[0]==='search').length,0);
  const pendingDb=f.db();assert.equal(pendingDb.prepare('SELECT count(*) n FROM interview_stream_speakers').get().n,0);pendingDb.close();
  f.advance(120000);
  for(let i=0;i<2;i++){await f.callbacks.get(epoch)({type:'transcript',final:true,segmentId:'different-sentence-'+i,turns:[{text:'新的虚构识别语句'+i,speakerKey:'role:1',startMs:10000+3200*i,endMs:13200+3200*i}]});
    await until(()=>f.store.interview('alice',f.binding.classId,'interview-a').turns.filter(turn=>turn.firstFinal&&turn.identity?.id===identity.id).length===i+1);}
  assert.equal(isv.filter(row=>row[0]==='search').length,1);assert.equal(isv.find(row=>row[0]==='search')[1].wav.length,102444);
  assert.notDeepEqual(isv[0][1].wav,isv.find(row=>row[0]==='search')[1].wav);
  const db=f.db();assert.equal(db.prepare('SELECT count(*) n FROM interview_speech_frames').get().n,0);assert.equal(db.prepare('SELECT count(*) n FROM interview_chunks WHERE audio IS NOT NULL').get().n,0);db.close();
  // Missing supplier timing retains the original text, but cannot become a voiceprint sample.
  await f.callbacks.get(epoch)({type:'transcript',final:true,segmentId:'untimed',turns:[{text:'没有可靠时间的原话',speakerKey:'role:2'}]});
  const untimed=f.store.interview('alice',f.binding.classId,'interview-a').turns.find(turn=>turn.firstFinal?.text==='没有可靠时间的原话');assert.equal(untimed.audio,null);assert.deepEqual(untimed.chunkIds,[]);assert.equal(isv.filter(row=>row[0]==='search').length,1);
});
