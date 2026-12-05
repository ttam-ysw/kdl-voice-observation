import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const out = resolve(appRoot, process.env.M012_EVIDENCE_DIR || 'evidence/m012-r1'), result = { sourceFingerprint: (await sourceFingerprint()).sha256, checks: [], errors: [] };
const check = (name, pass, detail) => { result.checks.push({ name, pass: !!pass, detail }); if (!pass) console.error('FAIL', name, detail); };
const context = await browser.newContext({ viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' });
const p = await context.newPage(); p.on('pageerror', e => result.errors.push(e.message));
const go = async scenario => { await p.goto(`${origin}/m012.html?scenario=${scenario}`); await p.getByTestId('observation-page').waitFor(); await p.evaluate(() => document.documentElement.style.fontSize = '200%'); await p.waitForTimeout(1000); };
try {
  for (const scenario of ['prepare', 'denied', 'other-page', 'unknown-owner', 'storage-fault', 'unavailable', 'save-error', 'short', 'max-duration', 'many']) {
    await go(scenario);
    const dimensions = await p.evaluate(() => { const read = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON(); return { record: read('.obs-record-button'), footer: read('.obs-recorder'), records: read('.obs-records'), overflow: document.documentElement.scrollWidth > innerWidth }; });
    check(`${scenario}: large-text recorder and feedback remain within viewport`, !dimensions.overflow && dimensions.footer.bottom <= 701 && dimensions.record.top >= 0, dimensions);
    if (scenario === 'many') {
      const play = p.locator('.audio-capture-card').last().locator('.obs-play-button'); await play.focus();
      const bounds = await play.boundingBox();
      check('large-text nested card playback can be reached by keyboard', bounds.y >= 0 && bounds.y + bounds.height < 700 && await play.evaluate(n => n === document.activeElement), bounds);
      await p.screenshot({ path: resolve(out, 'screenshots/large-text-playback-focus.png') });
    }
    if (scenario === 'other-page') {
      await p.getByTestId('m012-scenes-toggle').click(); await p.getByTestId('m012-release-owner').click();
      await p.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent === '准备录音');
      check('fixture owner release enables an explicit fresh preparation', await p.getByTestId('record-button').isEnabled());
    }
  }
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(`${origin}/m012.html`); await p.getByTestId('home-shell').waitFor();
  await p.getByTestId('observer-input').fill('虚构甲'); await p.getByTestId('target-input').fill('虚构黄2'); await p.getByTestId('start-button').click();
  await p.getByTestId('observation-page').waitFor(); await p.waitForTimeout(400);
  check('shared home creates a mock classroom with locked matching background', (await p.getByTestId('observation-context').textContent()).includes('虚构甲 · 虚构黄2'));
  await p.getByTestId('record-button').click(); await p.waitForFunction(() => document.querySelector('.audio-observation')?.dataset.state === 'ready');
  await p.getByTestId('record-button').focus(); await p.keyboard.down(' '); await p.waitForTimeout(1000);
  await p.evaluate(() => window.dispatchEvent(new Event('blur'))); await p.keyboard.up(' ');
  await p.waitForFunction(() => document.querySelector('.audio-capture-card')?.dataset.captureStatus === 'interrupted');
  check('focus loss stops the mock capture exactly once as interrupted', await p.locator('.audio-capture-card').count() === 1 && await p.locator('.obs-recorder').getAttribute('data-recording') === 'false');
  check('no browser errors', result.errors.length === 0, result.errors);
} catch (error) { result.errors.push(error.stack); check('edge suite completed', false, error.message); }
finally { await context.close(); await browser.close(); await new Promise(done => server.close(done)); result.passed = result.checks.every(c => c.pass) && !result.errors.length; await writeFile(resolve(out, 'edge-results.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(c => !c.pass), errors: result.errors })); if (!result.passed) process.exitCode = 1; }
