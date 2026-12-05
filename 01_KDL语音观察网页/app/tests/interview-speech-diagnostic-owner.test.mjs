import test from 'node:test';
import assert from 'node:assert/strict';
import { createInterviewTranscriptionOwner } from '../frontend-pilot/src/services/interview-iflytek.ts';
import { interviewWave } from '../frontend-pilot/src/services/interview-pcm.ts';
import { createInterviewSession, interviewHash } from '../fusion/interview-session.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
async function settle() { for (let n = 0; n < 20; n++) await tick(); }
async function fixture(t) {
  let session = createInterviewSession({ id: 'diagnostic-interview', classId: 'fictional-class', observerId: 'alice' });
  session.segments = [{ id: 'segment-a', startMs: 0, endMs: 10000, startedAt: session.createdAt, state: 'open', chunkCount: 1 }];
  const blob = new Blob(['FICTIONAL_ORIGINAL'], { type: 'audio/webm' });
  const chunk = { id: 'original-a', segmentId: 'segment-a', sequence: 1, startMs: 0, endMs: 10000, blob, sha256: await interviewHash(blob), byteLength: blob.size };
  const calls = [], streams = new Map(), operations = new Set(), flags = { delaySync: undefined, delayAppend: undefined, delaySendingReadback: undefined, delayFinishReadback: undefined, nextReadGate: undefined, syncCount: 0,
    readError: false, chunkError: false, syncError: false, appendError: false, writeReplyError: false, appendAccepted: false,
    writes: 0, chunkReads: 0, chunkOptions: [], boundaries: [], remote: null, strictOperations: false, missingRecover: 0 };
  const store = { async get() { if (flags.readError) throw Error('private disk detail'); const gate = flags.nextReadGate; flags.nextReadGate = undefined; if (gate) await gate; return structuredClone(session); },
    async getChunks(_id, options) { flags.chunkReads++; flags.chunkOptions.push(options); if (flags.chunkError) throw Error('private audio detail'); return [chunk]; },
    async updateSession(_id, change) {
      if (flags.writeReplyError && flags.appendAccepted) throw Error('private write detail'); flags.writes++; session = change(structuredClone(session));
      if (flags.delaySendingReadback && session.iflytekSpeech?.pieces.some(piece => piece.state === 'sending')) await flags.delaySendingReadback;
      if (flags.delayFinishReadback && session.iflytekSpeech?.streams.some(stream => stream.finishRequested)) await flags.delayFinishReadback;
      return structuredClone(session);
    } };
  const strategy = { classId: session.classId,
    async syncAudio(_session, _store, boundary) { flags.syncCount++; flags.boundaries.push(boundary); if (flags.syncError) throw Error('private account detail'); if (flags.delaySync) await flags.delaySync; },
    async speechRequest(request) {
      calls.push(structuredClone(request));
      if (['start','append','finish'].includes(request.action)) operations.add(request.operationId);
      if (request.action === 'recover' && flags.strictOperations && !operations.has(request.operationId)) {
        flags.missingRecover++; throw Object.assign(Error('ONLINE_INTERVIEW_NOT_FOUND'), { code: 'ONLINE_INTERVIEW_NOT_FOUND', status: 404 });
      }
      if (request.action === 'start') streams.set(request.streamId, { id: request.streamId, state: 'prepared', nextSequence: 1 });
      const stream = streams.get(request.streamId);
      if (request.action === 'append') {
        assert.ok(['prepared', 'open'].includes(stream.state)); stream.state = 'open'; stream.nextSequence++; flags.appendAccepted = true;
        if (flags.delayAppend) await flags.delayAppend;
        if (flags.appendError) throw Error('private provider identity');
      }
      if (request.action === 'finish') { if (!['prepared','open'].includes(stream.state)) throw Object.assign(Error('not ready'), { code: 'INTERVIEW_SPEECH_NOT_READY' }); stream.state = 'completed'; }
      return { schema: 'kdl.interview.speech.v1', available: true, voiceprintAvailable: false,
        ...(stream ? { stream: structuredClone(stream) } : {}), operation: { id: request.operationId, action: request.action, state: 'completed' }, ...(flags.remote ? { interview: flags.remote } : {}) };
    } };
  const service = createInterviewTranscriptionOwner({ store, sessionId: session.id, strategy, isCurrent: () => true, changed() {} });
  t.after(async () => { flags.readError = false; flags.writeReplyError = false; await service.destroy(); });
  return { service, store, strategy, calls, flags, streams, chunk, get session() { return session; },
    piece(frame = 0) { return { blob: interviewWave(new Int16Array(32000)), sampleRate: 16000, startFrame: frame, endFrame: frame + 32000, durationMs: 2000 }; } };
}

