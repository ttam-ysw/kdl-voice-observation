import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureJournalWriter, captureJournalHash } from '../frontend-pilot/src/services/capture-journal.ts';
import { createAudioRecorder } from '../frontend-pilot/src/services/recording/media-recorder.ts';

const binding = () => ({ ownerId: 'fictional-member', classId: 'fictional-class', sessionId: 'fictional-session', draftId: 'fictional-draft', attemptId: 'fictional-attempt',
  beginOperationId: 'begin-original', stageOperationId: 'stage-original', verifyOperationId: 'verify-original', cancelOperationId: 'cancel-original' });
const chunk = (sequence, values) => ({ sequence, blob: new Blob([new Uint8Array(values)]), mimeType: 'audio/webm', elapsedMs: 1000 * (sequence + 1) });

function writerFixture({ fail = false, loseReceipt = false, delayed = false } = {}) {
  const rows = [], calls = [], release = []; let fault = fail, current = true, unknown = loseReceipt;
  const journal = {
    async appendChunk(source, value, writerId) {
      calls.push({ source: structuredClone(source), sequence: value.sequence, writerId });
      if (delayed) await new Promise(resolve => release.push(resolve));
      if (fault) throw Object.assign(Error('disk full'), { code: 'JOURNAL_TRANSACTION_ABORTED' });
      const old = rows.find(row => row.sequence === value.sequence);
      if (old) { assert.deepEqual(value, old); return; }
      rows.push(structuredClone(value));
      if (unknown) { unknown = false; throw Object.assign(Error('receipt lost'), { code: 'JOURNAL_REQUEST_FAILED' }); }
    },
  };
  const notices = [], source = binding();
  const writer = createCaptureJournalWriter(journal, source, { writerId: 'writer-original', isCurrent: () => current, onFault: value => notices.push(value.code) });
  return { writer, source, calls, rows, release, notices, permit: () => { fault = false; }, loseLease: () => { current = false; } };
}
test('chunk callbacks retain Blobs immediately and disk failure keeps both failed and final chunks for exact retry', async () => {
  const f = writerFixture({ fail: true });
  f.writer.enqueue(chunk(0, [1, 2])); f.writer.enqueue(chunk(1, [3]));
  assert.equal(f.writer.pendingCount, 2); await assert.rejects(f.writer.drain(), { code: 'JOURNAL_TRANSACTION_ABORTED' });
  f.writer.enqueue(chunk(2, [4, 5]));
  assert.equal(f.writer.pendingCount, 3); assert.deepEqual(f.notices, ['JOURNAL_TRANSACTION_ABORTED']);
  assert.deepEqual(await Promise.all(f.writer.pendingBlobs().map(async item => [...new Uint8Array(await item.blob.arrayBuffer())])), [[1, 2], [3], [4, 5]]);
  f.permit(); await f.writer.retryPending();
  assert.equal(f.writer.pendingCount, 0); assert.deepEqual(f.rows.map(row => [...row.bytes]), [[1, 2], [3], [4, 5]]);
  assert.deepEqual(f.calls.map(row => row.sequence), [0, 0, 1, 2]);
});
test('a committed block with lost acknowledgement reuses its sequence and byte hash', async () => {
  const f = writerFixture({ loseReceipt: true }); f.writer.enqueue(chunk(0, [8, 9]));
  await assert.rejects(f.writer.drain(), { code: 'JOURNAL_REQUEST_FAILED' });
  await f.writer.retryPending(); assert.equal(f.rows.length, 1); assert.equal(f.calls.length, 2);
  assert.equal(f.rows[0].sha256, await captureJournalHash(new Uint8Array([8, 9])));
});
test('binding is captured once and expired capture lease preserves the unsaved Blob without writing', async () => {
  const f = writerFixture(); f.source.ownerId = 'another-account'; f.source.stageOperationId = 'changed-operation'; f.loseLease();
  f.writer.enqueue(chunk(0, [7])); await assert.rejects(f.writer.drain(), { code: 'JOURNAL_CAPTURE_LEASE_LOST' });
  assert.equal(f.calls.length, 0); assert.equal(f.writer.pendingCount, 1);
});
test('serial writes do not overtake an earlier pending transaction', async () => {
  const f = writerFixture({ delayed: true }); f.writer.enqueue(chunk(0, [1])); f.writer.enqueue(chunk(1, [2]));
  while (!f.release.length) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.map(row => row.sequence), [0]); f.release.shift()();
  while (!f.release.length) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.map(row => row.sequence), [0, 1]); f.release.shift()(); await f.writer.drain();
});
test('gap or duplicate native callbacks fail synchronously instead of replacing a retained Blob', async () => {
  const f = writerFixture(); assert.throws(() => f.writer.enqueue(chunk(1, [9])), { code: 'JOURNAL_WRITER_SEQUENCE_INVALID' });
  f.writer.enqueue(chunk(0, [1])); assert.throws(() => f.writer.enqueue(chunk(0, [8])), { code: 'JOURNAL_WRITER_SEQUENCE_INVALID' });
  await f.writer.drain(); assert.deepEqual([...f.rows[0].bytes], [1]);
});

