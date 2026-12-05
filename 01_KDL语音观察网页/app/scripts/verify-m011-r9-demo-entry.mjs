import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, sourceFingerprint } from './files.mjs';
import { buildLocal } from './build-m011-local.mjs';
import { createLocalServer } from './serve-m011-local.mjs';

const { chromium } = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
const output = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r9');
await mkdir(output, { recursive: true });
const fingerprint = await sourceFingerprint(), manifest = await buildLocal();
const report = { checkedAt: new Date().toISOString(), sourceFingerprint: fingerprint.sha256, buildSha256: manifest.sha256,
  checks: [], errors: [], external: [], capabilities: [], screenshots: [],
  limitations: ['Fictitious memory-only recording and records; no audio or persistence.', 'Desktop Chrome mouse, keyboard and CDP touch tests, not physical Android or iPhone.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass: Boolean(pass), details }); if (!pass) throw new Error(name); };
const server = await createLocalServer({ demoOnly: true }); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block' });
await context.route('**/*', route => {
  if (new URL(route.request().url()).origin === origin && route.request().method() === 'GET') return route.continue();
  report.external.push(route.request().url()); return route.abort();
});
await context.addInitScript(() => {
  window.__r9Forbidden = [];
  const forbidden = name => () => { window.__r9Forbidden.push(name); throw new Error('Forbidden Demo capability: ' + name); };
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder', 'Audio', 'AudioContext']) Object.defineProperty(window, name, { configurable: true, value: forbidden(name) });
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = forbidden('microphone');
  if (window.IDBFactory) IDBFactory.prototype.open = forbidden('database');
  for (const name of ['getItem', 'setItem', 'removeItem', 'clear']) Storage.prototype[name] = forbidden('storage.' + name);
  HTMLMediaElement.prototype.play = forbidden('media.play');
});
const page = await context.newPage(); page.setDefaultTimeout(8000);
page.on('pageerror', error => report.errors.push(error.message));
const by = id => page.getByTestId(id);
const phase = name => page.waitForFunction(name => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === name, name);
const visit = async scenario => {
  report.capabilities.push(...await page.evaluate(() => window.__r9Forbidden || []));
  await page.goto(`${origin}/?scenario=${scenario}`);
};
const screenshot = async name => { await page.screenshot({ path: resolve(output, name) }); report.screenshots.push(name); };
const openEditor = async () => { await by('edit-1').click(); await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open'); };
try {
  await visit('empty'); await phase('empty');
  await by('observer-input').fill('虚构测试观察者'); await by('target-input').fill('虚构黄7');
  await by('start-button').click(); await phase('observing');
  check('Go keeps the session empty until the user holds record', /0 条记录 · 0 条待处理/.test(await by('observation-summary').innerText()) && await page.locator('.obs-record-card').count() === 0);
  check('Go exposes a working hold-to-talk button without the unavailable text', await by('record-button').isEnabled() && (await by('record-button').innerText()) === '按住说话' && !(await by('observation-page').innerText()).includes('录音暂未开放'));
  const identity = await by('observation-page').getAttribute('data-session-id');
  await by('m011-recover').evaluate(node => node.click()); await phase('observing');
  check('mock session recovery still works before recording starts', await by('observation-page').getAttribute('data-session-id') === identity && await by('record-button').isEnabled());
  await screenshot('demo-ready-390.png');
  const button = await by('record-button').boundingBox();
  await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2); await page.mouse.down();
  await phase('recording-demo');
  check('first pointer down starts recording without replacing the button', await page.locator('.obs-recorder').getAttribute('data-recording') === 'true' && await by('record-button').getAttribute('aria-pressed') === 'true');
  check('recording disconnects the mock session controller and its recovery control', await by('m011-recover').isDisabled() && await by('observation-page').getAttribute('data-session-id') === null);
  await page.waitForTimeout(900); await screenshot('demo-recording-390.png'); await page.mouse.up();
  await by('record-1').waitFor();
  check('release completes a fixture card using the entered context', (await by('record-1').innerText()).includes('虚构黄7') && await by('record-button').isEnabled());
  const original = await by('record-1').locator('.obs-record-text-content').innerText();
  await openEditor(); await by('observation-text-editor').fill('虚构取消稿'); await page.keyboard.press('Escape');
  check('cancel does not save a card generated through the Go flow', await by('record-1').locator('.obs-record-text-content').innerText() === original);
  await openEditor(); await by('observation-text-editor').fill('虚构黄7的已确认修改'); await by('save-record-text').click();
  check('checkmark saves the generated card', await by('record-1').locator('.obs-record-text-content').innerText() === '虚构黄7的已确认修改');
  await screenshot('demo-edited-390.png');
  await by('end-observation').click(); await phase('ended');
  check('fixture end reaches export preview rather than real session end', await by('new-class').count() === 1 && await by('page-viewport').getAttribute('data-page') === 'export');
  await page.keyboard.press('Escape');
  await by('new-class').click(); await phase('empty');
  check('new class returns to a fresh mock home', await by('observer-input').inputValue() === '' && await page.locator('.obs-record-card').count() === 0);

  await visit('observing'); await phase('observing');
  await by('record-button').focus(); await page.keyboard.down(' '); await page.waitForTimeout(110); await page.keyboard.up(' ');
  await by('manual-capture').waitFor(); await by('manual-capture').click();
  await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open');
  await by('observation-text-editor').fill('虚构手动输入测试');
  if (await by('missing-audio-confirm').count()) await by('missing-audio-confirm').check();
  await by('save-record-text').click();
  await by('record-1').waitFor();
  check('keyboard short press exposes manual input and checkmark save', /手动输入/.test(await by('record-1').innerText()) && /虚构手动输入测试/.test(await by('record-1').innerText()));

  await visit('observing'); await phase('observing');
  const cdp = await context.newCDPSession(page), touchBox = await by('record-button').boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchBox.x + touchBox.width / 2, y: touchBox.y + touchBox.height / 2 }] });
  await page.waitForTimeout(950);
  check('first native touch hold starts simulated recording', await page.locator('.obs-recorder').getAttribute('data-recording') === 'true');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await by('record-1').waitFor();
  check('native touch release creates one card without a second press', await page.locator('.obs-record-card').count() === 1);
  await page.reload(); await phase('observing');
  check('actual reload still resets only the fictitious demo', await page.locator('.obs-record-card').count() === 0 && await by('record-button').isEnabled());

  for (const scenario of ['records', 'pending', 'issues']) {
    await visit(scenario); await phase('observing');
    check(`${scenario} keeps protection and does not hide existing counts`, await by('record-button').isDisabled() && await by('end-observation').isDisabled() && await page.locator('.obs-record-card').count() === 0);
    check(`${scenario} no longer says recording is unopened in the Demo`, !(await by('record-button').innerText()).includes('录音暂未开放'));
  }
  for (const width of [320, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 }); await visit('observing'); await phase('observing');
    const box = await by('record-button').boundingBox();
    check(`${width}px usable recording button stays in bounds`, box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 844 && await by('record-button').isEnabled());
    await screenshot(`demo-ready-${width}.png`);
  }
  report.capabilities.push(...await page.evaluate(() => window.__r9Forbidden || []));
  check('no microphone, persistence, audio or network capability is called', report.capabilities.length === 0 && report.external.length === 0);
} catch (error) { report.errors.push(error.stack); }
finally {
  await browser.close(); await new Promise(done => server.close(done));
  check('verified source fingerprint remains current', (await sourceFingerprint()).sha256 === fingerprint.sha256);
  report.passed = report.errors.length === 0 && report.checks.every(item => item.pass);
  await writeFile(resolve(output, 'demo-entry-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, errors: report.errors, sourceFingerprint: report.sourceFingerprint, buildSha256: report.buildSha256 }));
  if (!report.passed) process.exitCode = 1;
}
