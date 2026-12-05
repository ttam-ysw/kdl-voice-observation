import test from 'node:test';
import assert from 'node:assert/strict';
import { createInterviewSession, interviewHash, interviewSegments } from '../fusion/interview-session.mjs';
import { createInterviewRecorder } from '../frontend/interview-recorder.js';

const next = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(check) { for (let i = 0; i < 100; i++) { if (check()) return; await next(); } assert.ok(check(), 'expected asynchronous capture state'); }
function memoryStore(initial = createInterviewSession({ id: 'interview-test', classId: 'fictional-class', observerId: 'fictional-observer' })) {
  let session = structuredClone(initial), chunks = [], fail = false, delay = null, writes = 0;
  return { scope: 'fictional-test', setFailure: value => { fail = value; }, setDelay: value => { delay = value; }, writes: () => writes,
    async get() { return structuredClone(session); },
    async getChunks() { return chunks.map(chunk => ({ ...chunk })); },
    async updateSession(id, fn) { if (fail) throw Error('synthetic disk full'); session = { ...fn(structuredClone(session)), revision: session.revision + 1 }; return structuredClone(session); },
    async appendChunk(id, chunk) {
      writes++; if (delay) await delay;
      if (fail) throw Error('synthetic disk full');
      assert.equal(await interviewHash(chunk.blob), chunk.sha256);
      const prior = chunks.find(value => value.sequence === chunk.sequence);
      if (prior) assert.equal(prior.sha256, chunk.sha256);
      else {
        assert.equal(chunk.sequence, session.chunkCount + 1); chunks.push({ ...chunk });
        session = { ...session, revision: session.revision + 1, chunkCount: session.chunkCount + 1,
          byteLength: session.byteLength + chunk.byteLength, durationMs: Math.max(session.durationMs, chunk.endMs),
          segments: session.segments.map(value => value.id === chunk.segmentId ? { ...value, endMs: chunk.endMs,
            chunkCount: value.chunkCount + 1, mimeType: chunk.mimeType } : value) };
      }
      return { session: structuredClone(session), chunk, durable: true, duplicate: !!prior };
    },
  };
}
function rig(t, { store = memoryStore(), permission, stopError = false, locks = null } = {}) {
  let time = 100, requests = 0;
  const encoders = [], tracks = [];
  class Recorder extends EventTarget {
    static isTypeSupported(type) { return type.startsWith('audio/webm'); }
    constructor() { super(); this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; encoders.push(this); }
    start(slice) { this.slice = slice; this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    data(text = 'synthetic-audio-chunk') { const event = new Event('dataavailable'); event.data = new Blob([text], { type: this.mimeType }); this.dispatchEvent(event); }
    stop() { this.state = 'inactive'; queueMicrotask(() => { if (stopError) this.dispatchEvent(new Event('error')); this.data('synthetic-final-audio'); this.dispatchEvent(new Event('stop')); }); }
  }
  const stream = () => {
    const track = new EventTarget(); track.readyState = 'live'; track.stop = () => { track.readyState = 'ended'; }; tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  const recorder = createInterviewRecorder({ store, sessionId: 'interview-test', MediaRecorderImpl: Recorder,
    getUserMedia: async () => { requests++; return permission ? permission(stream) : stream(); },
    monotonic: () => time, now: () => new Date(1900000000000 + time).toISOString(), locks });
  t.after(() => recorder.dispose());
  return { recorder, store, encoders, tracks, time: value => { time = value; }, requests: () => requests };
}

test('opening/recovering does not open the microphone; a click starts after persisted session state', async t => {
  const r = rig(t); await r.recorder.recover();
  assert.equal(r.requests(), 0); assert.equal(r.recorder.snapshot().phase, 'idle');
  await r.recorder.start({ segmentId: 'segment-a' });
  assert.equal(r.requests(), 1); assert.equal(r.recorder.snapshot().phase, 'recording');
  assert.equal((await r.store.get()).segments[0].id, 'segment-a');
  assert.equal(r.encoders[0].slice, 2000);
  await r.recorder.stop(); assert.equal(r.tracks[0].readyState, 'ended');
});

test('chunks are saved during recording, and no total duration limit stops the interview', async t => {
  const r = rig(t); await r.recorder.start({ segmentId: 'segment-a' });
  r.time(2100); r.encoders[0].data('first');
  await waitFor(() => r.recorder.snapshot().savedChunkCount === 1);
  assert.equal(r.recorder.snapshot().phase, 'recording'); assert.equal(r.recorder.snapshot().pendingCount, 0);
  r.time(3600100); r.encoders[0].data('hour');
  await waitFor(() => r.recorder.snapshot().savedChunkCount === 2);
  assert.equal(r.encoders[0].state, 'recording'); assert.equal(r.recorder.snapshot().durationMs, 3600000);
  await r.recorder.stop(); assert.equal(r.recorder.snapshot().phase, 'stopped');
});

test('pause/resume keep one interview and create separately playable encoder segments excluding pause time', async t => {
  const r = rig(t); await r.recorder.start({ segmentId: 'segment-a' });
  r.time(1100); await r.recorder.pause();
  assert.equal(r.recorder.snapshot().durationMs, 1000); assert.equal(r.recorder.snapshot().phase, 'paused');
  r.time(100100); await r.recorder.resume({ segmentId: 'segment-b' });
  r.time(101600); await r.recorder.stop();
  const session = await r.store.get(), segments = await r.recorder.getSegments();
  assert.equal(session.id, 'interview-test'); assert.equal(session.durationMs, 2500);
  assert.equal(segments.length, 2); assert.deepEqual(segments.map(segment => segment.complete), [true, true]);
  assert.deepEqual(segments.map(segment => [segment.startMs, segment.endMs]), [[0, 1000], [1000, 2500]]);
  assert.equal(r.requests(), 2); assert.ok(r.tracks.every(track => track.readyState === 'ended'));
});

test('saved counter waits for audio readback acknowledgement', async t => {
  const r = rig(t); let release; const delayed = new Promise(resolve => { release = resolve; });
  r.store.setDelay(delayed); await r.recorder.start();
  r.time(2100); r.encoders[0].data(); await next();
  assert.equal(r.recorder.snapshot().savedChunkCount, 0); assert.equal(r.recorder.snapshot().pendingCount, 1);
  release(); await waitFor(() => r.recorder.snapshot().savedChunkCount === 1);
  r.store.setDelay(null); await r.recorder.stop();
});

test('disk failure pauses microphone and retains chunks for explicit retry or export', async t => {
  const r = rig(t); await r.recorder.start({ segmentId: 'segment-a' });
  r.store.setFailure(true); r.time(2100); r.encoders[0].data('first-unsaved');
  await waitFor(() => r.recorder.snapshot().phase === 'save_failed' && !r.recorder.snapshot().activeSegmentId);
  const pending = r.recorder.exportPending(); assert.equal(pending.length, 2);
  assert.equal(await pending[0].blob.text(), 'first-unsaved'); assert.equal(r.tracks[0].readyState, 'ended');
  assert.equal(r.store.writes(), 1, 'failure does not repeatedly auto-retry persistence');
  r.store.setFailure(false); await r.recorder.retrySave();
  assert.equal(r.recorder.snapshot().pendingCount, 0); assert.equal(r.recorder.snapshot().savedChunkCount, 2);
  assert.equal(r.recorder.snapshot().phase, 'paused'); assert.equal(r.requests(), 1);
  assert.equal((await r.recorder.getSegments())[0].complete, true);
});

test('recovery marks an unfinished tail as possibly missing and requires another click to record', async t => {
  const initial = createInterviewSession({ id: 'interview-test', classId: 'fictional-class', observerId: 'fictional-observer' });
  initial.status = 'recording'; initial.segments.push({ id: 'crashed', state: 'open', startMs: 0, endMs: 0,
    chunkCount: 0, startedAt: initial.createdAt, mimeType: 'audio/webm' });
  const r = rig(t, { store: memoryStore(initial) }); await r.recorder.recover();
  const recovered = r.recorder.snapshot(); assert.equal(r.requests(), 0); assert.equal(recovered.phase, 'interrupted');
  assert.equal(recovered.session.segments[0].tailMayBeMissing, true);
  assert.equal((await r.recorder.getSegments())[0].complete, false);
  await r.recorder.resume({ segmentId: 'resumed' }); assert.equal(r.requests(), 1); await r.recorder.stop();
});

test('unsaved tail keeps cross-tab ownership until retry durably finishes', async t => {
  let held = false;
  const locks = { async request(name, options, run) {
    if (held) return run(null);
    held = true;
    try { return await run({ name }); } finally { held = false; }
  } };
  const first = rig(t, { locks }), other = rig(t, { locks, store: first.store });
  await first.recorder.start({ segmentId: 'segment-a' });
  first.store.setFailure(true); first.time(2100); first.encoders[0].data('tail');
  await waitFor(() => first.recorder.snapshot().phase === 'save_failed' && !first.recorder.snapshot().activeSegmentId);
  await assert.rejects(other.recorder.recover(), /INTERVIEW_CAPTURE_OWNED/);
  assert.equal(other.requests(), 0); assert.equal(first.recorder.exportPending().length, 2);
  first.store.setFailure(false); await first.recorder.retrySave(); await next();
  await other.recorder.recover();
  assert.equal(other.recorder.snapshot().phase, 'paused');
  await other.recorder.resume({ segmentId: 'segment-b' }); other.time(3100); await other.recorder.stop();
  assert.equal((await first.store.get()).segments.length, 2);
  assert.equal((await first.store.getChunks()).length, 3);
});

test('transcript/document editing survives concurrent recording metadata and chunk saves', async t => {
  const r = rig(t); await r.recorder.start();
  await r.store.updateSession('interview-test', current => ({ ...current, document: { ...current.document, outline: ['fictional question'], turns: [{ id: 'manual-turn' }] } }));
  r.time(2100); r.encoders[0].data(); await waitFor(() => r.recorder.snapshot().savedChunkCount === 1);
  await r.recorder.pause();
  assert.deepEqual((await r.store.get()).document.outline, ['fictional question']);
  assert.equal((await r.store.get()).document.turns[0].id, 'manual-turn');
});

test('encoder errors preserve saved audio and never label the segment complete', async t => {
  const r = rig(t, { stopError: true }); await r.recorder.start(); r.time(1800); await r.recorder.stop();
  assert.equal(r.recorder.snapshot().phase, 'interrupted');
  assert.equal((await r.recorder.getSegments())[0].complete, false);
  assert.equal(r.recorder.snapshot().savedChunkCount, 1); assert.equal(r.tracks[0].readyState, 'ended');
});

test('closing during delayed permission acquisition stops a late microphone stream', async t => {
  let deliver;
  const r = rig(t, { permission: stream => new Promise(resolve => { deliver = () => resolve(stream()); }) });
  const starting = r.recorder.start(); const rejected = assert.rejects(starting, /CAPTURE_CANCELLED/);
  await waitFor(() => typeof deliver === 'function');
  const closed = r.recorder.dispose(); deliver(); await rejected; await closed;
  assert.equal(r.tracks[0].readyState, 'ended'); assert.equal(r.encoders.length, 0);
});

test('segment assembly joins only same-segment chunks and marks missing bytes incomplete', async () => {
  const session = createInterviewSession({ id: 'interview-test', classId: 'fictional-class', observerId: 'fictional-observer' });
  session.segments = [{ id: 'a', state: 'complete', startMs: 0, endMs: 2000, chunkCount: 2, startedAt: session.createdAt },
    { id: 'b', state: 'complete', startMs: 2000, endMs: 3000, chunkCount: 1, startedAt: session.createdAt }];
  const chunks = [{ segmentId: 'a', segmentSequence: 1, mimeType: 'audio/webm', blob: new Blob(['A']) },
    { segmentId: 'b', segmentSequence: 1, mimeType: 'audio/mp4', blob: new Blob(['B']) }];
  const result = await interviewSegments(session, chunks);
  assert.equal(await result[0].blob.text(), 'A'); assert.equal(await result[1].blob.text(), 'B');
  assert.equal(result[0].complete, false); assert.equal(result[0].missingChunks, 1); assert.equal(result[1].complete, true);
});
