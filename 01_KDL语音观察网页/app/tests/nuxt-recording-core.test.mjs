import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createAudioRecorder, inspectRecordedAudio, recordingError } from '../frontend-pilot/src/services/recording/media-recorder.ts';
import { createAudioRecorder as createLegacyRecorder } from '../recording/media-recorder.mjs';

const originalHashes = {
  'media-recorder.mjs': '5e7f228e8cc97b1046d8aa8971cde6ab059502e28e63e417649e233d826b1bb8',
  'prepared-microphone.mjs': '45e2742b20a57d7c2e5376a759b651d29949ac613dde03a64df40c28f5d2c4fd',
  'input-preference.mjs': '4fd8cd2527c985ff86fbc03d6900f7089bdc95381a8cceaa2903a745eb4b4eee',
};
test('2A leaves all three original browser media modules byte-for-byte unchanged', async () => {
  for (const [name, expected] of Object.entries(originalHashes)) {
    assert.equal(createHash('sha256').update(await readFile(new URL('../recording/' + name, import.meta.url))).digest('hex'), expected, name);
  }
});

// Run the established real service timing/permission cases with each implementation.
// These suites inject native-resource doubles; they do not use the old mock capture controller.
for (const implementation of ['legacy', 'typescript']) {
  for (const name of ['m012-recorder', 'm012-input-device', 'm021-prepared-microphone', 'm021-preparation-start']) {
    const filename = new URL('./' + name + '.test.mjs', import.meta.url);
    let source = await readFile(filename, 'utf8');
    if (implementation === 'typescript' && name === 'm021-prepared-microphone') {
      // Safe ownership is asynchronous. Preserve the original permission and
      // warm-source assertions, measuring once the explicit request is allowed.
      source = "const waitUntil = async check => { for (let i=0;i<100&&!check();i++) await new Promise(r=>setImmediate(r)); if(!check())throw Error('explicit microphone request did not start'); };\n" + source;
      source = source.replace('Go invokes microphone synchronously; self-check leaves a warm source but no encoder', 'Go acquires exclusive ownership before microphone access; self-check leaves a warm source but no encoder');
      source = source.replace('assert.equal(f.calls(), 1); await preparing;', 'await waitUntil(() => f.calls() === 1); assert.equal(f.calls(), 1); await preparing;');
      source = source.replace('f.recorder.release(); const next = f.recorder.prepare();', "await waitUntil(() => typeof resolveFirst === 'function'); f.recorder.release(); const next = f.recorder.prepare();");
    }
    source = source.replace("import test from 'node:test';", `import { test as registerTest } from 'node:test';\nconst test = (name, fn) => registerTest(${JSON.stringify(implementation + ' / ')} + name, fn);`);
    for (const module of ['media-recorder', 'prepared-microphone', 'input-preference']) {
      const target = implementation === 'legacy'
        ? new URL('../recording/' + module + '.mjs', import.meta.url)
        : new URL('../frontend-pilot/src/services/recording/' + module + '.ts', import.meta.url);
      source = source.replaceAll(`'../recording/${module}.mjs'`, JSON.stringify(target.href));
    }
    await import('data:text/javascript;base64,' + Buffer.from(source + '\n//# sourceURL=' + implementation + '-' + name + '.mjs').toString('base64'));
  }
}

