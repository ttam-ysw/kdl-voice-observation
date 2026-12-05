import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report = { startedAt: new Date().toISOString(), sourceFingerprint: (await sourceFingerprint()).sha256, checks: [], errors: [], environment: 'Desktop Chrome with emulated touch; fictitious memory only.' };
const check = (name, pass, details) => report.checks.push({ name, pass: Boolean(pass), details });
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true });
page.on('pageerror', error => report.errors.push(error.message));
const by = id => page.getByTestId(id);
const origin = `http://127.0.0.1:${server.address().port}`;
const open = async (id = 'edit-1') => { await by(id).click(); await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open'); };
try {
  await page.goto(`${origin}/m011.html?scenario=editor`);
  for (let index = 0; index < 6; index++) { await open(); await by('observation-text-editor').fill(`虚构修订 ${index + 1}：保留此次修改的原话和顺序。`); await by('save-record-text').click(); }
  await open('details-1');
  check('six saves append exactly six history entries', await page.locator('dialog .obs-history-entry').count() === 6);
  check('six revisions never replace first original', (await page.locator('dialog .obs-original-text').innerText()).includes('接到球后'));
  const panel = page.locator('dialog .obs-dialog-content'), box = await panel.boundingBox();
  await page.mouse.move(box.x + 25, box.y + 50); await page.mouse.wheel(0, 230); await page.waitForTimeout(180);
  check('long original reader scrolls internally and stays open', await panel.evaluate(node => node.scrollTop) > 0 && await page.locator('dialog').count() === 1);
  await panel.focus(); const beforeKey = await panel.evaluate(node => node.scrollTop); await page.keyboard.press('PageDown'); await page.waitForTimeout(180);
  check('reader content supports keyboard scrolling', await panel.evaluate(node => node.scrollTop) > beforeKey);
  await page.keyboard.press('Escape'); await open('details-1');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const reader = await panel.boundingBox();
  await touch('touchStart', [{ x: reader.x + 30, y: reader.y + reader.height - 30 }]);
  await touch('touchMove', [{ x: reader.x + 30, y: reader.y + 20 }]); await touch('touchEnd', []); await page.waitForTimeout(120);
  check('reader touch pan stays inside and reveals history', await page.locator('dialog').count() === 1 && await panel.evaluate(node => node.scrollTop) > 0);
  await touch('touchStart', [{ x: 8, y: 600 }]); check('reader outside touch holds until release', await page.locator('dialog').count() === 1);
  await touch('touchEnd', []); check('reader outside touch release dismisses', await page.locator('dialog').count() === 0);

  await page.goto(`${origin}/m011.html?scenario=editor`);
  const record = by('record-button'); await record.scrollIntoViewIfNeeded(); const rb = await record.boundingBox();
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2); await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
  await open(); await by('observation-text-editor').fill('后台卡片更新期间的虚构修订');
  await by('record-3').waitFor(); await by('save-record-text').click();
  check('background fixture completion reanchors edit without wrong-record save', (await by('record-1').innerText()).includes('后台卡片更新期间的虚构修订') && !(await by('record-3').innerText()).includes('后台卡片更新期间的虚构修订'));
  await open('details-1'); check('background completion preserves first original', (await page.locator('dialog .obs-original-text').innerText()).includes('接到球后')); await page.keyboard.press('Escape');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await by('edit-1').click(); await page.waitForTimeout(70);
  await page.evaluate(() => { window.__closeTrace = []; for (const type of ['pointerdown', 'pointermove', 'pointerup']) document.addEventListener(type, event => { window.__closeTrace.push({ type, time: event.timeStamp, dialogs: document.querySelectorAll('dialog').length, ghostLayers: document.querySelectorAll('.obs-history-morph-icons').length }); }, true); });
  await page.mouse.move(8, 220); await page.mouse.down(); await page.mouse.move(8, 232); await page.mouse.up();
  const trace = await page.evaluate(() => window.__closeTrace);
  check('outside move removes opening card and ghost in the event turn', trace.some(event => event.type === 'pointerdown' && event.dialogs === 1) && trace.some(event => event.type === 'pointermove' && event.dialogs === 0 && event.ghostLayers === 0), trace);
  await open('details-1'); await page.waitForTimeout(650);
  check('reopen during old animation callbacks stays intact', await page.locator('dialog').count() === 1);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: resolve(appRoot, 'evidence/m011/screenshots/after-shared-component-regression.png') });
} catch (error) { report.errors.push(error.stack); }
finally {
  await browser.close(); await new Promise(done => server.close(done));
  check('source unchanged', (await sourceFingerprint()).sha256 === report.sourceFingerprint);
  report.passed = report.checks.every(item => item.pass) && report.errors.length === 0;
  await writeFile(resolve(appRoot, 'evidence/m011/interaction-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2)); if (!report.passed) process.exitCode = 1;
}
