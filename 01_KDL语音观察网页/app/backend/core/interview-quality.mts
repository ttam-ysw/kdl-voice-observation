// A conservative, local acoustic estimate on already-saved, mono 16 kHz PCM.
// A pitched frame alone is not proof of speech. Positive decisions also require
// a time-aligned lexical final. Duration includes bounded, energetic unvoiced
// neighbours; those neighbours are NOT evidence of clarity or a single speaker.
export const qualityMethod = 'pcm-speech-support-aligned-final-v2';
export interface QualitySource { id:string; sha256:string; startMs:number; endMs:number }
export interface AcousticReading {
  method: string; sources: QualitySource[]; startMs:number; endMs:number;
  frames:number; silentFrames:number; clippedSamples:number; samples:number;
  effectiveVoiceMs:number; speech:true | null; clear:true | false | null;
  stable:true | null; overlap:boolean | null;
  // Optional for compatibility with preserved v1 readings. No raw audio here.
  durationEvidence?: { voicedMs:number; adjacentUnvoicedMs:number; excludedMs:number; supportWindowMs:number };
}
function* speechFrames(pcm:Uint8Array, lexical:boolean) {
  const bytes = new DataView(pcm.buffer,pcm.byteOffset,pcm.byteLength);
  const frameSize = 512, signal = new Float64Array(128), peaks = new Float64Array(56);
  const samples=Math.floor(pcm.length/2);
  // 0: silence/low movement, 1: energetic but not pitched, 2: pitch anchor.
  const activity=new Uint8Array(Math.ceil(samples/frameSize));
  let frames=0, silentFrames=0, clippedSamples=0, voiced=0, strong=0, discontinuities=0;
  let previousPitch=0, pitchedPairs=0, minPitch=Infinity, maxPitch=0;
  for (let start=0; start+frameSize<=pcm.length/2; start+=frameSize) {
    if(frames && frames%32===0)yield;
    frames++;
    let energy=0, movement=0, last=0;
    for (let i=0;i<128;i++) {
      let sum=0;
      for(let j=0;j<4;j++){
        const sample=bytes.getInt16(2*(start+i*4+j),true);
        if(Math.abs(sample)>=32700)clippedSamples++;
        sum+=sample;
      }
      signal[i]=sum/4; energy+=signal[i]!**2;
      movement+=(signal[i]!-last)**2; last=signal[i]!;
    }
    if(energy<128*80**2){silentFrames++;previousPitch=0;continue;}
    // Reject DC, low-frequency gusts and impulses lacking a repeatable period.
    if(movement/energy<0.025){previousPitch=0;continue;}
    activity[frames-1]=1;
    let best=0;
    for(let lag=7;lag<=55;lag++){
      let dot=0,left=0,right=0;
      for(let i=55;i<128;i++){
        const x=signal[i]!,y=signal[i-lag]!;
        dot+=x*y; left+=x*x; right+=y*y;
      }
      peaks[lag]=dot/Math.max(1,Math.sqrt(left*right));
      best=Math.max(best,peaks[lag]!);
    }
    if(best<0.78){previousPitch=0;continue;}
    let pitch=0;
    for(let lag=8;lag<55;lag++)if(peaks[lag]!>=Math.max(.78,best-.045)&&peaks[lag]!>=peaks[lag-1]!&&peaks[lag]!>peaks[lag+1]!){pitch=4000/lag;break;}
    if(!pitch){previousPitch=0;continue;}
    activity[frames-1]=2;
    voiced++;if(best>=.94)strong++;
    minPitch=Math.min(minPitch,pitch);maxPitch=Math.max(maxPitch,pitch);
    if(previousPitch){pitchedPairs++;if(Math.abs(Math.log2(pitch/previousPitch))>.4)discontinuities++;}
    previousPitch=pitch;
  }
  // The last partial frame cannot establish pitch, but its real samples may
  // support an adjacent anchor. Never pad it or count a full 32 ms for it.
  const tail=samples-frames*frameSize;
  if(tail){
    let energy=0,movement=0,last=0,groups=0;
    for(let start=frames*frameSize;start<samples;start+=4){
      let sum=0;const count=Math.min(4,samples-start);
      for(let j=0;j<count;j++){
        const sample=bytes.getInt16(2*(start+j),true);
        if(Math.abs(sample)>=32700)clippedSamples++;
        sum+=sample;
      }
      const value=sum/count;energy+=value**2;movement+=(value-last)**2;last=value;groups++;
    }
    if(tail>=4 && energy>=groups*80**2 && movement/energy>=.025)activity[frames]=1;
  }
  const clipped=clippedSamples>samples*.005;
  // Constant tones, weak/competing periodicities and unstable tracks abstain.
  const modulated=maxPitch>minPitch*1.035;
  const speech=lexical && voiced>=2 && modulated ? true : null;
  const stable=speech && pitchedPairs>0 && discontinuities<=pitchedPairs*.08 ? true : null;
  const clean=!!stable && !clipped && strong>=voiced*.72 && voiced>=.50*(frames-silentFrames);
  // At most 96 ms on either side of a pitch anchor. Silence/low movement breaks
  // support immediately. Unsupported frames cannot propagate it or fill a long
  // noise interval; do not reduce pitch thresholds to inflate speech duration.
  const reach=3,supported=new Uint8Array(activity.length);
  for(const direction of [1,-1]){
    let distance=reach+1;
    for(let i=direction===1?0:activity.length-1;i>=0 && i<activity.length;i+=direction){
      if(activity[i]===2)distance=0;
      else if(activity[i]===1 && distance<reach){distance++;supported[i]=1;}
      else distance=reach+1;
    }
  }
  let adjacentSamples=0;
  if(speech)for(let i=0;i<supported.length;i++)if(supported[i])adjacentSamples+=Math.min(frameSize,samples-i*frameSize);
  const voicedMs=speech?voiced*32:0,adjacentUnvoicedMs=adjacentSamples/16;
  const effectiveVoiceMs=voicedMs+adjacentUnvoicedMs;
  return {frames,silentFrames,clippedSamples,samples,effectiveVoiceMs,speech,
    durationEvidence:{voicedMs,adjacentUnvoicedMs,excludedMs:samples/16-effectiveVoiceMs,supportWindowMs:reach*32},
    clear:clipped?false:clean?true:null,stable,overlap:clean?false:null} as const;
}

export function inspectSpeech(pcm:Uint8Array, lexical:boolean) {
  const frames=speechFrames(pcm,lexical);
  let result=frames.next();
  while(!result.done)result=frames.next();
  return result.value;
}

export async function inspectSavedSpeech(pcm:Uint8Array, lexical:boolean) {
  const frames=speechFrames(pcm,lexical);
  let result=frames.next();
  while(!result.done){
    await new Promise<void>(resolve=>setImmediate(resolve));
    result=frames.next();
  }
  return result.value;
}
