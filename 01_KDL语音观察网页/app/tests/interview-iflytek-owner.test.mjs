import test from 'node:test';
import assert from 'node:assert/strict';
import { createInterviewTranscriptionOwner } from '../frontend-pilot/src/services/interview-iflytek.ts';
import { interviewWave } from '../frontend-pilot/src/services/interview-pcm.ts';
import { createInterviewSession, interviewHash } from '../fusion/interview-session.mjs';
const tick = () => new Promise(resolve => setTimeout(resolve, 1));
async function until(check) { for (let n = 0; n < 500; n++) { if (await check()) return; await tick(); } assert.fail('speech owner did not settle'); }
async function fixture(t) {
  let session = createInterviewSession({ id: 'speech-fixture', classId: 'fictional-class', observerId: 'alice' });
  session.segments = [{ id: 'segment-a', startMs: 0, endMs: 10000, startedAt: session.createdAt, state: 'complete', chunkCount: 1 }];
  const blob = new Blob(['FICTIONAL_ORIGINAL'], { type: 'audio/webm' });
  const chunk = { id: 'original-a', segmentId: 'segment-a', startMs: 0, endMs: 10000, blob, sha256: await interviewHash(blob), byteLength: blob.size };
  const flags = { write: false, original: true, synced: false, lost: false, readback: false, lostStart: false, remote: null }, calls = [], accepted = new Map();
  const store = { async get() { if (flags.readback) { flags.readback = false; throw Error('readback unavailable'); } return structuredClone(session); },
    async getChunks() { return flags.original ? [chunk] : []; },
    async updateSession(_id, update) { if (flags.write) throw Error('disk-full'); session = update(structuredClone(session)); return structuredClone(session); } };
  let state = 'prepared', nextSequence = 1, id;
  const response = (request, operationState = 'completed') => ({ schema: 'kdl.interview.speech.v1', available: true, voiceprintAvailable: true,
    ...(id ? { stream: { id, state, nextSequence } } : {}), operation: { id: request.operationId, action: request.action, state: operationState }, ...(flags.remote ? { interview: flags.remote } : {}) });
  const strategy = { classId: session.classId, async syncAudio() { flags.synced = true; },
    async speechRequest(request) { calls.push(structuredClone(request));
      if (request.action === 'start') { id = request.streamId; if(flags.lostStart) throw Error('lost-start-reply'); }
      if (request.action === 'append') {
        assert.equal(flags.synced, true); const piece = session.iflytekSpeech.pieces.find(row => row.operationId === request.operationId);
        assert.equal(piece.state, 'sending'); assert.equal(await interviewHash(piece.audio), request.sha256); assert.deepEqual(request.chunkIds, ['original-a']);
        nextSequence++; state = 'open'; accepted.set(request.operationId, response(request)); if (flags.lost) throw Error('reply-lost');
      }
      if (request.action === 'finish') state = 'completed';
      if (request.action === 'recover' && accepted.has(request.operationId)) return accepted.get(request.operationId);
      return response(request);
    } };
  const service = createInterviewTranscriptionOwner({ store, sessionId: session.id, strategy, isCurrent: () => true, changed() {} });
  t.after(async () => { flags.write = false; flags.readback = false; await service.retrySave(); await service.destroy(); });
  const piece = (startFrame = 0, frames = 32000) => ({ blob: interviewWave(new Int16Array(frames)), sampleRate: 16000, startFrame, endFrame: startFrame + frames, durationMs: frames / 16 });
  return { service, flags, calls, piece, store, chunk, get session() { return session; } };
}

test('cloud append waits for readback and shared original audio, with one selected owner', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 }); f.flags.original = false;
  await f.service.piece('segment-a', 20, f.piece()); await f.service.idle(); assert.equal(f.calls.filter(row => row.action === 'append').length, 0);
  f.flags.original = true; f.service.notifyDurable(); await until(() => f.session.iflytekSpeech.pieces[0].state === 'sent');
  assert.equal(f.session.transcriptionProvider, 'iflytek'); assert.equal(f.session.liveTranscription, undefined);
  assert.equal(f.calls.find(row => row.action === 'append').startMs, 20); await f.service.finishSegment(); assert.equal(f.session.iflytekSpeech.streams[0].state, 'completed');
});

