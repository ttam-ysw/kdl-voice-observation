import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { appRoot, hash } from './files.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const source = resolve(appRoot, '../design/M009/source/R015-撤销恢复侧向选择参考.mp4');
const output = resolve(appRoot, 'evidence/m009-r5');
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1500 } });
  await page.goto(pathToFileURL(source).href);
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
  const metadata = await page.locator('video').evaluate(video => {
    video.pause();
    return { duration: video.duration, width: video.videoWidth, height: video.videoHeight };
  });
  const requestedTimes = process.argv[2]?.split(',').map(Number).filter(Number.isFinite);
  const times = requestedTimes?.length ? requestedTimes : Array.from({ length: 20 }, (_, index) => Number((index * (metadata.duration - .04) / 19).toFixed(3)));
  await page.evaluate(({ count, metadata: meta }) => {
    const video = document.querySelector('video');
    video.style.display = 'none';
    const canvas = document.createElement('canvas');
    canvas.id = 'sheet';
    const thumbWidth = 220;
    const thumbHeight = thumbWidth * meta.height / meta.width;
    canvas.width = thumbWidth * 4;
    canvas.height = Math.ceil(count / 4) * (thumbHeight + 28);
    const context = canvas.getContext('2d');
    context.fillStyle = '#eceff2';
    context.fillRect(0, 0, canvas.width, canvas.height);
    document.body.append(canvas);
  }, { count: times.length, metadata });
  for (let index = 0; index < times.length; index += 1) {
    await page.locator('video').evaluate((video, time) => new Promise(resolveSeek => {
      if (Math.abs(video.currentTime - time) < .001) return resolveSeek();
      video.addEventListener('seeked', resolveSeek, { once: true });
      video.currentTime = time;
    }), times[index]);
    await page.evaluate(({ index: i, time, metadata: meta }) => {
      const canvas = document.querySelector('#sheet');
      const context = canvas.getContext('2d');
      const width = 220;
      const height = width * meta.height / meta.width;
      const x = i % 4 * width;
      const y = Math.floor(i / 4) * (height + 28);
      context.drawImage(document.querySelector('video'), x, y, width, height);
      context.fillStyle = '#15202b';
      context.font = '15px sans-serif';
      context.fillText(time.toFixed(3) + 's', x + 8, y + height + 20);
    }, { index, time: times[index], metadata });
  }
  await page.locator('#sheet').screenshot({ path: resolve(output, requestedTimes?.length ? 'undo-restore-reference-detail.png' : 'undo-restore-reference-contact.png') });
  await writeFile(resolve(output, 'undo-restore-reference.json'), JSON.stringify({
    source: 'design/M009/source/R015-撤销恢复侧向选择参考.mp4',
    sha256: hash(await readFile(source)),
    ...metadata,
    times,
    handling: 'local read and decoded frame inspection only',
  }, null, 2));
} finally {
  await browser.close();
}