function nativeFixture({ stopEvent = true } = {}) {
  let encoder, time = 10, slice;
  const track = new EventTarget(); Object.assign(track, { readyState: 'live', stop() { this.readyState = 'ended'; } });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class Recorder extends EventTarget {
    static isTypeSupported() { return true; }
    constructor() { super(); encoder = this; this.mimeType = 'audio/webm'; this.state = 'inactive'; }
    start(timeslice) { slice = timeslice; this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    data(bytes) { const event = new Event('dataavailable'); event.data = new Blob([new Uint8Array(bytes)], { type: this.mimeType }); this.dispatchEvent(event); }
    stop() { this.state = 'inactive'; queueMicrotask(() => { this.data([3, 4]); if (stopEvent) this.dispatchEvent(new Event('stop')); }); }
  }
  const service = createAudioRecorder({ Recorder, secure: true, inputPreference: () => null, monotonic: () => time,
    mediaDevices: { getUserMedia: async () => stream }, inspect: async bytes => ({ playable: !!bytes.length, decodedDurationMs: 1200 }) });
  return { service, stream, track, encoder: () => encoder, slice: () => slice, time: value => { time = value; } };
}
test('native 1000ms callback preserves the empty-block rule and captures final data before the terminal proof', async () => {
  const f = nativeFixture(), retained = [];
  const active = f.service.start(f.stream, { timesliceMs: 1000, waitForStart: true, onChunk: item => retained.push(item) });
  await active.ready; f.time(1010); f.encoder().data([]); f.encoder().data([1, 2]); f.time(1210);
  const done = active.stop(); assert.equal(f.track.readyState, 'live'); const result = await done;
  assert.equal(f.slice(), 1000); assert.deepEqual(retained.map(item => item.sequence), [0, 1]);
  assert.deepEqual([...result.bytes], [1, 2, 3, 4]);
  assert.deepEqual(active.terminal, { nativeStopObserved: true, chunkCount: 2, endReason: 'released', elapsedMs: 1200, mimeType: 'audio/webm' });
  assert.equal(f.track.readyState, 'ended');
});
test('watchdog terminal is explicitly unknown even when some bytes were obtained', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); const f = nativeFixture({ stopEvent: false }), chunks = [];
  const active = f.service.start(f.stream, { onChunk: item => chunks.push(item) }); f.time(1234);
  const result = active.stop(); await new Promise(resolve => queueMicrotask(resolve)); t.mock.timers.tick(5000);
  const saved = await result; assert.equal(active.terminal.nativeStopObserved, false); assert.equal(saved.metadata.endReason, 'recorder_error');
  assert.equal(saved.metadata.audioIntegrity, 'partial'); assert.equal(chunks.length, 1); t.mock.timers.reset();
});
test('a synchronous persistence callback error stops capture without dropping its delivered bytes', async () => {
  const f = nativeFixture(); const active = f.service.start(f.stream, { onChunk() { throw Error('sink rejected'); } });
  f.encoder().data([5]); const result = await active.done;
  assert.deepEqual([...result.bytes], [5, 3, 4]); assert.equal(result.metadata.audioIntegrity, 'partial');
  assert.equal(result.metadata.endReason, 'recorder_error');
});
