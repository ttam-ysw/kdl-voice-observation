import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { startInterviewPreview } from '../scripts/preview-interview.mjs';
import { browserDependencies } from './m028/online-browser-fixture.mjs';

test('interview preserves workbench motion, mobile margins, focus and reduced-motion behavior', { timeout: 60000 }, async t => {
  const runtime = await startInterviewPreview({ port: 0 }); t.after(() => runtime.close());
  const { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true }); t.after(() => browser.close());
  const output = resolve(appRoot, 'evidence', 'm028-interview-motion-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { environment: 'Desktop Chrome; real original motion; no microphone or cloud', checks: [], errors: [], external: [] };
  const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); assert.ok(pass, name); };
  try {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion });
      const page = await context.newPage();
      page.on('pageerror', error => report.errors.push(error.message));
      await page.route('**/*', route => {
        if (route.request().url().startsWith(runtime.url)) return route.continue();
        report.external.push(route.request().url()); return route.abort();
      });
      await page.addInitScript(() => {
        window.microphoneCalls = 0;
        navigator.mediaDevices.getUserMedia = () => { window.microphoneCalls++; throw Error('No recording action was requested'); };
        window.sampleInterviewMotion = () => {
          window.motionFrames = [];
          let count = 0, seen = false;
          const sample = () => {
            const dialog = document.querySelector('[data-testid="interview-dialog"]');
            if (dialog) {
              seen = true; const r = dialog.getBoundingClientRect();
              window.motionFrames.push({ x: r.x, y: r.y, width: r.width, height: r.height, state: dialog.dataset.morph });
            }
            if (++count < 150 && !(seen && (!dialog || dialog.dataset.morph === 'open'))) requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        };
      });
      await page.goto(runtime.url); await page.getByTestId('interview-open').waitFor();
      await page.evaluate(() => sampleInterviewMotion());
      await page.getByTestId('interview-open').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
      const frames = await page.evaluate(() => motionFrames);
      report[reducedMotion] = { opening: frames };
      check(reducedMotion + ' opens without microphone access', await page.evaluate(() => microphoneCalls === 0));
      if (reducedMotion === 'no-preference') check('opening visibly expands from trigger before settling', frames.length > 3 && frames.some(f => f.width < 280) && frames.at(-1).width > 350);
      else check('reduced-motion reaches final position without a moving outline', frames.every(f => Math.abs(f.width - 358) < 1));
      check(reducedMotion + ' focuses return control after opening', await page.evaluate(() => document.activeElement?.dataset.testid === 'interview-close'));
      check(reducedMotion + ' uses existing canvas with green, blue and red task semantics', await page.getByTestId('interview-dialog').evaluate(node =>
        getComputedStyle(node).backgroundColor === 'rgb(247, 248, 246)' && getComputedStyle(node.querySelector('.interview-task-tabs [data-task=questions]')).color === 'rgb(36, 134, 65)' && getComputedStyle(node.querySelector('.interview-task-tabs [data-task=words]')).color === 'rgb(21, 94, 239)' && getComputedStyle(node.querySelector('.interview-task-tabs [data-task=audio]')).color === 'rgb(201, 52, 48)'));
      await page.evaluate(() => {
        for (const task of ['words','audio','questions']) document.querySelector('[data-testid="interview-task-' + task + '"]').click();
      });
      await page.getByTestId('interview-dialog').evaluate(async node => { await Promise.allSettled(node.getAnimations({subtree:true}).filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished)); });
      check(reducedMotion + ' rapid task changes cancel the old transition and keep the last selection', await page.locator('.interview-content').getAttribute('data-task') === 'questions'
        && await page.getByTestId('interview-task-questions').getAttribute('aria-selected') === 'true');
      await page.screenshot({ path: resolve(output, reducedMotion + '-mobile.png') });
      for (const viewport of [{ width: 320, height: 568 }, { width: 1365, height: 950 }]) {
        await page.setViewportSize(viewport);
        await page.waitForFunction(() => {
          const d = document.querySelector('[data-testid="interview-dialog"]'), r = d.getBoundingClientRect();
          return r.x >= 15 && r.right <= innerWidth - 15 && r.y >= 23 && r.bottom <= innerHeight - 23;
        });
        check(reducedMotion + ' fits ' + viewport.width + 'px with a fixed header and no vertical content overflow', await page.getByTestId('interview-dialog').evaluate(d => {
          const content = d.querySelector('.interview-content');
          return content.scrollWidth <= content.clientWidth + 1 && content.scrollHeight <= content.clientHeight + 1 && d.querySelector('.interview-heading').getBoundingClientRect().height >= 50;
        }));
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByTestId('interview-outline-section').click();
      await page.getByTestId('interview-outline').fill('刚才那一次配合，你做了什么？');
      await page.getByTestId('interview-outline-save').click();
      await page.getByTestId('interview-outline-section').click();
      await page.getByTestId('interview-close').click();
      if (reducedMotion === 'no-preference') check('closing uses original return motion before removal', await page.getByTestId('interview-dialog').getAttribute('data-morph') === 'closing');
      await page.getByTestId('interview-dialog').waitFor({ state: 'detached' });
      check(reducedMotion + ' returns keyboard focus to entry', await page.evaluate(() => document.activeElement?.dataset.testid === 'interview-open'));
      await page.getByTestId('interview-open').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
      await page.getByTestId('interview-outline-section').click();
      check(reducedMotion + ' preserves edited outline across close and reopen', await page.getByTestId('interview-outline').inputValue() === '刚才那一次配合，你做了什么？');
      await page.keyboard.press('Escape'); await page.getByTestId('interview-dialog').waitFor({ state: 'detached' });
      await context.close();
    }
    check('no browser errors or external requests', report.errors.length === 0 && report.external.length === 0);
    report.result = 'PASSED';
  } catch (error) { report.result = 'FAILED'; report.failure = error.message; throw error; }
  finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(output); }
});
