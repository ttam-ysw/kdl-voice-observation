import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createInterviewRecorder } from '../frontend-pilot/src/services/interview-recorder.ts';
import { createMediaOwner } from '../frontend-pilot/src/services/media-ownership.ts';
import { createInterviewSession, interviewHash } from '../fusion/interview-session.mjs';
import { interviewFailureDiagnostic } from '../frontend-pilot/src/services/interview-failure.ts';

// Run the established behavioral scenarios against the independent TS recorder.
// Injected devices and locks keep these tests outside real microphone/provider IO.
const sourceFile = new URL('./m028-interview-recorder.test.mjs', import.meta.url);
let source = await readFile(sourceFile, 'utf8');
source = source.replace("import test from 'node:test';", "import { test as register } from 'node:test'; const test=(name,fn)=>register('TS interview / '+name,fn);");
source = source.replace("'../frontend/interview-recorder.js'", "'../frontend-pilot/src/services/interview-recorder.ts'");
source = source.replace("const recorder = createInterviewRecorder({ store, sessionId: 'interview-test', MediaRecorderImpl: Recorder,", `const recorder = createInterviewRecorder({ store, sessionId: 'interview-test', MediaRecorderImpl: Recorder,
    mediaOwner:{async acquire(){return{held:true,async release(){}}}},`);
source = source.replace('now: () => new Date(1900000000000 + time).toISOString(), locks });', `now: () => new Date(1900000000000 + time).toISOString(), locks: locks ?? {async request(name,options,fn){return fn({name});}} });`);
source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, _quote, path) => 'from ' + JSON.stringify(new URL(path, sourceFile).href));
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) { for (let i=0;i<150;i++) { if(check())return; await tick(); } assert.ok(check(), 'expected asynchronous state'); }
function locks() {
  const held = new Set();
  return { held, async request(name, options, run) {
    if (held.has(name)) return run(null);
    held.add(name); try { return await run({ name }); } finally { held.delete(name); }
  } };
}
function memoryStore() {
  let session = createInterviewSession({ id: 'interview-ts', classId: 'fictional-class', observerId: 'fictional-observer' });
  const chunks = [], writes = [], flags = { diskFailure:false, unknownOpen:false, finalFailure:false, unknownFinal:false, readFinalFailure:false, unknownStop:false };
  let reads=0;
  return { scope:'fictional-interview-ts', chunks, flags, writes, reads:()=>reads,
    async get() { reads++; if(flags.readFinalFailure && session.segments.some(s=>s.state!=='open')) { flags.readFinalFailure=false; throw Error('synthetic readback failure'); } return structuredClone(session); },
    async getChunks() { return chunks.map(chunk=>({...chunk})); },
    async updateSession(id, fn) {
      if(flags.diskFailure)throw Error('synthetic full disk');
      const next=fn(structuredClone(session)), final=next.segments.some(s=>s.state!=='open');
      writes.push({type:'session',status:next.status,segments:structuredClone(next.segments)});
      if(next.status==='starting'&&flags.openingDelay)await flags.openingDelay;
      if(final&&flags.finalFailure)throw Error('synthetic completion failure');
      session={...next,revision:session.revision+1};
      if(next.status==='starting'&&flags.unknownOpen) { flags.unknownOpen=false; throw Error('synthetic lost opening acknowledgement'); }
      if(final&&flags.unknownFinal) { flags.unknownFinal=false; throw Error('synthetic lost completion acknowledgement'); }
      if(next.status==='stopped'&&flags.unknownStop) { flags.unknownStop=false; throw Error('synthetic lost stop acknowledgement'); }
      return structuredClone(session);
    },
    async appendChunk(id,chunk) {
      writes.push({type:'chunk',id:chunk.id,sequence:chunk.sequence});
      if(flags.diskFailure)throw Error('synthetic full disk');
      assert.equal(await interviewHash(chunk.blob),chunk.sha256);
      const prior=chunks.find(c=>c.sequence===chunk.sequence);
      if(prior)assert.deepEqual({...prior,blob:null},{...chunk,blob:null});
      else { assert.equal(chunk.sequence,session.chunkCount+1);chunks.push({...chunk});
        session={...session,revision:session.revision+1,chunkCount:session.chunkCount+1,byteLength:session.byteLength+chunk.byteLength,
          durationMs:Math.max(session.durationMs,chunk.endMs),segments:session.segments.map(s=>s.id===chunk.segmentId?{...s,endMs:chunk.endMs,chunkCount:s.chunkCount+1,mimeType:chunk.mimeType}:s)}; }
      return{session:structuredClone(session),chunk,duplicate:!!prior,durable:true};
    },
  };
}
function rig(t,{store=memoryStore(),writerLocks=locks(),stopMode='normal',permission,timeout=50,mediaOwner}={}) {
  let time=100,requests=0,claims=0,releases=0; const tracks=[],encoders=[];
  const device=mediaOwner??{async acquire(){claims++;let held=true;return{get held(){return held;},async release(){if(held){held=false;releases++;}}};}};
  class Recorder extends EventTarget {
    static isTypeSupported(type){return type.startsWith('audio/webm');}
    constructor(){super();this.state='inactive';this.mimeType='audio/webm;codecs=opus';encoders.push(this);}
    start(){this.state='recording';queueMicrotask(()=>this.dispatchEvent(new Event('start')));}
    data(text='synthetic-chunk'){const event=new Event('dataavailable');event.data=new Blob([text],{type:this.mimeType});this.dispatchEvent(event);}
    stop(){this.state='inactive';if(stopMode==='missing')return;queueMicrotask(()=>{this.data('synthetic-tail');this.dispatchEvent(new Event('stop'));});}
  }
  const makeStream=()=>{const track=new EventTarget();track.readyState='live';track.stop=()=>{track.readyState='ended';};tracks.push(track);return{getTracks:()=>[track]};};
  const recorder=createInterviewRecorder({store,sessionId:'interview-ts',MediaRecorderImpl:Recorder,locks:writerLocks,mediaOwner:device,
    getUserMedia:async()=>{requests++;return permission?permission(makeStream):makeStream();},monotonic:()=>time,
    now:()=>new Date(1900000000000+time).toISOString(),startTimeoutMs:timeout});
  t.after(async()=>{store.flags.diskFailure=false;store.flags.finalFailure=false;await recorder.retrySave().catch(()=>{});await recorder.dispose();});
  return{recorder,store,tracks,encoders,writerLocks,time:value=>{time=value;},requests:()=>requests,claims:()=>claims,releases:()=>releases};
}

