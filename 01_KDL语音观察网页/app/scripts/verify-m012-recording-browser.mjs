import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLocalServer } from './serve-m011-local.mjs';
import { appRoot } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const evidenceName = process.argv.find(arg => arg.startsWith('--evidence='))?.slice(11) || 'm012-real';
if (!/^[a-z0-9-]+$/.test(evidenceName)) throw new Error('Invalid evidence directory name');
const out = resolve(appRoot, 'evidence', evidenceName); await mkdir(out, { recursive: true });
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-local/build-manifest.json'), 'utf8'));
const result = { checkedAt: new Date().toISOString(), sourceFingerprint: manifest.sha256, checks: [], errors: [],
  recordingInput: 'Chromium synthetic microphone, not a physical microphone', storage: 'Actual desktop Chrome IndexedDB and browser profile reopening',
  limitations: ['No real microphone or human-audibility evidence.', 'No physical phone, ASR, upload, export, system crash or browser eviction evidence.'] };
const check = (name, passed, details) => { result.checks.push({ name, passed: !!passed, details }); if (!passed) console.error('FAIL', name, details); };
const server = await createLocalServer({ recording: true }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'kdl-m012-real-')); result.profile = profile;
let context;
const options = { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] };
async function launch() {
  context = await chromium.launchPersistentContext(profile, options);
  await context.addInitScript(() => {
    window.__micCalls = 0; window.__tracks = []; window.__players = []; window.__outside = [];
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { window.__micCalls++; if (window.__micFailure) throw new DOMException('Injected capability failure', window.__micFailure); const stream = await get(constraints); window.__tracks.push(...stream.getTracks()); if (window.__delayMic) await new Promise(r => setTimeout(r, window.__delayMic)); return stream; };
    const OriginalAudio = window.Audio; window.Audio = function (...args) { const player = new OriginalAudio(...args); window.__players.push(player); return player; };
  });
  const p = await context.newPage(); p.on('pageerror', error => result.errors.push(error.message));
  p.on('request', request => { if (!request.url().startsWith(origin + '/') && !request.url().startsWith('blob:')) result.errors.push('External request: ' + request.url()); });
  return p;
}
async function getSnapshot(p) {
  return p.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(); try { const d = createObservationService(store); return d.read((await d.listSessionIds())[0]); } finally { store.close(); }
  });
}
const allDrafts = s => [...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])].sort((a, b) => a.captureOrder - b.captureOrder);
const identity = s => allDrafts(s).map(d => ({ id: d.draftId, order: d.captureOrder, at: d.capturedAt,
  attempts: d.attempts.map(a => ({ id: a.attemptId, at: a.startedAt, checksum: a.checksum, bytes: a.byteLength, ms: a.durationMs, reason: a.endReason, key: a.temporaryAudioKey })) }));
