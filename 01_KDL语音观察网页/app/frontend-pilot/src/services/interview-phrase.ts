import { INTERVIEW_PCM_RATE, pcmWaveBytes } from '../../../contracts/interview-stream-contracts.ts';
import type { InterviewPcmPiece } from './interview-pcm.ts';

const windowSamples = INTERVIEW_PCM_RATE / 50; // 20 ms
const maxSamples = 8 * INTERVIEW_PCM_RATE;
const minSamples = 0.8 * INTERVIEW_PCM_RATE;

/** Detect a pause in committed mono PCM. Every input sample, including the pause,
 * stays in the WAV. A quiet voice or noisy room still gets the eight-second cap. */
export class InterviewPhrase {
  private readonly audio = new Int16Array(maxSamples);
  private windowCount = 0;
  private sum = 0;
  private sumSquares = 0;
  private noise = 40;
  private voicedWindows = 0;
  private speechLevel = 0;
  private quietWindows = 0;
  private heardSpeech = false;
  length = 0;
  ready = false;

  append(samples: Int16Array): number {
    let consumed = 0;
    while (consumed < samples.length && !this.ready) {
      const size = Math.min(windowSamples - this.windowCount, samples.length - consumed, maxSamples - this.length);
      const frame = samples.subarray(consumed, consumed + size);
      this.audio.set(frame, this.length);
      for (const sample of frame) {
        this.sum += sample;
        this.sumSquares += sample * sample;
      }
      consumed += size;
      this.length += size;
      this.windowCount += size;
      if (this.windowCount === windowSamples) {
        const rms = Math.sqrt(Math.max(0, this.sumSquares / windowSamples - (this.sum / windowSamples) ** 2));
        const quiet = rms < Math.max(80, this.noise * 1.7, Math.min(1200, this.speechLevel * 0.14));
        const voiced = !quiet && rms >= Math.max(120, this.noise * 3);
        this.voicedWindows = voiced ? this.voicedWindows + 1 : 0;
        if (this.voicedWindows >= 3) {
          this.heardSpeech = true;
          this.speechLevel = Math.max(rms, this.speechLevel * 0.96);
        }
        this.quietWindows = this.heardSpeech && quiet ? this.quietWindows + 1 : 0;
        if (quiet) this.noise += (rms - this.noise) * 0.05;
        this.windowCount = this.sum = this.sumSquares = 0;
      }
      this.ready = this.length === maxSamples || (consumed === samples.length && this.length >= minSamples && this.quietWindows >= 30);
    }
    return consumed;
  }

  piece(): InterviewPcmPiece {
    const pcm = new Uint8Array(this.audio.buffer, 0, this.length * 2);
    return { blob: new Blob([pcmWaveBytes(pcm)], { type: 'audio/wav' }), startFrame: 0,
      endFrame: this.length, durationMs: this.length * 1000 / INTERVIEW_PCM_RATE, sampleRate: INTERVIEW_PCM_RATE };
  }
}
