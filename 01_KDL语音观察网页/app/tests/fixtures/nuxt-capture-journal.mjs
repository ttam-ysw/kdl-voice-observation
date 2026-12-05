import { openCaptureJournal, createCaptureJournalWriter, captureJournalHash } from '/frontend-pilot/src/services/capture-journal.ts';
import { legacyBrowserDatabases } from '/frontend-pilot/src/services/legacy-browser-storage.ts';
import { openObservationStore } from '/legacy/data/indexeddb-store.mjs';
import { createObservationService } from '/legacy/data/observation-service.mjs';

const scope = { ownerId: 'fictional-journal-observer', classId: 'fictional-journal-class', sessionId: 'fictional-journal-session' };
const binding = (ref, suffix) => ({ ...scope, ...ref, beginOperationId: 'begin-' + suffix, stageOperationId: 'stage-' + suffix, verifyOperationId: 'verify-' + suffix, cancelOperationId: 'cancel-' + suffix });
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const done = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || Error('aborted')); tx.onerror = () => {}; });
const checks = [];
const check = (name, value) => { checks.push({ name, pass: !!value }); if (!value) throw Error(name); };
const reject = async (name, work, code) => { let error; try { await work(); } catch (e) { error = e; } check(name + (error ? '' : ' (rejection required)'), Array.isArray(code) ? code.includes(error?.code) : error?.code === code); };
const metadata = reason => ({ mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1200, endReason: reason, audioIntegrity: 'partial' });
async function schema() {
  const result = [];
  for (const spec of legacyBrowserDatabases) {
    const db = await request(indexedDB.open(spec.name));
    try { result.push({ name: db.name, version: db.version, stores: [...db.objectStoreNames] }); } finally { db.close(); }
  }
  return result;
}
async function createSeven() {
  for (const spec of legacyBrowserDatabases) {
    const req = indexedDB.open(spec.name, spec.version);
    req.onupgradeneeded = () => {
      for (const table of spec.tables) {
        const store = req.result.createObjectStore(table.name, table.keyPath === null ? undefined : { keyPath: table.keyPath });
        for (const index of table.indexes) store.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
      }
    };
    const db = await request(req); db.close();
  }
}
async function rawChunks(key) {
  const db = await request(indexedDB.open('kdl-short-capture-journal-fictional-v1'));
  try { const tx = db.transaction('chunks', 'readonly'), completion = done(tx); const rows = await request(tx.objectStore('chunks').index('capture').getAll(key)); await completion; return rows; }
  finally { db.close(); }
}
export async function runCaptureJournalChecks() {
  checks.length = 0; await createSeven(); const before = await schema();
  const formalStore = await openObservationStore(), formal = createObservationService(formalStore, { schemaVersion: '1.4' });
  await formal.create(scope.sessionId, { observer: scope.ownerId, observationTarget: 'fictional-student' }, 'create-journal-session');
  await formal.execute(scope.sessionId, { type: 'start', operationId: 'start-journal-session' });
  const first = await formal.execute(scope.sessionId, { type: 'beginCapture', operationId: 'begin-first' });
  const source = binding(first.result, 'first');
  let abortNext = true, abortedTransactions = 0;
  const factory = { open(...args) {
    const req = indexedDB.open(...args);
    req.addEventListener('success', () => {
      const db = req.result, transaction = db.transaction.bind(db);
      db.transaction = (...txArgs) => {
        const tx = transaction(...txArgs);
        if (txArgs[1] === 'readwrite' && abortNext === 'now') { abortNext = false; tx.addEventListener('abort', () => abortedTransactions++); queueMicrotask(() => tx.abort()); }
        return tx;
      };
    }); return req;
  } };
  const journal = await openCaptureJournal({ name: 'kdl-short-capture-journal-fictional-v1', factory });
  try {
    await journal.create(source); await journal.claimWriter(source, 'writer-one');
    check('journal adds an isolated eighth v1 database without changing seven original schemas', JSON.stringify(await schema()) === JSON.stringify(before));
    const faults = [], writer = createCaptureJournalWriter(journal, source, { writerId: 'writer-one', isCurrent: () => true, onFault: e => faults.push(e.code) });
    abortNext = 'now';
    writer.enqueue({ sequence: 0, blob: new Blob([new Uint8Array([1, 2])]), mimeType: 'audio/webm', elapsedMs: 1000 });
    await reject('actual aborted IDB transaction retains original block', () => writer.drain(), ['JOURNAL_TRANSACTION_ABORTED', 'JOURNAL_REQUEST_FAILED']);
    check('actual browser transaction emits abort and commits no block', abortedTransactions === 1 && (await rawChunks(JSON.stringify([scope.ownerId, scope.sessionId, source.attemptId]))).length === 0);
    writer.enqueue({ sequence: 1, blob: new Blob([new Uint8Array([3, 4])]), mimeType: 'audio/webm', elapsedMs: 1200 });
    check('failed block and final block remain in memory together', writer.pendingCount === 2 && faults.length === 1);
    await writer.retryPending(); check('same-block retry commits a continuous sequence once', writer.pendingCount === 0 && (await rawChunks(JSON.stringify([scope.ownerId, scope.sessionId, source.attemptId]))).length === 2);
    const bytes = new Uint8Array([1, 2, 3, 4]), meta = metadata('page_unloading');
    await writer.seal({ bytes, playable: true, metadata: meta }, { nativeStopObserved: true, chunkCount: 2, endReason: 'page_unloading', elapsedMs: 1200, mimeType: 'audio/webm' });
    const candidate = await journal.readCandidate(source);
    check('continuous native chunks reassemble exact bytes with a terminal proof', candidate.sha256 === await captureJournalHash(bytes) && !candidate.tailUnknown && candidate.entry.status === 'sealed');
    await reject('a changed account cannot read another identity journal', () => journal.readCandidate({ ...source, ownerId: 'another-account' }), 'JOURNAL_ENTRY_INVALID');
    await reject('original stage operation cannot be replaced', () => journal.readCandidate({ ...source, stageOperationId: 'different-stage' }), 'JOURNAL_BINDING_CHANGED');
    await reject('formal metadata accepts exactly the existing five fields', () => journal.freezeSaveIntent(source, { metadata: { ...meta, chunkCount: 2 }, byteLength: 4, sha256: candidate.sha256 }), 'JOURNAL_METADATA_INVALID');
    await reject('a sealed partial cannot be silently upgraded into complete evidence', () => journal.freezeSaveIntent(source, { metadata: { ...meta, audioIntegrity: 'complete' }, byteLength: 4, sha256: candidate.sha256 }), 'JOURNAL_FORMAL_METADATA_MISMATCH');
    await journal.freezeSaveIntent(source, { metadata: meta, byteLength: 4, sha256: candidate.sha256 });
    await reject('promotion requires the original formal stage receipt', () => journal.markPromoted(source, formal), 'JOURNAL_FORMAL_RECEIPT_REQUIRED');
    await formal.execute(scope.sessionId, { type: 'stageCapturedAudio', operationId: source.stageOperationId, draftId: source.draftId, attemptId: source.attemptId, bytes, metadata: meta });
    await reject('a committed original without verify receipt remains unpromoted', () => journal.markPromoted(source, formal), 'JOURNAL_FORMAL_RECEIPT_REQUIRED');
    await formal.execute(scope.sessionId, { type: 'verifyAudio', operationId: source.verifyOperationId, draftId: source.draftId, attemptId: source.attemptId });
    await reject('readback corruption cannot mark promoted', () => journal.markPromoted(source, { ...formal, readAttemptAudio: async (...args) => { const row = await formal.readAttemptAudio(...args); row.bytes[0] = 99; return row; } }), 'JOURNAL_FORMAL_READBACK_MISMATCH');
    await journal.markPromoted(source, formal); await journal.markPromoted(source, formal);
    check('formal committed readback promotes idempotently and preserves both original blocks', (await journal.readCandidate(source)).promoted && (await rawChunks(candidate.entry.key)).length === 2);
    await reject('saved formal evidence cannot be cancelled', () => journal.requestCancel(source), 'JOURNAL_SAVED_CAPTURE_CANNOT_CANCEL');

    const rerecord = await formal.execute(scope.sessionId, { type: 'rerecord', operationId: 'begin-cancelled', draftId: source.draftId, attemptId: source.attemptId });
    const cancelled = binding(rerecord.result, 'cancelled'); await journal.create(cancelled); await journal.claimWriter(cancelled, 'cancel-writer');
    const cancelWriter = createCaptureJournalWriter(journal, cancelled, { writerId: 'cancel-writer', isCurrent: () => true });
    cancelWriter.enqueue({ sequence: 0, blob: new Blob(['cancel-head']), mimeType: 'audio/webm', elapsedMs: 100 }); await cancelWriter.drain();
    await journal.requestCancel(cancelled);
    cancelWriter.enqueue({ sequence: 1, blob: new Blob(['cancel-tail']), mimeType: 'audio/webm', elapsedMs: 150 }); await cancelWriter.drain();
    await reject('cancel intent alone does not count as confirmed cancellation', () => journal.markCancelled(cancelled, formal), 'JOURNAL_CANCEL_RECEIPT_REQUIRED');
    await formal.execute(scope.sessionId, { type: 'cancelCapture', operationId: cancelled.cancelOperationId, draftId: cancelled.draftId, attemptId: cancelled.attemptId });
    await journal.markCancelled(cancelled, formal);
    check('cancel receipt leaves private head/tail blocks ineligible and does not resurrect the attempt', (await journal.readCandidate(cancelled)).cancelled && (await rawChunks(JSON.stringify([scope.ownerId, scope.sessionId, cancelled.attemptId]))).length === 2);
    await reject('cancelled recording cannot be restored', () => journal.markRestoreIntent(cancelled), 'JOURNAL_CANCELLED_CANNOT_RESTORE');
    const lateHash = await captureJournalHash(new Uint8Array([8]));
    await reject('late callback cannot append to a confirmed cancellation', () => journal.appendChunk(cancelled, { sequence: 2, bytes: new Uint8Array([8]), sha256: lateHash, mimeType: 'audio/webm', elapsedMs: 200 }, 'cancel-writer'), 'JOURNAL_APPEND_CLOSED');

    const prefix = binding({ draftId: 'fictional-prefix-draft', attemptId: 'fictional-prefix-attempt' }, 'prefix');
    await journal.create(prefix); await journal.claimWriter(prefix, 'old-writer');
    const one = new Uint8Array([5]); const prefixChunk = { sequence: 0, bytes: one, sha256: await captureJournalHash(one), mimeType: 'audio/webm', elapsedMs: 1000 };
    await journal.appendChunk(prefix, prefixChunk, 'old-writer'); await journal.appendChunk(prefix, prefixChunk, 'old-writer');
    const otherHash = await captureJournalHash(new Uint8Array([9]));
    await reject('same sequence with different bytes cannot replace original data', () => journal.appendChunk(prefix, { ...prefixChunk, bytes: new Uint8Array([9]), sha256: otherHash }, 'old-writer'), 'JOURNAL_SEQUENCE_REUSED');
    await journal.claimWriter(prefix, 'new-writer');
    await reject('persisted replacement token fences a late old writer', () => journal.appendChunk(prefix, prefixChunk, 'old-writer'), 'JOURNAL_WRITER_REPLACED');
    await reject('missing sequence cannot be skipped by a later block', () => journal.appendChunk(prefix, { ...prefixChunk, sequence: 2 }, 'new-writer'), 'JOURNAL_CHUNK_GAP');
    const recovered = await journal.readCandidate(prefix);
    check('unsealed prefix remains explicitly tail unknown and not formal audio', recovered.tailUnknown && recovered.entry.status === 'recording' && recovered.entry.saveIntent === null);
    await journal.markRestoreIntent(prefix);
    check('restored ASR admission guard is durable without changing identity or operations', (await journal.readCandidate(prefix)).entry.restored && (await journal.readCandidate(prefix)).entry.binding.stageOperationId === prefix.stageOperationId);
    const rescue = JSON.parse(await (await journal.exportPrivate(source)).text());
    check('private rescue is scoped to one capture and explicitly distinct from a formal export', rescue.format === 'kdl.private-short-capture-rescue.v1' && rescue.entry.binding.attemptId === source.attemptId && rescue.sha256 === candidate.sha256 && atob(rescue.bytesBase64).length === 4);

    const db = await request(indexedDB.open('kdl-short-capture-journal-fictional-v1'));
    try { const tx = db.transaction('chunks', 'readwrite'), complete = done(tx), table = tx.objectStore('chunks'); const row = await request(table.get([recovered.entry.key, 0])); row.bytes[0] = 88; table.put(row); await complete; } finally { db.close(); }
    check('one damaged chunk does not hide the other recovery list entries', (await journal.list(scope)).length === 3);
    await reject('candidate inspection detects damaged original bytes', () => journal.readCandidate(prefix), 'JOURNAL_CHUNK_CORRUPTED');
    const damagedRescue = JSON.parse(await (await journal.exportPrivate(prefix)).text());
    check('damaged rescue retains raw bytes and both hashes without claiming complete assembled audio', damagedRescue.integrity === 'damaged' && damagedRescue.bytesBase64 === null && atob(damagedRescue.chunks[0].bytesBase64).charCodeAt(0) === 88 && damagedRescue.chunks[0].storedSha256 !== damagedRescue.chunks[0].actualSha256);
    const badRef = await formal.execute(scope.sessionId, { type: 'rerecord', operationId: 'begin-bad-cancel', draftId: source.draftId, attemptId: source.attemptId });
    const badCancel = binding(badRef.result, 'bad-cancel'); await journal.create(badCancel); await journal.claimWriter(badCancel, 'bad-cancel-writer');
    await journal.appendChunk(badCancel, prefixChunk, 'bad-cancel-writer');
    const badKey = JSON.stringify([scope.ownerId, scope.sessionId, badCancel.attemptId]);
    const badDb = await request(indexedDB.open('kdl-short-capture-journal-fictional-v1'));
    try { const tx = badDb.transaction('chunks', 'readwrite'), complete = done(tx), table = tx.objectStore('chunks'); const row = await request(table.get([badKey, 0])); row.bytes[0] = 66; table.put(row); await complete; } finally { badDb.close(); }
    await journal.requestCancel(badCancel);
    await formal.execute(scope.sessionId, { type: 'cancelCapture', operationId: badCancel.cancelOperationId, draftId: badCancel.draftId, attemptId: badCancel.attemptId });
    await journal.markCancelled(badCancel, formal); await journal.markCancelled(badCancel, formal);
    check('confirmed original cancellation succeeds even when a retained raw block is damaged', (await journal.list(scope)).find(row => row.binding.attemptId === badCancel.attemptId)?.status === 'cancelled');
    const cancelledRescue = JSON.parse(await (await journal.exportPrivate(badCancel)).text());
    check('damaged cancelled blocks remain available only as a scoped private rescue', cancelledRescue.integrity === 'damaged' && cancelledRescue.entry.status === 'cancelled' && cancelledRescue.chunks.length === 1 && atob(cancelledRescue.chunks[0].bytesBase64).charCodeAt(0) === 66);
    check('legacy seven database versions and table names are unchanged after fault recovery', JSON.stringify(await schema()) === JSON.stringify(before));
    return { checks, checkpoint: { scope, source, cancelled, prefix }, boundary: 'Actual browser IndexedDB with fictional bytes and fixed legacy data service; no microphone, network provider, ASR or paid request.' };
  } finally { journal.close(); formalStore.close(); }
}
export async function readCaptureJournalCheckpoint(checkpoint) {
  const journal = await openCaptureJournal({ name: 'kdl-short-capture-journal-fictional-v1' });
  try {
    const rows = await journal.list(checkpoint.scope);
    return { entries: rows.map(row => ({ attemptId: row.binding.attemptId, status: row.status, restored: row.restored, chunks: row.chunkCount })),
      formalBytes: [...(await journal.readCandidate(checkpoint.source)).bytes], cancelled: (await journal.readCandidate(checkpoint.cancelled)).cancelled };
  } finally { journal.close(); }
}
