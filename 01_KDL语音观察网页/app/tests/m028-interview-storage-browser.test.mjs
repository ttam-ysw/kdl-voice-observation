import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

test('real IndexedDB commits chunks atomically and real MediaRecorder resumes separate playable segments', { timeout: 60000 }, async t => {
  const require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const files = new Set(['/fusion/interview-session.mjs', '/storage/interview-store.mjs', '/frontend/interview-recorder.js']);
  const root = new URL('../', import.meta.url);
  const server = createServer(async (req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Fictional interview storage verification</title>'); return; }
    if (!files.has(req.url)) { res.writeHead(404); res.end(); return; }
    try { const bytes = await readFile(new URL(req.url.slice(1), root)); res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(bytes); }
    catch { res.writeHead(500); res.end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => server.close(done)));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ permissions: ['microphone'] });
  const page = await context.newPage();
  await page.route('**/*', route => route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`) ? route.continue() : route.abort());
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const storageChecks = await page.evaluate(async () => {
    const { openInterviewStore } = await import('/storage/interview-store.mjs');
    const { createInterviewSession, interviewHash } = await import('/fusion/interview-session.mjs');
    const checks = [], check = (name, value) => { if (!value) throw Error(name); checks.push(name); };
    const fail = async (fn, code) => { try { await fn(); throw Error('expected rejection'); } catch (error) { check(code, error.code === code); } };
    let store = await openInterviewStore({ scope: 'fictional-author' });
    const peer = await openInterviewStore({ scope: 'fictional-reader' });
    const created = await store.saveSession(createInterviewSession({ id: 'stored-interview', classId: 'fictional-class', observerId: 'fictional-author' }));
    check('account scope isolates local audio', await peer.get(created.id) === null);
    await fail(() => store.saveSession({ ...created, document: { ...created.document, outline: ['outdated'] } }, { expectedRevision: 0 }), 'INTERVIEW_REVISION_CONFLICT');
    await Promise.all([
      store.updateSession(created.id, value => ({ ...value, document: { ...value.document, outline: ['fictional prompt'] } })),
      store.updateSession(created.id, value => ({ ...value, document: { ...value.document, history: ['fictional edit'] } })),
    ]);
    const edited = await store.get(created.id);
    check('concurrent pure edits both survive', edited.document.outline[0] === 'fictional prompt' && edited.document.history[0] === 'fictional edit');
    await fail(() => store.updateSession(created.id, value => ({ ...value, observerId: 'another' })), 'INTERVIEW_IMMUTABLE_SOURCE');
    await store.updateSession(created.id, value => ({ ...value, status: 'recording', segments: [{ id: 'segment-a', state: 'open',
      startMs: 0, endMs: 0, chunkCount: 0, startedAt: value.createdAt }] }));
    const blob = new Blob(['fictional source bytes'], { type: 'audio/webm' });
    const chunk = { id: 'source-1', interviewId: created.id, segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
      startMs: 0, endMs: 2000, capturedAt: new Date().toISOString(), mimeType: blob.type, byteLength: blob.size,
      sha256: await interviewHash(blob), blob };
    const saved = await store.appendChunk(created.id, chunk);
    check('durable receipt follows real IDB readback', saved.durable && saved.session.chunkCount === 1);
    const repeated = await store.appendChunk(created.id, chunk);
    check('duplicate bytes are idempotent', repeated.duplicate && repeated.session.chunkCount === 1);
    const different = new Blob(['changed bytes'], { type: 'audio/webm' });
    await fail(() => store.appendChunk(created.id, { ...chunk, blob: different, byteLength: different.size, sha256: null }), 'INTERVIEW_CHUNK_INVALID');
    await fail(() => store.appendChunk(created.id, { ...chunk, endMs: 2500 }), 'INTERVIEW_CHUNK_CONFLICT');
    await fail(() => store.appendChunk(created.id, { ...chunk, id: 'source-3', sequence: 3, segmentSequence: 3, startMs: 2000, endMs: 3000 }), 'INTERVIEW_CHUNK_SEQUENCE');
    // Duplicate id at a different sequence triggers an actual IDB unique-index
    // abort after metadata has been scheduled, proving transaction rollback.
    await fail(() => store.appendChunk(created.id, { ...chunk, sequence: 2, segmentSequence: 2, startMs: 2000, endMs: 3000 }), 'INTERVIEW_STORAGE_FAILED');
    check('failed blob commit rolls metadata back', (await store.get(created.id)).chunkCount === 1 && (await store.getChunks(created.id)).length === 1);
    store.close(); peer.close(); store = await openInterviewStore({ scope: 'fictional-author' });
    check('reopen preserves source hash and bytes', (await store.getChunks(created.id))[0].sha256 === chunk.sha256);
    globalThis.interviewModules = { openInterviewStore, createInterviewSession };
    globalThis.interviewStore = store;
    return checks;
  });
  assert.equal(storageChecks.length, 12);
  const mediaChecks = await page.evaluate(async () => {
    const { createInterviewRecorder } = await import('/frontend/interview-recorder.js');
    const { createInterviewSession } = globalThis.interviewModules;
    const store = globalThis.interviewStore;
    await store.saveSession(createInterviewSession({ id: 'real-encoder-fictional', classId: 'fictional-class', observerId: 'fictional-author' }));
    const recorder = createInterviewRecorder({ store, sessionId: 'real-encoder-fictional', chunkMs: 500 });
    globalThis.interviewRecorder = recorder;
    await recorder.recover(); await recorder.start({ segmentId: 'encoder-a' });
    await new Promise(done => setTimeout(done, 1200));
    const whileRecording = recorder.snapshot();
    await recorder.pause();
    await new Promise(done => setTimeout(done, 350));
    await recorder.resume({ segmentId: 'encoder-b' });
    await new Promise(done => setTimeout(done, 1200));
    await recorder.stop();
    const segments = await recorder.getSegments();
    const audio = new AudioContext();
    const durations = [];
    for (const segment of segments) durations.push((await audio.decodeAudioData(await segment.blob.arrayBuffer())).duration);
    await audio.close();
    return { whilePhase: whileRecording.phase, whileSaved: whileRecording.savedChunkCount,
      phase: recorder.snapshot().phase, chunks: recorder.snapshot().savedChunkCount,
      segments: segments.map(segment => ({ complete: segment.complete, bytes: segment.blob.size, startMs: segment.startMs, endMs: segment.endMs })), durations };
  });
  assert.equal(mediaChecks.whilePhase, 'recording'); assert.ok(mediaChecks.whileSaved >= 1);
  assert.equal(mediaChecks.phase, 'stopped'); assert.ok(mediaChecks.chunks >= 4);
  assert.equal(mediaChecks.segments.length, 2); assert.ok(mediaChecks.segments.every(segment => segment.complete && segment.bytes > 0));
  assert.ok(mediaChecks.durations.every(duration => duration > 0));
  assert.equal(mediaChecks.segments[1].startMs, mediaChecks.segments[0].endMs);
  await page.evaluate(async () => {
    const { createInterviewRecorder } = await import('/frontend/interview-recorder.js');
    const store = globalThis.interviewStore;
    await store.saveSession(globalThis.interviewModules.createInterviewSession({ id: 'interrupted-encoder-fictional', classId: 'fictional-class', observerId: 'fictional-author' }));
    globalThis.interruptedRecorder = createInterviewRecorder({ store, sessionId: 'interrupted-encoder-fictional', chunkMs: 300 });
    await globalThis.interruptedRecorder.start({ segmentId: 'interrupted-segment' });
    await new Promise(done => setTimeout(done, 750));
    if (globalThis.interruptedRecorder.snapshot().savedChunkCount < 1) throw Error('source not saved before refresh');
  });
  await page.reload();
  const recovery = await page.evaluate(async () => {
    const { openInterviewStore } = await import('/storage/interview-store.mjs');
    const { createInterviewRecorder } = await import('/frontend/interview-recorder.js');
    const store = await openInterviewStore({ scope: 'fictional-author' }); let microphoneCalls = 0;
    const recorder = createInterviewRecorder({ store, sessionId: 'interrupted-encoder-fictional', getUserMedia: () => { microphoneCalls++; throw Error('MUST_NOT_REOPEN'); } });
    await recorder.recover();
    const result = { state: recorder.snapshot(), microphoneCalls, chunks: (await store.getChunks('interrupted-encoder-fictional')).length };
    await recorder.dispose(); store.close(); return result;
  });
  assert.equal(recovery.microphoneCalls, 0); assert.equal(recovery.state.phase, 'interrupted'); assert.ok(recovery.chunks > 0);
  assert.equal(recovery.state.session.segments[0].tailMayBeMissing, true);
  t.diagnostic(JSON.stringify({ storageChecks, mediaChecks, recovery: { phase: recovery.state.phase, chunks: recovery.chunks, microphoneCalls: 0 },
    boundary: 'Desktop fake microphone; real MediaRecorder/IndexedDB/audio decode. No ASR, model, cloud, real people or mobile-device acceptance.' }));
});
