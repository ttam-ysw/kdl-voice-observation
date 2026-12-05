function prepareGraph() {
  const context = new AudioContext({ latencyHint: 'interactive' });
  // Safari requires the first resume call inside the original button gesture.
  // Load the capture processor concurrently with classroom admission. No
  // MediaStream or input node is created until admission and the device lease.
  const ready = (async () => {
    const [, , worker] = await Promise.all([
      context.resume(),
      import('./interview-pcm-worklet.ts?worker&url').then(({default: url}) => context.audioWorklet.addModule(url)),
      import('./interview-stream-worker.ts?worker&url'),
    ]);
    return worker.default;
  })();
  void ready.catch(() => {}); // A denied admission may dispose this unused graph.
  return { context, ready };
}
const prepared = new Map<string, ReturnType<typeof prepareGraph>>();
/** Called by the explicit start/continue gesture, before network admission awaits. */
export function prepareInterviewPcmContext(id:string): void {
  if(prepared.has(id) || !globalThis.AudioContext) return;
  prepared.set(id, prepareGraph());
}
export async function releasePreparedInterviewPcmContext(id:string): Promise<void> {
  const graph=prepared.get(id); prepared.delete(id); await graph?.context.close().catch(()=>{});
}
export interface InterviewCaptureDriver extends EventTarget {
  readonly state: RecordingState; readonly mimeType: string;
  start(timeslice?:number):void; stop():void; acknowledge?(samples:number):void;
}
/** A MediaRecorder-shaped lifecycle adapter, but only AudioWorklet captures audio.
 * This preserves the existing unique device lease and retained-tail owner. */
export class InterviewPcmCapture extends EventTarget implements InterviewCaptureDriver {
  readonly mimeType='audio/wav'; state:RecordingState='inactive';
  private context:AudioContext|null=null; private processor:AudioWorkletNode|null=null;
  private worker:Worker|null=null; private source:MediaStreamAudioSourceNode|null=null;
  private filters:BiquadFilterNode[]=[]; private silent:GainNode|null=null;
  private stopped=false; private finishing=false; private timer:ReturnType<typeof setTimeout>|undefined;
  private lastSamples=0; private health:ReturnType<typeof setInterval>|undefined;
  private readonly visibility=()=>{if(document.hidden&&!this.finishing)this.fail('INTERVIEW_PAGE_HIDDEN');};
  private readonly pagehide=()=>{if(!this.finishing)this.fail('INTERVIEW_PAGE_HIDDEN');};
  constructor(private readonly stream:MediaStream, private readonly sessionId:string){super();}
  start(){ if(this.state!=='inactive'||this.context)throw Error('INTERVIEW_CAPTURE_BUSY'); this.state='recording'; void this.open().catch(()=>this.fail('INTERVIEW_PCM_CAPTURE_FAILED')); }
  private async open(){
    if(!globalThis.AudioWorkletNode||!globalThis.Worker)throw Error('INTERVIEW_LIVE_CAPTURE_UNAVAILABLE');
    const {context, ready} = prepared.get(this.sessionId) ?? prepareGraph(); prepared.delete(this.sessionId); this.context=context;
    const workerUrl=await ready; if(this.finishing){await this.close();return;}
    const worker=new Worker(workerUrl,{type:'module'}); this.worker=worker;
    const processor=new AudioWorkletNode(context,'kdl-interview-pcm-tap'); this.processor=processor;
    const channel=new MessageChannel(); processor.port.postMessage({type:'route',port:channel.port1},[channel.port1]);
    worker.postMessage({type:'init',sampleRate:context.sampleRate,port:channel.port2},[channel.port2]);
    worker.onerror=()=>this.fail('INTERVIEW_PCM_WORKER_FAILED');
    worker.onmessage=event=>{
      if(event.data?.type==='block'){
        this.lastSamples=performance.now();
        this.dispatchEvent(Object.assign(new Event('dataavailable'),{data:new Blob([event.data.bytes],{type:'audio/wav'}),sampleCount:event.data.sampleCount,sha256:event.data.sha256}));
      }else if(event.data?.type==='finished'){void this.close();}
      else if(event.data?.type==='pressure')this.fail('INTERVIEW_STORAGE_BACKPRESSURE');
      else if(event.data?.type==='error')this.fail('INTERVIEW_PCM_WORKER_FAILED');
    };
    const source=context.createMediaStreamSource(this.stream),silent=context.createGain();this.source=source;this.silent=silent;silent.gain.value=0;
    let upstream:AudioNode=source;
    if(context.sampleRate>16000)for(let index=0;index<3;index++){const filter=context.createBiquadFilter();filter.type='lowpass';filter.frequency.value=6800;filter.Q.value=.707;upstream.connect(filter);upstream=filter;this.filters.push(filter);}
    if(context.state !== 'running') await context.resume();
    if(this.finishing){await this.close();return;}
    upstream.connect(processor);processor.connect(silent);silent.connect(context.destination);
    this.lastSamples=performance.now();this.dispatchEvent(new Event('start'));
    document.addEventListener('visibilitychange',this.visibility);window.addEventListener('pagehide',this.pagehide);
    context.onstatechange=()=>{if(!this.finishing && context.state!=='running')this.fail('INTERVIEW_AUDIO_CONTEXT_INTERRUPTED');};
    this.health=setInterval(()=>{if(!this.finishing && performance.now()-this.lastSamples>1500)this.fail('INTERVIEW_CAPTURE_INTERRUPTED');},500);
  }
  acknowledge(samples:number){if(Number.isSafeInteger(samples)&&samples>0)this.worker?.postMessage({type:'ack',samples});}
  stop(){if(this.stopped||this.finishing)return;this.finishing=true;this.source?.disconnect();
    if(this.worker)this.worker.postMessage({type:'finish'});else void this.close();
    this.timer=setTimeout(()=>{this.dispatchEvent(Object.assign(new Event('error'),{code:'INTERVIEW_PCM_FLUSH_UNKNOWN'}));void this.close();},1500);
  }
  private fail(code:string){if(this.stopped)return;this.dispatchEvent(Object.assign(new Event('error'),{code}));this.stop();}
  private async close(){
    if(this.stopped)return;this.stopped=true;this.finishing=true;clearTimeout(this.timer);clearInterval(this.health);
    document.removeEventListener('visibilitychange',this.visibility);window.removeEventListener('pagehide',this.pagehide);
    this.source?.disconnect();this.processor?.disconnect();this.processor?.port.close();for(const filter of this.filters)filter.disconnect();this.silent?.disconnect();this.worker?.terminate();
    if(this.context){this.context.onstatechange=null;await this.context.close().catch(()=>{});}this.state='inactive';this.dispatchEvent(new Event('stop'));
  }
}
