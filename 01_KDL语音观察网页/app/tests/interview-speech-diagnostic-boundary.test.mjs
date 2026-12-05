import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { interviewHash } from '../fusion/interview-session.mjs';
import { manualInterviewTurn, appendInterviewTurn } from '../fusion/interview-document.mjs';

// Reuse the fictional SQLite/API fixture with the actual TS synchronizer, while
// registering only these targeted boundary checks from this module.
const sourceFile = new URL('./m028-interview-sync.test.mjs', import.meta.url);
let source = await readFile(sourceFile, 'utf8');
source = source.replace("import test from 'node:test';", 'const test=()=>{};');
source = source.replace("import { createOnlineInterviewSync, exportSharedInterview, interviewSyncPending } from '../frontend/online-interviews.js';",
  "import {createOnlineInterviewSync as typed,interviewSyncPending} from '../frontend-pilot/src/services/interview-sync.ts'; const createOnlineInterviewSync=options=>typed({...options,locks:{request:async(name,_options,run)=>run({name})}});");
source = source.replace(/from\s*(['"])(\.[^'"]+)\1/g, (_all, _quote, path) => 'from ' + JSON.stringify(new URL(path, sourceFile).href));
source += '\nexport {fixture};';
const { fixture } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('PCM source sync stops at its fixed sequence despite later native chunks and pending registrations', async t => {
  const f = await fixture(t); await f.start(); await f.chunk(); await f.chunk(); const third = await f.chunk();
  const thirdMeta = Object.fromEntries(['id','interviewId','segmentId','sequence','segmentSequence','startMs','endMs','capturedAt','mimeType','byteLength','sha256'].map(key => [key, third[key]]));
  await f.store.updateSession(f.interviewId, current => { current.onlineSync.operations['chunk:' + third.id] = {
    operationId: 'later-original-register', action: 'registerChunk', done: false,
    payload: { classId: f.classId, interviewId: f.interviewId, chunk: { ...thirdMeta, durationMethod: 'capture_clock' } }, effect: null }; return current; });
  let arrived = false;
  f.intercept(async ({ phase, input }) => { if (!arrived && phase === 'after' && input.method === 'PUT') { arrived = true; await f.chunk(); } });
  const options = [], rawGet = f.store.getChunks;
  f.store.getChunks = async (id, bound) => { options.push(bound); return rawGet(id); };
  await f.sync().syncAudio(f.session(), f.store, { throughSequence: 2 });
  assert.deepEqual(options, [{ throughSequence: 2 }]);
  assert.equal(f.remote().chunkCount, 2); assert.ok(f.remote().chunks.every(chunk => chunk.audioReady));
  assert.equal(f.session().chunkCount, 4); assert.equal(f.session().onlineSync.operations['chunk:' + third.id].done, false);
  assert.equal(f.calls.filter(call => call.command?.operationId === 'later-original-register').length, 0);
  f.intercept(null); await f.stop();
  assert.equal(f.remote().chunkCount, 4); assert.equal(f.remote().state, 'completed'); assert.equal(f.remote().completeAudio, true);
  assert.equal(f.session().onlineSync.operations['chunk:' + third.id].done, true);
});

test('out-of-bound bytes are not hashed or uploaded, while full stop still detects their corruption', async t => {
  const f = await fixture(t); await f.start(); await f.chunk(); await f.chunk(); const later = await f.chunk();
  later.blob = new Blob(['corrupted later bytes'], { type: later.mimeType });
  await f.sync().syncAudio(f.session(), f.store, { throughSequence: 2 }); assert.equal(f.remote().chunkCount, 2);
  await assert.rejects(f.stop(), { code: 'INTERVIEW_SYNC_LOCAL_AUDIO' });
  assert.equal(f.remote().chunkCount, 2); assert.equal(f.session().chunkCount, 3);
});

test('invalid source bounds are rejected before creating sync operations or HTTP requests', async t => {
  const f = await fixture(t); await f.start(); const count = f.calls.length;
  for (const value of [0, -1, 1.5, Infinity, NaN]) await assert.rejects(f.sync().syncAudio(f.session(), f.store, { throughSequence: value }), { code: 'INTERVIEW_SYNC_AUDIO_BOUNDARY' });
  assert.equal(f.calls.length, count);
});

async function selectContinuous(f) {
  await f.store.updateSession(f.interviewId, current => ({ ...current, transcriptionProvider: 'iflytek', iflytekSpeech: {
    schema: 'kdl.interview.speech.local.v1', streams: [], pieces: [{ audio: new Blob(['old PCM'], { type: 'audio/wav' }) }],
  } }));
}

test('continuous sync reads metadata without historical PCM while native source hashes and strict writes remain', async t => {
  const f = await fixture(t); await f.start(); await f.chunk(); await selectContinuous(f);
  let metadataReads = 0, pcmReads = 0, strictWrites = 0, nativeReads = 0;
  const rawGet = f.store.get, rawUpdate = f.store.updateSession, rawChunks = f.store.getChunks;
  f.store.get = async () => { throw Error('sync must not materialize all historical PCM for a receipt'); };
  f.store.getMetadata = async id => {
    metadataReads++; const current = await rawGet(id);
    current.iflytekSpeech.pieces[0].audio.arrayBuffer = async () => { pcmReads++; throw Error('metadata PCM must not be consumed'); };
    return current;
  };
  f.store.updateSession = async (id, transform) => {
    // The repository still prepares its own fresh, independent bytes for every
    // write. A metadata Blob must never be supplied as that write's source.
    const current = await rawGet(id); assert.equal(await current.iflytekSpeech.pieces[0].audio.text(), 'old PCM'); strictWrites++;
    return rawUpdate(id, transform);
  };
  f.store.getChunks = async (id, options) => {
    const rows = await rawChunks(id, options);
    for (const row of rows) {
      const read = row.blob.arrayBuffer.bind(row.blob); row.blob.arrayBuffer = () => { nativeReads++; return read(); };
      // Repository verification precedes the synchronizer's independent hash.
      assert.equal(await interviewHash(row.blob), row.sha256);
    }
    return rows;
  };
  f.intercept(({ phase, command }) => { if (phase === 'before' && command?.action === 'registerChunk') assert.equal(nativeReads, 2); });
  await f.sync().syncAudio(f.session(), f.store, { throughSequence: 1 });
  assert.ok(metadataReads >= 4); assert.equal(pcmReads, 0); assert.ok(strictWrites >= 2);
  assert.equal(nativeReads, 3); assert.equal(f.remote().chunks[0].audioReady, true);
  // A matching operation still uses metadata and never uploads the source twice.
  await f.sync().syncAudio(f.session(), f.store, { throughSequence: 1 });
  assert.equal(pcmReads, 0); assert.equal(f.calls.filter(row => row.method === 'PUT').length, 1);
});

test('metadata access preserves strict fallback for unselected, legacy and mixed sessions', async t => {
  for (const kind of ['unselected', 'legacy', 'legacy-journal', 'mixed-first-final', 'no-metadata-method']) await t.test(kind, async t => {
    const f = await fixture(t); await f.start(); const chunk = await f.chunk();
    if (kind !== 'unselected') await selectContinuous(f);
    await f.store.updateSession(f.interviewId, current => {
      if (kind === 'legacy') current.transcriptionProvider = 'collection-asr';
      if (kind === 'legacy-journal') current.liveTranscription = { schema: 'kdl.interview.live.v1', tasks: [] };
      return current;
    });
    if (kind === 'mixed-first-final') {
      const turn = await manualInterviewTurn({ id: 'mixed-turn', text: '旧来源首文', chunkIds: [chunk.id] });
      turn.firstFinal = { text: turn.effectiveText, provider: 'collection-asr' }; turn.manualOriginal = null;
      await f.setDocument(appendInterviewTurn(f.session().document, turn));
    }
    const rawGet = f.store.get; let strictReads = 0, metadataReads = 0;
    f.store.get = async id => { strictReads++; return rawGet(id); };
    if (kind !== 'no-metadata-method') f.store.getMetadata = async id => { metadataReads++; return rawGet(id); };
    await f.sync().syncAudio(f.session(), f.store, { throughSequence: 1 });
    assert.ok(strictReads > 0); assert.equal(metadataReads, kind === 'no-metadata-method' ? 0 : strictReads);
    assert.equal(f.remote().chunks[0].audioReady, true);
  });
});

test('metadata reads do not bypass scope, device or journal validation and do not swallow read errors', async t => {
  for (const kind of ['class', 'member', 'device', 'journal', 'read-error']) await t.test(kind, async t => {
    const f = await fixture(t); await f.start(); await f.chunk(); await selectContinuous(f);
    const rawGet = f.store.get, readError = Error('metadata unavailable'); let strictReads = 0;
    f.store.get = async id => { strictReads++; return rawGet(id); };
    f.store.getMetadata = async id => {
      if (kind === 'read-error') throw readError;
      const current = await rawGet(id);
      if (kind === 'class') current.classId = 'different-class';
      if (kind === 'member') current.observerId = 'different-member';
      if (kind === 'device') current.onlineSync.deviceId = 'different-phone';
      if (kind === 'journal') current.onlineSync.baselines = { invalid: { local: 7, remote: 'value' } };
      return current;
    };
    const requests = f.calls.length;
    await assert.rejects(f.sync().syncAudio(f.session(), f.store, { throughSequence: 1 }), error => kind === 'read-error'
      ? error === readError : error.code === (kind === 'journal' ? 'INTERVIEW_SYNC_JOURNAL' : 'INTERVIEW_SYNC_SCOPE'));
    assert.equal(f.calls.length, requests); assert.equal(strictReads, 0);
  });
});

test('continuous metadata reads cannot hide strict write failure or corrupt native audio', async t => {
  for (const kind of ['write-failure', 'native-corruption']) await t.test(kind, async t => {
    const f = await fixture(t); await f.start(); const chunk = await f.chunk(); await selectContinuous(f);
    f.store.getMetadata = f.store.get;
    const failure = Object.assign(Error('strict PCM materialization failed'), { code: 'STRICT_PCM_READ_FAILED' });
    if (kind === 'write-failure') f.store.updateSession = async () => { throw failure; };
    else chunk.blob = new Blob(['different bytes'], { type: chunk.mimeType });
    const before = f.calls.length;
    await assert.rejects(f.sync().syncAudio(f.session(), f.store, { throughSequence: 1 }), error => kind === 'write-failure'
      ? error === failure : error.code === 'INTERVIEW_SYNC_LOCAL_AUDIO');
    assert.equal(f.calls.slice(before).filter(row => row.method !== 'GET').length, 0);
    assert.equal(f.remote().chunkCount, 0);
  });
});
