import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLocalServer } from './serve-m011-local.mjs';
import { appRoot } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m012-input-fix'); await mkdir(out, { recursive: true });
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-local/build-manifest.json'), 'utf8'));
const result = { checkedAt: new Date().toISOString(), build: manifest.sha256, checks: [], errors: [],
  environment: 'Isolated desktop Chrome profile with synthetic microphone; never the user browser or physical microphone.',
  limitations: ['Does not establish Realtek input or human-audible output in the application browser.'] };
const check = (name, passed) => { result.checks.push({ name, passed: !!passed }); assert(passed, name); };
const server = await createLocalServer({ recording: true, audioDiagnostics: true });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`, profile = await mkdtemp(join(tmpdir(), 'kdl-input-test-'));
let context;
async function launch() {
  context = await chromium.launchPersistentContext(profile, { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  await context.grantPermissions(['microphone'], { origin });
  await context.addInitScript(() => {
    window.__inputRequests = []; window.__inputTracks = []; window.__players = [];
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { window.__inputRequests.push(constraints); const stream = await get(constraints); window.__inputTracks.push(...stream.getTracks()); return stream; };
    const Audio = window.Audio; window.Audio = function (...args) { const player = new Audio(...args); window.__players.push(player); return player; };
  });
  const p = await context.newPage(); p.on('pageerror', error => result.errors.push(error.message));
  p.on('request', request => { if (!request.url().startsWith(origin + '/') && !request.url().startsWith('blob:')) result.errors.push('Unexpected request origin'); });
  return p;
}
const state = (p, value) => p.waitForFunction(value => document.querySelector('.audio-observation')?.dataset.state === value, value);
async function snapshot(p) {
  return p.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'), { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore();
    try { const data = createObservationService(store); return data.read((await data.listSessionIds())[0]); } finally { store.close(); }
  });
}
try {
  let p = await launch(); await p.goto(origin + '/audio-check.html');
  await p.waitForFunction(() => document.querySelector('#microphone-device')?.options.length > 1 && !document.querySelector('#apply-input').disabled);
  check('opening the selector lists permitted devices without starting microphone capture', await p.evaluate(() => window.__inputRequests.length === 0));
  const device = await p.locator('#microphone-device option').evaluateAll(options => options.filter(option => option.value).map(option => ({ id: option.value, label: option.textContent }))[0]);
  await p.locator('#microphone-device').selectOption(device.id);
  await p.screenshot({ path: resolve(out, 'device-selector.png'), fullPage: true });
  await Promise.all([p.waitForURL(origin + '/'), p.locator('#apply-input').click()]);
  check('explicit apply saves the chosen input and opens the real recording entry without acquiring a microphone', await p.evaluate(id => JSON.parse(localStorage.getItem('kdl-microphone-input-v1')).deviceId === id && window.__inputRequests.length === 0, device.id));
  await p.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty' && !document.querySelector('.home-form')?.inert);
  await p.getByTestId('observer-input').fill('虚构设备测试'); await p.getByTestId('target-input').fill('虚构对象'); await p.getByTestId('start-button').click();
  await p.getByTestId('observation-page').waitFor(); await state(p, 'not_checked'); await p.getByTestId('record-button').click(); await state(p, 'ready');
  check('preparation requests the explicit device and shows its actual name', await p.evaluate(id => window.__inputRequests.at(-1).audio.deviceId.exact === id, device.id)
    && (await p.getByTestId('capture-feedback').textContent()).includes(device.label));
  await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await state(p, 'recording'); await p.waitForTimeout(1100); await p.keyboard.up(' ');
  await p.waitForFunction(() => document.querySelector('.audio-capture-card')?.dataset.captureStatus === 'pending');
  const before = await snapshot(p), attempt = before.session.pendingCaptures[0].attempts[0];
  check('capture uses the same device, saves actual encoded bytes and releases every input track', await p.evaluate(id => window.__inputRequests.every(request => request.audio.deviceId.exact === id) && window.__inputTracks.every(track => track.readyState === 'ended'), device.id)
    && attempt.byteLength > 100 && attempt.storageStatus === 'saved' && before.records.length === 0);
  await p.reload(); await p.getByTestId('observation-page').waitFor(); await state(p, 'not_checked');
  check('refresh retains preference and original audio without automatically opening microphone', await p.evaluate(id => JSON.parse(localStorage.getItem('kdl-microphone-input-v1')).deviceId === id && window.__inputRequests.length === 0, device.id)
    && JSON.stringify((await snapshot(p)).session.pendingCaptures) === JSON.stringify(before.session.pendingCaptures));
  await context.close(); context = null; p = await launch(); await p.goto(origin + '/'); await p.getByTestId('observation-page').waitFor(); await state(p, 'not_checked');
  check('reopening the browser profile retains the explicit input choice and audio checksum', await p.evaluate(id => JSON.parse(localStorage.getItem('kdl-microphone-input-v1')).deviceId === id, device.id)
    && JSON.stringify((await snapshot(p)).session.pendingCaptures[0].attempts[0].checksum) === JSON.stringify(attempt.checksum));
  await p.getByTestId('record-button').click(); await state(p, 'ready');
  check('reopened preparation still uses the explicit device', await p.evaluate(id => window.__inputRequests.at(-1).audio.deviceId.exact === id, device.id));
  await p.locator('.obs-play-button').first().click(); await p.waitForFunction(() => window.__players.at(-1)?.currentTime > .1);
  check('saved bytes remain playable after reopening', true);
  check('selection and capture have no browser exceptions or external requests', result.errors.length === 0);
} catch (error) { result.errors.push(error.stack); }
finally {
  if (context) await context.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  result.passed = result.checks.every(check => check.passed) && !result.errors.length;
  await writeFile(resolve(out, 'input-browser-results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, errors: result.errors }));
  if (!result.passed) process.exitCode = 1;
}
