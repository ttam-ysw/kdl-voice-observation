// Browser evidence for the original site's registration footer. No recording or cloud calls.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { m021LocalAssets } from './m021-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { registration } from '../config/site-registration.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.KDL_PLAYWRIGHT_MODULE || 'playwright');
const output = resolve(process.argv[3] || 'evidence/filing-20260927');
await mkdir(output, { recursive: true });
const live = process.argv[2]?.startsWith('https://') ? new URL(process.argv[2]).origin : null;
let runtime;
if (!live) {
  const bundled = await m021LocalAssets(resolve(process.argv[2]));
  runtime = createM014Server({ port: 0, ...bundled, configuration: asrConfiguration({}) });
  await new Promise(done => runtime.server.listen(0, '127.0.0.1', done));
}
const origin = live || `http://127.0.0.1:${runtime.server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.KDL_CHROME_PATH ? { executablePath: process.env.KDL_CHROME_PATH } : {}) });
const checks = [], failures = [], blocked = [];
try {
  for (const [width, height] of [[360,640],[390,844],[430,932],[1440,900],[844,390]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith('/api/') || route.request().method() !== 'GET') {
        blocked.push({ path: url.pathname, method: route.request().method() }); return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => failures.push(error.message));
    await page.goto(`${origin}/local-transcription.html`, { waitUntil: 'networkidle' });
    await page.locator('.site-registration').waitFor();
    await page.locator('#observer').fill('虚构观察者');
    await page.locator('#target').fill('虚构班级');
    await page.locator('.site-registration a').first().focus();
    const result = await page.evaluate(() => {
      const visible = element => {
        const r = element.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
      };
      const footer = document.querySelector('.site-registration');
      return {
        footerVisible: visible(footer), horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
        inputsVisible: [...document.querySelectorAll('#observer, #target')].every(visible),
        focusVisible: document.activeElement === footer.querySelector('a'),
        iconLoaded: footer.querySelector('img').complete && footer.querySelector('img').naturalWidth > 0,
        links: [...footer.querySelectorAll('a')].map(a => ({ text: a.textContent.trim(), href: a.href, rel: a.rel, target: a.target, visible: visible(a) })),
        layout: { footer: footer.getBoundingClientRect().toJSON(), density: document.querySelector('[data-density]')?.dataset.density || null },
      };
    });
    assert.equal(result.footerVisible, true, `footer ${width}x${height}`);
    assert.equal(result.inputsVisible, true, `fields ${width}x${height}`);
    assert.equal(result.horizontalOverflow, false);
    assert.equal(result.focusVisible, true); assert.equal(result.iconLoaded, true);
    assert.deepEqual(result.links.map(a => a.text), [registration.icpNumber, registration.policeNumber]);
    assert.deepEqual(result.links.map(a => a.href), [registration.icpUrl, registration.policeUrl]);
    assert.ok(result.links.every(a => a.visible && a.target === '_blank' && a.rel.includes('noopener') && a.rel.includes('noreferrer')));
    await page.locator('#target').focus();
    await page.screenshot({ path: resolve(output, `${live ? 'live' : 'local'}-${width}x${height}.png`) });
    checks.push({ width, height, ...result });
    await context.close();
  }
  if (live) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(origin, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.site-registration a').count(), 2);
    assert.equal(await page.locator('.site-registration img').evaluate(img => img.naturalWidth > 0), true);
    await page.screenshot({ path: resolve(output, 'live-entry-no-javascript.png') });
    await context.close();
  }
  assert.deepEqual(failures, []); assert.deepEqual(blocked, []);
  const report = { verifiedAt: new Date().toISOString(), origin, realDevice: false, cloudCalls: 0, checks, failures, blocked };
  await writeFile(resolve(output, `${live ? 'live' : 'local'}-browser.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: 'passed', viewports: checks.length, cloudCalls: 0, output }));
} finally {
  await browser.close();
  if (runtime) await new Promise(done => { runtime.server.close(done); runtime.server.closeAllConnections(); });
}
