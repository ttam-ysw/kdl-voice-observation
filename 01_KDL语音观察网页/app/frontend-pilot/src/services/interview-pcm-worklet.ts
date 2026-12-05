export {};
declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; }
declare function registerProcessor(name: string, processor: typeof InterviewPcmTap): void;
// Reads the interview's already-owned MediaStream. It never opens a microphone.
class InterviewPcmTap extends AudioWorkletProcessor {
  private frames: Float32Array; private length: number; private live: boolean;
  private output: MessagePort;
  private bounded=false; private outstanding=0;
  constructor() {
    super(); this.frames = new Float32Array(1024); this.length = 0; this.live = true; this.output = this.port;
    const receive = (event: MessageEvent) => {
      if (event.data?.type === 'route' && event.data.port) { this.bounded=true;this.output = event.data.port; this.output.onmessage = receive; this.output.start(); return; }
      if(event.data?.type==='ack'&&Number.isSafeInteger(event.data.samples)&&event.data.samples>0){this.outstanding=Math.max(0,this.outstanding-event.data.samples*sampleRate/16000);return;}
      if (event.data?.type !== 'finish') return;
      this.finish();
    };
    this.port.onmessage = receive;
  }
  finish(){if(!this.live)return;this.live=false;this.flush();this.output.postMessage({type:'finished'});}
  flush() {
    if (!this.length) return;
    const samples = this.frames.slice(0, this.length); this.length = 0;
    this.output.postMessage({ type: 'samples', sampleRate, samples }, [samples.buffer]);
  }
  process(inputs: Float32Array[][]): boolean {
    if (!this.live) return false;
    const channels = inputs[0];
    if (channels?.length && channels[0]?.length) {
      for (let frame = 0; frame < channels[0].length; frame++) {
        if(this.bounded&&this.outstanding>=sampleRate*10){this.output.postMessage({type:'overflow'});this.finish();return false;}
        let sum = 0; for (const channel of channels) sum += channel[frame] ?? 0;
        this.frames[this.length++] = sum / channels.length;
        if(this.bounded)this.outstanding++;
        if (this.length === this.frames.length) this.flush();
        // Stop at the render thread even if the page or Worker is stalled.
        // Acks represent durable canonical samples, not queued postMessages.
        if(this.bounded&&this.outstanding>=sampleRate*5){this.output.postMessage({type:'pressure'});this.finish();return false;}
      }
    }
    return true;
  }
}
registerProcessor('kdl-interview-pcm-tap', InterviewPcmTap);
