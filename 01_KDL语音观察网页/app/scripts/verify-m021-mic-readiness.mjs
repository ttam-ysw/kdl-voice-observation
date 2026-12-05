import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { m021LocalAssets } from './m021-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const bundled = await m021LocalAssets(), { server } = createM014Server({ port: 0, ...bundled, authorization: openM014Authorization(), configuration: asrConfiguration({}) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] });
const report = { sha256: bundled.manifest.sha256, syntheticMicrophoneAndLossEvents: true, paidCalls: 0, checks: [], errors: [] };
const check = (name, pass) => { report.checks.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`); if (!pass) throw Error(name); };
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  page.on('pageerror', e => report.errors.push(e.message));
  await page.addInitScript(() => {
    window.micSources = []; const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async args => { const stream = await get(args); micSources.push(stream); return stream; };
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    OfflineAudioContext.prototype.decodeAudioData = function (...args) { if (window.failNextDecode) { window.failNextDecode = false; return Promise.reject(new Error('Synthetic unplayable clip')); } return decode.apply(this, args); };
    window.loseMic = (kind = 'ended') => { const track = micSources.at(-1).getAudioTracks()[0]; if (kind === 'mute') Object.defineProperty(track, 'muted', { configurable: true, value: true }); else if (kind === 'unmute') Object.defineProperty(track, 'muted', { configurable: true, value: false }); else track.stop(); if (kind !== 'silent') track.dispatchEvent(new Event(kind)); };
  });
  const by = id => page.getByTestId(id);
  const phase = value => page.waitForFunction(value => document.querySelector('[data-testid="recorder"]')?.dataset.phase === value, value);
  const countSources = () => page.evaluate(() => micSources.length);
  const snapshot = () => page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try { const value = await store.read((await store.listSessionIds())[0]); return { snapshot: value.envelope.snapshot, hashes: Object.fromEntries(await Promise.all([...value.blobs].map(async ([key, blob]) => [key, [...new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes))].join(',')])) ) }; } finally { store.close(); }
  });
  async function hold() { const b = await by('record-button').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await phase('recording'); await page.waitForTimeout(1200); await page.mouse.up(); }
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await by('observer-input').fill('虚构麦克风恢复测试'); await by('target-input').fill('虚构蓝3'); await by('start-button').click(); await phase('ready'); await page.waitForTimeout(500);
  check('initial permission requested only once', await countSources() === 1);
  await page.evaluate(() => loseMic('mute')); await phase('failed');
  check('idle source mute immediately exposes enabled reprepare', await by('record-button').isEnabled() && (await by('record-button').getAttribute('aria-label')) === '重新准备录音');
  await page.evaluate(() => loseMic('unmute')); await phase('ready');
  check('transient mute recovers without reacquiring permission', await countSources() === 1);
  await page.evaluate(() => loseMic()); await phase('failed');
  check('ended event changes UI without another button click', await by('record-button').isEnabled());
  await by('record-button').click(); await phase('ready');
  check('one explicit reprepare reaches ready', await countSources() === 2);
  await page.evaluate(() => { window.failNextDecode = true; }); await hold();
  await page.locator('[data-pending-id]').waitFor(); await phase('ready');
  const pendingId = await page.locator('[data-pending-id]').getAttribute('data-pending-id'), before = await snapshot();
  check('unplayable draft retained and new capture blocked', (await page.locator('[data-pending-id]').innerText()).includes('原音无法播放') && await by('record-button').isDisabled());
  await page.evaluate(() => loseMic()); await phase('failed');
  check('pending error no longer hides or locks microphone preparation', await by('record-button').isEnabled() && (await by('record-button').getAttribute('aria-label')) === '重新准备录音');
  await by('record-button').click(); await phase('ready');
  check('preparation retains failed draft and exact bytes', JSON.stringify(before) === JSON.stringify(await snapshot()));
  check('preparation does not bypass explicit rerecord selection', await by('record-button').isDisabled());
  await by(`rerecord-${pendingId}`).click(); await page.waitForFunction(() => !document.querySelector('[data-testid="record-button"]').disabled);
  const preparedCount = await countSources(); await hold(); await phase('ready');
  check('rerecord uses already prepared input without another permission request', await countSources() === preparedCount);
  await page.evaluate(() => loseMic('silent')); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await phase('failed');
  check('foreground check catches silent ended input', await by('record-button').isEnabled());
  check('no browser errors', report.errors.length === 0);
} catch (error) { report.errors.push(error.stack); process.exitCode = 1; }
finally { await browser.close(); await new Promise(r => server.close(r)); await mkdir('evidence/m021-r8-mic-readiness', { recursive: true }); await writeFile('evidence/m021-r8-mic-readiness/verification.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); }
