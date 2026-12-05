import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectSpeech, inspectSavedSpeech, qualityMethod } from '../backend/core/interview-quality.mjs';

// Fixed, offline-synthesized voices from the project's fictional observation demo.
function fixture(name) {
  const wav=readFileSync(new URL('./fixtures/'+name+'.wav',import.meta.url));
  const data=wav.indexOf('data')+8, rate=wav.readUInt32LE(wav.indexOf('fmt ')+12);
  const out=new Int16Array(Math.floor((wav.length-data)/2*16000/rate));
  for(let i=0;i<out.length;i++)out[i]=wav.readInt16LE(data+2*Math.floor(i*rate/16000));
  return out;
}
function inspect(samples,lexical=true){return inspectSpeech(new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength),lexical);}
test('saved PCM distinguishes observations from speech and abstains on poor references',t=>{
  const a=fixture('interview-synthetic-1'), b=fixture('interview-synthetic-2');
  let seed=7; const noise=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32-.5;};
  const wind=new Int16Array(32000);let prior=0;
  for(let i=0;i<wind.length;i++)wind[i]=prior=prior*.97+noise()*1200;
  const impact=new Int16Array(32000); impact[900]=30000;
  const shortWav=readFileSync(new URL('./fixtures/interview-synthetic-short-hao.wav',import.meta.url));
  const offset=shortWav.indexOf('data')+8,short=new Int16Array(shortWav.buffer,shortWav.byteOffset+offset,shortWav.readUInt32LE(offset-4)/2);
  const cases={silence:new Int16Array(16000),wind,impact,short,speech:a,
    overlap:a.map((v,i)=>.5*v+.5*b[i%b.length]),clipped:a.map(v=>Math.max(-32767,Math.min(32767,v*20)))};
  for(const [name,samples] of Object.entries(cases)){
    const result=inspect(samples);t.diagnostic(name+' '+JSON.stringify(result));
    if(['silence','wind','impact'].includes(name))assert.equal(result.speech,null);
    if(['short','speech'].includes(name))assert.equal(result.speech,true);
    if(name==='overlap')assert.notEqual(result.overlap,false);
    if(name==='clipped')assert.equal(result.clear,false);
  }
  assert.equal(inspect(a,false).speech,null);
});

test('canonical stream attaches a single versioned acoustic reading to verified originals after a final',async t=>{
  const {streamFixture}=await import('./fixtures/interview-stream-server.mjs');
  const {createHash}=await import('node:crypto');
  const f=streamFixture(t),audio=fixture('interview-synthetic-1');
  for(let i=0;i<16;i++){
    const block=f.block(i+1),pcm=audio.slice(i*3200,(i+1)*3200).buffer;
    f.store.stream.append(f.binding,{...block,pcm,sha256:createHash('sha256').update(new Uint8Array(pcm)).digest('hex')});
  }
  f.store.stream.live(f.binding,'segment-a',1);
  for(let i=0;i<500 && f.calls.filter(row=>row[0]==='send').length<16;i++)await new Promise(r=>setTimeout(r,10));
  const receive=f.callbacks.get(f.calls.find(row=>row[0]==='open')[1]);
  const event={type:'transcript',final:true,segmentId:'spoken',turns:[{speakerKey:'role:1',text:'虚构发言。',startMs:0,endMs:3200}]};
  await receive(event);await f.store.idle();await receive(event);
  const detail=f.store.interview('alice',f.binding.classId,'interview-a');
  assert.equal(detail.countStatus,'counted');assert.equal(detail.turns[0].readings.length,1);
  const reading=detail.turns[0].readings[0];assert.equal(reading.sources.length,16);
  assert.equal(reading.method,qualityMethod);
  assert.equal(reading.sources[5].sha256,detail.chunks[5].sha256);
  assert.equal(f.store.streamDerived('alice',f.binding.classId,'interview-a').interview.turns[0].readings,undefined);
  assert.equal(f.open().interview('alice',f.binding.classId,'interview-a').turns[0].quality.effectiveVoiceMs,reading.effectiveVoiceMs);
});

