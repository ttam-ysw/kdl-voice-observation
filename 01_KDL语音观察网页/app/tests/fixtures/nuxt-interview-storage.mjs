import { openInterviewRepository } from '../../frontend-pilot/src/services/interview-repository.ts';
import { openInterviewStore } from '/legacy/storage/interview-store.mjs';
import { createInterviewSession, interviewHash } from '/legacy/fusion/interview-session.mjs';

const name = 'fictional-nuxt-interview-2d-old-new', otherName = 'fictional-nuxt-interview-2d-new-old', pcmName = 'fictional-nuxt-interview-pcm-cas';
const scope = 'fictional-owner', classId = 'fictional-class', at = '2026-10-16T08:00:00.000Z';
const checkRows = [], opened = new Set();
export const interviewStorageProgress = () => [...checkRows];
const check = (label, passed) => { if (!passed) throw Error(label); checkRows.push({ name: label, passed: true }); };
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const eq = (label, left, right) => check(label, JSON.stringify(stable(left)) === JSON.stringify(stable(right)));
async function rejects(label, action, code) {
  try { await action(); throw Error('MISSING_REJECTION:' + label); }
  catch (error) {
    if (error.code !== code) throw Error(label + ': expected ' + code + ', received ' + String(error.code) + ' / ' + error.message);
    check(label, true);
  }
}
const open = async (factory, database = name, owner = scope) => { const store = await factory({ scope: owner, name: database }); opened.add(store); return store; };
const close = store => { store.close(); opened.delete(store); };
const newSession = id => createInterviewSession({ id, classId, observerId: scope, createdAt: at });
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const complete = tx => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });

