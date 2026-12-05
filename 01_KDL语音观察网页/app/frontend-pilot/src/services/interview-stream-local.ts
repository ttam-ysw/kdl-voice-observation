import { createInterviewTranscription, interviewLiveJournal, type InterviewTranscriptionOptions } from './interview-transcription.ts';
import { INTERVIEW_PCM_BLOCK_SAMPLES, INTERVIEW_PCM_RATE } from '../../../contracts/interview-stream-contracts.ts';
import type { InterviewTranscriptionOwner } from './interview-iflytek.ts';
import { InterviewPhrase } from './interview-phrase.ts';

const samplesPerMs = INTERVIEW_PCM_RATE / 1000;

/** Only scan committed native blocks. The original audio, task identity and ASR
 * readback remain owned by the existing recorder and transcription journal. */
export function createInterviewStreamLocalTranscription(options: InterviewTranscriptionOptions): InterviewTranscriptionOwner {
  const legacy = createInterviewTranscription(options);
  const storage = options.store.stream;
  if (!storage) throw Error('INTERVIEW_STREAM_UNAVAILABLE');
  const stream = storage;
  const positions = new Map<string, number>();
  let pending: { segmentId: string; start: number; phrase: InterviewPhrase } | undefined;
  let active = true, started = false, initialized = false, again = false;
  let producing: Promise<void> | undefined;

  async function scan() {
    if (!initialized) {
      const saved = await options.store.get(options.sessionId);
      if (!saved) return;
      for (const task of interviewLiveJournal(saved).tasks) {
        positions.set(task.segmentId, Math.max(positions.get(task.segmentId) ?? 0, Math.round(task.endMs * samplesPerMs)));
      }
      initialized = true;
    }
    const session = await stream.head(options.sessionId);
    if (!session) return;
    for (const segment of session.segments) {
      let start = positions.get(segment.id) ?? Math.round(segment.startMs * samplesPerMs);
      const end = Math.round(segment.endMs * samplesPerMs);
      if (start >= end) continue;
      let phrase = pending?.segmentId === segment.id && pending.start === start ? pending.phrase : new InterviewPhrase();
      let cursor = start + phrase.length;
      async function flush() {
        await legacy.piece(segment.id, start / samplesPerMs, phrase.piece());
        start += phrase.length;
        positions.set(segment.id, start);
        phrase = new InterviewPhrase();
        pending = undefined;
      }
      while (active && cursor < end) {
        const rows = await stream.blocks(options.sessionId, { segmentId: segment.id, startSample: cursor, endSample: end, limit: 40 });
        const before = cursor;
        for (const row of rows) {
          if (row.startSample > cursor) throw Error('INTERVIEW_SOURCE_NOT_SAVED');
          const stop = Math.min(end, row.startSample + row.sampleCount);
          const pcm = new Int16Array(row.pcm);
          while (cursor < stop) {
            cursor += phrase.append(pcm.subarray(cursor - row.startSample, stop - row.startSample));
            if (phrase.ready) await flush();
          }
        }
        if (before === cursor) throw Error('INTERVIEW_SOURCE_NOT_SAVED');
      }
      if (active && phrase.length) {
        if (segment.state === 'open') pending = { segmentId: segment.id, start, phrase };
        else await flush();
      }
    }
  }

  function produce() {
    if (!active || !started) return;
    again = true;
    if (!producing) producing = (async () => {
      try {
        while (active && again) {
          again = false;
          await scan();
        }
      } catch (error) {
        // Reconstruct the uncommitted range from the same source on the next notification.
        pending = undefined;
        legacy.captureFailure(error);
      } finally {
        producing = undefined;
      }
    })();
    return producing;
  }
  return {
    framesPerPiece: INTERVIEW_PCM_BLOCK_SAMPLES,
    async start() { await legacy.start(); started = true; void produce(); },
    async piece() {}, captureFailure: legacy.captureFailure,
    notifyDurable() { void produce(); legacy.notifyDurable(); },
    async finishSegment() { await produce(); legacy.notifyDurable(); },
    recover: legacy.recover, retrySave: legacy.retrySave, snapshot: legacy.snapshot,
    async idle() { await producing; await legacy.idle(); },
    async suspend() { await produce(); started = false; await legacy.suspend(); },
    async destroy() { active = false; await producing; await legacy.destroy(); },
  };
}