function fixture(create, { mime = 'audio/ogg;codecs=opus', inspect, nativeStart = true, nativeStop = true, throwStart = false, throwStop = false } = {}) {
  const trace = [], interruptions = [];
  let time = 100, encoder;
  const track = new EventTarget();
  Object.assign(track, { readyState: 'live', muted: false, stop() { trace.push('track-stop'); this.readyState = 'ended'; } });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class Recorder extends EventTarget {
    static isTypeSupported(value) { trace.push('mime:' + value); return value === mime; }
    constructor(_stream, options) { super(); this.state = 'inactive'; this.mimeType = options?.mimeType || ''; encoder = this; }
    start() { if (throwStart) throw new DOMException('start failed', 'NotSupportedError'); this.state = 'recording'; if (nativeStart) queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    data(bytes = [7, 4, 2]) { const event = new Event('dataavailable'); event.data = new Blob([new Uint8Array(bytes)], { type: mime }); this.dispatchEvent(event); }
    stop() {
      trace.push('encoder-stop');
      if (throwStop) throw new Error('native stop failed');
      this.state = 'inactive';
      if (nativeStop) queueMicrotask(() => { this.data(); this.dispatchEvent(new Event('stop')); });
    }
  }
  const service = create({ secure: true, Recorder, inputPreference: () => null,
    mediaDevices: { getUserMedia: async () => stream }, monotonic: () => time,
    inspect: inspect ?? (async () => ({ playable: true, decodedDurationMs: 1234 })) });
  return { service, stream, track, trace, interruptions, encoder: () => encoder, time: value => { time = value; },
    start(options = {}) { return service.start(stream, { onInterrupt: reason => interruptions.push(reason), ...options }); } };
}

for (const [name, create] of [['legacy', createLegacyRecorder], ['typescript', createAudioRecorder]]) {
  test(name + ' / MIME negotiation preserves ogg extension and inspection-failure original bytes', async () => {
    const f = fixture(create, { inspect: async () => { throw new Error('decoder unavailable'); } });
    const active = f.start(); f.time(1350); const result = await active.stop();
    assert.deepEqual(f.trace.slice(0, 2), ['mime:audio/webm;codecs=opus', 'mime:audio/ogg;codecs=opus']);
    assert.deepEqual([...result.bytes], [7, 4, 2]);
    assert.deepEqual(result.metadata, { mimeType: 'audio/ogg;codecs=opus', fileExtension: 'bin', durationMs: 1250,
      endReason: 'released', audioIntegrity: 'unplayable' });
    assert.equal(Object.hasOwn(result, 'decodedDurationMs'), false, 'failed inspection retains the original absent field');
  });
  for (const duration of [24999, 25000]) test(name + ' / actual ' + duration + 'ms preserves the hard-limit classification', async () => {
    const f = fixture(create); const active = f.start(); f.time(100 + duration);
    const done = active.stop('released');
    assert.equal(f.track.readyState, duration < 25000 ? 'live' : 'ended');
    const result = await done;
    assert.equal(result.metadata.endReason, duration < 25000 ? 'released' : 'max_duration_reached');
    assert.equal(result.metadata.audioIntegrity, 'complete');
  });
  test(name + ' / track mute interrupts once and late data after finish cannot alter the original bytes', async () => {
    const f = fixture(create); const active = f.start(); f.time(1470);
    f.track.dispatchEvent(new Event('mute')); f.track.dispatchEvent(new Event('mute'));
    const result = await active.done;
    assert.deepEqual(f.interruptions, ['media_track_muted']);
    assert.equal(result.metadata.audioIntegrity, 'partial');
    assert.equal(result.metadata.endReason, 'media_track_muted');
    f.encoder().data([99]); assert.deepEqual([...result.bytes], [7, 4, 2]);
    assert.equal(active.stop(), active.done);
  });
  test(name + ' / native start exception closes input and preserves the precise native error', () => {
    const f = fixture(create, { throwStart: true });
    assert.throws(() => f.start(), { code: 'NotSupportedError' });
    assert.equal(f.track.readyState, 'ended');
  });
  test(name + ' / late start after intentional cancellation never resolves readiness or restarts the clock', async () => {
    const f = fixture(create, { nativeStart: false }); const active = f.start({ waitForStart: true });
    const ready = assert.rejects(active.ready, { code: 'START_INTERRUPTED' });
    const done = active.stop('user_cancelled'); f.time(5000); f.encoder().dispatchEvent(new Event('start'));
    await ready; const result = await done;
    assert.equal(active.monotonicStartedAt, null); assert.equal(active.elapsed(), 0);
    assert.equal(result.metadata.endReason, 'user_cancelled'); assert.equal(result.metadata.durationMs, 1);
  });
  test(name + ' / start and stop watchdogs settle unknown native completion without inventing playable bytes', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fixture(create, { nativeStart: false, nativeStop: false });
    const active = f.start({ waitForStart: true }); const ready = assert.rejects(active.ready, { code: 'START_INTERRUPTED' });
    t.mock.timers.tick(5000); await ready;
    assert.deepEqual(f.interruptions, ['recorder_error']); assert.equal(f.track.readyState, 'ended');
    t.mock.timers.tick(5000); const result = await active.done;
    assert.equal(result.bytes.byteLength, 0); assert.equal(result.metadata, null);
    assert.equal(active.active, false);
    t.mock.timers.reset();
  });
}