const waitState = (p, state) => p.waitForFunction(state => document.querySelector('.audio-observation')?.dataset.state === state, state);
const ready = async p => { await p.getByTestId('record-button').click(); await waitState(p, 'ready'); };
const hold = async (p, duration = 1200) => { await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await waitState(p, 'recording'); await p.waitForTimeout(duration); await p.keyboard.up(' '); };
const settled = (p, status = 'pending') => p.waitForFunction(status => [...document.querySelectorAll('.audio-capture-card')].at(-1)?.dataset.captureStatus === status, status);
try {
  let p = await launch(); const response = await p.goto(origin + '/');
  check('recording endpoint allows only same-origin microphone and blob playback, without connections', response.headers()['permissions-policy'].includes('microphone=(self)') && response.headers()['content-security-policy'].includes('media-src blob:') && response.headers()['content-security-policy'].includes("connect-src 'none'"));
  await p.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty' && !document.querySelector('.home-form')?.inert);
  check('opening the page never requests the microphone', await p.evaluate(() => window.__micCalls === 0));
  await p.getByTestId('observer-input').fill('虚构甲'); await p.getByTestId('target-input').fill('虚构黄2'); await p.getByTestId('start-button').click();
  await p.getByTestId('observation-page').waitFor(); await waitState(p, 'not_checked');
  for (const [name, message] of [['NotAllowedError', '权限未获允许'], ['NotFoundError', '未找到麦克风'], ['NotReadableError', '暂时无法使用']]) {
    await p.evaluate(name => window.__micFailure = name, name); await p.getByTestId('record-button').click(); await waitState(p, name);
    check(`injected ${name} gives accurate retry feedback and no draft`, (await p.getByTestId('capture-feedback').textContent()).includes(message) && allDrafts(await getSnapshot(p)).length === 0 && await p.getByTestId('record-button').isEnabled());
  }
  await p.evaluate(() => { window.__micFailure = null; window.__delayMic = 350; });
  await p.getByTestId('record-button').click(); await p.waitForFunction(() => window.__tracks.length > 0);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(550);
  check('cancelled permission preparation never announces ready and releases the late stream', await p.evaluate(() => document.querySelector('.audio-observation').dataset.state !== 'ready' && window.__tracks.every(t => t.readyState === 'ended')) && allDrafts(await getSnapshot(p)).length === 0);
  await p.evaluate(() => { delete document.hidden; window.__delayMic = 0; window.__micCalls = 0; });
  await ready(p);
  check('explicit preparation records only a discarded self-check, creates no draft, releases tracks', allDrafts(await getSnapshot(p)).length === 0 && await p.evaluate(() => window.__micCalls === 1 && window.__tracks.every(t => t.readyState === 'ended')));
  await hold(p); await settled(p);
  const first = await getSnapshot(p), a = first.session.pendingCaptures[0].attempts[0];
  check('actual MediaRecorder bytes pass save/readback and remain text-free pending audio', a.byteLength > 100 && a.storageStatus === 'saved' && a.audioIntegrity === 'complete' && a.durationMs >= 800 && a.durationMs < 25000 && first.records.length === 0 && first.session.pendingCaptures[0].rawText === null && !first.session.activeCapture, { mime: a.mimeType, bytes: a.byteLength, durationMs: a.durationMs, checksum: a.checksum });
  check('release stops all acquired microphone tracks', await p.evaluate(() => window.__tracks.every(t => t.readyState === 'ended')));
  await p.locator('.obs-play-button').first().click(); await p.waitForFunction(() => window.__players.at(-1)?.currentTime > .15);
  const beforePause = await p.evaluate(() => window.__players.at(-1).currentTime); await p.locator('.obs-play-button').first().click(); await p.waitForTimeout(180);
  check('saved bytes drive real media playback and pause', await p.evaluate(time => window.__players.at(-1).paused && Math.abs(window.__players.at(-1).currentTime - time) < .15, beforePause));
  const playbackOther = await context.newPage(); await playbackOther.goto(origin + '/'); await playbackOther.getByTestId('observation-page').waitFor();
  await playbackOther.waitForFunction(() => document.querySelector('[data-testid="capture-feedback"]')?.textContent.includes('另一页面录音、播放或保存'));
  check('paused playback retains ownership and prevents another page starting capture', await playbackOther.getByTestId('record-button').isDisabled() && await playbackOther.evaluate(() => window.__micCalls === 0) && JSON.stringify(identity(await getSnapshot(playbackOther))) === JSON.stringify(identity(first)));
  await playbackOther.close();
  await p.locator('.obs-play-button').first().click(); await p.waitForFunction(time => window.__players.at(-1).currentTime > time + .1, beforePause);
  check('resume advances from the paused media position', true);
  await p.screenshot({ path: resolve(out, 'real-playback.png') });
  await p.getByTestId('end-observation').click({ force: true });
  check('pending audio blocks ending and generates no transcription', (await getSnapshot(p)).session.sessionStatus === 'observing' && (await p.getByTestId('capture-feedback').textContent()).includes('待转写'));
  const savedIdentity = identity(first);
  await p.reload(); await p.getByTestId('observation-page').waitFor(); await settled(p); await waitState(p, 'not_checked');
  check('refresh preserves exact bytes/checksum, time, order and attempts; does not request microphone', JSON.stringify(identity(await getSnapshot(p))) === JSON.stringify(savedIdentity) && await p.evaluate(() => window.__micCalls === 0));
  await context.close(); context = null; p = await launch(); await p.goto(origin + '/'); await p.getByTestId('observation-page').waitFor(); await settled(p);
  check('closing and reopening the browser profile preserves raw audio identity', JSON.stringify(identity(await getSnapshot(p))) === JSON.stringify(savedIdentity));
  await p.locator('.obs-play-button').first().click(); await p.waitForFunction(() => window.__players.at(-1)?.currentTime > .1);
  check('reopened saved bytes remain playable', true);
  await ready(p); await hold(p); await settled(p);
  const two = await getSnapshot(p);
  check('a second real capture keeps first evidence and gets the next order', JSON.stringify(identity(two)[0]) === JSON.stringify(savedIdentity[0]) && identity(two)[1].order === 2);
  // A release during a delayed getUserMedia must never start recording when it resolves.
  await p.evaluate(() => window.__delayMic = 300);
  const calls = await p.evaluate(() => window.__micCalls), count = allDrafts(two).length;
  await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await p.waitForFunction(n => window.__micCalls > n, calls); await p.keyboard.up(' '); await p.waitForTimeout(700);
  check('released async start cannot later record or create a false audio attempt', allDrafts(await getSnapshot(p)).length === count && await p.evaluate(() => window.__tracks.every(t => t.readyState === 'ended')));
  await p.evaluate(() => window.__delayMic = 0); await ready(p);
  await hold(p, 180); await settled(p, 'short'); const short = await getSnapshot(p), prior = identity(short).at(-1);
  check('short recording keeps original bytes without transcription', short.session.activeCapture.phase === 'awaiting_user_choice' && short.session.activeCapture.attempts[0].byteLength > 0 && short.session.pendingCaptures.length === 2);
  await p.getByRole('button', { name: '重新录音', exact: true }).click(); await hold(p); await settled(p); const rerecorded = await getSnapshot(p);
  check('rerecord appends a new attempt and retains the original audio, order and first time', JSON.stringify(identity(rerecorded).at(-1).attempts[0]) === JSON.stringify(prior.attempts[0]) && identity(rerecorded).at(-1).at === prior.at && identity(rerecorded).at(-1).attempts.length === 2);
  await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await waitState(p, 'recording'); await p.waitForTimeout(900);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.keyboard.up(' '); await settled(p, 'interrupted');
  const interrupted = await getSnapshot(p);
  check('hidden page stops the real recorder, saves acquired evidence and records actual reason', interrupted.session.activeCapture.attempts[0].endReason === 'page_hidden' && interrupted.session.activeCapture.attempts[0].byteLength > 0 && await p.evaluate(() => window.__tracks.every(t => t.readyState === 'ended')));
  await p.evaluate(() => { delete document.hidden; }); await ready(p);
  await p.getByRole('button', { name: '重新录音', exact: true }).click(); await hold(p); await settled(p);
  await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await waitState(p, 'recording'); await p.waitForTimeout(950);
  await p.evaluate(() => window.__tracks.forEach(track => track.stop()));
  await settled(p, 'interrupted'); await p.keyboard.up(' ');
  const stoppedByEncoder = (await getSnapshot(p)).session.activeCapture.attempts[0];
  check('a naturally stopped encoder saves its final bytes without remaining stuck recording', stoppedByEncoder.endReason === 'recorder_error' && stoppedByEncoder.storageStatus === 'saved' && stoppedByEncoder.byteLength > 0);
  await p.getByRole('button', { name: '重新录音', exact: true }).click(); await hold(p); await settled(p);
  // A real 25s wall-time stop, not a simulated/accelerated timer.
  await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await waitState(p, 'recording');
  await p.waitForFunction(() => [...document.querySelectorAll('.audio-capture-card')].at(-1)?.dataset.captureStatus === 'max-duration', null, { timeout: 35000 }); await p.keyboard.up(' ');
  const maximum = await getSnapshot(p), maxAttempt = maximum.session.activeCapture.attempts[0];
  check('25 second safety stop retains actual duration, bytes and a technical review state', maxAttempt.durationMs >= 25000 && maxAttempt.durationMs < 28000 && maxAttempt.endReason === 'max_duration_reached' && maxAttempt.storageStatus === 'saved' && maximum.session.activeCapture.phase === 'awaiting_user_choice', { durationMs: maxAttempt.durationMs, bytes: maxAttempt.byteLength });
  check('maximum stop releases tracks', await p.evaluate(() => window.__tracks.every(t => t.readyState === 'ended')));
  await p.screenshot({ path: resolve(out, 'max-duration.png') });
  // Opening another page while no microphone is active is read-only and must preserve attempts.
  const latestIdentity = identity(maximum); const other = await context.newPage(); other.on('pageerror', e => result.errors.push(e.message)); await other.goto(origin + '/'); await other.getByTestId('observation-page').waitFor();
  check('second-page recovery preserves retained attempts and raw bytes', JSON.stringify(identity(await getSnapshot(other))) === JSON.stringify(latestIdentity));
  await other.close();
  check('page and media flow has no browser exceptions or external requests', !result.errors.length, result.errors);
} catch (error) { result.errors.push(error.stack); check('recording browser suite completed', false, error.message); }
finally {
  if (context) await context.close(); await new Promise(resolve => server.close(resolve));
  result.passed = result.checks.every(c => c.passed) && !result.errors.length;
  await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(c => !c.passed), errors: result.errors }));
  if (!result.passed) process.exitCode = 1;
}