test('TS interview refuses start when cross-tab writer locks are unavailable',async t=>{
  const r=rig(t,{writerLocks:null});await assert.rejects(r.recorder.start(),/INTERVIEW_LOCKS_UNAVAILABLE/);
  assert.equal(r.requests(),0);assert.equal(r.claims(),0);assert.equal(r.store.writes.length,0);
});
test('TS interview without writer locks keeps durable material readable without rewriting open capture metadata',async t=>{
  const r=rig(t,{writerLocks:null}),at=new Date().toISOString();
  await r.store.updateSession('interview-ts',s=>({...s,status:'recording',segments:[{id:'existing-open',state:'open',startMs:0,endMs:0,chunkCount:0,startedAt:at,mimeType:'audio/webm'}]}));
  const before=await r.store.get(),writes=r.store.writes.length,state=await r.recorder.recover();
  assert.equal(state.phase,'interrupted');assert.equal(state.error,'INTERVIEW_LOCKS_UNAVAILABLE');assert.equal((await r.recorder.getSegments()).length,1);
  await assert.rejects(r.recorder.start(),/INTERVIEW_LOCKS_UNAVAILABLE/);await assert.rejects(r.recorder.stop(),/INTERVIEW_LOCKS_UNAVAILABLE/);
  await r.recorder.retrySave();assert.deepEqual(await r.store.get(),before);assert.equal(r.store.writes.length,writes);assert.equal(r.requests(),0);assert.equal(r.claims(),0);
});
test('TS interview device conflict leaves the session unmodified and never requests a microphone',async t=>{
  const r=rig(t,{mediaOwner:{async acquire(){throw Object.assign(Error('busy'),{code:'MEDIA_OWNED'});}}});
  await assert.rejects(r.recorder.start({segmentId:'same-segment'}),/MEDIA_OWNED/);
  assert.equal(r.requests(),0);assert.equal(r.store.writes.length,0);await tick();assert.equal(r.writerLocks.held.size,0);
});
test('TS interview disposed failed tail retains writer authority and is recovered only by its original object',async t=>{
  const r=rig(t);await r.recorder.start({segmentId:'retained-segment'});r.store.flags.diskFailure=true;r.time(2100);r.encoders[0].data('retained-before-tail');
  await until(()=>r.recorder.snapshot().phase==='save_failed'&&!r.recorder.snapshot().activeSegmentId);
  const bytes=r.recorder.exportPending().map(c=>({id:c.id,sequence:c.sequence,blob:c.blob}));assert.equal(bytes.length,2);
  const closed=await r.recorder.dispose();assert.equal(closed.disposed,true);assert.equal(closed.canRetrySave,true);
  assert.equal(r.tracks[0].readyState,'ended');assert.equal(r.releases(),1);
  const other=rig(t,{store:r.store,writerLocks:r.writerLocks});await assert.rejects(other.recorder.recover(),/INTERVIEW_CAPTURE_OWNED/);
  const reads=r.store.reads();assert.equal((await r.recorder.recover()).pendingCount,2);assert.equal(r.store.reads(),reads,'reattaching retained object does not touch durable state');
  r.store.flags.diskFailure=false;await r.recorder.retrySave();await tick();
  assert.equal(r.recorder.snapshot().canRetrySave,false);assert.deepEqual(r.store.chunks.map(c=>c.id),bytes.map(c=>c.id));
  assert.equal(r.requests(),1,'recovery never starts another microphone');await other.recorder.recover();
  await assert.rejects(r.recorder.start(),/INTERVIEW_RECORDER_CLOSED/);
});
test('TS interview unknown opening plus failed interruption holds the same segment until explicit metadata repair',async t=>{
  const r=rig(t);r.store.flags.unknownOpen=true;r.store.flags.finalFailure=true;
  await assert.rejects(r.recorder.start({segmentId:'opening-identity'}),/INTERVIEW_MICROPHONE_DENIED/);
  assert.equal(r.requests(),0);assert.equal(r.releases(),1);assert.equal(r.recorder.snapshot().canRetrySave,true);
  const other=rig(t,{store:r.store,writerLocks:r.writerLocks});await assert.rejects(other.recorder.recover(),/INTERVIEW_CAPTURE_OWNED/);
  r.store.flags.finalFailure=false;await r.recorder.retrySave();await tick();
  const saved=await r.store.get();assert.equal(saved.segments.length,1);assert.equal(saved.segments[0].id,'opening-identity');
  assert.equal(saved.segments[0].state,'truncated');assert.equal(saved.segments[0].tailMayBeMissing,false);
  assert.equal(saved.status,'interrupted');assert.equal(r.requests(),0);await other.recorder.recover();
});
for(const failure of ['unknownFinal','readFinalFailure'])test(`TS interview ${failure} keeps completion identity and prevents another writer`,async t=>{
  const r=rig(t);await r.recorder.start({segmentId:'final-identity'});r.time(2100);r.store.flags[failure]=true;await r.recorder.stop();
  assert.equal(r.recorder.snapshot().canRetrySave,true);assert.equal(r.releases(),1);const saved=await r.store.get(),endedAt=saved.segments[0].endedAt;
  const other=rig(t,{store:r.store,writerLocks:r.writerLocks});await assert.rejects(other.recorder.recover(),/INTERVIEW_CAPTURE_OWNED/);
  await r.recorder.dispose();await r.recorder.retrySave();await tick();const after=await r.store.get();
  assert.equal(after.segments[0].endedAt,endedAt);assert.equal(after.status,'stopped');assert.equal(after.segments.length,1);
  assert.equal(r.store.chunks.length,1);assert.equal(r.requests(),1);assert.equal(r.recorder.snapshot().canRetrySave,false);await other.recorder.recover();
});
test('TS interview stop timeout marks missing tail and ignores late bytes after releasing the device',async t=>{
  const r=rig(t,{stopMode:'missing',timeout:10});await r.recorder.start({segmentId:'timed-out-segment'});
  r.time(2100);r.encoders[0].data('durable-before-timeout');await until(()=>r.recorder.snapshot().savedChunkCount===1);await r.recorder.stop();
  const saved=await r.store.get();assert.equal(saved.status,'interrupted');assert.equal(saved.segments[0].tailMayBeMissing,true);
  assert.equal(r.tracks[0].readyState,'ended');assert.equal(r.releases(),1);
  r.encoders[0].data('untrusted-late-tail');r.encoders[0].dispatchEvent(new Event('stop'));await tick();
  assert.equal(r.store.chunks.length,1);assert.equal(r.recorder.snapshot().pendingCount,0);
  assert.equal((await r.recorder.getSegments())[0].complete,false);
});
test('TS interview permission timeout immediately rejects stale streams and never creates a second encoder',async t=>{
  let deliver;const r=rig(t,{timeout:10,permission:make=>new Promise(resolve=>{deliver=()=>resolve(make());})});
  await assert.rejects(r.recorder.start({segmentId:'permission-segment'}),/INTERVIEW_MICROPHONE_TIMEOUT/);
  deliver();await tick();assert.equal(r.tracks[0].readyState,'ended');assert.equal(r.encoders.length,0);
  assert.equal((await r.store.get()).segments[0].state,'truncated');assert.equal(r.recorder.snapshot().canRetrySave,false);
});
test('TS interview closing during starting metadata does not issue a late microphone permission request',async t=>{
  let release;const r=rig(t);r.store.flags.openingDelay=new Promise(resolve=>{release=resolve;});
  const starting=r.recorder.start({segmentId:'cancel-before-permission'}),rejected=assert.rejects(starting,/INTERVIEW_CAPTURE_CANCELLED/);
  await until(()=>r.store.writes.some(write=>write.status==='starting'));const closing=r.recorder.dispose();release();await rejected;await closing;
  assert.equal(r.requests(),0);assert.equal(r.encoders.length,0);assert.equal(r.recorder.snapshot().canRetrySave,false);
  const saved=await r.store.get();assert.equal(saved.status,'interrupted');assert.equal(saved.segments[0].id,'cancel-before-permission');
  assert.equal(saved.segments[0].tailMayBeMissing,false);
});
test('TS interview repeated interruption finalization preserves exactly one history item across lost acknowledgements',async t=>{
  const r=rig(t,{stopMode:'missing',timeout:10});await r.recorder.start({segmentId:'interrupted-segment'});r.store.flags.unknownFinal=true;
  await r.recorder.stop();assert.equal(r.recorder.snapshot().phase,'save_failed');
  await r.recorder.retrySave();const saved=await r.store.get();assert.equal(saved.interruptions.length,1);assert.equal(saved.interruptions[0].segmentId,'interrupted-segment');
});
test('TS interview a stale paused surface cannot stop another recorder that resumed the same interview',async t=>{
  const first=rig(t);await first.recorder.start({segmentId:'first-run'});await first.recorder.pause();await tick();
  const other=rig(t,{store:first.store,writerLocks:first.writerLocks});await other.recorder.recover();await other.recorder.resume({segmentId:'second-run'});
  await assert.rejects(first.recorder.stop(),/INTERVIEW_CAPTURE_OWNED/);
  assert.equal((await first.store.get()).status,'recording');assert.equal(other.tracks[0].readyState,'live');
});
test('TS interview pending stop metadata holds writer ownership and retries without another audio run',async t=>{
  const r=rig(t);await r.recorder.recover();r.store.flags.unknownStop=true;await r.recorder.stop();
  assert.equal(r.recorder.snapshot().canRetrySave,true);const other=rig(t,{store:r.store,writerLocks:r.writerLocks});
  await assert.rejects(other.recorder.recover(),/INTERVIEW_CAPTURE_OWNED/);await r.recorder.dispose();
  assert.equal((await r.recorder.recover()).canRetrySave,true);await r.recorder.retrySave();await tick();
  assert.equal(r.recorder.snapshot().canRetrySave,false);assert.equal(r.recorder.snapshot().phase,'stopped');
  assert.equal(r.requests(),0);assert.equal((await r.store.get()).segments.length,0);await other.recorder.recover();
});
test('TS interview retrySave during an active run never releases writer ownership',async t=>{
  const r=rig(t);await r.recorder.start({segmentId:'active-retry'});await r.recorder.retrySave();
  const other=rig(t,{store:r.store,writerLocks:r.writerLocks});await assert.rejects(other.recorder.recover(),/INTERVIEW_CAPTURE_OWNED/);
  assert.equal(r.recorder.snapshot().phase,'recording');assert.equal(r.tracks[0].readyState,'live');
});
test('TS interview yields only an explicit idle warm source and excludes self-check and playback while recording',async t=>{
  const manager=locks(),warm=createMediaOwner({kind:'observation',locks:manager}),lease=await warm.acquire();
  const owner=createMediaOwner({kind:'interview',locks:manager}),r=rig(t,{writerLocks:manager,mediaOwner:owner});
  await assert.rejects(r.recorder.start({segmentId:'busy-first'}),/MEDIA_OWNED/);assert.equal(r.requests(),0);
  lease.setYieldable(()=>lease.release());await r.recorder.start({segmentId:'after-idle-yield'});
  const check=createMediaOwner({kind:'selfcheck',locks:manager}),play=createMediaOwner({kind:'playback',locks:manager});
  await assert.rejects(check.acquire({yieldWarm:true}),{code:'MEDIA_OWNED'});await assert.rejects(play.acquire({yieldWarm:true}),{code:'MEDIA_OWNED'});
  assert.equal(r.requests(),1);await r.recorder.pause();const next=await play.acquire();await next.release();
});
test('TS interview stopped-device pending tail permits playback while denying another session writer',async t=>{
  const manager=locks(),owner=createMediaOwner({kind:'interview',locks:manager}),r=rig(t,{writerLocks:manager,mediaOwner:owner});
  await r.recorder.start({segmentId:'writer-device-split'});r.store.flags.diskFailure=true;r.time(2100);r.encoders[0].data();
  await until(()=>r.recorder.snapshot().phase==='save_failed'&&!r.recorder.snapshot().activeSegmentId);
  const play=createMediaOwner({kind:'playback',locks:manager}),lease=await play.acquire();assert.equal(lease.held,true);
  const other=rig(t,{store:r.store,writerLocks:manager});await assert.rejects(other.recorder.recover(),/INTERVIEW_CAPTURE_OWNED/);await lease.release();
});

