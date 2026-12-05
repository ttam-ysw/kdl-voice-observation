import test from 'node:test';
import assert from 'node:assert/strict';
import { createFairGate } from '../../backend/asr/fair-gate.mjs';
import { createJobManager } from '../../backend/asr/jobs.mjs';
import { TEAM_LIMITS } from '../../backend/m025-server.mjs';
import { config, metadata, delay, until } from '../m013/helpers.mjs';

test('20 pipelines wait for cloud without occupying 4 decoder slots', async () => {
  let decoding=0,peak=0; const cloud=[];
  const manager=createJobManager({configuration:config(),team:true,limits:TEAM_LIMITS,decodeConcurrency:4,
    validateAudio:async bytes=>{decoding++;peak=Math.max(peak,decoding);await delay(20);decoding--;return{bytes:Buffer.from(bytes),evidence:{}};},
    transcribe:async()=>new Promise(resolve=>cloud.push(resolve))});
  try {
    for(let i=0;i<20;i++){const bytes=Buffer.alloc(32,i),job=manager.reserve(metadata(manager.instanceId,bytes),String(i));manager.submit(job.ticket,bytes);}
    await until(()=>cloud.length===20);assert.equal(peak,4);assert.equal(decoding,0);assert.equal(manager.stats().active,20);
    cloud.forEach(resolve=>resolve({text:'虚构'}));await until(()=>manager.stats().active===0);
  }finally{manager.close();}
});
test('global pacing covers all owners; round robin, cancellation and shutdown release waiters',async()=>{
  const gate=createFairGate({spacingMs:60,queueLength:100}), times=[],order=[];
  const requests=[];
  for(let i=0;i<8;i++)for(const owner of ['A','B','C'])requests.push(gate.take(owner).then(release=>{times.push(performance.now());order.push(owner);release();}));
  await Promise.all(requests);
  assert.ok(times.every(t=>times.filter(x=>x>=t&&x<t+1000).length<=17));
  assert.ok(order.slice(3,12).every((owner,i,a)=>i===0||owner!==a[i-1]));
  const blocker=await gate.take('hold'),abort=new AbortController();
  const cancelled=gate.take('cancel',abort.signal);abort.abort();await assert.rejects(cancelled,{code:'CANCELLED'});
  const closed=gate.take('closed');gate.close();await assert.rejects(closed,{code:'CANCELLED'});blocker();
});
