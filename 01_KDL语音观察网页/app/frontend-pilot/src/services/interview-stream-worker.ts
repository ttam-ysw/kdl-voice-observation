import { createInterviewPcmSegmenter } from './interview-pcm.ts';
import { INTERVIEW_PCM_BLOCK_SAMPLES } from '../../../contracts/interview-stream-contracts.ts';

// Heavy sample conversion and hashing stay outside Vue and the audio render thread.
const worker = globalThis as unknown as { onmessage: ((event: MessageEvent) => void) | null; postMessage(value: unknown, transfer?: Transferable[]): void };
let input: MessagePort | null = null, queuedSamples = 0, finishing = false, work = Promise.resolve();
worker.onmessage = event => {
  if (event.data?.type === 'ack') { queuedSamples = Math.max(0,queuedSamples-Number(event.data.samples)); input?.postMessage(event.data);return; }
  if (event.data?.type === 'finish') { input?.postMessage({type:'finish'}); return; }
  if (event.data?.type !== 'init' || input) return;
  const rate = Number(event.data.sampleRate); input = event.data.port as MessagePort;
  const segmenter = createInterviewPcmSegmenter(rate,piece=>{
    queuedSamples += piece.endFrame-piece.startFrame;
    if (queuedSamples >= 16000*5 && !finishing) { finishing=true; input?.postMessage({type:'finish'}); worker.postMessage({type:'pressure'}); }
    work=work.then(async()=>{
      const bytes=await piece.blob.arrayBuffer();
      const sha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
      worker.postMessage({type:'block',bytes,sha256,startSample:piece.startFrame,sampleCount:piece.endFrame-piece.startFrame},[bytes]);
    }).catch(()=>{ worker.postMessage({type:'error'}); input?.postMessage({type:'finish'}); });
  },INTERVIEW_PCM_BLOCK_SAMPLES);
  input.onmessage=event=>{
    if(event.data?.type==='samples' && event.data.samples instanceof Float32Array && event.data.sampleRate===rate) segmenter.push(event.data.samples);
    else if(event.data?.type==='pressure'){finishing=true;worker.postMessage({type:'pressure'});}
    else if(event.data?.type==='overflow'){finishing=true;worker.postMessage({type:'error'});}
    else if(event.data?.type==='finished'){segmenter.finish(); void work.then(()=>worker.postMessage({type:'finished'}));}
  };
  input.start(); worker.postMessage({type:'ready'});
};