test('TS interview exposes only allowlisted failure stage and native name, then clears after durable retry',async t=>{
  const r=rig(t),append=r.store.appendChunk;
  await r.recorder.start({segmentId:'diagnostic-tail'});
  r.store.appendChunk=async()=>{throw Object.assign(Error('private URL, token and original transcript must never be shown'),{
    code:'INTERVIEW_STORAGE_UNAVAILABLE',interviewDiagnostic:{stage:'session_write',nativeName:'UnknownError'}});};
  r.time(2100);r.encoders[0].data('retained-diagnostic');
  await until(()=>r.recorder.snapshot().phase==='save_failed'&&!r.recorder.snapshot().activeSegmentId);
  assert.deepEqual(r.recorder.snapshot().failureDiagnostic,{stage:'session_write',code:'INTERVIEW_STORAGE_UNAVAILABLE',nativeName:'UnknownError'});
  assert.ok(r.recorder.snapshot().pendingCount>0);
  assert.ok(!JSON.stringify(r.recorder.snapshot()).includes('private URL'));
  r.store.appendChunk=append;await r.recorder.retrySave();
  assert.equal(r.recorder.snapshot().failureDiagnostic,null);
  assert.equal(r.recorder.snapshot().pendingCount,0);
  assert.ok(r.store.chunks.length>0);
});

test('TS interview failure diagnostics discard unrecognized exception details',()=>{
  assert.deepEqual(interviewFailureDiagnostic({name:'private-name',code:'private-code',message:'private-message',
    interviewDiagnostic:{stage:'private-stage',nativeName:'private-cause'}},'audio_write'),
  {stage:'audio_write',code:'INTERVIEW_SAVE_FAILED',nativeName:null});
  assert.deepEqual(interviewFailureDiagnostic(new DOMException('private-message','QuotaExceededError'),'audio_write'),
  {stage:'audio_write',code:'INTERVIEW_SAVE_FAILED',nativeName:'QuotaExceededError'});
});
