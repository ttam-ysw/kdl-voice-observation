import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { exportSharedInterview } from '../frontend-pilot/src/services/shared-interview-export.ts';
import { exportLocalInterview } from '../frontend-pilot/src/services/local-interview-export.ts';
import { createInterviewSession } from '../fusion/interview-session.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { interviewWave } from '../frontend-pilot/src/services/interview-pcm.ts';
const sha = bytes => createHash('sha256').update(bytes).digest('hex'), at = '2026-10-16T03:00:00.000Z';
const bytes = new Uint8Array([1, 2, 3, 4]), text = '  =1+1 中文😀\n';
function remote() {
  return { id: 'interview-fictional', classId: 'class-fictional', authorId: 'observer-fictional', createdAt: at, state: 'completed', revision: 1,
    outlineRevision: 0, outline: [], lastSequence: 1, segments: [{ id: 'segment-fictional', studentIds: [], startedAt: at, endedAt: at }],
    chunks: [{ id: 'chunk-fictional', interviewId: 'interview-fictional', segmentId: 'segment-fictional', sequence: 1, segmentSequence: 1, startMs: 0, endMs: 1000, mimeType: 'audio/webm', byteLength: bytes.length, sha256: sha(bytes), audioReady: true }],
    completeAudio: true, missingSequenceCount: 0, pendingAudioChunkIds: [], turns: [{ id: 'turn-fictional', version: 2, identityVersion: 0, identity: null,
      source: { materialId: 'turn-fictional', version: 2, text, sha256: sha(text) }, speakerLabel: '声音 A', effectiveText: text,
      firstFinal: null, manualOriginal: { text }, audio: null, chunkIds: ['chunk-fictional'], history: [], evidence: { revision: 0, current: null, history: [] } }] };
}
test('shared interview text export reads no audio and never claims this package has verified complete audio', async () => {
  const interview = remote(); let reads = 0;
  const result = await exportSharedInterview({ interview, includeAudio: false, now: at, fetchAudio: async () => { reads++; return bytes; } });
  const files = inspectStoredZip(result.bytes); assert.equal(reads, 0); assert.equal(files.length, 2);
  assert.equal(result.index.completeness, 'partial_or_unknown'); assert.equal(result.index.interview.completeAudio, true); assert.equal(result.index.includeAudio, false);
  assert.match(new TextDecoder().decode(files.find(row => row.name === '访谈文字.txt').bytes), /  =1\+1 中文😀\n/);
  assert.equal(result.index.interview.turns[0].manualOriginal.text, text);
});
test('shared audio export preserves exact chunk/assembled bytes, original metadata and deterministic fixed snapshot ZIP', async () => {
  const interview = remote(), before = structuredClone(interview), options = { interview, includeAudio: true, now: at, fetchAudio: async chunk => { chunk.sha256 = 'transport-mutation'; interview.turns[0].effectiveText = 'external-mutation'; return bytes; } };
  const first = await exportSharedInterview(options); assert.equal(first.index.completeness, 'known_audio_complete');
  const files = inspectStoredZip(first.bytes); assert.deepEqual(files.find(row => row.name === '原音分块-1.webm').bytes, bytes); assert.deepEqual(files.find(row => row.name === '可回听原音-1.webm').bytes, bytes);
  assert.equal(first.index.interview.turns[0].effectiveText, text); assert.equal(first.index.interview.chunks[0].sha256, sha(bytes));
  const second = await exportSharedInterview({ ...options, interview: before }); assert.deepEqual(first.bytes, second.bytes);
});
test('shared export reports missing, damaged and discontinuous audio and preserves source indices', async () => {
  const pending = remote(); pending.completeAudio = false; pending.chunks[0].audioReady = false;
  const result = await exportSharedInterview({ interview: pending, includeAudio: true, now: at, fetchAudio: async () => bytes });
  assert.equal(result.index.completeness, 'partial_or_unknown'); assert.equal(result.index.issues[0].reason, 'audio_pending'); assert.equal(inspectStoredZip(result.bytes).length, 2);
  const damaged = await exportSharedInterview({ interview: remote(), includeAudio: true, now: at, fetchAudio: async () => new Uint8Array([9]) }); assert.equal(damaged.index.issues[0].reason, 'audio_unavailable_or_invalid');
  const gap = remote(); gap.chunks[0].segmentSequence = 2;
  const partial = await exportSharedInterview({ interview: gap, includeAudio: true, now: at, fetchAudio: async () => bytes });
  assert.equal(partial.index.completeness, 'partial_or_unknown'); assert.equal(partial.index.issues[0].reason, 'segment_sequence_missing'); assert.equal(inspectStoredZip(partial.bytes).some(row => row.name.startsWith('可回听原音')), false);
});
test('shared export rejects permission revocation and late stale accounts without returning a cached archive', async () => {
  await assert.rejects(exportSharedInterview({ interview: remote(), includeAudio: true, now: at, fetchAudio: async () => { throw Object.assign(Error('revoked'), { status: 403 }); } }), /revoked/);
  let current = true; await assert.rejects(exportSharedInterview({ interview: remote(), includeAudio: true, now: at, isCurrent: () => current, fetchAudio: async () => { current = false; return bytes; } }), error => error.staleView === true);
  const duplicate = remote(); duplicate.chunks.push({ ...duplicate.chunks[0] }); await assert.rejects(exportSharedInterview({ interview: duplicate, now: at, fetchAudio: async () => bytes }), /来源无法核对/);
});