test('storage failure retains exact PCM and explicit save retry does not duplicate sequence', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 }); f.flags.write = true;
  await f.service.piece('segment-a', 0, f.piece()); await f.service.idle(); assert.equal(f.service.snapshot().canRetrySave, true); assert.equal(f.calls.filter(row => row.action === 'append').length, 0);
  f.flags.write = false; await f.service.retrySave(); await f.service.piece('segment-a', 0, f.piece(32000)); await until(() => f.session.iflytekSpeech.pieces.every(row => row.state === 'sent'));
  assert.deepEqual(f.session.iflytekSpeech.pieces.map(row => row.sequence), [1, 2]);
});

test('lost append reply only queries its original operation and never repeats cloud PCM', async t => {
  const f = await fixture(t); await f.service.start({ segmentId: 'segment-a', startMs: 0 }); f.flags.lost = true;
  await f.service.piece('segment-a', 0, f.piece()); await until(() => f.session.iflytekSpeech.pieces[0].state === 'unknown');
  const original = f.calls.find(row => row.action === 'append'); await f.service.recover();
  assert.equal(f.session.iflytekSpeech.pieces[0].state, 'sent'); assert.equal(f.calls.filter(row => row.action === 'append').length, 1);
  assert.ok(f.calls.some(row => row.action === 'recover' && row.operationId === original.operationId));
});

test('clock-edge tail keeps complete PCM and sends only original-audio-covered prefix before finish', async t => {
  const f = await fixture(t); f.chunk.endMs = 1999.5; await f.store.updateSession('speech-fixture', value => { value.segments[0].endMs = 1999.5; return value; });
  await f.service.start({ segmentId: 'segment-a', startMs: 0 }); const input = f.piece(); await f.service.piece('segment-a', 0, input); await f.service.finishSegment();
  const saved = f.session.iflytekSpeech.pieces[0]; assert.equal(saved.endMs, 1999); assert.equal(saved.sourceEndMs, 2000);
  assert.equal(await interviewHash(saved.sourceAudio), await interviewHash(input.blob)); assert.equal(saved.state, 'sent'); assert.equal(f.session.iflytekSpeech.streams[0].state, 'completed');
});


test('lost start response is confirmed by its original operation before explicitly closing the prepared stream', async t => {
  const f = await fixture(t); f.flags.lostStart = true; await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  assert.equal(f.session.iflytekSpeech.streams[0].started, false); await f.service.recover();
  assert.equal(f.session.iflytekSpeech.streams[0].started, true); await f.service.finishSegment();
  assert.equal(f.session.iflytekSpeech.streams[0].state, 'completed'); assert.equal(f.calls.filter(row => row.action === 'start').length, 1);
});

test('provider revisions update untouched local words but preserve first final and later human edits', async t => {
  const f = await fixture(t), at = f.session.createdAt;
  const turn = { id: 'turn-a', version: 2, identityVersion: 0, identity: null, speakerLabel: 'voice-a', effectiveText: '首版A',
    source: { materialId: 'turn-a', version: 2, text: '首版A', sha256: await interviewHash(new Blob(['首版A'])) },
    firstFinal: { text: '首版A', provider: 'iflytek', eventId: 'event-a' }, manualOriginal: null, audio: null, chunkIds: ['original-a'], history: [], evidence: { revision: 0, current: null, history: [] } };
  f.flags.remote = { id: f.session.id, classId: f.session.classId, authorId: 'alice', createdAt: at, state: 'recording', revision: 1, outlineRevision: 0, outline: [], lastSequence: 1,
    segments: [{ id: 'segment-a', studentIds: [], startedAt: at, endedAt: null }], chunks: [{ ...f.chunk, interviewId: f.session.id, sequence: 1, segmentSequence: 1, mimeType: 'audio/webm', audioReady: true }],
    completeAudio: false, missingSequenceCount: 0, pendingAudioChunkIds: [], turns: [turn] };
  await f.service.start({ segmentId: 'segment-a', startMs: 0 });
  turn.version = 3; turn.effectiveText = '供应商B'; turn.source = { ...turn.source, version: 3, text: turn.effectiveText, sha256: await interviewHash(new Blob([turn.effectiveText])) };
  await f.service.recover(); assert.equal(f.session.document.turns[0].effectiveText, '供应商B'); assert.equal(f.session.document.turns[0].firstFinal.text, '首版A');
  await f.store.updateSession(f.session.id, value => { const row = value.document.turns[0]; row.version++; row.effectiveText = '人工C'; return value; });
  turn.version = 4; turn.effectiveText = '供应商D'; turn.source = { ...turn.source, version: 4, text: turn.effectiveText, sha256: await interviewHash(new Blob([turn.effectiveText])) };
  await f.service.recover(); assert.equal(f.session.document.turns[0].effectiveText, '人工C'); assert.equal(f.session.document.turns[0].firstFinal.text, '首版A');
});
