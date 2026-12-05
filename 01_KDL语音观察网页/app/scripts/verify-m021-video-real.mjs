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
const report = { sha256: bundled.manifest.sha256, syntheticMicrophone: true, paidCalls: 0, checks: [], errors: [] };
const check = (name, pass) => { report.checks.push({ name, pass }); if (!pass) throw Error(name); };
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  page.on('pageerror', e => report.errors.push(e.message));
  const by = id => page.getByTestId(id);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await by('observer-input').fill('虚构跳动测试'); await by('target-input').fill('虚构蓝3'); await by('start-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
  await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store, { schemaVersion: '1.4' });
    try { const id = (await store.listSessionIds())[0], run = (type, args = {}) => data.execute(id, { type, operationId: crypto.randomUUID(), ...args });
      for (let n = 0; n < 12; n++) { const ref = (await run('beginCapture')).result; await run('captureUnavailable', { ...ref, endReason: 'start_failed' }); await run('manualText', { ...ref, text: '虚构布局记录' + n, confirmed: true, confirmedAudioMissing: true }); }
    } finally { store.close(); }
  });
  await page.reload(); await by('record-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
  const button = await by('record-button').boundingBox(); await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2); await page.mouse.down();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'recording'); await page.waitForTimeout(1400); await page.mouse.up();
  const manual = page.locator('[data-testid^="manual-"]').last(); await manual.waitFor({ state: 'visible' }); await manual.click();
  await by('record-text-input').fill('虚构录音转手动文字'); await by('save-record-text').click(); await by('m021-dialog').waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
  const id = await page.locator('[data-record-id]').last().getAttribute('data-record-id');
  const audioHashes = () => page.evaluate(async () => { const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore(); try { const value = await store.read((await store.listSessionIds())[0]); return Object.fromEntries(await Promise.all([...value.blobs].map(async ([key, blob]) => [key, [...new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes))].join(',')]))); } finally { store.close(); } });
  const beforeHashes = await audioHashes();
  await by('observation-records').evaluate(list => { list.scrollTop = list.scrollHeight; });
  await page.evaluate(id => { const root = document.querySelector(`[data-record-id="${id}"]`), list = root.parentElement; window.trace = { active: true, frames: [] }; const tick = () => { if (!trace.active) return; trace.frames.push({ top: root.getBoundingClientRect().top, scroll: list.scrollTop, progress: root.querySelector('[role="progressbar"]').getAttribute('aria-valuenow') }); requestAnimationFrame(tick); }; tick(); }, id);
  await by(`play-${id}`).click(); await page.waitForTimeout(2200);
  const playback = await page.evaluate(() => { trace.active = false; return trace.frames; }); report.playback = playback;
  check('native original audio progresses', playback.some(f => Number(f.progress) > 0));
  check('native playback keeps bottom card position', playback.every(f => Math.abs(f.top - playback[0].top) < 1 && Math.abs(f.scroll - playback[0].scroll) < 1));
  await by(`details-${id}`).click(); await page.waitForTimeout(550);
  const before = await page.locator(`[data-record-id="${id}"]`).boundingBox();
  await by(`revoke-${id}`).click();
  await page.waitForFunction(id => document.querySelector(`[data-record-id="${id}"]`)?.dataset.exitPhase === 'waiting', id);
  const waiting = await page.locator(`[data-record-id="${id}"]`).boundingBox();
  check('real saved revoke keeps pre-exit position', Math.abs(waiting.y - before.y) < 1);
  await page.locator(`[data-record-id="${id}"]`).waitFor({ state: 'hidden' });
  check('original bytes unchanged after playback and revoke', JSON.stringify(beforeHashes) === JSON.stringify(await audioHashes()));
  check('successful revoke does not insert a status row', await by('observation-feedback').isHidden());
  check('no browser errors', report.errors.length === 0);
} catch (error) { report.errors.push(error.stack); process.exitCode = 1; }
finally { await browser.close(); await new Promise(r => server.close(r)); await mkdir('evidence/m021-r8-video-jump/real', { recursive: true }); await writeFile('evidence/m021-r8-video-jump/real/verification.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify({ checks: report.checks, errors: report.errors })); }
