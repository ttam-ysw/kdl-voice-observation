import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { canonicalParameters, signIflytekParameters, IFLYTEK_TIMING_MAPPING } from '../backend/m028-iflytek-protocol.mjs';
import { buildIflytekRealtimeUrl, createIflytekResultDecoder, createIflytekRealtimeAdapter } from '../backend/m028-iflytek-realtime.mjs';
import { createIflytekVoiceprintAdapter, validateIflytekVoiceprintPcm } from '../backend/m028-iflytek-voiceprint.mjs';

const credentials = { appId: 'fictional-app', accessKeyId: 'fictional-key', accessKeySecret: 'fictional-secret' };
const fixedNow = () => Date.parse('2026-10-11T00:00:00Z');
const code = (error, expected, unknown) => error.code === expected && (unknown === undefined || error.outcomeUnknown === unknown);
const frame = ({ segment = 0, final = true, bg = 1000, ed = 2500, words = [{ w: '我传球', rl: 1, wb: 0, we: 150 }], last = false } = {}) => JSON.stringify({
  msg_type: 'result', res_type: 'asr', data: { seg_id: segment, ls: last,
    cn: { st: { type: final ? '0' : '1', bg, ed, rt: [{ ws: words.map(({ wb, we, ...candidate }) => ({ wb, we, cw: [candidate] })) }] } } },
});

test('signatures encode all parameter characters and never force registered-role matching', () => {
  const parameters = { z: '尾 !*()', a: '2026-10-11T08:00:00+0800', blank: '', signature: 'ignored' };
  const canonical = 'a=2026-10-11T08%3A00%3A00%2B0800&z=%E5%B0%BE%20%21%2A%28%29';
  assert.equal(canonicalParameters(parameters), canonical);
  assert.equal(signIflytekParameters(parameters, 'fake'), createHmac('sha1', 'fake').update(canonical).digest('base64'));
  const url = new URL(buildIflytekRealtimeUrl({ ...credentials, connectionId: 'stream-a', featureIds: ['feature-a'], now: fixedNow() }));
  assert.equal(url.protocol, 'wss:'); assert.equal(url.searchParams.get('eng_spk_match'), '0');
  assert.equal(url.searchParams.get('role_type'), '2'); assert.equal(url.searchParams.get('feature_ids'), 'feature-a');
  assert.equal(url.searchParams.get('utc'), '2026-10-11T00:00:00+0000');
  assert.ok(!url.href.includes(credentials.accessKeySecret));
  assert.throws(() => buildIflytekRealtimeUrl({ ...credentials, featureIds: ['x', 'x'] }), error => code(error, 'IFLYTEK_INVALID_FEATURES'));
});

test('decoder preserves provider text, Unicode locations, time mapping and unknown speech quality', () => {
  const decoder = createIflytekResultDecoder({ connectionId: 'stream-a', offsetMs: 60000 });
  const result = decoder.decode(frame({ words: [{ w: '我😀', rl: 1, wb: 0, we: 80 }, { w: '传球', rl: 0, wb: 80, we: 150 }] }));
  assert.equal(result.text, '我😀传球'); assert.equal(result.words[1].start, 2);
  assert.equal(result.startMs, 61000); assert.equal(result.endMs, 62500);
  assert.equal(result.turns.length, 1); assert.equal(result.turns[0].speakerKey, 'stream-a:role:1');
  assert.deepEqual(result.quality, { clarity: 'unknown', overlap: 'unknown', effectiveVoiceMs: null });
  assert.equal(result.timingMapping, IFLYTEK_TIMING_MAPPING);
  assert.deepEqual(result.rawTiming, { bg: 1000, ed: 2500, offsetMs: 60000 });
  assert.equal(result.revision, false);
  assert.equal(decoder.decode(frame({ words: [{ w: '我😀', rl: 1, wb: 0, we: 80 }, { w: '传球', rl: 0, wb: 80, we: 150 }] })).revision, false);
});

test('partial speaker changes do not contaminate final continuation or other connections', () => {
  const decoder = createIflytekResultDecoder({ connectionId: 'stream-a' });
  decoder.decode(frame());
  decoder.decode(frame({ segment: 1, final: false, words: [{ w: '临时', rl: 2 }] }));
  const result = decoder.decode(frame({ segment: 1, words: [{ w: '继续', rl: 0, wb: 0, we: 100 }] }));
  assert.equal(result.turns[0].speakerKey, 'stream-a:role:1');
  const next = createIflytekResultDecoder({ connectionId: 'stream-b' }).decode(frame({ words: [{ w: '继续', rl: 0 }] }));
  assert.equal(next.turns[0].speakerKey, null);
  assert.equal(decoder.decode(frame({ segment: 2, words: [{ w: '陌生', rl: 'feature-from-provider' }] })).turns[0].speakerKey, null);
});

