import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreparedMicrophone } from '../recording/prepared-microphone.mjs';

function fixture({ playable = true, request } = {}) {
  const streams = []; let calls = 0, encoders = 0, activeEncoders = 0, preference = null;
  const stream = () => {
    const track = new EventTarget(); Object.assign(track, { readyState: 'live', muted: false, label: 'Synthetic input', stop() { this.readyState = 'ended'; } });
    const value = { getTracks: () => [track], getAudioTracks: () => [track], clone: stream }; streams.push(value); return value;
  };
  class Recorder extends EventTarget {
    static isTypeSupported() { return true; }
    constructor() { super(); encoders++; this.state = 'inactive'; this.mimeType = 'audio/webm'; }
    start() { this.state = 'recording'; activeEncoders++; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    stop() { if (this.state === 'inactive') return; this.state = 'inactive'; activeEncoders--;
      queueMicrotask(() => { const e = new Event('dataavailable'); e.data = new Blob([new Uint8Array([1, 2, 3])]); this.dispatchEvent(e); this.dispatchEvent(new Event('stop')); }); }
  }
  const recorder = createPreparedMicrophone({ Recorder, secure: true, inputPreference: () => preference,
    mediaDevices: { getUserMedia(constraints) { calls++; return request ? request(stream, constraints) : Promise.resolve(stream()); } },
    inspect: async () => ({ playable, decodedDurationMs: 1000 }) });
  return { recorder, streams, calls: () => calls, encoders: () => encoders, activeEncoders: () => activeEncoders,
    preference: value => { preference = value; } };
}

test('Go invokes microphone synchronously; self-check leaves a warm source but no encoder', async () => {
  const f = fixture(); const preparing = f.recorder.prepare();
  assert.equal(f.calls(), 1); await preparing;
  assert.equal(f.recorder.isPrepared(), true); assert.equal(f.activeEncoders(), 0); assert.equal(f.encoders(), 1);
  assert.equal(f.streams.filter(s => s.getTracks()[0].readyState === 'live').length, 1);
  for (let i = 0; i < 2; i++) {
    const active = f.recorder.start(await f.recorder.open(), { waitForStart: true }); await active.ready;
    await active.stop(i ? 'released' : 'user_cancelled');
    f.recorder.cancelPreparation();
    assert.equal(f.recorder.isPrepared(), true); assert.equal(f.activeEncoders(), 0);
  }
  assert.equal(f.calls(), 1, 'each hold reuses the warm input without permission or cold device acquisition');
  f.recorder.release(); assert.equal(f.recorder.isPrepared(), false);
  assert.ok(f.streams.every(s => s.getTracks().every(t => t.readyState === 'ended')));
  await assert.rejects(f.recorder.open(), { code: 'PREPARE_REQUIRED' });
});

test('failed device check releases every track and permits a fresh explicit preparation', async () => {
  const f = fixture({ playable: false }); await assert.rejects(f.recorder.prepare(), { code: 'SELF_CHECK_FAILED' });
  assert.equal(f.recorder.isPrepared(), false); assert.ok(f.streams.every(s => s.getTracks()[0].readyState === 'ended'));
  await assert.rejects(f.recorder.prepare(), { code: 'SELF_CHECK_FAILED' }); assert.equal(f.calls(), 2);
});

test('late permission after cancellation cannot replace a newer prepared source', async () => {
  let resolveFirst;
  const f = fixture({ request: stream => f.calls() === 1 ? new Promise(r => { resolveFirst = () => r(stream()); }) : Promise.resolve(stream()) });
  const old = f.recorder.prepare(); const rejected = assert.rejects(old, { code: 'CANCELLED' });
  f.recorder.release(); const next = f.recorder.prepare(); await next; resolveFirst(); await rejected;
  assert.equal(f.recorder.isPrepared(), true); assert.equal(f.calls(), 2);
  assert.equal(f.streams.at(-1).getTracks()[0].readyState, 'ended'); f.recorder.release();
});

test('hidden-page cancellation during self-check leaves no ready input', async () => {
  const f = fixture(); const pending = f.recorder.prepare(); const rejected = assert.rejects(pending, { code: 'CANCELLED' });
  await new Promise(r => setTimeout(r, 10)); f.recorder.release(); await rejected;
  assert.equal(f.recorder.isPrepared(), false); assert.equal(f.activeEncoders(), 0);
  assert.ok(f.streams.every(s => s.getTracks()[0].readyState === 'ended'));
});

test('changed or ended input cannot be presented as ready', async () => {
  const f = fixture(); await f.recorder.prepare(); f.preference({ deviceId: 'other' });
  assert.equal(f.recorder.isPrepared(), false); await assert.rejects(f.recorder.open(), { code: 'INPUT_CHANGED' });
  f.preference(null); f.streams[0].getTracks()[0].readyState = 'ended';
  assert.equal(f.recorder.isPrepared(), false); await assert.rejects(f.recorder.open(), { code: 'PREPARE_REQUIRED' }); f.recorder.release();
});

test('source mute, unmute and ended publish readiness without another user action', async () => {
  const f = fixture(), states = [], unsubscribe = f.recorder.subscribeReadiness(v => states.push(v));
  await f.recorder.prepare(); const track = f.streams[0].getAudioTracks()[0];
  track.muted = true; track.dispatchEvent(new Event('mute')); track.dispatchEvent(new Event('mute'));
  assert.deepEqual(states, [false, true, false]);
  track.muted = false; track.dispatchEvent(new Event('unmute'));
  assert.equal(f.calls(), 1, 'temporary mute recovery must reuse the permitted source');
  track.readyState = 'ended'; track.dispatchEvent(new Event('ended'));
  assert.deepEqual(states, [false, true, false, true, false]);
  await f.recorder.prepare(); assert.equal(states.at(-1), true);
  track.dispatchEvent(new Event('mute')); assert.equal(states.at(-1), true, 'old source cannot invalidate replacement');
  unsubscribe(); f.recorder.release(); assert.equal(states.at(-1), true);
});

test('foreground readiness refresh catches an ended track even without an event', async () => {
  const f = fixture(), states = []; f.recorder.subscribeReadiness(v => states.push(v));
  await f.recorder.prepare(); f.streams[0].getAudioTracks()[0].stop();
  assert.equal(f.recorder.refreshReadiness(), false);
  assert.deepEqual(states, [false, true, false]); f.recorder.release();
});
