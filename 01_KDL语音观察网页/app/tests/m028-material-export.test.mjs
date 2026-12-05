import test from 'node:test';
import assert from 'node:assert/strict';
import { exportOnlineMaterials, materialAvailability, verifyMaterialAudio } from '../fusion/online-material-export.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { digest } from '../data/value.mjs';

const at = '2026-10-11T03:00:00.000Z';
const classroom = () => ({ id: 'class-fictional', title: '虚构课堂', status: 'closing', indicatorIds: ['U001'], students: [{ id: 'student-fictional', name: '虚构甲', number: '1' }],
  members: [{ memberId: 'observer-a', observation: { state: 'paused' }, reportedState: null }] });
async function material() {
  const bytes = new Uint8Array([1, 3, 5, 7]);
  return { bytes, item: { id: 'capture-fictional', classId: 'class-fictional', authorId: 'observer-a', studentIds: ['student-fictional'],
    source: { draftId: 'draft-fictional', capturedAt: at, sequence: 1, audio: { sha256: (await digest(bytes)).value, byteLength: bytes.length, mimeType: 'audio/webm' } },
    firstTranscript: { text: '首次原文', textSource: 'manual' }, effectiveText: '修订后的文字', version: 3,
    revisions: [{ actor: 'observer-a', beforeText: '首次原文', text: '修订后的文字', at }], audioReady: true } };
}
test('text export freezes first text and revision history, without reading audio or altering source', async () => {
  const { item } = await material(), original = structuredClone(item); let reads = 0;
  const result = await exportOnlineMaterials({ classroom: classroom(), materials: [item], timestamp: at, exportId: 'first-export', fetchAudio: () => { reads++; } });
  const entries = inspectStoredZip(result.bytes);
  assert.equal(reads, 0); assert.deepEqual(item, original);
  assert.equal(result.snapshot.materials[0].firstTranscript.text, '首次原文');
  assert.equal(result.snapshot.materials[0].effectiveText, '修订后的文字');
  assert.equal(result.snapshot.availability.unfinishedObservers, 1);
  assert.equal(result.snapshot.availability.unknownObservers, 1);
  assert.match(result.snapshot.scopeNotice, /可能未齐全/);
  assert.equal(entries.length, 2);
});
test('audio export includes verified bytes and records whole-original alignment instead of guessed times', async () => {
  const { item, bytes } = await material();
  const result = await exportOnlineMaterials({ classroom: classroom(), materials: [item], timestamp: at, includeAudio: true, fetchAudio: async () => bytes });
  const entries = inspectStoredZip(result.bytes), file = entries.find(entry => entry.name.startsWith('audio_'));
  assert.deepEqual(file.bytes, bytes); assert.equal(result.snapshot.audioFiles[0].sha256, item.source.audio.sha256);
  assert.equal(result.snapshot.audioFiles[0].alignmentStatus, 'not_aligned');
});
test('unavailable or corrupted audio is explicitly omitted while current text remains exportable', async () => {
  const { item } = await material(), second = { ...structuredClone(item), id: 'capture-pending', audioReady: false, firstTranscript: null };
  const result = await exportOnlineMaterials({ classroom: classroom(), materials: [item, second], timestamp: at, includeAudio: true, fetchAudio: async () => new Uint8Array([9]) });
  assert.equal(result.snapshot.omittedAudio.length, 2); assert.equal(result.snapshot.audioFiles.length, 0);
  assert.equal(result.snapshot.availability.waitingTranscriptCount, 1); assert.equal(result.snapshot.availability.missingAudioCount, 1);
  assert.equal(inspectStoredZip(result.bytes).length, 2);
});
test('permission loss aborts export rather than releasing previously cached classroom material', async () => {
  const { item } = await material();
  await assert.rejects(exportOnlineMaterials({ classroom: classroom(), materials: [item], timestamp: at, includeAudio: true,
    fetchAudio: async () => { throw Object.assign(Error('permission revoked'), { status: 403 }); } }), /permission revoked/);
});
test('stale or device-scoped zero pending reports cannot assert all-class completeness', () => {
  const c = classroom(); c.members[0].reportedState = { reportedAt: '2026-10-11T02:59:59.000Z', pendingUploads: 0, pendingProcessing: 0 };
  let state = materialAvailability(c, [], Date.parse(at));
  assert.equal(state.unknownObservers, 0); assert.equal(state.unfinishedObservers, 1); assert.equal(state.completeness, 'partial_or_unknown');
  state = materialAvailability(c, [], Date.parse(at) + 60001);
  assert.equal(state.unknownObservers, 1); assert.equal(state.memberReports[0].pendingUploads, null);
});
test('oversize bundle limits and new export identifiers preserve explicit versioned scope', async () => {
  const { item, bytes } = await material();
  const options = { classroom: classroom(), materials: [item], timestamp: at, includeAudio: true, maxAudioBytes: 1, fetchAudio: async () => bytes };
  const first = await exportOnlineMaterials(options), second = await exportOnlineMaterials(options);
  assert.notEqual(first.filename, second.filename); assert.equal(first.snapshot.omittedAudio.length, 1);
  assert.equal(first.snapshot.materials.length, 1); await assert.rejects(verifyMaterialAudio(item, new Uint8Array([0])), /完整性/);
});