// Controlled acoustic boundaries, not a claim that tones/noise are human speech.
// Only the aligned-final boolean supplies the lexical premise in these probes.
function boundaryPcm(kinds,tail=0){
  let seed=19;const noise=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed/2**32-.5)*8000;};
  const samples=new Int16Array(kinds.length*512+tail);
  for(let i=0;i<samples.length;i++){
    const kind=kinds[Math.min(kinds.length-1,Math.floor(i/512))];
    samples[i]=kind==='noise'?noise():kind==='silence'?0:kind==='dc'?2000:Math.sin(i/16000*kind*2*Math.PI)*4000;
  }
  return samples;
}

test('unvoiced support counts a bounded speech neighbour without weakening clarity or overlap',()=>{
  const kinds=[200,200,'noise','noise','noise',250,250,'noise','noise','noise'];
  const q=inspect(boundaryPcm(kinds));
  assert.equal(q.durationEvidence.voicedMs,128);
  assert.equal(q.effectiveVoiceMs,320);
  assert.equal(q.durationEvidence.adjacentUnvoicedMs,192);
  assert.notEqual(q.clear,true);assert.notEqual(q.overlap,false);
  const noFinal=inspect(boundaryPcm(kinds),false);
  assert.equal(noFinal.effectiveVoiceMs,0);assert.equal(noFinal.durationEvidence.adjacentUnvoicedMs,0);
});

test('long noise, silence and DC never fill a gap merely because speech surrounds it',()=>{
  for(const gap of ['noise','silence','dc']){
    const q=inspect(boundaryPcm([200,200,...Array(100).fill(gap),250,250]));
    assert.equal(q.durationEvidence.voicedMs,128);
    assert.equal(q.effectiveVoiceMs,gap==='noise'?320:128,gap);
    assert(q.effectiveVoiceMs<10000);
  }
  const barrier=inspect(boundaryPcm([200,200,'silence',...Array(3).fill('noise'),'silence',250,250]));
  assert.equal(barrier.effectiveVoiceMs,128,'support cannot jump across silence');
  for(const kind of ['noise','silence','dc',200])assert.equal(inspect(boundaryPcm(Array(100).fill(kind))).effectiveVoiceMs,0,String(kind));
});

test('a supported partial tail counts only its actual length; silent and clipped tails retain their meaning',()=>{
  const prefix=[200,200,250,250],voice=boundaryPcm(prefix,256),partial=inspect(voice);
  assert.equal(partial.effectiveVoiceMs,144);assert.equal(partial.durationEvidence.adjacentUnvoicedMs,16);
  assert.equal(partial.samples,2304);
  voice.fill(0,2048);const silence=inspect(voice);assert.equal(silence.effectiveVoiceMs,128);
  voice.fill(32767,2048);assert.equal(inspect(voice).clear,false);
  assert.equal(inspect(new Int16Array(0)).effectiveVoiceMs,0);
  for(const length of [1,3,16,511,513]){
    const q=inspect(boundaryPcm([200],Math.max(0,length-512)).slice(0,length));
    assert(q.effectiveVoiceMs<=length/16);assert(q.durationEvidence.excludedMs>=0);
  }
});

test('saved short speech stays short when embedded in fourteen seconds of silence',()=>{
  const short=fixture('interview-synthetic-short-hao'),padded=new Int16Array(16000*14);
  padded.set(short,16000*3);
  const q=inspect(padded);assert.equal(q.speech,true);assert(q.effectiveVoiceMs>0);
  assert(q.effectiveVoiceMs<1000,'padding cannot meet ten seconds');
});