test('shared export propagates an explicit native cancellation instead of producing a partial ZIP', async () => {
  const cancelled = new DOMException('fictional cancelled download', 'AbortError');
  assert.equal(typeof cancelled.code, 'number');
  await assert.rejects(exportSharedInterview({ interview: remote(), includeAudio: true, now: at, fetchAudio: async () => { throw cancelled; } }), error => error === cancelled);
});

test('shared export never infers complete audio from flags without a closed global sequence and known segment tails', async () => {
  for (const lastSequence of [undefined, null, 0, 2]) {
    const interview = remote(); interview.lastSequence = lastSequence;
    const result = await exportSharedInterview({ interview, includeAudio: true, now: at, fetchAudio: async () => bytes });
    assert.equal(result.index.completeness, 'partial_or_unknown');
    assert(result.index.issues.some(issue => issue.reason === 'global_sequence_or_tail_unknown'));
    assert.deepEqual(inspectStoredZip(result.bytes).find(row => row.name === '原音分块-1.webm').bytes, bytes);
  }
  const gap = remote(); gap.lastSequence = 3;
  gap.segments.push({ id: 'segment-two-fictional', studentIds: [], startedAt: at, endedAt: at });
  gap.chunks.push({ ...gap.chunks[0], id: 'chunk-three-fictional', segmentId: gap.segments[1].id, sequence: 3 });
  const discontinuous = await exportSharedInterview({ interview: gap, includeAudio: true, now: at, fetchAudio: async () => bytes });
  assert.equal(discontinuous.index.completeness, 'partial_or_unknown');
  assert(discontinuous.index.issues.some(issue => issue.reason === 'global_sequence_or_tail_unknown'));
  for (const endedAt of [undefined, null, 'invalid']) {
    const interview = remote(); interview.segments[0].endedAt = endedAt;
    const result = await exportSharedInterview({ interview, includeAudio: true, now: at, fetchAudio: async () => bytes });
    assert.equal(result.index.completeness, 'partial_or_unknown');
    assert(result.index.issues.some(issue => issue.reason === 'segment_tail_unknown'));
  }
});
function local() {
  const session = createInterviewSession({ id: 'local-interview-fictional', classId: 'class-fictional', observerId: 'observer-fictional', createdAt: at });
  session.status = 'paused'; session.revision = 4; session.chunkCount = 1; session.byteLength = bytes.length; session.durationMs = 1000;
  session.segments = [{ id: 'local-segment-fictional', state: 'complete', startMs: 0, endMs: 1000, chunkCount: 1, startedAt: at }];
  const chunk = { id: 'local-chunk-fictional', interviewId: session.id, segmentId: session.segments[0].id, sequence: 1, segmentSequence: 1, startMs: 0, endMs: 1000, capturedAt: at, mimeType: 'audio/webm', byteLength: bytes.length, sha256: sha(bytes), blob: new Blob([bytes], { type: 'audio/webm' }) };
  return { session, chunk };
}
test('local export freezes the confirmed revision and excludes chunks appended after its metadata snapshot', async () => {
  const { session, chunk } = local(), later = { ...chunk, id: 'later-fictional', sequence: 2, segmentSequence: 2, startMs: 1000, endMs: 2000 };
  const result = await exportLocalInterview({ session, chunks: [chunk, later], includeAudio: true, now: at });
  assert.equal(result.index.snapshotRevision, 4); assert.equal(result.index.chunks.length, 1); assert.equal(result.index.missingSequenceCount, 0); assert.equal(result.index.completeness, 'partial_or_unknown');
  const entries = inspectStoredZip(result.bytes); assert.equal(entries.length, 2); assert.deepEqual(entries.find(row => row.name === chunk.id + '.webm').bytes, bytes); assert(!entries.some(row => row.name.includes('later-fictional')));
});
test('local snapshot lists missing confirmed ranges instead of inferring complete audio', async () => {
  const { session, chunk } = local(); session.chunkCount = 4; session.byteLength *= 4;
  const result = await exportLocalInterview({ session, chunks: [chunk], includeAudio: false, now: at });
  assert.equal(result.index.missingSequenceCount, 3); assert.deepEqual(result.index.missingSequenceRanges, [{ start: 2, end: 4 }]); assert.equal(inspectStoredZip(result.bytes).length, 1);
  const bad = { ...chunk, sha256: '0'.repeat(64) }; await assert.rejects(exportLocalInterview({ session, chunks: [bad], includeAudio: true, now: at }), /完整性/);
});
test('private rescue preserves unconfirmed raw blocks with separately verified export hashes', async () => {
  const { session, chunk } = local(), unsaved = { ...chunk, sequence: 2, segmentSequence: 2, sha256: null };
  const result = await exportLocalInterview({ session, chunks: [unsaved], includeAudio: true, pending: true, now: at });
  assert.equal(result.index.pendingOnly, true); assert.equal(result.index.chunks[0].sha256, null); assert.equal(result.index.chunks[0].verifiedExportSha256, sha(bytes)); assert.equal(result.index.missingSequenceCount, null);
  assert.deepEqual(inspectStoredZip(result.bytes).find(row => row.name.endsWith('.webm')).bytes, bytes);
  let current = false; await assert.rejects(exportLocalInterview({ session, chunks: [chunk], includeAudio: true, now: at, isCurrent: () => current }), /来源已变化/);
});

