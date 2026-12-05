import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, sourceFingerprint } from './files.mjs';
import { createFrontendServer } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
const out = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r8'); await mkdir(out, { recursive: true });
const fingerprint = await sourceFingerprint();
const report = { checkedAt: new Date().toISOString(), sourceFingerprint: fingerprint.sha256, checks: [], errors: [], limitations: ['Desktop Chrome touch and viewport-change emulation, not a physical Android keyboard.', 'Fictitious memory-only records.'] };
const check = (name, pass, detail) => { report.checks.push({ name, pass: Boolean(pass), detail }); if (!pass) throw new Error(name); };
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' });
const page = await context.newPage(), cdp = await context.newCDPSession(page); page.on('pageerror', e => report.errors.push(e.message)); page.setDefaultTimeout(7000);
const by = id => page.getByTestId(id);
const editor = by('observation-text-editor');
const open = async id => { await by(id).click(); await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open'); };
const size = async height => { await page.setViewportSize({ width: 390, height }); await page.waitForTimeout(200); };
const closed = () => page.waitForFunction(() => !document.querySelector('dialog'));
const text = id => by(`record-${id}`).locator('.obs-record-text-content').innerText();
const visibleRecord = async id => by(`record-${id}`).evaluate(n => {
  const card = n.getBoundingClientRect(), list = n.closest('.obs-records').getBoundingClientRect(), mic = document.querySelector('.obs-recorder').getBoundingClientRect();
  return { card: card.toJSON(), list: list.toJSON(), pass: card.top >= list.top - 1 && card.bottom <= list.bottom + 1 && card.bottom <= mic.top + 1, centerOffset: Math.abs((card.top + card.bottom - list.top - list.bottom) / 2) };
});
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
try {
  await page.goto(`${origin}/m011.html?scenario=many-records`); const original = await text(17); await open('edit-17');
  await editor.fill('虚构未提交修改'); await size(480);
  check('viewport shrink marks keyboard open without closing editor', await page.locator('dialog').getAttribute('data-keyboard') === 'open' && await editor.inputValue() === '虚构未提交修改');
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); document.querySelector('textarea').blur(); });
  check('input and window blur keep edit draft open', await page.locator('dialog[open]').count() === 1 && await editor.inputValue() === '虚构未提交修改');
  await page.locator('dialog').dispatchEvent('cancel', { cancelable: true });
  check('keyboard-open native cancel does not dismiss or save', await page.locator('dialog[open]').count() === 1 && await text(17) === original);
  await size(844);
  check('keyboard-size recovery keeps editor and unsaved draft', await page.locator('dialog[open]').count() === 1 && await editor.inputValue() === '虚构未提交修改' && await text(17) === original);
  await page.touchscreen.tap(8, 180); await closed();
  check('outside touch closes without committing edit', await text(17) === original);
  await open('edit-17'); check('reopening after cancellation shows saved original', await editor.inputValue() === original);
  await size(480); await editor.fill('虚构第十七条勾号提交'); await by('save-record-text').click(); await closed();
  check('checkmark commits the intended record', (await text(17)).includes('虚构第十七条勾号提交'));
  await size(844); const centered = await visibleRecord(17);
  check('edited record stays visible and centered after viewport recovery', centered.pass && centered.centerOffset < 30, centered);
  await page.screenshot({ path: resolve(out, 'keyboard-saved-record-centered.png') });
  // Manual input uses exactly the same explicit-save contract.
  await page.goto(`${origin}/m011.html?scenario=manual`); await open('manual-capture'); await editor.fill('虚构未提交手动输入');
  await by('missing-audio-confirm').check(); await size(480); await page.keyboard.press('Escape'); await size(844);
  check('manual editor remains open after keyboard dismissal', await page.locator('dialog[open]').count() === 1 && await editor.inputValue() === '虚构未提交手动输入');
  await touch('touchStart', [{ x: 8, y: 260 }]); await touch('touchMove', [{ x: 8, y: 220 }]); await touch('touchEnd', []); await closed();
  check('outside drag cancels manual input without a record', await by('record-1').count() === 0 && await by('manual-capture').count() === 1);
  await open('manual-capture'); check('cancelled manual input reopens empty and unconfirmed', await editor.inputValue() === '' && !await by('missing-audio-confirm').isChecked());
  await editor.fill('明确虚构的勾号手动入账'); await by('save-record-text').click();
  check('checkmark still requires missing-audio acknowledgement', await page.locator('dialog[open]').count() === 1 && await by('record-1').count() === 0);
  await by('missing-audio-confirm').check(); await size(480); await by('save-record-text').click(); await closed(); await size(844);
  const manual = await visibleRecord(1);
  check('manual save produces one visible source-marked record', manual.pass && await by('record-1').count() === 1 && (await by('record-1').innerText()).includes('明确虚构的勾号手动入账'), manual);
  await page.screenshot({ path: resolve(out, 'keyboard-manual-saved.png') });
  // Simulate a touch click retargeted by changing viewport geometry during an outside dismissal.
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.goto(`${origin}/m011.html?scenario=editor`); const first = await text(1);
  await open('edit-1'); await editor.fill('虚构禁止误保存');
  await page.evaluate(() => {
    const save = document.querySelector('[data-testid="save-record-text"]');
    const target = document.elementFromPoint(8, 180);
    for (const type of ['pointerdown', 'pointerup']) target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 8, clientY: 180, pointerId: 5, pointerType: 'touch', isPrimary: true, button: 0 }));
    save.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
  });
  await closed(); check('outside dismissal consumes a retargeted click instead of saving', await text(1) === first);
  check('no browser errors', report.errors.length === 0, report.errors);
  report.passed = true;
} catch (e) { report.passed = false; report.failure = e.stack; process.exitCode = 1; await page.screenshot({ path: resolve(out, 'keyboard-failure.png') }).catch(() => {}); }
finally {
  await browser.close(); await new Promise(done => server.close(done));
  await writeFile(resolve(out, 'keyboard-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
