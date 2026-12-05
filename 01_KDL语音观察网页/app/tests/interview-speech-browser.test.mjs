import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { mkdir, writeFile, readFile, readdir, mkdtemp } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { dispatchInterviewRequest } from '../backend/core/interview-api.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';

const recordingMs = Number(process.env.KDL_TEST_INTERVIEW_RECORDING_MS ?? 16000);
assert.ok(Number.isFinite(recordingMs) && recordingMs >= 16000 && recordingMs <= 120000);
test('actual interview service chooses realtime owner, saves native and PCM before cloud, pauses/resumes and restores first text without replay', { timeout: recordingMs + 90000 }, async t => {
  const evidence = resolve('evidence/interview-speech-20261024/browser-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(evidence, { recursive: true });
  const output = join(evidence, 'built'), report = { scope: 'FICTIONAL_MICROPHONE_AND_FAKE_PROVIDER_ONLY', checks: [], external: [], errors: [], requests: [], opened: 0, sent: 0, finished: 0 };
  await build({ configFile: false, plugins: [vue()], logLevel: 'warn', build: { outDir: output, emptyOutDir: false, minify: false, cssCodeSplit: false,
    rollupOptions: { input: resolve('tests/fixtures/interview-speech-browser.ts'), output: { entryFileNames: 'entry.js', assetFileNames: '[name][extname]' } } } });
  const directory = await mkdtemp(join(evidence, 'state-'));
  for (const actor of ['admin', 'alice']) changeMember(directory, 'create', actor);
  const online = openOnlineClassroomStore({ directory, members: openMembers(directory) }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构实时访谈', rosterId: roster.id, studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'], visibility: 'public', plannedStartAt: new Date().toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
  command('alice', 'joinClass', { classId: classroom.id }); command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-live' });
  let captureId;
  const provider = { authorization: { id: 'browser-fictional-only', approvalRef: 'automated-fictional-fixture', expiresAt: '2027-01-01T00:00:00Z' }, limits: { audioMs: recordingMs + 120000, voiceprintRequests: 0 }, matchThreshold: .8, matchMargin: .1,
    realtime: { available: true, async openStream(input) {
      report.opened++; let cursor = input.offsetMs, count = 0;
      return { async sendPcm(pcm) { report.sent++; const startMs = cursor; cursor += Math.round(pcm.length / 32); count++;
        await input.onEvent({ type: 'transcript', final: true, revision: false, segmentId: String(count), turns: [{ text: '虚构实时原话 ' + report.sent, speakerKey: input.connectionId + ':role:1', startMs, endMs: cursor }] }); },
        async finish() { report.finished++; }, close() {} };
    } }, isv: { available: false } };
  const interviews = openInterviewStore({ directory, onlineClassrooms: online, speechProvider: provider, executionRole: 'enqueue-only' });
  const assets = new Map();
  async function files(path, prefix = '') { for (const entry of await readdir(path, { withFileTypes: true })) { if (entry.isDirectory()) await files(join(path, entry.name), prefix + entry.name + '/'); else assets.set('/' + prefix + entry.name, { bytes: await readFile(join(path, entry.name)), type: entry.name.endsWith('.css') ? 'text/css' : 'text/javascript' }); } }
  await files(output);
  assets.set('/', { bytes: Buffer.from('<!doctype html><meta charset="UTF-8"><title>Fictional realtime interview</title><link rel="stylesheet" href="/style.css"><div id="app"></div><script type="module" src="/entry.js"></script>'), type: 'text/html' });
  assets.set('/fixture-config.json', { bytes: Buffer.from(JSON.stringify({ classId: classroom.id, students: classroom.students })), type: 'application/json' });
  // Match the real HTTPS host's explicit body length for browser timing checks.
  const send = (res, status, value, type = 'application/json') => { const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value); res.writeHead(status, { 'Content-Type': type, 'Content-Length': bytes.length }); res.end(bytes); };
  const server = createServer(async (req, res) => { try {
    if (req.url === '/fixture-capture') {
      if (captureId) command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'phone-live' });
      captureId = 'capture-' + randomUUID(); command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'phone-live', studentIds: classroom.students.map(row => row.id) });
      return send(res, 200, JSON.stringify({ captureId }));
    }
    if (!req.url.startsWith('/api/')) { const asset = assets.get(req.url); return send(res, asset ? 200 : 404, asset?.bytes ?? 'missing', asset?.type ?? 'text/plain'); }
    const chunks = []; for await (const part of req) chunks.push(part); const bytes = Buffer.concat(chunks);
    const input = req.method === 'POST' ? JSON.parse(bytes.toString()) : undefined;
    report.requests.push({ path: req.url, method: req.method, action: input?.action, operationId: input?.operationId });
    if (!req.url.startsWith('/api/online/interviews')) throw Error('Legacy or unexpected API request: ' + req.url);
    const value = await dispatchInterviewRequest(interviews, { target: req.url, method: req.method, actor: 'alice', input, bytes, contentType: req.headers['content-type'] });
    if (value.binary) send(res, 200, Buffer.from(value.bytes), value.contentType);
    else send(res, 200, JSON.stringify(value));
  } catch (error) { report.errors.push('server: ' + (error.code ?? error.message)); send(res, error.status || 500, JSON.stringify({ error: { code: error.code, message: error.message } })); } });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(async () => { await new Promise(done => server.close(done)); interviews.close(); online.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const require = createRequire(import.meta.url), { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); t.after(() => browser.close());
  const context = await browser.newContext({ permissions: ['microphone'], serviceWorkers: 'block', viewport: { width: 390, height: 844 } }), page = await context.newPage();
  await page.addInitScript(() => {
    // Keep the real encoder bytes, but use the legal spaced codec syntax that
    // previously failed at the production API's chunk registration boundary.
    const add = MediaRecorder.prototype.addEventListener, remove = MediaRecorder.prototype.removeEventListener, listeners = new WeakMap();
    MediaRecorder.prototype.addEventListener = function (type, listener, options) {
      if (type !== 'dataavailable' || !listener) return add.call(this, type, listener, options);
      const wrapper = event => {
        const forwarded = new BlobEvent('dataavailable', { data: new Blob([event.data], { type: event.data.type.replace(';codecs=', '; codecs=') }), timecode: event.timecode });
        if (typeof listener === 'function') listener.call(this, forwarded); else listener.handleEvent(forwarded);
      };
      listeners.set(listener, wrapper); return add.call(this, type, wrapper, options);
    };
    MediaRecorder.prototype.removeEventListener = function (type, listener, options) { return remove.call(this, type, type === 'dataavailable' && listeners.get(listener) || listener, options); };
  });
  page.on('pageerror', error => report.errors.push(error.message));
  await context.route('**/*', route => { if (new URL(route.request().url()).origin === origin) return route.continue(); report.external.push(route.request().url()); return route.abort(); });
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); report.checks.push(name); };
  try {
    await page.goto(origin); await page.waitForFunction(() => !!window.interviewSpeechFixture);
    await page.evaluate(() => window.interviewSpeechFixture.start());
    const requiredChunks = Math.floor(recordingMs / 2000);
    await page.waitForFunction(count => window.interviewSpeechFixture.snapshot().capture.savedChunkCount >= count || window.interviewSpeechFixture.snapshot().capture.phase === 'save_failed', requiredChunks, { timeout: recordingMs + 20000 });
    check('continuous capture persists the requested duration in native chunks', (await page.evaluate(count => { const value = window.interviewSpeechFixture.snapshot(); return value.capture.phase === 'recording' && value.capture.savedChunkCount >= count; }, requiredChunks)), true);
    await page.waitForFunction(() => window.interviewSpeechFixture.snapshot().session?.document.turns.length > 0);
    const live = await page.evaluate(() => window.interviewSpeechFixture.snapshot());
    report.liveMetrics = { requestedMs: recordingMs, durationMs: live.capture.durationMs, originalChunks: live.capture.savedChunkCount, originalPending: live.capture.pendingCount,
      pcmSent: live.session.iflytekSpeech.pieces.filter(row => row.state === 'sent').length, pcmPending: live.session.iflytekSpeech.pieces.filter(row => !['sent', 'retained'].includes(row.state)).length, firstTexts: live.session.document.turns.length };
    check('immediate fake provider keeps up with continuous PCM and original capture', report.liveMetrics.pcmPending <= 4 && report.liveMetrics.originalPending <= 2 && report.liveMetrics.pcmSent >= requiredChunks - 4, true);
    check('normal writes never flash recovery controls', live.recoveryControlAppearances, 0);
    check('normal live transcription transitions once from prepared to listening without flicker', live.liveNotices, ['转写已准备，等待原音保存', '实时转写中']);
    check('new owner selected in actual local service', live.session.transcriptionProvider, 'iflytek');
    check('single microphone source remains recording with first text visible', [live.micRequests, live.capture.phase], [1, 'recording']);
    check('no legacy task journal', live.session.liveTranscription, undefined);
    check('spaced native MIME is preserved by local and remote records', [live.session.segments[0].mimeType, interviews.interview('alice', classroom.id, live.session.id).chunks[0].mimeType], ['audio/webm; codecs=opus', 'audio/webm; codecs=opus']);
    check('saved first text rendered in real transcript component', await page.getByTestId('interview-live-transcript').locator('article p').first().textContent(), live.session.document.turns[0].firstFinal.text);
    await page.screenshot({ path: join(evidence, 'realtime-transcript.png') });
    await page.evaluate(() => window.interviewSpeechFixture.pause());
    const paused = await page.evaluate(() => window.interviewSpeechFixture.snapshot());
    check('pause flushes PCM and closes original stream', [paused.capture.phase, paused.session.iflytekSpeech.streams[0].state], ['paused', 'completed']);
    check('every PCM append has acknowledged native source', paused.session.iflytekSpeech.pieces.every(row => row.state === 'sent' && row.chunkIds.length), true);
    await page.evaluate(() => window.interviewSpeechFixture.resume());
    await page.waitForFunction(() => { const value = window.interviewSpeechFixture.snapshot().session?.iflytekSpeech; const streamId = value?.streams[1]?.id; return value?.streams.length === 2 && value.pieces.some(piece => piece.streamId === streamId && piece.state === 'sent'); });
    await page.evaluate(() => window.interviewSpeechFixture.stop());
    const stopped = await page.evaluate(() => window.interviewSpeechFixture.snapshot());
    check('resume creates exactly a second original segment and provider stream', [stopped.session.segments.length, report.opened], [2, 2]);
    check('both original streams close after tail save', [stopped.capture.phase, report.finished], ['stopped', 2]);
    check('server role label never becomes a guessed human identity', stopped.session.document.turns.every(row => row.identity === null), true);
    const backup = await page.evaluate(() => window.interviewSpeechFixture.backup());
    check('private backup keeps original database version', backup.version, 1); check('PCM survives IndexedDB backup byte-for-byte', backup.hashes, backup.expected);
    const exported = await page.evaluate(() => window.interviewSpeechFixture.exported());
    check('export explicitly references every PCM WAV', exported.session.iflytekSpeech.pieces.every(row => row.audio.path?.endsWith('.wav')), true);
    const before = [report.opened, report.sent, report.finished];
    await page.evaluate(() => window.interviewSpeechFixture.close()); await page.reload(); await page.waitForFunction(() => !!window.interviewSpeechFixture);
    const restored = await page.evaluate(() => window.interviewSpeechFixture.recover());
    check('reload recovery does not open microphone or repeat cloud audio', [restored.micRequests, report.opened, report.sent, report.finished], [0, ...before]);
    check('reload retains immutable first text', restored.session.document.turns.map(row => row.firstFinal), stopped.session.document.turns.map(row => row.firstFinal));
    await page.evaluate(() => window.interviewSpeechFixture.showSaveFailure());
    check('actual save failure still exposes both recovery actions', [await page.getByTestId('interview-retry-save').isVisible(), await page.getByTestId('interview-export-pending').isVisible()], [true, true]);
    check('all requests remain same origin', report.external, []); check('browser/server errors', report.errors, []);
    await page.evaluate(() => window.interviewSpeechFixture.close()); report.status = 'PASSED';
  } finally { if (report.status !== 'PASSED') report.lastSnapshot = await page.evaluate(() => window.interviewSpeechFixture?.snapshot()).catch(String); await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2)); }
});