test('revisions retain the first role context and do not overwrite finalized source claims', () => {
  const decoder = createIflytekResultDecoder({ connectionId: 'stream-a' });
  const first = decoder.decode(frame());
  const revision = decoder.decode(frame({ words: [{ w: '改写', rl: 2, wb: 0, we: 100 }] }));
  assert.equal(revision.revision, true); assert.equal(first.text, '我传球');
  const next = decoder.decode(frame({ segment: 1, words: [{ w: '继续', rl: 0 }] }));
  assert.equal(next.turns[0].speakerKey, 'stream-a:role:1');
});

test('different speakers split turns; invalid word time never becomes a plausible source range', () => {
  const decoder = createIflytekResultDecoder({ connectionId: 'stream-a' });
  const result = decoder.decode(frame({ words: [{ w: '问', rl: 1, wb: 0, we: 20 }, { w: '答', rl: 2, wb: 100, we: 500 }] }));
  assert.equal(result.turns.length, 2); assert.equal(result.turns[0].startMs, 1000);
  assert.equal(result.turns[1].startMs, null); assert.equal(result.words[1].raw.we, 500);
  assert.equal(decoder.decode(frame({ segment: 1, final: false, ed: 0 })).startMs, null);
  const punctuated = decoder.decode(frame({ segment: 2, words: [{ w: '答', rl: 2, wb: 0, we: 100 }, { w: '。', wp: 'p', wb: 100, we: 100 }] }));
  assert.equal(punctuated.turns[0].endMs, 2000); assert.equal(punctuated.turns[0].text, '答。');
});

test('decoder supports documented handshake shapes and refuses malformed data without echoing provider text', () => {
  const decoder = createIflytekResultDecoder({ connectionId: 'stream-a' });
  assert.equal(decoder.decode(JSON.stringify({ msg_type: 'action', data: { sessionId: 'provider-session' } })).sessionId, 'provider-session');
  assert.equal(decoder.decode(JSON.stringify({ action: 'started', code: '0', sid: 'rta@session' })).sessionId, 'rta@session');
  assert.deepEqual(decoder.decode(JSON.stringify({ action: 'error', code: '35002', desc: 'PRIVATE: arbitrary upstream error' })),
    { type: 'error', code: 'IFLYTEK_PROVIDER_ERROR', providerCode: '35002', outcomeUnknown: true });
  assert.throws(() => decoder.decode('{secret'), error => error.message === 'IFLYTEK_INVALID_RESPONSE');
  assert.throws(() => decoder.decode(frame({ segment: -1 })), error => code(error, 'IFLYTEK_INVALID_RESPONSE'));
});

test('current official large-model result example keeps unknown first role and complete original event', () => {
  const raw = { msg_type: 'result', res_type: 'asr', data: { seg_id: 0, cn: { st: {
    rt: [{ ws: [{ cw: [{ w: '项', wp: 'n', rl: 0, lg: 'cn' }], wb: 15, we: 64 },
      { cw: [{ w: '兽', wp: 'n', lg: 'cn' }], wb: 65, we: 95 },
      { cw: [{ w: '南', wp: 'n', lg: 'cn' }], wb: 96, we: 147 }] }], bg: 930, type: '0', ed: 2590,
  } }, ls: false } };
  const decoded = createIflytekResultDecoder({ connectionId: 'official-example' }).decode(JSON.stringify(raw));
  assert.equal(decoded.text, '项兽南'); assert.equal(decoded.final, true); assert.equal(decoded.isLast, false);
  assert.equal(decoded.turns[0].speakerKey, null); assert.equal(decoded.words[0].startMs, 1080);
  assert.equal(decoded.words[2].endMs, 2400); assert.deepEqual(decoded.raw, raw);
  const url = new URL(buildIflytekRealtimeUrl({ ...credentials, connectionId: 'official-example', now: fixedNow() }));
  assert.equal(url.pathname, '/ast/communicate/v1'); assert.equal(url.searchParams.get('lang'), 'autodialect');
  assert.equal(url.searchParams.has('model'), false); assert.equal(url.searchParams.has('feature_ids'), false);
});

class FakeSocket extends EventTarget {
  static instances = [];
  constructor(url) {
    super(); this.url = url; this.frames = []; this.bufferedAmount = 0; FakeSocket.instances.push(this);
    queueMicrotask(() => this.message({ msg_type: 'action', data: { sessionId: 'fake-session' } }));
  }
  message(data) { this.dispatchEvent(new MessageEvent('message', { data: typeof data === 'string' ? data : JSON.stringify(data) })); }
  send(data) {
    this.frames.push(typeof data === 'string' ? data : Buffer.from(data));
    if (typeof data === 'string') queueMicrotask(() => this.message(frame({ last: true })));
  }
  close() { this.closed = true; this.dispatchEvent(new Event('close')); }
}