test('a failed historical stream with no unresolved pieces does not poison a healthy new stream', async t => {
  const f = await fixture(t);
  await f.store.updateSession('', value => ({ ...value, transcriptionProvider: 'iflytek', iflytekSpeech: {
    schema: 'kdl.interview.speech.local.v1', pieces: [], streams: [{ id: 'old-stream', segmentId: 'old-segment', offsetMs: 0,
      startOperationId: 'old-start', finishOperationId: 'old-finish', started: true, finishRequested: false, state: 'failed' }] } }));
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  assert.equal(f.session.iflytekSpeech.streams.at(-1).state, 'prepared');
  assert.equal(f.service.snapshot().status, 'listening');
});

test('recovering a terminal failed stream never attempts another finish', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  f.streams.get(f.session.iflytekSpeech.streams[0].id).state = 'failed';
  await f.service.recover(); await f.service.finishSegment();
  assert.equal(f.calls.filter(call => call.action === 'finish').length, 0);
  assert.equal(f.service.snapshot().notice, '当前转写未成功，请核对已有转写。');
});

test('a durable wakeup during an active pump drains newly ready PCM without another event', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  let release; f.flags.delaySync = new Promise(resolve => { release = resolve; });
  await f.service.piece('segment-a', 0, f.piece()); await settle(); assert.equal(f.flags.syncCount, 1);
  await f.service.piece('segment-a', 0, f.piece(32000)); f.service.notifyDurable();
  release(); await f.service.idle(); await settle();
  assert.equal(f.calls.filter(call => call.action === 'append').length, 2);
  assert.deepEqual(f.session.iflytekSpeech.pieces.map(piece => piece.state), ['sent', 'sent']);
});

for (const state of ['ready', 'sending', 'unknown']) test(`historical ${state} PCM remains visible after a new healthy start`, async t => {
  const f = await fixture(t), audio = f.piece().blob;
  await f.store.updateSession('', value => ({ ...value, transcriptionProvider: 'iflytek', iflytekSpeech: {
    schema: 'kdl.interview.speech.local.v1', streams: [{ id: 'old-stream', segmentId: 'old-segment', offsetMs: 0,
      startOperationId: 'old-start', finishOperationId: 'old-finish', started: true, finishRequested: false, state: 'failed' }], pieces: [{
      id: 'old-pcm', operationId: 'old-append', streamId: 'old-stream', segmentId: 'old-segment', sequence: 1,
      startMs: 0, endMs: 2000, sha256: '0'.repeat(64), audio, chunkIds: [], state }] } }));
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  assert.equal(f.service.snapshot().status, 'unknown');
  assert.equal(f.service.snapshot().pendingCount, 1);
  assert.equal(f.service.snapshot().notice, '上段转写仍有未确认内容，请核对已有转写。');
  assert.equal(f.calls.filter(call => call.action === 'append').length, 0);
});

test('a recovered unknown stream remains visible even when it has no PCM pieces', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  f.streams.get(f.session.iflytekSpeech.streams[0].id).state = 'unknown';
  await f.service.recover();
  assert.equal(f.service.snapshot().status, 'unknown');
  assert.equal(f.service.snapshot().notice, '转写结果待核对，请核对已有转写。');
});

test('normal in-flight append does not flicker into an unknown status', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  let release; f.flags.delayAppend = new Promise(resolve => { release = resolve; });
  await f.service.piece('segment-a', 0, f.piece()); await settle();
  assert.equal(f.session.iflytekSpeech.pieces[0].state, 'sending');
  assert.equal(f.service.snapshot().status, 'listening');
  release(); await f.service.idle();
  assert.equal(f.service.snapshot().status, 'listening');
});

test('queued wakeups never replay an unknown append and read-only recovery clears its stale notice', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  let release; f.flags.delayAppend = new Promise(resolve => { release = resolve; }); f.flags.appendError = true;
  await f.service.piece('segment-a', 0, f.piece()); await settle();
  await f.service.piece('segment-a', 0, f.piece(32000)); f.service.notifyDurable(); release(); await f.service.idle();
  assert.equal(f.calls.filter(call => call.action === 'append').length, 1);
  assert.equal(f.service.snapshot().notice, '转写提交结果待核对，请核对已有转写。');
  f.service.notifyDurable(); await f.service.idle();
  assert.equal(f.calls.filter(call => call.action === 'append').length, 1);
  await f.service.recover();
  assert.equal(f.session.iflytekSpeech.pieces[0].state, 'sent');
  assert.equal(f.session.iflytekSpeech.pieces[1].state, 'ready');
  assert.equal(f.calls.filter(call => call.action === 'append').length, 1, 'explicit recovery is read only');
  assert.equal(f.service.snapshot().notice, '实时转写中');
});

