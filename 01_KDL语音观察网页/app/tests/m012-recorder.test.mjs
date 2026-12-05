import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudioRecorder, recordingError } from '../recording/media-recorder.mjs';

function rig({ playable = true, failAfterStop = false } = {}) {
  const track = new EventTarget(); track.readyState = 'live'; track.stop = () => { track.readyState = 'ended'; };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  let time = 100, encoder, requests = 0;
  class Encoder extends EventTarget {
    static isTypeSupported(type) { return type.startsWith('audio/webm'); }
    constructor() { super(); encoder = this; this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; }
    start() { this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    stop() {
      this.state = 'inactive'; queueMicrotask(() => {
        if (failAfterStop) this.dispatchEvent(new Event('error'));
        const event = new Event('dataavailable'); event.data = new Blob([new Uint8Array([1, 9, 7])], { type: this.mimeType });
        this.dispatchEvent(event); this.dispatchEvent(new Event('stop'));
      });
    }
  }
  const recorder = createAudioRecorder({ secure: true, mediaDevices: { async getUserMedia() { requests++; return stream; } }, Recorder: Encoder,
    inspect: async () => ({ playable, decodedDurationMs: playable ? 999 : null }), monotonic: () => time });
  return { recorder, stream, track, setTime: t => { time = t; }, encoder: () => encoder, requests: () => requests };
}

test('capability errors occur before microphone access and retain precise messages', async () => {
  let requests = 0;
  const mediaDevices = { getUserMedia() { requests++; throw new Error('Must not request'); } };
  await assert.rejects(createAudioRecorder({ secure: false, mediaDevices, Recorder: class {} }).open(), { code: 'SECURE_CONTEXT_REQUIRED' });
  await assert.rejects(createAudioRecorder({ secure: true, mediaDevices, Recorder: null }).open(), { code: 'UNSUPPORTED' });
  assert.equal(requests, 0);
  assert.match(recordingError({ name: 'NotFoundError' }).message, /未找到麦克风/);
  assert.equal(recordingError(new DOMException('Device absent', 'NotFoundError')).code, 'NotFoundError');
});
test('cancelled delayed permission acquisition closes its stream', async () => {
  const r = rig(); await assert.rejects(r.recorder.open(() => false), { code: 'CANCELLED' });
  assert.equal(r.track.readyState, 'ended');
});
test('final dataavailable is retained after stop and repeated stop returns the same result', async () => {
  const r = rig(); const active = r.recorder.start(await r.recorder.open()); r.setTime(1375);
  const first = active.stop('released'), second = active.stop('page_hidden'); assert.equal(first, second);
  assert.equal(r.track.readyState, 'live'); const result = await first;
  assert.equal(r.track.readyState, 'ended');
  assert.deepEqual([...result.bytes], [1, 9, 7]); assert.equal(result.metadata.durationMs, 1275);
  assert.equal(result.metadata.endReason, 'released'); assert.equal(result.metadata.audioIntegrity, 'complete');
});

test('normal release keeps input alive until delayed final encoder data is delivered', async () => {
  const track = new EventTarget(); track.readyState = 'live'; track.stop = () => { track.readyState = 'ended'; };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  let time = 100, encoder, deliverFinal;
  class DelayedEncoder extends EventTarget {
    static isTypeSupported() { return true; }
    constructor() { super(); encoder = this; this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; }
    start() { this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    stop() {
      this.state = 'inactive';
      deliverFinal = () => {
        const event = new Event('dataavailable');
        event.data = new Blob([new Uint8Array(track.readyState === 'live' ? [1,2,3,4,5] : [1,2])]);
        this.dispatchEvent(event); this.dispatchEvent(new Event('stop'));
      };
    }
  }
  const recorder = createAudioRecorder({ secure: true, Recorder: DelayedEncoder, inputPreference: () => null,
    mediaDevices: { getUserMedia: async () => stream }, monotonic: () => time,
    inspect: async bytes => ({ playable: bytes.length > 0, decodedDurationMs: 1100 }) });
  const active = recorder.start(await recorder.open(), { waitForStart: true }); await active.ready;
  time = 1200; const done = active.stop('released');
  assert.equal(active.active, false); assert.equal(encoder.state, 'inactive');
  time = 1650; deliverFinal(); const result = await done;
  assert.deepEqual([...result.bytes], [1,2,3,4,5]);
  assert.equal(result.metadata.durationMs, 1100, 'encoder delivery delay must not extend the held recording clock');
  assert.equal(result.metadata.audioIntegrity, 'complete'); assert.equal(track.readyState, 'ended');
});

test('explicit cancellation closes the input immediately even before encoder completion', async () => {
  const r = rig(); const active = r.recorder.start(await r.recorder.open()); r.setTime(1300);
  const done = active.stop('user_cancelled'); assert.equal(r.track.readyState, 'ended');
  assert.equal((await done).metadata.endReason, 'user_cancelled');
});
test('encoder failure after requested release never reports a complete recording', async () => {
  const r = rig({ failAfterStop: true }); const active = r.recorder.start(await r.recorder.open()); r.setTime(1300);
  const result = await active.stop('released'); assert.equal(result.metadata.endReason, 'recorder_error');
  assert.equal(result.metadata.audioIntegrity, 'partial'); assert.equal(result.bytes.byteLength, 3);
});
test('unplayable bytes survive inspection and failed preparation does not report ready', async () => {
  const r = rig({ playable: false }); const active = r.recorder.start(await r.recorder.open()); r.setTime(1500);
  const result = await active.stop('released'); assert.equal(result.metadata.audioIntegrity, 'unplayable'); assert.equal(result.bytes.byteLength, 3);
  const preparation = rig({ playable: false }); await assert.rejects(preparation.recorder.prepare(() => true), { code: 'SELF_CHECK_FAILED' });
  assert.equal(preparation.track.readyState, 'ended');
});
