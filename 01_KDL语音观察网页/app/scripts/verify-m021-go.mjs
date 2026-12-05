import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const edition = process.argv.includes('--r6') ? 'r6' : 'r4';
const out = resolve(appRoot, `evidence/m021-${edition}`); await mkdir(out, { recursive: true });
const { server, manifest } = await createM021Server(resolve(appRoot, `dist-m021-${edition}`));
await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
const report = { sha256: manifest.sha256, checks: [], effects: [], errors: [], external: [], simulated: true };
const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error(name); };
await context.exposeBinding('reportEffect', (_, key) => report.effects.push(key));
await context.addInitScript(() => {
  for (const [host, key] of [[window,'fetch'],[window,'WebSocket'],[window,'MediaRecorder'],[window,'Audio'],[indexedDB,'open']]) Object.defineProperty(host, key, { value: () => { window.reportEffect(key); throw Error('Forbidden Demo effect'); } });
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { window.reportEffect('microphone'); return Promise.reject(Error('Forbidden')); };
});
const page = await context.newPage(); page.setDefaultTimeout(7000);
page.on('pageerror', e => report.errors.push(e.message)); page.on('request', r => { if (!r.url().startsWith(origin)) report.external.push(r.url()); });
const by = name => page.getByTestId(name);
async function home(mode = 'ready') {
  await page.goto(origin); await by('observer-input').waitFor();
  if (await by('intro-skip').isVisible()) await by('intro-skip').click();
  await page.locator('#observer').fill('虚构测试者'); await page.locator('#target').fill('蓝3');
  await by('scenes-toggle').click(); await by('go-device-scenario').selectOption(mode); await by('scenes-toggle').click();
}
const ready = () => page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running' && document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
try {
  await home('slow'); await page.waitForTimeout(600);
  const before = await by('start-button').evaluate(e => ({ text: e.textContent, color: getComputedStyle(e).color, background: getComputedStyle(e).backgroundImage }));
  await by('start-button').click(); await page.waitForTimeout(200);
  check('waiting stays home with no preparing message', await by('home-shell').isVisible() && !/正在准备|正在保存|正在核对/.test(await by('home-shell').innerText()));
  check('Go text and colors unchanged while busy', await by('start-button').evaluate((e, before) => e.textContent === before.text && getComputedStyle(e).color === before.color && getComputedStyle(e).backgroundImage === before.background, before));
  check('waiting is announced as busy and unavailable', await by('start-button').getAttribute('aria-busy') === 'true' && await by('start-button').getAttribute('aria-disabled') === 'true');
  await by('start-button').dispatchEvent('click'); await page.screenshot({ path: resolve(out, 'go-waiting.png') });
  await ready(); await page.waitForTimeout(1700);
  check('ready enters one workspace with directly usable recorder', await by('observation-page').count() === 1 && await by('record-button').isEnabled() && (await by('record-button').innerText()).includes('按住说话'));
  await page.screenshot({ path: resolve(out, 'go-entered.png') });
  const startPhase = await by('record-button').evaluate(async button => {
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await new Promise(requestAnimationFrame);
    return button.closest('[data-testid="recorder"]').dataset.phase;
  });
  check('Go-prepared press reaches recording by next frame without simulated startup wait', startPhase === 'recording');
  await by('record-button').dispatchEvent('keyup', { key: ' ' }); await ready();
  await page.goto(origin+'/?scenario=slow-start'); await by('record-button').click(); await ready();
  await by('record-button').dispatchEvent('keydown', { key: ' ' });
  check('explicit slow-start scenario still waits for adapter readiness', await by('recorder').getAttribute('data-phase') === 'starting');
  await by('record-button').dispatchEvent('keyup', { key: ' ' }); await ready(); await page.waitForTimeout(1500);
  check('release during slow start ignores late readiness and creates no record', await by('recorder').getAttribute('data-phase') === 'ready' && await page.locator('[data-record-id]').count() === 0);
  for (const mode of ['denied','failed','timeout']) {
    await home(mode); await by('start-button').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="home-feedback"]')?.textContent.includes('重试'));
    check(`${mode} stays home and preserves fields`, await by('home-shell').isVisible() && await page.locator('#observer').inputValue() === '虚构测试者' && await by('start-button').getAttribute('aria-busy') === 'false');
    await by('scenes-toggle').click(); await by('go-device-scenario').selectOption('ready'); await by('scenes-toggle').click(); await by('start-button').click(); await ready();
    check(`${mode} retry enters only after success`, await by('observation-page').count() === 1);
  }
  await home('slow'); await by('start-button').click(); await page.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await page.waitForTimeout(2700);
  check('interruption and late success remain home', await by('home-shell').isVisible() && !await by('observation-page').count());
  for (const [width,height] of [[320,568],[390,844],[430,932],[768,1024],[844,390]]) {
    await page.setViewportSize({width,height}); await home(); await page.waitForTimeout(400);
    check(`home fits ${width}x${height}`, await by('start-button').evaluate(e => { const r=e.getBoundingClientRect(); return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight; }));
  }
  await page.setViewportSize({width:390,height:844}); await page.emulateMedia({reducedMotion:'reduce'}); await home();
  await by('start-button').focus(); await page.keyboard.press('Enter'); await ready();
  check('keyboard Go and reduced motion work', await by('record-button').isEnabled());
  await page.goto(origin+'/?scenario=normal'); await by('details-r1').click();
  check('history remains accessible', (await by('m021-dialog').innerText()).includes('首次原文')); await by('dialog-close').click();
  await by('edit-r1').click(); await by('record-text-input').fill('第4轮虚构修改'); await by('save-record-text').click(); await page.locator('.m021-just-edited').waitFor();
  check('edit still reveals changed card', (await page.locator('.m021-just-edited').innerText()).includes('第4轮虚构修改'));
  await by('undo-record').click(); await by('choose-undo-r1').click(); await page.locator('[data-record-id="r1"]').waitFor({ state: 'hidden' });
  check('revoked card hidden', await page.locator('[data-record-id="r1"]').isHidden());
  await by('restore-record').click(); await by('choose-restore-r1').click(); await page.locator('[data-record-id="r1"]').waitFor({ state: 'visible' });
  check('restored card visible', await page.locator('[data-record-id="r1"]').isVisible());
  check('no backend storage microphone or external calls', report.effects.length===0 && report.external.length===0 && report.errors.length===0);
  report.passed=true;
} finally {
  await writeFile(resolve(out,'go-verification.json'),JSON.stringify(report,null,2));
  await browser.close(); await new Promise(r=>{server.close(r);server.closeAllConnections();});
}
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,sha256:manifest.sha256}));
