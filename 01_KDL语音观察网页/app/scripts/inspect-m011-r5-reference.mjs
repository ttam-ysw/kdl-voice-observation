import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { appRoot, sourceFingerprint, hash, validateManifest } from './files.mjs';
const output = resolve(appRoot, 'evidence/m011-r5'); await mkdir(output, { recursive: true });
const original = 'D:/xwechat_files/wxid_kxoaoifa080x22_896a/msg/video/2026-09/0dfdb4812bb8e5d80938c0702476c9e1.mp4';
const current = await sourceFingerprint(); assert.equal(current.sha256, '29798c63868d4762aeffa8b213a0c5740d11c8a09f219c704912ff48738d6541');
const previousRoot = resolve(appRoot, 'revisions/m011-r3/dist');
for (const name of [...Object.keys(current.files), 'build-manifest.json']) {
  const from = resolve(appRoot, 'dist', name), to = resolve(previousRoot, name); await mkdir(dirname(to), { recursive: true });
  if (name !== 'build-manifest.json') assert.equal(hash(await readFile(from)), current.files[name]);
  await copyFile(from, to);
}
assert.equal(validateManifest(JSON.parse(await readFile(resolve(previousRoot, 'build-manifest.json'), 'utf8'))).sha256, current.sha256);
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1050 } });
  await page.goto(pathToFileURL(original).href); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  const info = await page.locator('video').evaluate(video => ({ duration: video.duration, width: video.videoWidth, height: video.videoHeight }));
  const times = Array.from({ length: 12 }, (_, i) => .05 + (info.duration - .15) * i / 11);
  await page.evaluate(() => { const video = document.querySelector('video'); video.pause(); video.style.display = 'none'; const canvas = document.createElement('canvas'); canvas.width = 1260; canvas.height = 1020; document.body.append(canvas); });
  for (const [index, time] of times.entries()) {
    await page.locator('video').evaluate((video, time) => new Promise(done => { video.addEventListener('seeked', done, { once: true }); video.currentTime = time; }), time);
    await page.evaluate(({ index, time }) => { const ctx = document.querySelector('canvas').getContext('2d'), video = document.querySelector('video'), x = index % 6 * 210, y = Math.floor(index / 6) * 510, scale = Math.min(210 / video.videoWidth, 476 / video.videoHeight); ctx.fillStyle = '#edf0f2'; ctx.fillRect(x, y, 210, 510); ctx.drawImage(video, x + (210 - video.videoWidth * scale) / 2, y, video.videoWidth * scale, video.videoHeight * scale); ctx.font = '16px sans-serif'; ctx.fillStyle = '#111'; ctx.fillText(time.toFixed(2) + 's', x + 8, y + 500); }, { index, time });
  }
  await page.locator('canvas').screenshot({ path: resolve(output, 'reference-contact.png') });
  const report = { original, sha256: hash(await readFile(original)), ...info, decodedTimes: times, frozenPrevious: current.sha256, method: 'Local decoding of the user video; no upload.' };
  await writeFile(resolve(output, 'reference-video.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report));
} finally { await browser.close(); }