test('live PCM derivatives export in an explicit separately named files with hashes instead of empty Blob objects or mixed playback chunks', async () => {
  const { session, chunk } = local(), audio = interviewWave(new Int16Array(16000)), audioBytes = new Uint8Array(await audio.arrayBuffer());
  session.liveTranscription = { schema:'kdl.interview.live.v1',tasks:[{ id:'live-export',operationId:'first-live-export',turnId:'turn-live-export',segmentId:chunk.segmentId,startMs:0,endMs:1000,durationMs:1000,
    audio,sha256:sha(audioBytes),chunkIds:[chunk.id],createdAt:at,state:'ready' }] };
  const complete = await exportLocalInterview({session,chunks:[chunk],includeAudio:true,now:at}), rows=inspectStoredZip(complete.bytes), encoded=JSON.parse(new TextDecoder().decode(rows.find(row=>row.name==='访谈资料.json').bytes));
  assert.deepEqual(rows.find(row=>row.name==='transcription-pcm-live-export.wav').bytes,audioBytes);assert.equal(encoded.session.liveTranscription.tasks[0].audio.kind,'transcription-pcm-source');
  assert.equal(encoded.session.liveTranscription.tasks[0].audio.sha256,sha(audioBytes));assert.equal(encoded.chunks.length,1);assert.equal(encoded.chunks[0].id,chunk.id);
  const textOnly=await exportLocalInterview({session,chunks:[chunk],includeAudio:false,now:at});assert.equal(inspectStoredZip(textOnly.bytes).length,1);assert.equal(textOnly.index.session.liveTranscription.tasks[0].audio.path,null);
  session.liveTranscription.tasks[0].sha256='0'.repeat(64);await assert.rejects(exportLocalInterview({session,chunks:[chunk],includeAudio:true,now:at}),/完整性/);
});