test('both factories are disabled even when credentials and transport exist', async () => {
  let calls = 0;
  class NeverSocket { constructor() { calls++; } }
  const realtime = createIflytekRealtimeAdapter({ ...credentials, WebSocketImpl: NeverSocket });
  const voice = createIflytekVoiceprintAdapter({ ...credentials, fetcher: async () => { calls++; } });
  assert.equal(realtime.available, false); assert.equal(voice.available, false);
  await assert.rejects(realtime.openStream(), error => code(error, 'IFLYTEK_UNAVAILABLE'));
  await assert.rejects(voice.register({ pcm: Buffer.alloc(320000) }), error => code(error, 'IFLYTEK_UNAVAILABLE'));
  await assert.rejects(voice.delete({ featureIds: ['fake'] }), error => code(error, 'IFLYTEK_UNAVAILABLE'));
  assert.equal(calls, 0);
});

test('realtime fake transport paces copied PCM, persists callbacks and uses provider session to finish', async () => {
  let clock = 0; const delays = [], events = [];
  const adapter = createIflytekRealtimeAdapter({ ...credentials, enabled: true, WebSocketImpl: FakeSocket, now: fixedNow,
    clock: () => clock, sleep: async ms => { delays.push(ms); clock += ms; } });
  const stream = await adapter.openStream({ connectionId: 'fake-stream', offsetMs: 400, onEvent: async event => events.push(event) });
  const input = Buffer.alloc(2560, 4); await stream.sendPcm(input);
  const result = await stream.finish(), socket = FakeSocket.instances.at(-1);
  assert.deepEqual(delays, [40]); assert.equal(result.sentAudioMs, 80); assert.equal(stream.state, 'ended');
  assert.equal(input[0], 4); assert.equal(socket.frames[0][0], 4);
  assert.deepEqual(JSON.parse(socket.frames[2]), { end: true, sessionId: 'fake-session' });
  assert.equal(events[1].startMs, 1400); assert.equal(socket.closed, true);
  await assert.rejects(stream.sendPcm(input), error => code(error, 'IFLYTEK_STREAM_NOT_READY'));
});

test('connection failure is sanitized and never reconnects or resends', async () => {
  let calls = 0;
  class FailedSocket extends FakeSocket {
    constructor(url) { super(url); calls++; }
    send() { throw Error('https://signed-secret-url'); }
  }
  const stream = await createIflytekRealtimeAdapter({ ...credentials, enabled: true, WebSocketImpl: FailedSocket }).openStream({ connectionId: 'failed-stream' });
  await assert.rejects(stream.sendPcm(Buffer.alloc(1280)), error => error.message === 'IFLYTEK_SEND_FAILED' && error.outcomeUnknown);
  assert.equal(calls, 1); assert.equal(stream.state, 'failed');
  await assert.rejects(stream.finish(), error => code(error, 'IFLYTEK_SEND_FAILED'));
});

test('failed final-text persistence cannot be reported as a finished interview stream', async () => {
  const stream = await createIflytekRealtimeAdapter({ ...credentials, enabled: true, WebSocketImpl: FakeSocket }).openStream({
    connectionId: 'save-failed-stream', onEvent: async event => { if (event.type === 'transcript') throw Error('private persistence failure'); },
  });
  await stream.sendPcm(Buffer.alloc(1280));
  await assert.rejects(stream.finish(), error => code(error, 'IFLYTEK_EVENT_SAVE_FAILED', true));
  assert.equal(stream.state, 'failed');
});

test('incomplete connection and final-result timeouts remain unknown without hidden retries', async () => {
  let connections = 0;
  class SilentSocket extends EventTarget { constructor() { super(); connections++; } close() {} }
  await assert.rejects(createIflytekRealtimeAdapter({ ...credentials, enabled: true, WebSocketImpl: SilentSocket, handshakeTimeoutMs: 5 })
    .openStream({ connectionId: 'silent' }), error => code(error, 'IFLYTEK_HANDSHAKE_TIMEOUT', true));
  assert.equal(connections, 1);
  class NoFinalSocket extends FakeSocket { send(data) { this.frames.push(data); } }
  const stream = await createIflytekRealtimeAdapter({ ...credentials, enabled: true, WebSocketImpl: NoFinalSocket, finishTimeoutMs: 5 })
    .openStream({ connectionId: 'no-final' });
  await stream.sendPcm(Buffer.alloc(1280));
  await assert.rejects(stream.finish(), error => code(error, 'IFLYTEK_FINISH_TIMEOUT', true));
  assert.equal(stream.state, 'failed');
});

