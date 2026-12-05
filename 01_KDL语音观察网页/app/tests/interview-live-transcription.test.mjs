import test from 'node:test';
import assert from 'node:assert/strict';
import { createInterviewTranscription } from '../frontend-pilot/src/services/interview-transcription.ts';
import { createInterviewPcmSegmenter, interviewWave } from '../frontend-pilot/src/services/interview-pcm.ts';
import { createInterviewSession, interviewHash } from '../fusion/interview-session.mjs';
import { encodePrivateValue, decodePrivateValue } from '../frontend-pilot/src/services/legacy-browser-storage.ts';
const tick = () => new Promise(resolve => setTimeout(resolve, 1));
async function until(check) { for (let i=0;i<500;i++) { if(await check()) return; await tick(); } assert.fail('live transcription did not settle'); }
async function fixture(t, mode = '') {
  let session = createInterviewSession({ id: 'interview-fictional-live', classId: 'fictional-class', observerId: 'alice' });
  session.segments = [{ id:'segment-a', startMs:0, endMs:8000, startedAt:session.createdAt, state:'complete', chunkCount:1 }];
  const blob = new Blob(['FICTIONAL_ORIGINAL_WEBM'],{type:'audio/webm'}), chunk = { id:'raw-a',segmentId:'segment-a',startMs:0,endMs:8000,blob,byteLength:blob.size,sha256:await interviewHash(blob) };
  const flags = { write:false, first:false }, counts = { connect:0,reserve:0,upload:0,provider:0,recover:0 };
  const store = { async get() { return structuredClone(session); }, async getChunks() { return [chunk]; }, async updateSession(id,fn) { if(flags.write) throw Error('disk-full'); const next = fn(structuredClone(session)); if(flags.first && next.document.turns.length) throw Error('first-text-disk-full'); session = next; return structuredClone(session); } };
  const jobs = new Map(), instanceId = crypto.randomUUID();
  const client = {
    async connect() { counts.connect++; return { ready:true,instanceId,...(mode==='legacy-memory' ? {} : { durable:mode!=='memory' }) }; },
    async reserve(metadata) { counts.reserve++; const job = { ...metadata,ticket:crypto.randomUUID(),state:'reserved' }; jobs.set(job.ticket,job); if(mode==='lost-reserve') throw Error('lost-reserve'); return job; },
    async upload(ticket,bytes) { counts.upload++; counts.provider++; const job = jobs.get(ticket); assert.equal(await interviewHash(new Blob([bytes])),job.sourceSha256); job.state='succeeded';job.result={text:'  虚构首次文字😀。\n'}; if(mode==='lost-upload') throw Error('lost-upload');return structuredClone(job); },
    async query(ticket) { return structuredClone(jobs.get(ticket)); },
    async recover(ticket,metadata) { counts.recover++; const job=jobs.get(ticket); assert.equal(metadata.sourceSha256,job.sourceSha256); return structuredClone(job); },
  };
  let service = createInterviewTranscription({ store,sessionId:session.id,client,pollMs:1,pollLimit:2 });
  t.after(async()=>{flags.write=false;flags.first=false;await service.retrySave();await service.destroy();});
  const piece = {blob:interviewWave(new Int16Array(128000)),startFrame:0,endFrame:128000,durationMs:8000,sampleRate:16000};
  return { store,flags,counts,jobs,piece,get service(){return service;},get session(){return session;},restart:async()=>{await service.destroy(); service=createInterviewTranscription({store,sessionId:session.id,client,pollMs:1,pollLimit:2});await service.recover();} };
}
test('PCM segments retain independent WAV headers and exact sample duration across 44.1k and 48k block boundaries',async()=>{
  for(const rate of [16000,44100,48000]) { const pieces=[], segmenter=createInterviewPcmSegmenter(rate,p=>pieces.push(p));
    const samples=Float32Array.from({length:rate*17},(_,i)=>.1*Math.sin(2*Math.PI*440*i/rate));
    for(let i=0;i<samples.length;i+=4096) segmenter.push(samples.subarray(i,i+4096)); segmenter.finish();
    assert.equal(pieces.length,3); assert.deepEqual(pieces.slice(0,2).map(p=>p.durationMs),[8000,8000]);assert.ok(Math.abs(segmenter.durationMs-17000)<=1/16);
    for(const piece of pieces) { const bytes=new Uint8Array(await piece.blob.arrayBuffer()),view=new DataView(bytes.buffer);assert.equal(new TextDecoder().decode(bytes.slice(0,4)),'RIFF');assert.equal(view.getUint32(24,true),16000);assert.equal(view.getUint16(22,true),1);assert.equal(view.getUint32(40,true),(piece.endFrame-piece.startFrame)*2); }
  }
});
test('WAV and original chunks are read back before one upload; first text remains immutable and nested Blob survives private backup',async t=>{
  const f=await fixture(t);await f.service.start();await f.service.piece('segment-a',0,f.piece);await until(()=>f.session.document.turns.length===1);await f.service.idle();
  assert.deepEqual(f.counts,{connect:1,reserve:1,upload:1,provider:1,recover:0});const task=f.session.liveTranscription.tasks[0], first=f.session.document.turns[0].firstFinal.text;
  assert.equal(task.state,'saved');assert.equal(f.session.document.turns[0].audio,null);assert.deepEqual(task.chunkIds,['raw-a']);
  await f.store.updateSession(f.session.id,s=>{s.document.turns[0].effectiveText='教师后改';return s;});
  const decoded=await decodePrivateValue(await encodePrivateValue(f.session));assert.ok(decoded.liveTranscription.tasks[0].audio instanceof Blob);assert.equal(await interviewHash(decoded.liveTranscription.tasks[0].audio),task.sha256);
  await f.restart();assert.equal(f.session.document.turns[0].firstFinal.text,first);assert.equal(f.session.document.turns[0].effectiveText,'教师后改');assert.equal(f.counts.provider,1);
});
test('lost upload reply recovers only the original ticket without reserving, uploading or charging again',async t=>{
  const f=await fixture(t,'lost-upload');await f.service.start();await f.service.piece('segment-a',0,f.piece);await until(()=>f.session.liveTranscription?.tasks[0]?.state==='unknown');
  await f.restart();assert.equal(f.session.document.turns.length,1);assert.deepEqual(f.counts,{connect:1,reserve:1,upload:1,provider:1,recover:1});
});
test('lost reservation cannot mint a replacement ticket on refresh',async t=>{
  const f=await fixture(t,'lost-reserve');await f.service.start();await f.service.piece('segment-a',0,f.piece);await until(()=>f.session.liveTranscription?.tasks[0]?.state==='unknown');await f.restart();
  assert.deepEqual(f.counts,{connect:1,reserve:1,upload:0,provider:0,recover:0});assert.equal(f.session.document.turns.length,0);
});
test('audio commit failure prevents submission and explicit save retry uses the same piece; first text failure preserves provider result',async t=>{
  const f=await fixture(t);await f.service.start();f.flags.write=true;await assert.rejects(f.service.piece('segment-a',0,f.piece));assert.equal(f.counts.reserve,0);assert.equal(f.service.snapshot().canRetrySave,true);
  f.flags.write=false;f.flags.first=true;await f.service.retrySave();f.service.notifyDurable();await until(()=>f.session.liveTranscription?.tasks[0]?.state==='responded');assert.equal(f.service.snapshot().canRetrySave,true);
  f.flags.first=false;await f.service.retrySave();assert.equal(f.session.document.turns.length,1);assert.equal(f.counts.provider,1);assert.equal(f.session.liveTranscription.tasks.length,1);
});
test('short tails remain preserved locally but never consume a provider call',async t=>{
  const f=await fixture(t);await f.service.start();await f.service.piece('segment-a',0,{...f.piece,blob:interviewWave(new Int16Array(4000)),endFrame:4000,durationMs:250});await f.service.idle();assert.equal(f.counts.reserve,0);assert.equal(f.session.liveTranscription.tasks[0].state,'short');
});
test('memory-only and legacy handshakes preserve WAV without reserving or consuming a provider call',async t=>{
  for (const mode of ['memory','legacy-memory']) {
    const f=await fixture(t,mode);await f.service.start();await f.service.piece('segment-a',0,f.piece);await f.service.idle();
    assert.deepEqual(f.counts,{connect:1,reserve:0,upload:0,provider:0,recover:0});
    const task=f.session.liveTranscription.tasks[0];assert.equal(task.state,'ready');assert.equal(await interviewHash(task.audio),task.sha256);
    assert.equal(f.session.document.turns.length,0);await f.restart();assert.equal(f.counts.reserve,0);assert.equal(f.counts.upload,0);
  }
});
