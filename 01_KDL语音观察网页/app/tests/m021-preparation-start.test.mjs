import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreparedMicrophone } from '../recording/prepared-microphone.mjs';

function rig() {
  const tracks = []; let encoder, stops = 0;
  function stream() {
    const track = new EventTarget(); Object.assign(track, { readyState: 'live', muted: false, stop() { this.readyState = 'ended'; } }); tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track], clone: stream };
  }
  class Encoder extends EventTarget {
    static isTypeSupported() { return true; }
    constructor() { super(); encoder = this; this.state = 'inactive'; this.mimeType = 'audio/webm'; }
    start() { this.state = 'recording'; }
    deliverStart() { if (this.state !== 'recording') return; this.started = Date.now(); this.dispatchEvent(new Event('start')); }
    stop() {
      if (this.state === 'inactive') return; this.state = 'inactive'; stops++;
      const bytes = this.started && Date.now() - this.started >= 900 ? [1,2,3] : [];
      queueMicrotask(() => { const e = new Event('dataavailable'); e.data = new Blob([new Uint8Array(bytes)]); this.dispatchEvent(e); this.dispatchEvent(new Event('stop')); });
    }
  }
  const mic = createPreparedMicrophone({ Recorder: Encoder, secure: true, inputPreference: () => null,
    mediaDevices: { getUserMedia: async () => stream() }, inspect: async bytes => ({ playable: bytes.byteLength > 0 }) });
  return { mic, tracks, stops: () => stops, encoder: () => encoder };
}
test('permission granted but slow encoder startup still prepares once with a complete self-check', async () => {
  const f = rig(); const result = f.mic.prepare().then(() => 'ready', e => e.code);
  try {
    await new Promise(r => setTimeout(r, 1200));
    f.encoder().deliverStart();
    assert.equal(await result, 'ready');
    assert.equal(f.mic.isPrepared(), true); assert.equal(f.stops(), 1);
  } finally { f.mic.release(); }
});
test('background cancellation before encoder start never exposes ready and releases every track', async () => {
  const f = rig(); const result = f.mic.prepare().then(() => 'ready', e => e.code);
  while (!f.encoder()) await new Promise(r => setTimeout(r, 1));
  f.mic.release(); f.encoder().deliverStart();
  assert.notEqual(await result, 'ready'); assert.equal(f.mic.isPrepared(), false);
  assert(f.tracks.every(t => t.readyState === 'ended'));
});
