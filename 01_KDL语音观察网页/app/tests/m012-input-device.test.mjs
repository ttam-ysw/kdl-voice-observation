import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudioRecorder } from '../recording/media-recorder.mjs';
import { inputPreferenceKey, readInputPreference, saveInputPreference } from '../recording/input-preference.mjs';

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
function rig({ preference = { deviceId: 'realtek-id', label: '麦克风阵列 (Realtek(R) Audio)' }, reject = false, wrongDevice = false } = {}) {
  const requests = [], tracks = [];
  let choice = preference, deliver = null;
  class Encoder extends EventTarget {
    static isTypeSupported() { return true; }
    constructor() { super(); this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; }
    start() { this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    stop() { this.state = 'inactive'; queueMicrotask(() => { const event = new Event('dataavailable'); event.data = new Blob(['synthetic-test']); this.dispatchEvent(event); this.dispatchEvent(new Event('stop')); }); }
  }
  const mediaDevices = { async getUserMedia(constraints) {
    requests.push(constraints);
    if (reject) throw Object.assign(new Error('Selected device missing'), { name: 'OverconstrainedError' });
    const track = new EventTarget(); track.readyState = 'live'; track.label = choice?.label || 'Browser default';
    track.stop = () => { track.readyState = 'ended'; };
    track.getSettings = () => ({ deviceId: wrongDevice ? 'wrong-input' : constraints.audio?.deviceId?.exact || 'default' });
    tracks.push(track);
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    return deliver ? deliver(stream) : stream;
  } };
  const recorder = createAudioRecorder({ secure: true, mediaDevices, Recorder: Encoder, inputPreference: () => choice,
    inspect: async () => ({ playable: true, decodedDurationMs: 350 }) });
  return { recorder, requests, tracks, choose: value => { choice = value; }, delay: fn => { deliver = fn; } };
}
test('input preference survives re-read and explicit reset removes only its own key', () => {
  const storage = memoryStorage(); storage.setItem('unrelated', 'preserved');
  const input = { deviceId: 'realtek-id', label: '麦克风阵列 (Realtek(R) Audio)' };
  saveInputPreference(input, storage); assert.deepEqual(readInputPreference(storage), { version: 1, ...input });
  saveInputPreference(null, storage); assert.equal(readInputPreference(storage), null); assert.equal(storage.getItem('unrelated'), 'preserved');
});
test('corrupt or unwritable preferences cannot silently fall back to a different input', () => {
  const storage = memoryStorage(); storage.setItem(inputPreferenceKey, '{invalid');
  assert.throws(() => readInputPreference(storage), { code: 'INPUT_PREFERENCE_ERROR' });
  assert.throws(() => saveInputPreference({ deviceId: 'realtek-id', label: 'Realtek' }, { getItem: () => null, setItem() {} }), { code: 'INPUT_PREFERENCE_ERROR' });
  assert.throws(() => saveInputPreference({ deviceId: 'default', label: 'Default' }, storage), { code: 'INPUT_PREFERENCE_ERROR' });
});
test('recording preparation and subsequent capture request exactly the selected device', async () => {
  const r = rig(); const result = await r.recorder.prepare(() => true);
  assert.equal(result.label, '麦克风阵列 (Realtek(R) Audio)'); assert.equal(r.tracks[0].readyState, 'ended');
  const stream = await r.recorder.open();
  assert.deepEqual(r.requests, Array(2).fill({ audio: { deviceId: { exact: 'realtek-id' } }, video: false }));
  r.recorder.closeStream(stream);
});
test('choosing a different device invalidates the previous preparation before capture begins', async () => {
  const r = rig(); await r.recorder.prepare(() => true); r.choose({ deviceId: 'second-input', label: 'Second input' });
  await assert.rejects(r.recorder.open(), { code: 'INPUT_CHANGED' }); assert.equal(r.requests.length, 1);
  await r.recorder.prepare(() => true); const stream = await r.recorder.open();
  assert.equal(r.requests.at(-1).audio.deviceId.exact, 'second-input'); r.recorder.closeStream(stream);
});
test('unavailable explicit input fails once instead of retrying the browser default', async () => {
  const r = rig({ reject: true }); await assert.rejects(r.recorder.open(), { code: 'INPUT_UNAVAILABLE' }); assert.equal(r.requests.length, 1);
});
test('a browser returning another device is rejected and its stream is closed', async () => {
  const r = rig({ wrongDevice: true }); await assert.rejects(r.recorder.open(), { code: 'INPUT_MISMATCH' }); assert.equal(r.tracks[0].readyState, 'ended');
});
test('device change while permission is pending closes the old input', async () => {
  const r = rig(); let grant;
  r.delay(stream => new Promise(resolve => { grant = () => resolve(stream); }));
  const opening = r.recorder.open(); r.choose({ deviceId: 'new-id', label: 'New input' }); grant();
  await assert.rejects(opening, { code: 'INPUT_CHANGED' }); assert.equal(r.tracks[0].readyState, 'ended');
});
test('browsers without a chosen preference retain the existing default-input behavior', async () => {
  const r = rig({ preference: null }), stream = await r.recorder.open();
  assert.deepEqual(r.requests, [{ audio: true, video: false }]); r.recorder.closeStream(stream);
});
