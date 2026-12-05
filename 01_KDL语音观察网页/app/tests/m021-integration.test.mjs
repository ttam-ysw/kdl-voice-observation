import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from './helpers/m017-memory.mjs';
import { createObservationService } from '../data/observation-service.mjs';
import { createLocalCaptureController } from '../frontend/local-capture-controller.js';
import { createAudioRecorder } from '../recording/media-recorder.mjs';
import { createTranscriptionCoordinator } from '../transcription/coordinator.mjs';
import { createM021RealController } from '../frontend/m021-real-controller.js';

const bytes = new Uint8Array([1,2,3,4]); // Synthetic contract bytes, never uploaded.
const metadata = { durationMs: 1200, endReason: 'released', audioIntegrity: 'complete', mimeType: 'audio/webm', fileExtension: 'webm' };
test('real M021 adapter releases recording while earlier ASR is unresolved; preserves sequence', async () => {
  const { data, id } = await setup();
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_n, _o, fn) => fn({}) } });
  let row, releaseFirst, entered;
  const blocked = new Promise(r => { releaseFirst = r; }), querying = new Promise(r => { entered = r; });
  const jobs = new Map(), instanceId = crypto.randomUUID(); let firstTicket;
  const client = {
    connect: async sessionId => ({ ready: true, instanceId, grantId: crypto.randomUUID(), sessionId }),
    reserve: async m => { const j = { ...m, ticket: crypto.randomUUID(), state: 'reserved', outcome: 'not_sent' }; jobs.set(j.ticket, j); return j; },
    upload: async ticket => ({ ...jobs.get(ticket), state: 'processing' }),
    query: async ticket => { firstTicket ||= ticket; if (ticket === firstTicket) { entered(); await blocked; }
      return { ...jobs.get(ticket), state: 'succeeded', result: { text: ticket === firstTicket ? '虚构第一句' : '虚构第二句' } }; },
  };
  const tasks = { read: async () => structuredClone(row ?? { sessionId: id, revision: 0, tasks: [] }),
    write: async (next, expected) => { if ((row?.revision ?? 0) !== expected) return false; row = structuredClone(next); return true; } };
  const recorder = { prepare: async () => ({}), open: async () => ({}), closeStream() {}, cancelPreparation() {},
    start: () => ({ active: true, startedAt: Date.now(), monotonicStartedAt: 0, ready: Promise.resolve(), elapsed: () => 1200, duration: () => 1200,
      stop: async () => ({ bytes, metadata }) }) };
  const c = createM021RealController({ data, tasks, sessionId: id, context: {}, exports: {}, recorder, client });
  try {
    await c.recover(); await c.capture.prepare(); await c.capture.begin();
    let finished = false;
    const saving = c.capture.finish(null, 1200, 'normal').then(() => { finished = true; });
    await Promise.race([querying, new Promise((_, reject) => setTimeout(() => reject(Error('ASR did not start')), 1500))]);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(finished, true, 'local audio completion must not await background query');
    await saving; assert.equal(c.snapshot().busy, false);
    await c.capture.begin(); await c.capture.finish(null, 1200, 'normal');
    assert.equal((await data.read(id)).session.pendingCaptures.length, 2);
    releaseFirst();
    for (let i = 0; i < 100 && (await data.read(id)).records.length < 2; i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual((await data.read(id)).records.map(r => r.rawText), ['虚构第一句', '虚构第二句']);
  } finally {
    releaseFirst(); c.destroy();
    if (previous) Object.defineProperty(navigator, 'locks', previous); else delete navigator.locks;
  }
});
async function setup() {
  const store = memoryStore(), data = createObservationService(store,{schemaVersion:'1.4'}), id = 'synthetic-m021';
  const run = (type, args={}) => data.execute(id,{type,operationId:crypto.randomUUID(),...args});
  await data.create(id,{observer:'虚构甲',observationTarget:'虚构蓝3'},'create'); await run('start');
  return {store,data,id,run};
}
test('cancel removes only unsaved gesture, replay is idempotent, order is never reused',async()=>{
  const {store,data,id,run}=await setup(), ref=(await run('beginCapture')).result;
  const cmd={type:'cancelCapture',operationId:'cancel',...ref}; await data.execute(id,cmd);
  assert.equal((await data.execute(id,cmd)).replayed,true);
  await run('recoverCapture');
  const s=await data.read(id); assert.equal(s.session.activeCapture,null);assert.equal(s.records.length,0);assert.equal(s.session.pendingCaptures.length,0);
  assert.equal((await data.readCaptures(id)).captures.length,0);assert.equal(store.rowsFor(id).size,0);
  await assert.rejects(run('stageCapturedAudio',{...ref,bytes,metadata}),/STALE_CAPTURE/);
  await run('beginCapture');assert.equal((await data.read(id)).session.activeCapture.captureOrder,2);
});
for(const pending of [false,true])test(`rerecord cancellation restores ${pending?'ASR pending':'interrupted'} original evidence`,async()=>{
  const {store,data,id,run}=await setup(), ref=(await run('beginCapture')).result;
  await run('stageCapturedAudio',{...ref,bytes,metadata:pending?metadata:{...metadata,endReason:'page_hidden',audioIntegrity:'partial'}});await run('verifyAudio',ref);
  if(pending)await run('asrFailure',{...ref,expectedAsrGeneration:0,errorCode:'ASR_NETWORK_ERROR'});
  const before=await data.read(id), original=store.rowsFor(id);
  const next=(await run('rerecord',ref)).result;await run('cancelCapture',next);
  const after=await data.read(id);
  assert.deepEqual(after.session.activeCapture,before.session.activeCapture);
  assert.deepEqual(after.session.pendingCaptures,before.session.pendingCaptures);
  assert.deepEqual(store.rowsFor(id),original);
  assert.equal((await data.readCaptures(id)).captures[0].attempts.length,1);
});
test('saved attempts cannot be cancelled',async()=>{
  const {data,id,run}=await setup(),ref=(await run('beginCapture')).result;
  await run('stageCapturedAudio',{...ref,bytes,metadata});
  const before=await data.read(id);await assert.rejects(run('cancelCapture',ref),/SAVED_CAPTURE_CANNOT_BE_CANCELLED/);
  assert.deepEqual(await data.read(id),before);
});
async function captureRig({delayStart=false,lateStopError=false}={}) {
  const base=await setup();let time=0,stopped=0,releaseStart;
  const ready=new Promise(r=>releaseStart=r);
  const recorder={prepare:async()=>({}),open:async()=>({}),closeStream(){},cancelPreparation(){},
    start(_stream,options){const started=time;let result;return {active:true,startedAt:Date.now(),monotonicStartedAt:started,
      ready:delayStart?ready:Promise.resolve(),elapsed:()=>time-started,duration:()=>time-started,
      stop(reason){stopped++;if(lateStopError)queueMicrotask(()=>options.onInterrupt('recorder_error'));result??={bytes,metadata:{...metadata,durationMs:Math.max(1,time-started),endReason:reason,audioIntegrity:['released','max_duration_reached'].includes(reason)?'complete':'partial'}};releaseStart();return Promise.resolve(result);}};}};
  const lock={held:false,async acquire(){this.held=true;return true;},async release(){this.held=false;}};
  const c=createLocalCaptureController({data:base.data,sessionId:base.id,recorder,lock,playbackLock:lock,policy:{instantCancel:true}});
  await c.recover();await c.prepare();
  return {...base,c,setTime:v=>time=v,stopped:()=>stopped,releaseStart};
}
for(const duration of [799,800,801])test(`actual ${duration}ms capture applies 800ms boundary`,async()=>{
  const {c,data,id,setTime}=await captureRig();await c.beginReady();setTime(duration);await c.finishCurrent();
  const s=await data.read(id);assert.equal(s.session.activeCapture,null);assert.equal(s.session.pendingCaptures.length,duration<800?0:1);c.destroy();
});
test('slide cancellation closes input, leaves no pending, can immediately rerecord',async()=>{
  const {c,data,id,setTime,stopped}=await captureRig();await c.beginReady();setTime(1500);await c.cancelCurrent();
  assert(stopped()>0);assert.equal((await data.read(id)).session.activeCapture,null);assert.equal(c.canBegin(),true);c.destroy();
});
test('cancel while native start is pending never persists audio or creates a failure draft',async()=>{
  const {c,data,id}=await captureRig({delayStart:true});const start=c.beginReady();
  while(!(await data.read(id)).session.activeCapture)await new Promise(r=>setTimeout(r,1));
  await c.cancelCurrent();await assert.rejects(start);assert.equal((await data.read(id)).session.activeCapture,null);c.destroy();
});
test('interruption retains obtained bytes as a review item, even below 800ms',async()=>{
  const {c,data,id,setTime}=await captureRig();await c.beginReady();setTime(200);await c.finishCurrent('interrupted','page_hidden');
  const s=await data.read(id);assert.equal(s.session.activeCapture.phase,'awaiting_user_choice');assert.equal(s.session.activeCapture.attempts[0].audioIntegrity,'partial');c.destroy();
});
test('native readiness waits for MediaRecorder start event, duration excludes startup latency',async()=>{
  let encoder,time=100;const track=new EventTarget();track.stop=()=>{};const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
  class Encoder extends EventTarget{static isTypeSupported(){return true;}constructor(){super();encoder=this;this.state='inactive';this.mimeType='audio/webm';}start(){this.state='recording';}stop(){this.state='inactive';queueMicrotask(()=>{const e=new Event('dataavailable');e.data=new Blob([bytes]);this.dispatchEvent(e);this.dispatchEvent(new Event('stop'));});}}
  const native=createAudioRecorder({Recorder:Encoder,monotonic:()=>time,inspect:async()=>({playable:true})});
  const active=native.start(stream,{waitForStart:true});let started=false;active.ready.then(()=>started=true);
  time=1000;await Promise.resolve();assert.equal(started,false);encoder.dispatchEvent(new Event('start'));await active.ready;
  time=1800;const result=await active.stop();assert.equal(result.metadata.durationMs,800);
});
test('25-second boundary retains bytes for review rather than submitting normally',async()=>{
  const {c,data,id,setTime}=await captureRig();await c.beginReady();setTime(25000);await c.finishCurrent('review');
  const s=await data.read(id);assert.equal(s.session.activeCapture.phase,'awaiting_user_choice');assert.equal(s.session.activeCapture.attempts[0].endReason,'max_duration_reached');c.destroy();
});
test('unknown begin receipt is resolved before cancellation succeeds',async()=>{
  const {c,data,id}=await captureRig();const execute=data.execute,readOperation=data.readOperation;
  let unknown=true;data.execute=async(sid,cmd)=>{const result=await execute(sid,cmd);if(cmd.type==='beginCapture'&&unknown)throw Error('lost result');return result;};
  data.readOperation=async(...args)=>{if(unknown)throw Error('read unavailable');return readOperation(...args);};
  await assert.rejects(c.beginReady());await assert.rejects(c.cancelCurrent());
  assert.equal(c.snapshot().cancelPending,true);assert.equal(c.canBegin(),false);
  unknown=false;await c.cancelCurrent();assert.equal((await data.read(id)).session.activeCapture,null);assert.equal(c.snapshot().captureUnconfirmed,false);c.destroy();
});
test('late native error during intentional cancellation cannot switch to saving',async()=>{
  const {c,data,id,setTime,store}=await captureRig({lateStopError:true});await c.beginReady();setTime(1500);await c.cancelCurrent();await c.idle();
  assert.equal((await data.read(id)).session.activeCapture,null);assert.equal((await data.read(id)).session.pendingCaptures.length,0);assert.equal(store.rowsFor(id).size,0);c.destroy();
});
test('unknown cancellation retains its original identity and cannot resurrect a draft',async()=>{
  const {c,data,id}=await captureRig();await c.beginReady();const execute=data.execute,readOperation=data.readOperation;let unknown=true;
  data.execute=async(sid,cmd)=>{const result=await execute(sid,cmd);if(cmd.type==='cancelCapture'&&unknown)throw Error('lost result');return result;};
  data.readOperation=async(...args)=>{if(unknown)throw Error('read unavailable');return readOperation(...args);};
  await assert.rejects(c.cancelCurrent());assert.equal(c.snapshot().cancelPending,true);assert.equal(c.canBegin(),false);
  unknown=false;await c.cancelCurrent();await c.recover();const s=await data.read(id);assert.equal(s.session.activeCapture,null);assert.equal(s.session.pendingCaptures.length,0);c.destroy();
});
test('ASR coordination ignores cancelled attempts and sends only verified later audio',async()=>{
  const {store,data,id,run}=await setup();let row,uploads=0;const jobs=new Map();
  const tasks={read:async sessionId=>structuredClone(row??{sessionId,revision:0,tasks:[]}),async write(value,expected){if((row?.revision??0)!==expected)return false;row=structuredClone(value);return true;}};
  const client={connect:async()=>({ready:true,instanceId:'fake-instance',grantId:'fake-grant',sessionId:id}),
    async reserve(m){const j={...m,ticket:crypto.randomUUID(),state:'reserved',outcome:'not_sent'};jobs.set(j.ticket,j);return j;},
    async upload(ticket,actual){uploads++;assert.deepEqual(actual,bytes);return {...jobs.get(ticket),state:'processing'};},
    async query(ticket){return {...jobs.get(ticket),state:'succeeded',result:{text:'虚构原文逐字入账。'}};}};
  const engine=createTranscriptionCoordinator({data,tasks,client,sessionId:id,pollMs:1});await engine.start();
  const old=(await run('beginCapture')).result;await engine.observe(await data.read(id));await run('cancelCapture',old);await engine.observe(await data.read(id));await engine.idle();assert.equal(uploads,0);
  const next=(await run('beginCapture')).result;await engine.observe(await data.read(id));await run('stageCapturedAudio',{...next,bytes,metadata});await engine.observe(await data.read(id));assert.equal(uploads,0);
  await run('verifyAudio',next);await engine.observe(await data.read(id));await engine.idle();
  const s=await data.read(id);assert.equal(uploads,1);assert.equal(s.records[0].rawText,'虚构原文逐字入账。');assert.equal(s.records[0].captureOrder,2);assert.equal(s.records[0].sourceAttemptId,next.attemptId);engine.destroy();
});
