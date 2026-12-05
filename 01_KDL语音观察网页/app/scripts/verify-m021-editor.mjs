import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r3'); await mkdir(out, { recursive: true });
const { server, manifest } = await createM021Server(); await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = { sha256: manifest.sha256, checks: [], errors: [], effects: [], external: [], limitations: ['Desktop Chromium only; visualViewport and keyboard restoration are simulated, not an iPhone keyboard test.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass, details }); if (!pass) throw Error(name + ': ' + JSON.stringify(details)); };
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', recordVideo: { dir: resolve(out, 'video'), size: { width: 390, height: 844 } } });
await context.exposeBinding('reportEffect', (_, key) => report.effects.push(key));
await context.addInitScript(() => {
  for (const [host, key] of [[window, 'fetch'], [window, 'WebSocket'], [window, 'MediaRecorder'], [window, 'Audio'], [indexedDB, 'open']]) Object.defineProperty(host, key, { value: () => { window.reportEffect(key); throw Error('Demo effect forbidden'); } });
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { window.reportEffect('microphone'); return Promise.reject(Error('Demo effect forbidden')); };
  const fake = new EventTarget(); Object.assign(fake, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { get: () => fake });
  window.setTestViewport = values => { Object.assign(fake, values); fake.dispatchEvent(new Event('resize')); fake.dispatchEvent(new Event('scroll')); };
});
const page = await context.newPage(); page.setDefaultTimeout(5000);
page.on('pageerror', e => report.errors.push(e.stack)); page.on('request', r => { if (!r.url().startsWith(origin)) report.external.push(r.url()); });
const goto = async (scene = 'normal') => { await page.goto(origin + '/?scenario=' + scene); await page.waitForTimeout(100); };
const shot = name => page.screenshot({ path: resolve(out, name + '.png') });
const cardVisible = id => page.locator(`[data-record-id="${id}"]`).evaluate(e => { const r = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); return r.top >= b.top - 1 && r.top + 84 <= b.bottom + 1; });
try {
  await goto(); await page.getByTestId('edit-r1').click();
  const style = await page.getByTestId('m021-dialog').evaluate(e => {
    const s = getComputedStyle(e), input = e.querySelector('textarea'), t = getComputedStyle(input);
    return { backdrop: getComputedStyle(e, '::backdrop').backgroundColor, radius: s.borderRadius, background: s.backgroundColor, filter: s.backdropFilter, shadow: s.boxShadow, inputBorder: t.borderTopWidth, buttons: [...e.querySelectorAll('.m021-dialog-body button')].map(b => ({ name: b.getAttribute('aria-label'), x: b.getBoundingClientRect().x, w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height })), maxLength: input.maxLength, inputName: input.getAttribute('aria-label') };
  });
  check('editor has a light floating surface without dimming the page', style.backdrop === 'rgba(0, 0, 0, 0)' && style.radius === '24px' && style.filter === 'blur(16px)' && style.background === 'rgba(255, 252, 254, 0.92)', style);
  check('one cancel and one save icon with clear accessible names and touch targets', style.buttons.length === 2 && style.buttons[0].name === '取消修改' && style.buttons[1].name === '保存修改' && style.buttons[0].x < style.buttons[1].x && style.buttons.every(b => b.w >= 44 && b.h >= 44), style.buttons);
  check('plain editable text retains label and 2000 character limit', style.inputBorder === '0px' && style.maxLength === 2000 && !!style.inputName);
  const contrast = await page.evaluate(() => {
    const luminance = rgb => rgb.map(v => { const n = v / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((v, n, i) => v + n * [.2126, .7152, .0722][i], 0);
    // Black behind the translucent white is the lowest possible background luminance.
    const bg = [255, 252, 254].map(v => v * .92);
    return Object.fromEntries(['textarea', '.m021-edit-note', 'h2'].map(selector => {
      const fg = getComputedStyle(document.querySelector('.m021-edit-dialog ' + selector)).color.match(/[\d.]+/g).slice(0, 3).map(Number);
      return [selector, (luminance(bg) + .05) / (luminance(fg) + .05)];
    }));
  }); check('text contrast conservative lower bound exceeds 4.5 to 1', Object.values(contrast).every(v => v >= 4.5), contrast);
  await shot('editor-v2');
  await page.getByTestId('record-text-input').fill('  '); check('empty edit disables save', await page.getByTestId('save-record-text').isDisabled());
  await page.getByTestId('record-text-input').fill('取消不保存这段虚构文字'); await page.getByTestId('dialog-close').click();
  check('cancel discards draft without successful highlight', !(await page.locator('[data-record-id="r1"]').innerText()).includes('取消不保存') && await page.locator('.m021-just-edited').count() === 0);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await page.getByTestId('edit-r1').click();
  const opaque = await page.getByTestId('m021-dialog').evaluate(e => ({ supported: matchMedia('(prefers-reduced-transparency: reduce)').matches, bg: getComputedStyle(e).backgroundColor, blur: getComputedStyle(e).backdropFilter }));
  check('reduced transparency uses opaque unblurred white', opaque.supported && opaque.bg === 'rgb(255, 255, 255)' && opaque.blur === 'none', opaque);
  await page.getByTestId('dialog-close').click(); await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  await goto('long'); await page.getByTestId('edit-r12').click(); await page.getByTestId('record-text-input').fill('虚构第十二条修改后定位');
  await page.evaluate(() => setTestViewport({ height: 450, offsetTop: 25 })); await page.waitForTimeout(120);
  const keyboardBounds = await page.getByTestId('m021-dialog').evaluate(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  check('editor remains within simulated keyboard viewport', keyboardBounds.top >= 37 && keyboardBounds.bottom <= 463, keyboardBounds);
  await page.getByTestId('save-record-text').click(); await page.getByTestId('m021-dialog').waitFor({ state: 'detached' });
  await page.evaluate(() => { const list = document.querySelector('[data-testid="observation-records"]'); list.scrollTop = 0; setTestViewport({ height: 844, offsetTop: 0 }); }); await page.waitForTimeout(160);
  check('keyboard restoration reveals original edited card', await cardVisible('r12') && await page.locator('[data-record-id="r12"]').evaluate(e => e.classList.contains('m021-just-edited')));
  await shot('keyboard-restored-card');
  await page.evaluate(() => { document.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })); document.querySelector('[data-testid="observation-records"]').scrollTop = 0; setTestViewport({ height: 800 }); }); await page.waitForTimeout(120);
  check('user scroll takes priority over automatic reveal', await page.getByTestId('observation-records').evaluate(e => e.scrollTop === 0));
  await goto('long'); await page.getByTestId('edit-r12').click(); await page.getByTestId('record-text-input').fill('虚构修改后的长文字。'.repeat(150)); await page.getByTestId('save-record-text').click(); await page.getByTestId('m021-dialog').waitFor({ state: 'detached' });
  check('long edited card shows its number marker and start', await cardVisible('r12') && await page.locator('[data-record-id="r12"] .m021-edited-marker').isVisible());
  await page.waitForTimeout(6100); check('successful marker expires without altering text', await page.locator('.m021-just-edited').count() === 0 && (await page.locator('[data-record-id="r12"]').textContent()).includes('虚构修改后的长文字'));

  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }); await goto(); await page.getByTestId('edit-r1').click();
  const animation = await page.getByTestId('m021-dialog').evaluate(e => ({ duration: e.getAnimations()[0]?.effect.getTiming().duration, phase: e.dataset.morph }));
  check('shared opening cadence is 460ms', animation.duration === 460 && animation.phase === 'opening', animation);
  await page.evaluate(() => setTestViewport({ height: 550 }));
  const resizing = await page.getByTestId('m021-dialog').evaluate(e => ({ running: e.getAnimations().some(a => a.playState === 'running'), phase: e.dataset.morph, scale: new DOMMatrix(getComputedStyle(e.querySelector('.m021-dialog-body')).transform).a }));
  check('viewport resize preserves opening animation and does not stretch text', resizing.running && resizing.phase === 'opening' && resizing.scale === 1, resizing);
  await page.waitForTimeout(550); await page.getByTestId('record-text-input').fill('视频风格浮层，修改成功后看见原卡片。'); await page.getByTestId('save-record-text').click();
  await page.getByTestId('m021-dialog').waitFor({ state: 'detached' }); await page.evaluate(() => setTestViewport({ height: 844 })); await page.waitForTimeout(450);
  check('animated save returns focus and highlight to edited card', await cardVisible('r1') && await page.locator('[data-record-id="r1"]').evaluate(e => document.activeElement === e && e.classList.contains('m021-just-edited')));
  await shot('editor-v2-saved');
  await goto('manual'); await page.getByTestId('manual-p4').click(); await page.waitForTimeout(550);
  check('manual editor keeps approved controls and its shared cadence', await page.getByTestId('editor-cancel').isVisible() && (await page.getByTestId('save-record-text').textContent()) === '保存首次原文' && await page.locator('.m021-edit-dialog').count() === 0);
  check('all pages remained free of backend media storage and external effects', !report.effects.length && !report.external.length, { effects: report.effects, external: report.external });
} catch (e) { report.errors.push(e.stack); }
finally {
  const video = page.video(); await context.close(); if (video) { await video.saveAs(resolve(out, 'editor-checks.webm')); await video.delete(); }
  await browser.close(); await new Promise(r => server.close(r));
  report.passed = report.checks.every(c => c.pass) && !report.errors.length;
  await writeFile(resolve(out, 'editor-results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, errors: report.errors })); if (!report.passed) process.exitCode = 1;
}