test('upgrading v1 appends one source-bound reading and preserves original text, edits, identity and history',async t=>{
  const {streamFixture}=await import('./fixtures/interview-stream-server.mjs');
  const {createHash}=await import('node:crypto');
  const f=streamFixture(t),audio=fixture('interview-synthetic-1');
  for(let i=0;i<16;i++){
    const pcm=audio.slice(i*3200,(i+1)*3200).buffer;
    f.store.stream.append(f.binding,{...f.block(i+1),pcm,sha256:createHash('sha256').update(new Uint8Array(pcm)).digest('hex')});
  }
  f.store.stream.live(f.binding,'segment-a',1);
  for(let i=0;i<500 && f.calls.filter(row=>row[0]==='send').length<16;i++)await new Promise(r=>setTimeout(r,10));
  const receive=f.callbacks.get(f.calls.find(row=>row[0]==='open')[1]);
  await receive({type:'transcript',final:true,segmentId:'quality-upgrade',turns:[{speakerKey:'role:1',text:'虚构原始回答。',startMs:0,endMs:3200}]});
  await f.store.idle();
  const turnId=f.store.interview('alice',f.binding.classId,'interview-a').turns[0].id;
  f.exec('bindSpeaker',{turnIds:[turnId],identity:{kind:'student',id:f.classroom.students[0].id},expectedIdentityVersions:{[turnId]:0}});
  const detail=f.store.interview('alice',f.binding.classId,'interview-a');
  f.exec('reviseTurn',{turnId,expectedVersion:detail.turns[0].version,text:'虚构人工修订。'});
  await f.store.idle();f.store.close();
  const db=f.db();t.after(()=>db.close());
  const before=JSON.parse(db.prepare('SELECT data FROM interviews WHERE id=?').get('interview-a').data);
  const old=before.turns[0].readings[0];old.method='pcm-periodicity-aligned-final-v1';
  old.effectiveVoiceMs=old.durationEvidence.voicedMs;delete old.durationEvidence;
  before.turns[0].quality.effectiveVoiceMs=old.effectiveVoiceMs;
  db.prepare('UPDATE interviews SET data=? WHERE id=?').run(JSON.stringify(before),'interview-a');
  const store=f.open();store.interview('alice',f.binding.classId,'interview-a');await store.idle();
  const after=JSON.parse(db.prepare('SELECT data FROM interviews WHERE id=?').get('interview-a').data);
  assert.equal(after.turns[0].readings.length,2);assert.deepEqual(after.turns[0].readings[0],old);
  const latest=after.turns[0].readings[1];assert.equal(latest.method,qualityMethod);
  assert.deepEqual(latest.sources,old.sources);assert(latest.effectiveVoiceMs>=old.effectiveVoiceMs);
  const restored=structuredClone(after);restored.revision--;restored.turns[0].readings=[old];restored.turns[0].quality=before.turns[0].quality;
  assert.deepEqual(restored,before);
  for(let i=0;i<3;i++)store.interview('alice',f.binding.classId,'interview-a');await store.idle();
  assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM interviews WHERE id=?').get('interview-a').data),after);
  // A v1 reader can append v1 after seeing a freshly created v2-only turn.
  // Returning to v2 must restore its measurement without deleting that history.
  const rollback=structuredClone(after);rollback.turns[0].readings=[latest,old];rollback.turns[0].quality=before.turns[0].quality;
  db.prepare('UPDATE interviews SET data=? WHERE id=?').run(JSON.stringify(rollback),'interview-a');
  store.interview('alice',f.binding.classId,'interview-a');await store.idle();
  const returned=JSON.parse(db.prepare('SELECT data FROM interviews WHERE id=?').get('interview-a').data);
  assert.deepEqual(returned.turns[0].readings,[latest,old,latest]);assert.equal(returned.revision,rollback.revision+1);
  assert.deepEqual(returned.turns[0].quality,after.turns[0].quality);
  store.interview('alice',f.binding.classId,'interview-a');await store.idle();
  assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM interviews WHERE id=?').get('interview-a').data),returned);
});

test('saved-source analysis yields to recording I/O even on a minute-long utterance',async t=>{
  const a=fixture('interview-synthetic-1'), stream=new Int16Array(16000*60);
  for(let i=0;i<stream.length;i++)stream[i]=a[i%a.length];
  let ticks=0,largestGap=0,last=performance.now();const start=last, cpu=process.cpuUsage(), rss=process.memoryUsage().rss;
  const timer=setInterval(()=>{const now=performance.now();ticks++;largestGap=Math.max(largestGap,now-last);last=now;},1);
  try{
    const reading=await inspectSavedSpeech(new Uint8Array(stream.buffer),true);
    assert.equal(reading.speech,true);assert(ticks>0);
    const used=process.cpuUsage(cpu);
    t.diagnostic(JSON.stringify({audioSeconds:60,wallMs:Math.round(performance.now()-start),cpuMs:Math.round((used.user+used.system)/1000),
      rssChangeBytes:process.memoryUsage().rss-rss,eventLoopTicks:ticks,maxObservedTickGapMs:Math.round(largestGap)}));
  }finally{clearInterval(timer);}
});