test('voiceprint duration derives from PCM bytes with inclusive 10 and 60 second boundaries', () => {
  assert.equal(validateIflytekVoiceprintPcm(Buffer.alloc(320000)).durationMs, 10000);
  assert.equal(validateIflytekVoiceprintPcm(Buffer.alloc(1920000)).durationMs, 60000);
  assert.throws(() => validateIflytekVoiceprintPcm(Buffer.alloc(319998)), error => code(error, 'IFLYTEK_VOICEPRINT_DURATION'));
  assert.throws(() => validateIflytekVoiceprintPcm(Buffer.alloc(1920002)), error => code(error, 'IFLYTEK_INVALID_PCM'));
  const wav = Buffer.alloc(320000); wav.write('RIFF');
  assert.throws(() => validateIflytekVoiceprintPcm(wav), error => code(error, 'IFLYTEK_INVALID_PCM'));
});

test('voiceprint registration/update/delete use only dedicated official endpoints and signed JSON', async () => {
  const requests = [];
  const adapter = createIflytekVoiceprintAdapter({ ...credentials, enabled: true, now: fixedNow, uuid: () => 'request-id',
    fetcher: async (url, options) => {
      requests.push({ url, options });
      const action = new URL(url).pathname.split('/').at(-1);
      return new Response(JSON.stringify({ code: '000000', data: JSON.stringify(action === 'delete' ? {} : { status: 1, feature_id: 'feature-1' }) }));
    } });
  const pcm = Buffer.alloc(320000, 7);
  assert.equal((await adapter.register({ pcm, uid: 'student-stable-id' })).featureId, 'feature-1');
  await adapter.update({ pcm, featureId: 'feature-1' }); await adapter.delete({ featureIds: ['feature-1'] });
  assert.equal(requests.length, 3); assert.equal(pcm[0], 7);
  for (const { url, options } of requests) {
    assert.equal(new URL(url).hostname, 'office-api-personal-dx.iflyaisol.com');
    assert.equal(options.redirect, 'error'); assert.equal(options.method, 'POST');
    const parameters = Object.fromEntries(new URL(url).searchParams);
    assert.equal(options.headers.signature, signIflytekParameters(parameters, credentials.accessKeySecret));
    assert.ok(!JSON.stringify(options).includes(credentials.accessKeySecret));
  }
  assert.equal(JSON.parse(requests[0].options.body).audio_type, 'raw');
  assert.deepEqual(JSON.parse(requests[2].options.body), { feature_ids: ['feature-1'] });
});

test('voiceprint failures remain unknown or rejected and never trigger a paid retry', async () => {
  for (const [fetcher, expected, unknown] of [
    [async () => { throw Error('secret-key-provider-url'); }, 'IFLYTEK_VOICEPRINT_NETWORK', true],
    [async () => new Response('not-json'), 'IFLYTEK_VOICEPRINT_RESPONSE_UNKNOWN', true],
    [async () => new Response(JSON.stringify({ code: 'error', desc: 'secret' })), 'IFLYTEK_VOICEPRINT_REJECTED', false],
    [async () => new Response('{}', { status: 500 }), 'IFLYTEK_VOICEPRINT_HTTP', true],
    [async () => new Response(JSON.stringify({ code: '000000', data: '{"status":1}' })), 'IFLYTEK_VOICEPRINT_RESPONSE_UNKNOWN', true],
  ]) {
    let calls = 0;
    const adapter = createIflytekVoiceprintAdapter({ ...credentials, enabled: true, fetcher: async (...args) => { calls++; return fetcher(...args); } });
    await assert.rejects(adapter.register({ pcm: Buffer.alloc(320000) }), error => error.message === expected && error.outcomeUnknown === unknown);
    assert.equal(calls, 1);
  }
});

test('invalid or excessively large data is blocked before network and oversized responses are unknown', async () => {
  let calls = 0;
  const adapter = createIflytekVoiceprintAdapter({ ...credentials, enabled: true, fetcher: async () => { calls++; return new Response('x'.repeat(65537)); } });
  await assert.rejects(adapter.register({ pcm: Buffer.alloc(10) }), error => code(error, 'IFLYTEK_VOICEPRINT_DURATION'));
  await assert.rejects(adapter.delete({ featureIds: ['a', 'a'] }), error => code(error, 'IFLYTEK_INVALID_FEATURES'));
  assert.equal(calls, 0);
  await assert.rejects(adapter.register({ pcm: Buffer.alloc(320000) }), error => code(error, 'IFLYTEK_VOICEPRINT_RESPONSE_UNKNOWN', true));
  assert.equal(calls, 1);
});