for (const [flag, notice] of [
  ['chunkError', '本机原音读取未确认，请先核对原音保存。'],
  ['syncError', '原音共享同步未确认，转写等待原音同步。'],
  ['appendError', '转写提交结果待核对，请核对已有转写。'],
  ['writeReplyError', '转写结果已返回，本机保存未确认，请核对已有转写。'],
]) test(`${flag} has a stage-specific notice without disclosing private error details`, async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 }); f.flags[flag] = true;
  await f.service.piece('segment-a', 0, f.piece()); await f.service.idle();
  assert.equal(f.service.snapshot().notice, notice);
  assert.doesNotMatch(f.service.snapshot().notice, /private|原音继续保存/);
  if (flag === 'writeReplyError') assert.equal(f.service.snapshot().canRetrySave, true);
  if (flag === 'chunkError' || flag === 'syncError') assert.equal(f.calls.filter(call => call.action === 'append').length, 0);
  else assert.equal(f.calls.filter(call => call.action === 'append').length, 1);
});

test('local PCM read failure is reported separately from any provider connection', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 }); f.flags.readError = true;
  f.service.notifyDurable(); await f.service.idle();
  assert.equal(f.service.snapshot().notice, '本机转写音频读取或保存未确认，请重试保存。');
  assert.equal(f.service.snapshot().canRetrySave, true);
  assert.equal(f.calls.filter(call => call.action === 'append').length, 0);
  f.flags.readError = false; await f.service.retrySave();
  assert.equal(f.service.snapshot().canRetrySave, false);
  assert.equal(f.service.snapshot().status, 'listening');
});

test('PCM asks only for its original-audio time range and syncs only the needed sequence', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  await f.service.piece('segment-a', 0, f.piece()); await f.service.idle();
  assert.deepEqual(f.flags.chunkOptions, [{ segmentId: 'segment-a', startMs: 0, endMs: 2000 }]);
  assert.deepEqual(f.flags.boundaries, [{ throughSequence: 1 }]);
  assert.equal(f.calls.filter(call => call.action === 'append').length, 1);
});

test('unchanged recovery is read-only while first-final conflicts and actual revisions remain checked', async t => {
  const f = await fixture(t), at = f.session.createdAt;
  f.flags.remote = { id: f.session.id, classId: f.session.classId, authorId: 'alice', createdAt: at, state: 'recording', revision: 1, outlineRevision: 0, outline: [], lastSequence: 1,
    segments: [{ id: 'segment-a', studentIds: [], startedAt: at, endedAt: null }],
    chunks: [{ ...f.chunk, interviewId: f.session.id, segmentSequence: 1, mimeType: 'audio/webm', audioReady: true }],
    completeAudio: false, missingSequenceCount: 0, pendingAudioChunkIds: [], turns: [] };
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  const initialWrites = f.flags.writes;
  for (let n = 0; n < 4; n++) await f.service.recover();
  assert.equal(f.flags.writes, initialWrites); assert.equal(f.flags.chunkReads, 0, 'no final does not scan audio');
  const turn = { id: 'turn-a', version: 2, identityVersion: 0, identity: null, speakerLabel: 'voice-a', effectiveText: '首文A',
    source: { materialId: 'turn-a', version: 2, text: '首文A', sha256: await interviewHash(new Blob(['首文A'])) },
    firstFinal: { text: '首文A', provider: 'iflytek', eventId: 'event-a' }, manualOriginal: null, audio: null, chunkIds: ['original-a'], history: [], evidence: { revision: 0, current: null, history: [] } };
  f.flags.remote.turns = [turn]; await f.service.recover();
  const written = f.flags.writes, reads = f.flags.chunkReads;
  for (let n = 0; n < 4; n++) await f.service.recover();
  assert.equal(f.flags.writes, written); assert.equal(f.flags.chunkReads, reads, 'unchanged final does not rescan audio');
  turn.version = 3; turn.effectiveText = '修订B'; turn.source = { ...turn.source, version: 3, text: '修订B', sha256: await interviewHash(new Blob(['修订B'])) };
  turn.identityVersion = 1; turn.identity = { kind: 'member', id: 'alice' }; await f.service.recover();
  assert.equal(f.session.document.turns[0].effectiveText, '修订B'); assert.deepEqual(f.session.document.turns[0].identity, turn.identity);
  assert.equal(f.session.document.turns[0].firstFinal.text, '首文A');
  const revisedWrites = f.flags.writes; turn.firstFinal = { ...turn.firstFinal, text: '冲突首文' };
  await assert.rejects(f.service.recover(), /INTERVIEW_SPEECH_FIRST_TEXT_CONFLICT/);
  assert.equal(f.flags.writes, revisedWrites);
});

