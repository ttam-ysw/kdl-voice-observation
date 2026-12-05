import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { startInterviewPreview } from '../scripts/preview-interview.mjs';
import { browserDependencies } from './m028/online-browser-fixture.mjs';

test('user preview opens the actual panel with separate fictional text and no microphone or cloud side effect', { timeout: 60000 }, async t => {
  const runtime = await startInterviewPreview({ port: 0 }); t.after(() => runtime.close());
  const { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true }); t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage(), errors = [], external = [];
  const output = resolve(appRoot, 'evidence', 'm028-interview-preview-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    if (route.request().url().startsWith(runtime.url)) return route.continue();
    external.push(route.request().url()); return route.abort();
  });
  await page.addInitScript(() => {
    window.microphoneCalls = 0;
    navigator.mediaDevices.getUserMedia = () => { window.microphoneCalls++; throw Error('Preview should only request audio on explicit start'); };
  });
  await page.goto(runtime.url); await page.getByTestId('interview-open').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: resolve(output, 'mobile-entry.png') });
  await page.getByTestId('interview-open').click(); await page.getByTestId('interview-start').waitFor();
  assert.equal(await page.evaluate(() => window.microphoneCalls), 0);
  await page.getByTestId('interview-close').click();
  await page.locator('#preview-sample').click();
  await page.getByTestId('interview-sessions').waitFor();
  const exampleId = await page.getByTestId('interview-sessions').locator('option[value^="example-"]').getAttribute('value');
  await page.getByTestId('interview-sessions').selectOption(exampleId);
  await page.waitForFunction(() => document.querySelector('[data-testid="interview-turns"]')?.textContent.includes('【示例文字】'));
  assert.equal(await page.locator('.interview-turn').count(), 3);
  assert.equal(await page.getByTestId('interview-sessions').locator('option').count(), 2);
  assert.equal(await page.evaluate(() => window.microphoneCalls), 0);
  await page.getByTestId('interview-task-words').click();
  assert.equal(await page.locator('.interview-turn:visible').count(), 1);
  await page.screenshot({ path: resolve(output, 'mobile-interview.png') });
  await page.getByTestId('interview-close').click();
  await page.locator('#preview-phase').selectOption('P0');
  assert.equal(await page.getByTestId('interview-open').isVisible(), false);
  await page.getByTestId('interview-entry').locator('summary').click();
  assert.equal(await page.getByTestId('interview-more-open').isVisible(), true);
  await page.setViewportSize({ width: 1365, height: 950 });
  await page.screenshot({ path: resolve(output, 'desktop-entry.png'), fullPage: true });
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  assert.equal((await fetch(runtime.url + 'backend/.env.example')).status, 404);
  assert.equal((await fetch(runtime.url + 'api/online/interviews')).status, 404);
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ pass: true, errors, external, microphoneCalls: 0,
    environment: 'Desktop Chrome, 390px and 1365px, actual interview component, explicit fictional manual text, no cloud/audio request' }, null, 2));
  console.log(JSON.stringify({ evidence: output }));
});
