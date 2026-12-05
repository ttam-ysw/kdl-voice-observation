import test from 'node:test';
import assert from 'node:assert/strict';
import {InterviewPhrase} from '../frontend-pilot/src/services/interview-phrase.ts';
import {wavePcmBytes} from '../contracts/interview-stream-contracts.ts';

function wave(parts) {
  const out=new Int16Array(parts.reduce((n,[ms])=>n+ms*16,0));
  let i=0;
  for(const [ms,amp] of parts){
    const stop=i+ms*16;
    for(;i<stop;i++)out[i]=Math.round(amp*Math.sin(2*Math.PI*220*i/16000));
  }
  return out;
}
async function cuts(parts,packet=3200){
  const original=wave(parts),samples=[],lengths=[];let phrase=new InterviewPhrase();
  async function flush(){
    lengths.push(phrase.length/16);
    const wave=new Int16Array(wavePcmBytes(await phrase.piece().blob.arrayBuffer()));
    samples.push(wave);phrase=new InterviewPhrase();
  }
  for(let i=0;i<original.length;i+=packet){
    const end=Math.min(i+packet,original.length);
    let pos=i;
    while(pos<end){pos+=phrase.append(original.subarray(pos,end));if(phrase.ready)await flush();}
  }
  if(phrase.length)await flush();
  let index=0;
  for(const chunk of samples){assert.deepEqual(chunk,original.subarray(index,index+chunk.length));index+=chunk.length;}
  assert.equal(index,original.length);return lengths;
}
test('two short answers, with room noise, keep their pauses and the exact recording tail',async()=>{
  assert.deepEqual(await cuts([[400,4200],[600,210],[600,3900],[600,220],[51,0]]),[1000,1200,51]);
});
test('thinking pauses under 600 ms stay within the same phrase and a quiet one-syllable reply is retained',async()=>{
  assert.deepEqual(await cuts([[400,1000],[400,0],[400,900],[600,0],[200,260],[600,0]]),[1800,800]);
});
test('uninterrupted speech, silence and loud continuous background stay capped at 8 s with no gaps',async()=>{
  for(const level of [0,180,15000])assert.deepEqual(await cuts([[16437,level]],2927),[8000,8000,437]);
});
test('isolated impulses cannot split silence early and the final short fragment remains exact',async()=>{
  assert.deepEqual(await cuts([[20,5000],[1300,0]]),[1320]);
  assert.deepEqual(await cuts([[260,900],[623,0]]),[883]);
});
