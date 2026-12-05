import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createOnlineInterviewSync } from '../frontend-pilot/src/services/interview-sync.ts';
import { createInterviewSpeech, interviewPcmWav } from '../backend/core/interview-speech.mts';
import { createIflytekRealtimeAdapter } from '../backend/core/iflytek-realtime.mts';

const settle = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
const sha = value => createHash('sha256').update(value).digest('hex');
const response = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const speechReply = { schema: 'kdl.interview.speech.v1', available: true, voiceprintAvailable: false };
function syncFixture(t) {
  const calls = [];
  const sync = createOnlineInterviewSync({ classId: 'fictional-class', memberId: 'alice', deviceId: 'fictional-phone', getCsrfToken: () => 'fictional-csrf',
    fetcher: async (path, options) => new Promise(resolve => calls.push({ path, options, resolve })) });
  t.after(() => sync.stop());
  return { sync, calls };
}

test('speech HTTP waits beyond the ordinary 15 s for the original completed receipt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = syncFixture(t); let settled = false;
  const request = f.sync.speechRequest({ action: 'append', interviewId: 'interview-a', operationId: 'original-append' }).finally(() => { settled = true; });
  await settle(); assert.equal(f.calls.length, 1);
  t.mock.timers.tick(15001); await settle();
  assert.equal(settled, false); assert.equal(f.calls[0].options.signal.aborted, false);
  f.calls[0].resolve(response(speechReply)); assert.deepEqual(await request, speechReply);
  assert.equal(f.calls.length, 1);
});

test('speech HTTP becomes unknown at its explicit 90 s deadline without retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = syncFixture(t);
  const request = f.sync.speechRequest({ action: 'finish', interviewId: 'interview-a', operationId: 'original-finish' });
  const rejected = assert.rejects(request, error => error.code === 'INTERVIEW_SYNC_TIMEOUT' && error.uncertain === true);
  await settle(); t.mock.timers.tick(89999); await settle(); assert.equal(f.calls[0].options.signal.aborted, false);
  t.mock.timers.tick(1); await rejected;
  assert.equal(f.calls[0].options.signal.aborted, true); assert.equal(f.calls.length, 1);
  f.calls[0].resolve(response(speechReply));
});

test('ordinary interview GET keeps the 15 s deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = syncFixture(t), request = f.sync.getOutline();
  const rejected = assert.rejects(request, error => error.code === 'INTERVIEW_SYNC_TIMEOUT' && error.uncertain === false);
  await settle(); t.mock.timers.tick(15000); await rejected;
  assert.equal(f.calls[0].options.signal.aborted, true); assert.equal(f.calls.length, 1);
  f.calls[0].resolve(response({ schema: 'kdl.interview.v1', outline: { questions: [] } }));
});