test('polling during durable sending readback does not query an append that has not reached the server', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t); f.flags.strictOperations = true;
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  let release; f.flags.delaySendingReadback = new Promise(resolve => { release = resolve; });
  try {
    await f.service.piece('segment-a', 0, f.piece()); await settle();
    assert.equal(f.session.iflytekSpeech.pieces[0].state, 'sending');
    assert.equal(f.calls.filter(call => call.action === 'append').length, 0);
    t.mock.timers.tick(1200); await settle();
    const beforeAppend = f.calls.filter(call => call.action === 'recover');
    assert.equal(f.flags.missingRecover, 0, 'poll must not manufacture a 404 before append dispatch');
    assert.deepEqual(beforeAppend.map(call => call.operationId), [f.session.iflytekSpeech.streams[0].startOperationId]);
    assert.notEqual(f.service.snapshot().notice, '转写状态待联网核对。');
  } finally { f.flags.delaySendingReadback = undefined; release(); await f.service.idle(); }
  assert.equal(f.session.iflytekSpeech.pieces[0].state, 'sent'); assert.equal(f.calls.filter(call => call.action === 'append').length, 1);
});

test('a reloaded sending operation is still recovered by its original ID and a missing receipt stays visible', async t => {
  const f = await fixture(t); f.flags.strictOperations = true;
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  const audio = f.piece().blob, sha256 = await interviewHash(audio), streamId = f.session.iflytekSpeech.streams[0].id;
  await f.store.updateSession('', value => { value.iflytekSpeech.pieces.push({ id: 'prior-pcm', operationId: 'prior-unconfirmed-append', streamId, segmentId: 'segment-a', sequence: 1,
    startMs: 0, endMs: 2000, sha256, audio, chunkIds: ['original-a'], state: 'sending' }); return value; });
  await f.service.destroy();
  const resumed = createInterviewTranscriptionOwner({ store: f.store, sessionId: f.session.id, strategy: f.strategy, isCurrent: () => true, changed() {} });
  t.after(() => resumed.destroy());
  await assert.rejects(resumed.recover(), { code: 'ONLINE_INTERVIEW_NOT_FOUND' });
  assert.equal(f.calls.filter(call => call.action === 'recover' && call.operationId === 'prior-unconfirmed-append').length, 1);
  assert.equal(resumed.snapshot().status, 'unknown'); assert.equal(f.calls.filter(call => call.action === 'append').length, 0);
});

test('an already-running poll reads the known start while finish intent awaits its local readback', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t); f.flags.strictOperations = true;
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  let releasePoll, releaseFinish;
  f.flags.nextReadGate = new Promise(resolve => { releasePoll = resolve; });
  f.flags.delayFinishReadback = new Promise(resolve => { releaseFinish = resolve; });
  t.mock.timers.tick(1200); await settle();
  const finishing = f.service.finishSegment();
  try {
    await settle(); assert.equal(f.session.iflytekSpeech.streams[0].finishRequested, true);
    assert.equal(f.calls.filter(call => call.action === 'finish').length, 0);
    releasePoll(); await settle();
    assert.equal(f.flags.missingRecover, 0, 'the in-flight poll must not query an unsent finish operation');
    assert.deepEqual(f.calls.filter(call => call.action === 'recover').map(call => call.operationId), [f.session.iflytekSpeech.streams[0].startOperationId]);
    assert.notEqual(f.service.snapshot().notice, '转写状态待联网核对。');
  } finally { releasePoll(); f.flags.delayFinishReadback = undefined; releaseFinish(); await finishing; }
  assert.equal(f.calls.filter(call => call.action === 'finish').length, 1);
  assert.equal(f.session.iflytekSpeech.streams[0].state, 'completed');
});

test('a reloaded unknown finish still queries its own original finish operation', async t => {
  const f = await fixture(t); f.flags.strictOperations = true;
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  await f.store.updateSession('', value => { value.iflytekSpeech.streams[0].finishRequested = true; value.iflytekSpeech.streams[0].state = 'unknown'; return value; });
  await f.service.destroy();
  const resumed = createInterviewTranscriptionOwner({ store: f.store, sessionId: f.session.id, strategy: f.strategy, isCurrent: () => true, changed() {} });
  t.after(() => resumed.destroy());
  await assert.rejects(resumed.recover(), { code: 'ONLINE_INTERVIEW_NOT_FOUND' });
  assert.equal(f.calls.at(-1).operationId, f.session.iflytekSpeech.streams[0].finishOperationId);
  assert.equal(resumed.snapshot().status, 'unknown'); assert.equal(f.calls.filter(call => call.action === 'finish').length, 0);
});
