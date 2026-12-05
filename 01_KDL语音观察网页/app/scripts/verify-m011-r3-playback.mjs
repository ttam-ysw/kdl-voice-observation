import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, 'evidence/m011-r3');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const recordings = [];
try {
  for (const name of ['m011-cards-and-start', 'm011-r3-return-and-fixed-scroll']) {
    const page = await browser.newPage({ viewport: { width: 1060, height: 1250 } });
    await page.goto(pathToFileURL(resolve(output, `recordings/${name}.webm`)).href);
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    const info = await page.locator('video').evaluate(video => ({ duration: video.duration, width: video.videoWidth, height: video.videoHeight }));
    assert.equal(info.width, 390); assert.equal(info.height, 844); assert.ok(info.duration > 6);
    const times = [.24, .5, .8, 1.2, 1.5, 1.9, info.duration - 2, info.duration - .3];
    await page.evaluate(() => { const video = document.querySelector('video'); video.pause(); video.style.display = 'none'; const canvas = document.createElement('canvas'); canvas.width = 1040; canvas.height = 1190; document.body.append(canvas); });
    for (const [index, time] of times.entries()) {
      await page.locator('video').evaluate((video, time) => new Promise(done => { video.addEventListener('seeked', done, { once: true }); video.currentTime = time; }), time);
      await page.evaluate(({ index, time }) => { const ctx = document.querySelector('canvas').getContext('2d'), x = index % 4 * 260, y = Math.floor(index / 4) * 595; ctx.fillStyle = '#e8edf0'; ctx.fillRect(x, y, 260, 595); ctx.drawImage(document.querySelector('video'), x, y, 260, 562.67); ctx.font = '16px sans-serif'; ctx.fillStyle = '#111'; ctx.fillText(time.toFixed(2) + 's', x + 8, y + 584); }, { index, time });
    }
    await page.locator('canvas').screenshot({ path: resolve(output, `recordings/${name}-contact.png`) });
    recordings.push({ file: `recordings/${name}.webm`, ...info, decodedFrames: times }); await page.close();
  }
  const report = { passed: true, sourceFingerprint: (await sourceFingerprint()).sha256, recordings, method: 'Decoded actual browser recordings; not reconstructed motion.' };
  await writeFile(resolve(output, 'playback-results.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report));
} finally { await browser.close(); }