function backendFixture(t) {
  const db = new DatabaseSync(':memory:'), turns = [], flags = { failSave: false, delaySend: undefined, failureCode: undefined, authorized: true }; let clock = 0, socket, liveStream;
  const frame = ({ final = true, last = false, text = '虚构访谈首文' } = {}) => ({ msg_type: 'result', res_type: 'asr',
    data: { seg_id: 0, ls: last, cn: { st: { type: final ? '0' : '1', bg: 0, ed: 1000,
      rt: [{ ws: [{ wb: 0, we: 100, cw: [{ w: text, rl: 1 }] }] }] } } } });
  class FakeSocket extends EventTarget {
    bufferedAmount = 0; frames = [];
    constructor() { super(); socket = this; queueMicrotask(() => this.message({ msg_type: 'action', data: { sessionId: 'fictional-session' } })); }
    message(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
    send(data) { this.frames.push(typeof data === 'string' ? data : Buffer.from(data)); if (typeof data === 'string') queueMicrotask(() => this.message(frame({ last: true }))); }
    close() { this.dispatchEvent(new Event('close')); }
  }
  const adapter = createIflytekRealtimeAdapter({ enabled: true, appId: 'fictional-app', accessKeyId: 'fictional-key', accessKeySecret: 'fictional-secret',
    WebSocketImpl: FakeSocket, clock: () => clock, sleep: async ms => { clock += ms; } });
  const session = { id: 'interview-a', classId: 'fictional-class', authorId: 'alice', turns };
  const host = { db, now: () => Date.parse('2026-10-24T01:00:00Z'), transact: fn => { db.exec('BEGIN'); try { const value = fn(); db.exec('COMMIT'); return value; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    authorize: () => { if (!flags.authorized) throw Error('fixture denied'); return session; }, view: () => structuredClone(session), profiles: () => [],
    chunks: () => [{ id: 'original-a', segmentId: 'segment-a', startMs: 0, endMs: 10000 }],
    transcript: (_actor, _class, _interview, turn) => { if (flags.failSave) throw Error('private save detail'); turns.push(structuredClone(turn)); },
    identityAllowed: () => false, referencesValid: () => false, changed() {}, bind: () => false };
  const engine = createInterviewSpeech(host, { realtime: { available: true, async openStream(input) {
    liveStream = await adapter.openStream(input);
    return { get state() { return liveStream.state; }, get failureCode() { return flags.failureCode ?? liveStream.failureCode; },
      async sendPcm(bytes) { if (flags.delaySend) await flags.delaySend; return liveStream.sendPcm(bytes); }, finish: () => liveStream.finish(), close: () => liveStream.close() };
  } },
    isv: { available: false }, limits: { audioMs: 60000, voiceprintRequests: 0 }, authorization: { id: 'fictional-grant', approvalRef: 'fixture-only', expiresAt: '2027-01-01T00:00:00Z' },
    matchThreshold: 0.8, matchMargin: 0.1, allowStitchedSamples: false });
  t.after(() => { engine.close(); db.close(); });
  const speech = (action, extra = {}) => engine.speech('alice', { schema: 'kdl.interview.speech.v1', action, classId: 'fictional-class', interviewId: 'interview-a', operationId: randomUUID(), ...extra });
  return { db, flags, turns, frame, get socket() { return socket; }, get liveStream() { return liveStream; }, speech,
    start: () => speech('start', { streamId: 'stream-a', segmentId: 'segment-a', offsetMs: 0 }),
    append: (sequence = 1) => { const bytes = Buffer.from(interviewPcmWav(Buffer.alloc(64000)));
      return speech('append', { streamId: 'stream-a', sequence, startMs: (sequence - 1) * 2000, endMs: sequence * 2000,
        sha256: sha(bytes), audioBase64: bytes.toString('base64'), chunkIds: ['original-a'] }); } };
}

test('append completion does not imply a first final; partial stays ephemeral and later final persists', async t => {
  const f = backendFixture(t); await f.start(); const appended = await f.append();
  assert.equal(appended.operation.state, 'completed'); assert.equal(appended.stream.state, 'open'); assert.equal(appended.interview.turns.length, 0);
  f.socket.message(f.frame({ final: false })); await settle(); assert.equal(f.turns.length, 0);
  f.socket.message(f.frame()); await settle(); assert.equal(f.turns.length, 1); assert.equal(f.turns[0].text, '虚构访谈首文');
  const result = await f.speech('finish', { streamId: 'stream-a' }); assert.equal(result.stream.state, 'completed');
});

test('recover persists an idle socket failure without changing completed receipts, sources or usage', async t => {
  const f = backendFixture(t), started = await f.start(); await f.append(); f.socket.close(); await settle();
  assert.equal(f.liveStream.state, 'failed');
  const beforeRows = ['interview_speech_operations', 'interview_speech_frames', 'interview_speech_usage'].map(table => f.db.prepare(`SELECT * FROM ${table}`).all());
  const before = await f.speech('recover', { streamId: 'stream-a', operationId: started.operation.id });
  assert.equal(before.stream.state, 'unknown'); assert.equal(before.stream.errorCode, 'IFLYTEK_CONNECTION_CLOSED');
  assert.equal(before.operation.state, 'completed');
  assert.equal(JSON.parse(f.db.prepare('SELECT data FROM interview_speech_streams').get().data).state, 'unknown');
  const afterRows = ['interview_speech_operations', 'interview_speech_frames', 'interview_speech_usage'].map(table => f.db.prepare(`SELECT * FROM ${table}`).all());
  assert.deepEqual(afterRows, beforeRows);
  await assert.rejects(f.append(2), error => error.code === 'ONLINE_INTERVIEW_NOT_READY');
});

test('recover exposes failed final persistence immediately with only its safe error code', async t => {
  const f = backendFixture(t), started = await f.start(); await f.append(); f.flags.failSave = true;
  f.socket.message(f.frame()); await settle(); assert.equal(f.liveStream.state, 'failed');
  const after = await f.speech('recover', { streamId: 'stream-a', operationId: started.operation.id });
  assert.equal(after.stream.state, 'unknown'); assert.equal(after.stream.errorCode, 'IFLYTEK_EVENT_SAVE_FAILED');
  assert.equal(f.turns.length, 0); assert.doesNotMatch(JSON.stringify(after), /private save detail|fictional-secret/);
});

test('failure reconciliation leaves a running operation to its original settlement', async t => {
  const f = backendFixture(t), started = await f.start(); await f.append();
  let release; f.flags.delaySend = new Promise(resolve => { release = resolve; });
  const pending = f.append(2); await settle(); f.socket.close(); await settle();
  const current = await f.speech('recover', { streamId: 'stream-a', operationId: started.operation.id });
  assert.equal(current.stream.state, 'open'); assert.ok(current.stream.pendingOperationId);
  assert.equal(JSON.parse(f.db.prepare('SELECT data FROM interview_speech_operations WHERE operation_id=?').get(current.stream.pendingOperationId).data).state, 'running');
  release(); const result = await pending;
  assert.equal(result.operation.state, 'unknown'); assert.equal(result.stream.errorCode, 'IFLYTEK_CONNECTION_CLOSED');
});

test('unknown failure strings are replaced by a fixed code and saved final text survives', async t => {
  const f = backendFixture(t); await f.start(); await f.append(); f.socket.message(f.frame()); await settle();
  const first = structuredClone(f.turns); f.flags.failureCode = 'IFLYTEK_PRIVATE_ACCOUNT_VALUE'; f.socket.close();
  const result = await f.speech('status', { streamId: 'stream-a' });
  assert.equal(result.stream.errorCode, 'SPEECH_CONNECTION_TERMINATED'); assert.deepEqual(f.turns, first);
  assert.doesNotMatch(JSON.stringify(result), /IFLYTEK_PRIVATE_ACCOUNT_VALUE/);
});

test('another owner or unauthorized reader cannot persist this connection failure', async t => {
  const f = backendFixture(t); await f.start(); await f.append(); f.socket.close(); f.flags.authorized = false;
  await assert.rejects(f.speech('status', { streamId: 'stream-a' }), /fixture denied/);
  const stored = JSON.parse(f.db.prepare('SELECT data FROM interview_speech_streams').get().data);
  assert.equal(stored.state, 'open'); stored.owner.id = 'different-owner';
  f.db.prepare('UPDATE interview_speech_streams SET data=?').run(JSON.stringify(stored)); f.flags.authorized = true;
  assert.equal((await f.speech('status', { streamId: 'stream-a' })).stream.state, 'open');
});