async function encoded(value) {
  if (value instanceof Blob) return { type: 'blob', mimeType: value.type, size: value.size, sha256: await interviewHash(value), bytes: [...new Uint8Array(await value.arrayBuffer())] };
  if (value instanceof Date) return { type: 'date', value: value.toISOString() };
  if (ArrayBuffer.isView(value)) return { type: value.constructor.name, bytes: [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)] };
  if (Array.isArray(value)) return Promise.all(value.map(encoded));
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.keys(value).sort().map(async key => [key, await encoded(value[key])])));
  return value;
}
async function raw(database, mutate) {
  const db = await request(indexedDB.open(database));
  try {
    const stores = [...db.objectStoreNames], tx = db.transaction(stores, mutate ? 'readwrite' : 'readonly'), done = complete(tx);
    if (mutate) { await mutate(tx); await done; return; }
    const tables = await Promise.all(stores.map(async storeName => {
      const table = tx.objectStore(storeName), values = request(table.getAll()), keys = request(table.getAllKeys());
      const indexes = [...table.indexNames].map(indexName => {
        const index = table.index(indexName); return { name: indexName, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
      });
      return { name: storeName, keyPath: table.keyPath, autoIncrement: table.autoIncrement, indexes, keys: await keys, values: await values };
    }));
    await done;
    return encoded({ version: db.version, tables });
  } finally { db.close(); }
}
async function chunk(id, segmentId, sequence, segmentSequence, startMs, endMs, text, mimeType = 'audio/webm;codecs=opus') {
  const blob = new Blob([text], { type: mimeType });
  return { id, interviewId: 'interview-a', segmentId, sequence, segmentSequence, startMs, endMs, capturedAt: at, mimeType, byteLength: blob.size, sha256: await interviewHash(blob), blob,
    futureChunkMetadata: { source: 'fictional-only', bytes: new Uint8Array([7, 9, 13]) } };
}
async function traceChunkReads(work, { indexRows, indexKeys, primaryResult } = {}) {
  const get = IDBObjectStore.prototype.get, getAll = IDBIndex.prototype.getAll, getAllKeys = IDBIndex.prototype.getAllKeys;
  const arrayBuffer = Blob.prototype.arrayBuffer, indexBlobs = new WeakSet(), primaryBlobs = new WeakMap(), transactions = new Set();
  const trace = { primaryKeys: [], hashSequences: [], indexRows: 0, indexKeys: 0, indexBlobReads: 0, transactionCount: 0 };
  const belongs = table => table.name === 'chunks' && table.transaction.db.name === pcmName;
  IDBObjectStore.prototype.get = function (key) {
    const req = get.call(this, key);
    if (belongs(this)) {
      trace.primaryKeys.push(structuredClone(key)); transactions.add(this.transaction);
      req.addEventListener('success', () => {
        if (primaryResult) Object.defineProperty(req, 'result', { value: primaryResult(req.result, key), configurable: true });
        if (req.result?.blob) primaryBlobs.set(req.result.blob, key[2]);
      });
    }
    return req;
  };
  IDBIndex.prototype.getAll = function (...args) {
    const req = getAll.apply(this, args);
    if (this.name === 'session' && belongs(this.objectStore)) {
      trace.indexRows++; transactions.add(this.objectStore.transaction);
      req.addEventListener('success', () => {
        for (const row of req.result) if (row.blob) indexBlobs.add(row.blob);
        indexRows?.(req.result);
      });
    }
    return req;
  };
  IDBIndex.prototype.getAllKeys = function (...args) {
    const req = getAllKeys.apply(this, args);
    if (this.name === 'session' && belongs(this.objectStore)) {
      trace.indexKeys++; transactions.add(this.objectStore.transaction);
      req.addEventListener('success', () => indexKeys?.(req.result));
    }
    return req;
  };
  Blob.prototype.arrayBuffer = function () {
    if (indexBlobs.has(this)) { trace.indexBlobReads++; return Promise.reject(new DOMException('fictional index Blob path unavailable', 'NotFoundError')); }
    if (primaryBlobs.has(this)) trace.hashSequences.push(primaryBlobs.get(this));
    return arrayBuffer.call(this);
  };
  try { const result = await work(); trace.transactionCount = transactions.size; return { result, trace }; }
  finally {
    IDBObjectStore.prototype.get = get; IDBIndex.prototype.getAll = getAll; IDBIndex.prototype.getAllKeys = getAllKeys;
    Blob.prototype.arrayBuffer = arrayBuffer;
  }
}
export async function interviewStorageCheckpoint() {
  const store = await openInterviewRepository({ scope, name: pcmName });
  try {
    const session = await store.get('pcm-interview'), chunks = await store.getChunks('pcm-interview');
    const pcm = session ? await Promise.all(session.iflytekSpeech.pieces.map(async piece => ({ id: piece.id, sha256: await interviewHash(piece.audio), type: piece.audio.type, size: piece.audio.size }))) : [];
    return { oldToNew: await raw(name), newToOld: await raw(otherName), pcm: { revision: session?.revision, history: session?.document.history,
      chunks: chunks.map(chunk => ({ id: chunk.id, sha256: chunk.sha256 })), pieces: pcm } };
  } finally { store.close(); }
}

export async function runInterviewStorageChecks() {
  checkRows.length = 0;
  const OriginalDate = globalThis.Date;
  globalThis.Date = class extends OriginalDate { constructor(...args) { super(...(args.length ? args : [at])); } static now() { return OriginalDate.parse(at); } };
  try {
    let old = await open(openInterviewStore);
    const initial = newSession('interview-a');
    initial.futureExtension = { nested: ['unchanged', { bytes: new Uint8Array([0, 127, 255]), at: new OriginalDate(at) }] };
    initial.onlineSync = { remoteId: 'interview-a', deviceId: 'fictional-device', localSessionId: 'fictional-observation', operations: {
      'classify:retry:old-job': { operationId: 'fixed-paid-operation', action: 'classify', payload: { classId, interviewId: 'interview-a', turnId: 'asr-turn', retry: true }, effect: null, done: false },
      create: { operationId: 'fixed-create-operation', action: 'create', payload: { classId, interviewId: 'interview-a', segmentId: 'segment-a' }, done: true } },
      segmentCaptures: { 'segment-a': { captureId: 'fixed-capture', startedAt: at } }, syncedChunkCount: 0, futureSyncData: ['keep'] };
    initial.document = { ...initial.document, outline: ['刚才发生了什么？'], history: [{ type: 'fictional-history', at }],
      turns: [{ id: 'manual-turn', firstFinal: null, manualOriginal: { text: '😀虚构人工原话', at: OriginalDate.parse(at) }, effectiveText: '😀虚构人工修订', version: 3, history: [{ type: 'text', source: { text: '😀虚构人工原话', version: 2 } }] },
        { id: 'asr-turn', firstFinal: { text: '虚构首次转写', provider: 'fictional-no-network' }, manualOriginal: null, effectiveText: '虚构首次转写', version: 2, history: [] }],
      bindings: { 'speaker-a': { kind: 'student', id: 'fictional-student' } }, deferredSpeakerKeys: ['speaker-b'], futureDocumentField: { original: true } };
    const created = await old.saveSession(initial);
    check('fixed old store creates original v1 session with revision one', created.revision === 1 && created.schema === 'kdl.interview.v1');
    await old.updateSession('interview-a', current => ({ ...current, status: 'recording', segments: [{ id: 'segment-a', state: 'open', startMs: 0, endMs: 0, chunkCount: 0, startedAt: at, futureSegment: true }] }));
    const first = await chunk('chunk-a', 'segment-a', 1, 1, 0, 1200.5, 'fictional original bytes 😀');
    const second = await chunk('chunk-b', 'segment-a', 2, 2, 1200.5, 1200.5, 'fictional zero-time tail');
    await old.appendChunk('interview-a', first); await old.appendChunk('interview-a', second);
    const oldSession = await old.get('interview-a'), oldChunks = await old.getChunks('interview-a'); close(old);
    const before = await raw(name);
    eq('original database version remains one', before.version, 1);
    eq('only original two object stores exist', before.tables.map(table => table.name), ['chunks', 'sessions']);
    const chunkTable = before.tables.find(table => table.name === 'chunks'), sessionTable = before.tables.find(table => table.name === 'sessions');
    eq('original session compound primary key is preserved', sessionTable.keyPath, ['scope', 'id']);
    eq('original chunk compound primary key is preserved', chunkTable.keyPath, ['scope', 'interviewId', 'sequence']);
    eq('original session scope index is preserved', sessionTable.indexes, [{ name: 'scope', keyPath: 'scope', unique: false, multiEntry: false }]);
    eq('original chunk identity and session indexes are preserved', chunkTable.indexes, [{ name: 'identity', keyPath: ['scope', 'interviewId', 'id'], unique: true, multiEntry: false }, { name: 'session', keyPath: ['scope', 'interviewId'], unique: false, multiEntry: false }]);
    let modern = await open(openInterviewRepository);
    eq('new repository reads fixed-old session without changing fields', await encoded(await modern.get('interview-a')), await encoded(oldSession));
    eq('new repository reads fixed-old source bytes and hashes', await encoded(await modern.getChunks('interview-a')), await encoded(oldChunks));
    eq('new read-only access changes no raw rows keys or schema', await raw(name), before);
    const peer = await open(openInterviewRepository, name, 'fictional-peer');
    check('session reads retain account isolation', await peer.get('interview-a') === null);
    eq('session listing retains account isolation', await peer.list(), []);
    eq('chunk reads retain account isolation', await peer.getChunks('interview-a'), []); close(peer);
    await rejects('outdated save retains original revision-conflict error', () => modern.saveSession({ ...oldSession, document: { ...oldSession.document, outline: [] } }, { expectedRevision: 0 }), 'INTERVIEW_REVISION_CONFLICT');
    await rejects('source observer remains immutable', () => modern.updateSession('interview-a', current => ({ ...current, observerId: 'other' })), 'INTERVIEW_IMMUTABLE_SOURCE');
    await rejects('source identity remains immutable', () => modern.updateSession('interview-a', current => ({ ...current, id: 'another' })), 'INTERVIEW_IMMUTABLE_SOURCE');
    await rejects('source class remains immutable', () => modern.updateSession('interview-a', current => ({ ...current, classId: 'another' })), 'INTERVIEW_IMMUTABLE_SOURCE');
    await rejects('asynchronous transforms cannot escape the transaction', () => modern.updateSession('interview-a', async current => current), 'INTERVIEW_ASYNC_TRANSFORM');
    eq('rejected metadata edits leave original rows unchanged', await raw(name), before);
    await Promise.all([
      modern.updateSession('interview-a', current => ({ ...current, document: { ...current.document, outline: ['新的虚构提纲'] } })),
      modern.updateSession('interview-a', current => ({ ...current, document: { ...current.document, history: [...current.document.history, { type: 'concurrent-fictional-edit', at }] } })),
    ]);
    const edited = await modern.get('interview-a');
    eq('concurrent document edits both survive', [edited.document.outline, edited.document.history.at(-1).type], [['新的虚构提纲'], 'concurrent-fictional-edit']);
    eq('new edits preserve original first manual words', edited.document.turns[0].manualOriginal, oldSession.document.turns[0].manualOriginal);
    eq('new edits preserve immutable first ASR words separately', edited.document.turns[1].firstFinal, oldSession.document.turns[1].firstFinal);
    eq('new edits preserve exact paid recovery operation and payload', edited.onlineSync, initial.onlineSync);
    eq('new edits preserve unrecognized typed-array and Date extension', await encoded(edited.futureExtension), await encoded(initial.futureExtension));
    eq('new edits preserve unrecognized document extension', edited.document.futureDocumentField, initial.document.futureDocumentField);
    const third = await chunk('chunk-c', 'segment-a', 3, 3, 1200.5, 1501.25, 'fictional new TS tail');
    const receipt = await modern.appendChunk('interview-a', third);
    check('new chunk receipt follows durable source readback', receipt.durable === true && !receipt.duplicate && receipt.session.chunkCount === 3);
    eq('fractional timing remains exact', receipt.chunk.endMs, 1501.25);
    eq('saved blob bytes match receipt hash', await interviewHash(receipt.chunk.blob), third.sha256);
    eq('saved raw chunk extension remains unchanged', await encoded(receipt.chunk.futureChunkMetadata), await encoded(third.futureChunkMetadata));
    const beforeDuplicate = await raw(name), duplicate = await modern.appendChunk('interview-a', third);
    check('identical source chunk replay is idempotent', duplicate.durable && duplicate.duplicate);
    eq('duplicate source append changes neither counts nor revision', await raw(name), beforeDuplicate);
    await rejects('same sequence changed metadata is a conflict', () => modern.appendChunk('interview-a', { ...third, endMs: 1600 }), 'INTERVIEW_CHUNK_CONFLICT');
    await rejects('invalid source hash never reaches durable storage', () => modern.appendChunk('interview-a', { ...third, sha256: '0'.repeat(64) }), 'INTERVIEW_CHUNK_INVALID');
    await rejects('missing global chunk sequence is rejected', () => modern.appendChunk('interview-a', { ...third, id: 'gap-global', sequence: 5, segmentSequence: 4, startMs: 1501.25, endMs: 1700 }), 'INTERVIEW_CHUNK_SEQUENCE');
    await rejects('missing segment chunk sequence is rejected', () => modern.appendChunk('interview-a', { ...third, id: 'gap-segment', sequence: 4, segmentSequence: 5, startMs: 1501.25, endMs: 1700 }), 'INTERVIEW_CHUNK_SEQUENCE');
    await rejects('source timeline gaps are rejected', () => modern.appendChunk('interview-a', { ...third, id: 'gap-time', sequence: 4, segmentSequence: 4, startMs: 1600, endMs: 1700 }), 'INTERVIEW_CHUNK_SEQUENCE');
    await rejects('actual unique-index failure aborts chunk and metadata atomically', () => modern.appendChunk('interview-a', { ...third, id: first.id, sequence: 4, segmentSequence: 4, startMs: 1501.25, endMs: 1700 }), 'INTERVIEW_STORAGE_FAILED');
    eq('all rejected chunk writes preserve exact committed raw data', await raw(name), beforeDuplicate);
    await modern.updateSession('interview-a', current => ({ ...current, status: 'paused', segments: current.segments.map(segment => ({ ...segment, state: 'complete', endedAt: at, tailMayBeMissing: false })) }));
    await rejects('complete encoder segment refuses additional bytes', () => modern.appendChunk('interview-a', { ...third, id: 'closed-tail', sequence: 4, segmentSequence: 4, startMs: 1501.25, endMs: 1700 }), 'INTERVIEW_SEGMENT_CLOSED');
    await modern.updateSession('interview-a', current => ({ ...current, status: 'recording', segments: [...current.segments, { id: 'segment-b', state: 'open', startMs: current.durationMs, endMs: current.durationMs, chunkCount: 0, startedAt: at }] }));
    const fourth = await chunk('chunk-d', 'segment-b', 4, 1, 1501.25, 2101.75, 'fictional resumed encoder segment', 'audio/mp4');
    await modern.appendChunk('interview-a', fourth);
    eq('resumed segment restarts segment sequence but preserves global sequence', (await modern.getChunks('interview-a', { segmentId: 'segment-b' })).map(value => [value.sequence, value.segmentSequence, value.mimeType]), [[4, 1, 'audio/mp4']]);
    eq('all original chunks remain in original global order', (await modern.getChunks('interview-a')).map(value => value.id), ['chunk-a', 'chunk-b', 'chunk-c', 'chunk-d']);
    const indexGetAll = IDBIndex.prototype.getAll;
    IDBIndex.prototype.getAll = function () { throw new DOMException('synthetic index Blob failure', 'UnknownError'); };
    try {
      eq('native source reads remain available when WebKit index Blob retrieval fails', (await modern.getChunks('interview-a')).map(row => row.sha256), [first.sha256, second.sha256, third.sha256, fourth.sha256]);
      check('interview list does not retrieve Blob-bearing rows via an index', (await modern.list()).some(row => row.id === 'interview-a'));
    } finally { IDBIndex.prototype.getAll = indexGetAll; }
    const objectPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () { throw new DOMException('synthetic quota full', 'QuotaExceededError'); };
    try { await rejects('quota failure is explicit without discarding persisted originals', () => modern.updateSession('interview-a', value => value), 'INTERVIEW_STORAGE_QUOTA'); }
    finally { IDBObjectStore.prototype.put = objectPut; }
    const modernProjection = await encoded({ session: await modern.get('interview-a'), chunks: await modern.getChunks('interview-a'), list: await modern.list() }); close(modern);
    old = await open(openInterviewStore);
    eq('fixed-old implementation reads all new session chunk and listing writes', await encoded({ session: await old.get('interview-a'), chunks: await old.getChunks('interview-a'), list: await old.list() }), modernProjection);
    await old.updateSession('interview-a', current => ({ ...current, status: 'interrupted', segments: current.segments.map(segment => segment.id === 'segment-b' ? { ...segment, state: 'truncated', tailMayBeMissing: true } : segment), interruptions: [...current.interruptions, { at, reason: 'fictional-browser-close', tailMayBeMissing: true }] }));
    const legacyAgain = await encoded(await old.get('interview-a')); close(old);
    modern = await open(openInterviewRepository);
    eq('new repository reopens continued old interrupted session', await encoded(await modern.get('interview-a')), legacyAgain);
    const interrupted = await modern.get('interview-a');
    check('recovery metadata marks uncertain tail without fabricating source', interrupted.segments[1].tailMayBeMissing === true && interrupted.chunkCount === 4 && interrupted.status === 'interrupted');
    const settled = await modern.get('interview-a');
    const cas = await Promise.allSettled([modern.saveSession(settled, { expectedRevision: settled.revision }), modern.saveSession(settled, { expectedRevision: settled.revision })]);
    check('concurrent compare-and-save permits exactly one revision winner', cas.filter(value => value.status === 'fulfilled').length === 1 && cas.filter(value => value.status === 'rejected' && value.reason.code === 'INTERVIEW_REVISION_CONFLICT').length === 1);
    close(modern);
    await rejects('closed new repository retains explicit storage-closed behavior', () => modern.get('interview-a'), 'INTERVIEW_STORAGE_CLOSED');
    modern = await open(openInterviewRepository, otherName);
    const newFirst = newSession('new-only-interview'); newFirst.futureExtension = { keep: true };
    const newSaved = await modern.saveSession(newFirst); close(modern);
    old = await open(openInterviewStore, otherName);
    eq('new-created original-format database opens directly in fixed old implementation', await encoded(await old.get(newSaved.id)), await encoded(newSaved));
    await old.updateSession(newSaved.id, current => ({ ...current, document: { ...current.document, outline: ['旧入口继续编辑'] } })); close(old);
    modern = await open(openInterviewRepository, otherName);
    eq('old edits of new-created database return unchanged to new entry', (await modern.get(newSaved.id)).document.outline, ['旧入口继续编辑']);
    const schema = await raw(otherName);
    eq('new-created schema matches fixed-old two-table indexes', schema.tables.map(({ values, keys, ...table }) => table), before.tables.map(({ values, keys, ...table }) => table)); close(modern);
    const safe = await raw(name);
    await raw(name, async tx => {
      const table = tx.objectStore('chunks'), stored = await request(table.get([scope, 'interview-a', 1]));
      stored.blob = new Blob(['x'.repeat(stored.byteLength)], { type: stored.mimeType }); table.put(stored);
    });
    modern = await open(openInterviewRepository);
    await rejects('real persisted source corruption is detected by new hash readback', () => modern.getChunks('interview-a'), 'INTERVIEW_AUDIO_CORRUPT'); close(modern);
    old = await open(openInterviewStore);
    await rejects('fixed-old hash reader detects the identical corruption', () => old.getChunks('interview-a'), 'INTERVIEW_AUDIO_CORRUPT'); close(old);
    await raw(name, tx => { const table = tx.objectStore('chunks'); return request(table.put({ ...first, scope })); });
    eq('restoring only original fictional bytes retains all pre-corruption rows', await raw(name), safe);
    modern = await open(openInterviewRepository, pcmName);
    const concurrentStore = await open(openInterviewRepository, pcmName);
    const pcmSession = newSession('pcm-interview');
    pcmSession.futureFile = new File([new Uint8Array([3, 7, 11])], 'fictional.wav', { type: 'audio/wav', lastModified: 123 });
    pcmSession.futureMap = new Map([['blob', new Blob([new Uint8Array([19, 23])], { type: 'application/octet-stream' })]]);
    await modern.saveSession(pcmSession);
    await modern.updateSession(pcmSession.id, value => ({ ...value, status: 'recording',
      segments: [{ id: 'pcm-segment', state: 'open', startMs: 0, endMs: 0, chunkCount: 0, startedAt: at }],
      iflytekSpeech: { schema: 'kdl.interview.speech.local.v1', streams: [], pieces: [] } }));
    const pcmHashes = [], rawHashes = []; let transforms = 0, duplicateReceipts = true, retainedSnapshot, retainedList;
    for (let sequence = 1; sequence <= 12; sequence++) {
      const blob = new Blob([new Uint8Array(sequence % 2 ? 51976 : 56666).fill(sequence)], { type: 'audio/webm; codecs=opus' });
      const audio = new Blob([new Uint8Array(64044).fill(sequence + 32)], { type: 'audio/wav' });
      const sha256 = await interviewHash(blob), pcmHash = await interviewHash(audio);
      pcmHashes.push(pcmHash); rawHashes.push(sha256);
      const native = { id: 'native-' + sequence, interviewId: pcmSession.id, segmentId: 'pcm-segment', sequence, segmentSequence: sequence,
        startMs: (sequence - 1) * 2003, endMs: sequence * 2003, capturedAt: at, mimeType: blob.type, byteLength: blob.size, sha256, blob };
      const writes = await Promise.all([
        modern.appendChunk(pcmSession.id, native), concurrentStore.appendChunk(pcmSession.id, native),
        concurrentStore.updateSession(pcmSession.id, value => { transforms++; value.iflytekSpeech.pieces.push({ id: 'pcm-' + sequence, audio, sha256: pcmHash, state: 'ready' }); return value; }),
        modern.updateSession(pcmSession.id, value => { value.document.history.push({ type: 'concurrent-metadata', sequence }); return value; }),
      ]);
      duplicateReceipts &&= writes[0].duplicate !== writes[1].duplicate && writes[0].durable && writes[1].durable;
      if (sequence === 1) { retainedSnapshot = await modern.get(pcmSession.id); retainedList = await concurrentStore.list(); }
      for (let index = 0; index < 5; index++) await modern.updateSession(pcmSession.id, value => { value.iflytekSpeech.pieces.at(-1).state = index % 2 ? 'sending' : 'sent'; return value; });
    }
    const pcmSaved = await modern.get(pcmSession.id), nativeSaved = await modern.getChunks(pcmSession.id);
    check('concurrent duplicate raw appends have exactly one durable writer', duplicateReceipts && pcmSaved.chunkCount === 12 && nativeSaved.length === 12);
    eq('revision retries preserve every concurrent metadata edit', pcmSaved.document.history.map(row => row.sequence), Array.from({ length: 12 }, (_, index) => index + 1));
    check('revision retries do not repeat successful PCM transforms', transforms === 12 && pcmSaved.iflytekSpeech.pieces.length === 12 && pcmSaved.revision === 98);
    eq('repeated PCM rewrites preserve every native chunk hash', nativeSaved.map(chunk => chunk.sha256), rawHashes);
    eq('PCM range reads retain exact overlap boundaries and original sequence', (await modern.getChunks(pcmSession.id, { segmentId: 'pcm-segment', startMs: 2003, endMs: 6009 })).map(chunk => chunk.sequence), [2, 3]);
    eq('bounded synchronization reads stop at their native sequence', (await modern.getChunks(pcmSession.id, { throughSequence: 2, startMs: 0, endMs: 7000 })).map(chunk => chunk.sequence), [1, 2]);
    const range = { segmentId: 'pcm-segment', throughSequence: 10, startMs: 2003, endMs: 6009 };
    const narrowed = await traceChunkReads(() => modern.getChunks(pcmSession.id, range));
    eq('bounded read fetches only actual selected native primary keys', narrowed.trace.primaryKeys, [[scope, pcmSession.id, 2], [scope, pcmSession.id, 3]]);
    eq('bounded read hashes only selected primary-row Blobs and never index Blob paths', narrowed.trace.hashSequences.sort((a, b) => a - b), [2, 3]);
    check('range metadata keys and primary rows share one real readonly snapshot', narrowed.trace.transactionCount === 1
      && narrowed.trace.indexRows === 1 && narrowed.trace.indexKeys === 1 && narrowed.trace.indexBlobReads === 0);
    eq('range selection preserves complete original selected bytes', await encoded(narrowed.result), await encoded(nativeSaved.slice(1, 3)));
    const prefix = await traceChunkReads(() => modern.getChunks(pcmSession.id, { throughSequence: 2 }));
    eq('sequence-only boundary avoids primary reads for later original chunks', prefix.trace.primaryKeys, [[scope, pcmSession.id, 1], [scope, pcmSession.id, 2]]);
    const absent = await traceChunkReads(() => modern.getChunks(pcmSession.id, { segmentId: 'no-such-segment' }));
    check('empty segment selection reads no original primary rows or bytes', absent.result.length === 0 && absent.trace.primaryKeys.length === 0 && absent.trace.hashSequences.length === 0);
    const completeRead = await traceChunkReads(() => modern.getChunks(pcmSession.id));
    eq('unbounded export source still fetches and hashes every original primary row', completeRead.trace.primaryKeys,
      Array.from({ length: 12 }, (_, position) => [scope, pcmSession.id, position + 1]));
    eq('unbounded export source retains every original hash in order', completeRead.result.map(row => row.sha256), rawHashes);
    check('unbounded source keeps original key-only index path', completeRead.trace.indexRows === 0 && completeRead.trace.indexKeys === 1
      && completeRead.trace.hashSequences.length === 12 && completeRead.trace.transactionCount === 1);
    await rejects('index rows and actual primary key counts must agree', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { indexKeys: keys => keys.pop() }), 'INTERVIEW_STORAGE_READ_FAILED');
    await rejects('index cannot supply another account primary key', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { indexKeys: keys => { keys[1] = ['other-account', pcmSession.id, 2]; } }), 'INTERVIEW_STORAGE_READ_FAILED');
    await rejects('index cannot supply another interview metadata row', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { indexRows: rows => { rows[1].interviewId = 'other-interview'; } }), 'INTERVIEW_STORAGE_READ_FAILED');
    await rejects('indexed source identity must match the actual primary row', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { indexRows: rows => { rows[1].id = 'other-chunk'; } }), 'INTERVIEW_STORAGE_READ_FAILED');
    await rejects('missing selected primary row fails instead of returning incomplete audio', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { primaryResult: (row, key) => key[2] === 2 ? undefined : row }), 'INTERVIEW_STORAGE_READ_FAILED');
    await rejects('selected primary row retains account boundary', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { primaryResult: row => ({ ...row, scope: 'other-account' }) }), 'INTERVIEW_STORAGE_READ_FAILED');
    await rejects('selected primary row cannot escape the requested time boundary', () => traceChunkReads(() => modern.getChunks(pcmSession.id, range),
      { primaryResult: row => ({ ...row, startMs: 90000, endMs: 92000 }) }), 'INTERVIEW_STORAGE_READ_FAILED');
    // Keep an independent copy before deliberately replacing this source row;
    // WebKit may retire its old file-backed Blob during the corruption fixture.
    const originalSecond = { ...nativeSaved[1], blob: new Blob([await nativeSaved[1].blob.arrayBuffer()], { type: nativeSaved[1].mimeType }) };
    await raw(pcmName, tx => request(tx.objectStore('chunks').put({ ...nativeSaved[1], scope,
      blob: new Blob([new Uint8Array(nativeSaved[1].byteLength).fill(255)], { type: nativeSaved[1].mimeType }) })));
    try {
      await rejects('bounded current original still rejects genuinely persisted byte corruption', () => modern.getChunks(pcmSession.id, range), 'INTERVIEW_AUDIO_CORRUPT');
      eq('unselected damaged later audio does not block verified earlier source', (await modern.getChunks(pcmSession.id, { throughSequence: 1 })).map(row => row.sha256), [rawHashes[0]]);
      await rejects('complete export source still detects corruption outside a smaller successful range', () => modern.getChunks(pcmSession.id), 'INTERVIEW_AUDIO_CORRUPT');
    } finally { await raw(pcmName, tx => request(tx.objectStore('chunks').put({ ...originalSecond, scope }))); }
    for (const options of [{ throughSequence: 0 }, { throughSequence: 1.5 }, { startMs: -1 }, { endMs: Infinity }, { startMs: 7, endMs: 7 }])
      await rejects('invalid native read bounds are rejected: ' + JSON.stringify(options), () => modern.getChunks(pcmSession.id, options), 'INTERVIEW_INVALID');
    eq('all persisted PCM bytes survive repeated session rewrites', await Promise.all(pcmSaved.iflytekSpeech.pieces.map(piece => interviewHash(piece.audio))), pcmHashes);
    eq('public get returns PCM bytes that survive later writes by another repository', await interviewHash(retainedSnapshot.iflytekSpeech.pieces[0].audio), pcmHashes[0]);
    eq('public list returns PCM bytes that survive later writes by another repository', await interviewHash(retainedList[0].iflytekSpeech.pieces[0].audio), pcmHashes[0]);
    check('PCM remains a Blob with its original MIME type and size', pcmSaved.iflytekSpeech.pieces.every(piece => piece.audio instanceof Blob && piece.audio.type === 'audio/wav' && piece.audio.size === 64044));
    check('session materialization preserves File metadata and bytes', pcmSaved.futureFile instanceof File && pcmSaved.futureFile.name === 'fictional.wav'
      && pcmSaved.futureFile.lastModified === 123 && String(new Uint8Array(await pcmSaved.futureFile.arrayBuffer())) === '3,7,11');
    check('session materialization preserves Blob values in future Map extensions', pcmSaved.futureMap instanceof Map && String(new Uint8Array(await pcmSaved.futureMap.get('blob').arrayBuffer())) === '19,23');
    const externalPrepared = await modern.get(pcmSession.id), beforeExternalRevision = externalPrepared.revision;
    const nativeArrayBuffer = Blob.prototype.arrayBuffer; let externalInjected = false, externalTransformCalls = 0;
    Blob.prototype.arrayBuffer = async function () {
      const bytes = await nativeArrayBuffer.call(this);
      if (!externalInjected && this.size === 64044) {
        externalInjected = true;
        await raw(pcmName, tx => {
          const table = tx.objectStore('sessions'), found = table.get([scope, pcmSession.id]);
          return new Promise((resolve, reject) => {
            found.onerror = () => reject(found.error);
            found.onsuccess = () => {
              const replacement = { ...externalPrepared, scope, revision: found.result.revision + 1,
                document: { ...externalPrepared.document, history: [...externalPrepared.document.history, { type: 'external-writer' }] } };
              const put = table.put(replacement); put.onsuccess = resolve; put.onerror = () => reject(put.error);
            };
          });
        });
      }
      return bytes;
    };
    try {
      await modern.updateSession(pcmSession.id, value => {
        externalTransformCalls++; value.document.history.push({ type: 'after-external-writer' }); return value;
      });
    } finally { Blob.prototype.arrayBuffer = nativeArrayBuffer; }
    const afterExternal = await modern.get(pcmSession.id);
    check('external unlocked writer forces a fresh revision without repeating the transform', externalInjected && externalTransformCalls === 1 && afterExternal.revision === beforeExternalRevision + 2);
    eq('revision retry retains both external and current metadata changes', afterExternal.document.history.slice(-2).map(row => row.type), ['external-writer', 'after-external-writer']);
    eq('revision retry during asynchronous materialization preserves every PCM hash', await Promise.all(afterExternal.iflytekSpeech.pieces.map(piece => interviewHash(piece.audio))), pcmHashes);
    const originalArrayBuffer = Blob.prototype.arrayBuffer; let injectMissing = true, diagnostic;
    Blob.prototype.arrayBuffer = function () {
      if (injectMissing && this.size === 64044) { injectMissing = false; return Promise.reject(new DOMException('private nonexistent audio path', 'NotFoundError')); }
      return originalArrayBuffer.call(this);
    };
    try {
      await rejects('missing PCM in an unchanged revision is not hidden by a retry', async () => {
        try { await modern.get(pcmSession.id); } catch (error) { diagnostic = error.interviewDiagnostic; throw error; }
      }, 'INTERVIEW_STORAGE_READ_FAILED');
    } finally { Blob.prototype.arrayBuffer = originalArrayBuffer; }
    eq('missing PCM reports only safe readback stage and native exception name', diagnostic,
      { stage: 'session_readback', code: 'INTERVIEW_STORAGE_READ_FAILED', nativeName: 'NotFoundError' });
    Blob.prototype.arrayBuffer = function () {
      if (this.size === 64044) return Promise.reject(new DOMException('fictional previously missing PCM file', 'NotFoundError'));
      return originalArrayBuffer.call(this);
    };
    try {
      await rejects('strict full-session list exposes historical PCM failure instead of claiming success', () => modern.list(), 'INTERVIEW_STORAGE_READ_FAILED');
      const visibleMetadata = await modern.getMetadata(pcmSession.id), listedMetadata = await modern.listMetadata();
      check('explicit metadata access lists historical failures without deleting their PCM fields', listedMetadata.some(row => row.id === pcmSession.id)
        && visibleMetadata.iflytekSpeech.pieces.length === 12 && visibleMetadata.iflytekSpeech.pieces[0].audio instanceof Blob);
      eq('historical PCM failure leaves independent native audio hashes readable', (await modern.getChunks(pcmSession.id)).map(chunk => chunk.sha256), rawHashes);
      const freshAfterFailure = await modern.saveSession(newSession('fresh-after-historical-pcm-failure'));
      check('historical PCM failure does not prevent saving an independent new session', (await modern.get(freshAfterFailure.id)).id === freshAfterFailure.id);
    } finally { Blob.prototype.arrayBuffer = originalArrayBuffer; }
    close(modern); close(concurrentStore); old = await open(openInterviewStore, pcmName);
    const legacyPcm = await old.get(pcmSession.id);
    eq('fixed old reader retains all new PCM Blob bytes after reopen', await Promise.all(legacyPcm.iflytekSpeech.pieces.map(piece => interviewHash(piece.audio))), pcmHashes);
    close(old);
    return { checks: [...checkRows], databases: [name, otherName, pcmName], boundary: 'Fictional IndexedDB source bytes and metadata only; no microphone, suppliers, cloud, paid jobs or real user data.' };
  } finally {
    globalThis.Date = OriginalDate;
    for (const store of opened) { store.close(); opened.delete(store); }
  }
}
