export interface InterviewPcmPiece { blob: Blob; startFrame: number; endFrame: number; sampleRate: 16000; durationMs: number }

export function interviewWave(samples: Int16Array): Blob {
  const bytes = new ArrayBuffer(44 + samples.length * 2), view = new DataView(bytes);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i]!, true);
  return new Blob([bytes], { type: 'audio/wav' });
}

/** Continuous fractional position survives worklet messages and segment boundaries. */
export function createInterviewPcmSegmenter(sourceRate: number, onPiece: (piece: InterviewPcmPiece) => void, framesPerPiece = 128000) {
  if (!Number.isFinite(sourceRate) || sourceRate < 8000 || sourceRate > 96000 || !Number.isInteger(framesPerPiece) || framesPerPiece < 640 || framesPerPiece > 320000) throw Error('INTERVIEW_PCM_CONFIGURATION');
  const ratio = sourceRate / 16000;
  let inputFrame = 0, outputFrame = 0, next = 0, previous = 0, length = 0, closed = false;
  let buffer = new Int16Array(framesPerPiece);
  function flush() {
    if (!length) return;
    const samples = buffer.slice(0, length), endFrame = outputFrame;
    onPiece({ blob: interviewWave(samples), startFrame: endFrame - length, endFrame, sampleRate: 16000, durationMs: length / 16 });
    length = 0; buffer = new Int16Array(framesPerPiece);
  }
  function sample(value: number) {
    const bounded = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
    buffer[length++] = Math.round(bounded < 0 ? bounded * 32768 : bounded * 32767); outputFrame++;
    if (length === framesPerPiece) flush();
  }
  return {
    push(values: Float32Array) {
      if (closed) throw Error('INTERVIEW_PCM_CLOSED');
      for (const value of values) {
        while (next <= inputFrame) { sample(inputFrame === 0 ? value : previous + (value - previous) * (next - inputFrame + 1)); next += ratio; }
        previous = value; inputFrame++;
      }
    },
    finish() { if (!closed) { closed = true; flush(); } },
    get durationMs() { return outputFrame / 16; },
  };
}

export interface InterviewPcmTap { finish(): Promise<void> }
export async function openInterviewPcmTap(stream: MediaStream, onPiece: (piece: InterviewPcmPiece) => void, framesPerPiece = 128000, onStarted?: () => void): Promise<InterviewPcmTap> {
  if (!globalThis.AudioContext || !globalThis.AudioWorkletNode) throw Error('INTERVIEW_LIVE_CAPTURE_UNAVAILABLE');
  const context = new AudioContext({ latencyHint: 'interactive' });
  let source: MediaStreamAudioSourceNode | undefined, processor: AudioWorkletNode | undefined, silent: GainNode | undefined;
  let finishing: Promise<void> | undefined;
  const filters: BiquadFilterNode[] = [];
  try {
    if (!context.audioWorklet) throw Error('INTERVIEW_LIVE_CAPTURE_UNAVAILABLE');
    const { default: pcmWorkletUrl } = await import('./interview-pcm-worklet.ts?worker&url');
    await context.audioWorklet.addModule(pcmWorkletUrl);
    const segmenter = createInterviewPcmSegmenter(context.sampleRate, onPiece, framesPerPiece);
    processor = new AudioWorkletNode(context, 'kdl-interview-pcm-tap');
    source = context.createMediaStreamSource(stream); silent = context.createGain(); silent.gain.value = 0;
    let done: (() => void) | undefined;
    processor.port.onmessage = event => {
      if (event.data?.type === 'samples') {
        if (!(event.data.samples instanceof Float32Array) || event.data.sampleRate !== context.sampleRate) return;
        segmenter.push(event.data.samples);
      } else if (event.data?.type === 'finished') { segmenter.finish(); done?.(); }
    };
    let upstream: AudioNode = source;
    // Low-pass the read-only tap before reducing a 44.1/48kHz device to 16kHz speech PCM.
    if (context.sampleRate > 16000) for (let i = 0; i < 3; i++) { const filter = context.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 6800; filter.Q.value = .707; upstream.connect(filter); upstream = filter; filters.push(filter); }
    await context.resume(); onStarted?.();
    upstream.connect(processor); processor.connect(silent); silent.connect(context.destination);
    return { finish() {
      if (finishing) return finishing;
      finishing = (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          source?.disconnect();
          await new Promise<void>((resolve, reject) => { done = resolve; timer = setTimeout(() => reject(Error('INTERVIEW_PCM_FLUSH_UNKNOWN')), 1500); processor?.port.postMessage({ type: 'finish' }); });
        } finally { clearTimeout(timer); processor?.disconnect(); filters.forEach(filter => filter.disconnect()); silent?.disconnect(); processor?.port.close(); await context.close(); }
      })(); return finishing;
    } };
  } catch (error) { source?.disconnect(); processor?.disconnect(); filters.forEach(filter => filter.disconnect()); silent?.disconnect(); processor?.port.close(); await context.close().catch(() => {}); throw error; }
}