test('TypeScript error mapping returns an existing coded thrown value unchanged', () => {
  const original = { code: 'INPUT_CHANGED', message: 'source', details: { preserved: true } };
  assert.equal(recordingError(original), original);
  assert.equal(recordingError(null).code, 'RECORDER_ERROR');
});
test('TypeScript inspection never mutates original bytes and preserves the decode result semantics', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
  const bytes = new Uint8Array([1, 2, 3]);
  try {
    Object.defineProperty(globalThis, 'OfflineAudioContext', { configurable: true, value: class {
      async decodeAudioData(buffer) { new Uint8Array(buffer).fill(0); return { length: 48, numberOfChannels: 1, duration: .001 }; }
    } });
    assert.deepEqual(await inspectRecordedAudio(bytes, 'audio/webm'), { playable: true, decodedDurationMs: 1 });
    assert.deepEqual([...bytes], [1, 2, 3]);
    assert.deepEqual(await inspectRecordedAudio(new Uint8Array(), 'audio/webm'), { playable: false, decodedDurationMs: null });
  } finally {
    if (previous) Object.defineProperty(globalThis, 'OfflineAudioContext', previous); else delete globalThis.OfflineAudioContext;
  }
});

test('short MP4 probe flushes on stop and permits exactly one longer probe when early media cannot be decoded', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const samples = [], tracks = [];
  class Recorder extends EventTarget {
    static isTypeSupported(type) { return type === 'audio/mp4'; }
    mimeType = 'audio/mp4';
    state = 'inactive';
    start() { this.state = 'recording'; this.started = Date.now(); queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    stop() {
      this.state = 'inactive';
      samples.push(Date.now() - this.started);
      queueMicrotask(() => {
        const data = new Event('dataavailable');
        data.data = new Blob([Uint8Array.of(samples.length)], { type: this.mimeType });
        this.dispatchEvent(data); this.dispatchEvent(new Event('stop'));
      });
    }
  }
  const recorder = createAudioRecorder({ secure:true, Recorder, inputPreference:() => null,
    mediaDevices: { getUserMedia: async () => {
      const track = Object.assign(new EventTarget(), {readyState:'live', stop() { this.readyState = 'ended'; }});
      tracks.push(track); return { getTracks:() => [track], getAudioTracks:() => [track] };
    } },
    inspect: async bytes => ({ playable: bytes[0] === 2, decodedDurationMs: bytes[0] === 2 ? 1000 : null })
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const preparing = recorder.prepare(() => true); await settle();
  t.mock.timers.tick(249); await settle(); assert.deepEqual(samples, []);
  t.mock.timers.tick(1); await settle(); assert.deepEqual(samples, [250]);
  t.mock.timers.tick(999); await settle(); assert.deepEqual(samples, [250]);
  t.mock.timers.tick(1); await preparing; assert.deepEqual(samples, [250, 1000]);
  assert.deepEqual(tracks.map(track => track.readyState), ['ended', 'ended']);
});
