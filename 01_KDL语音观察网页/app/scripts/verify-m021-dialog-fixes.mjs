import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const bundled = await m021LocalAssets();
const runtime = createM014Server({ port: 0, ...bundled });
await new Promise(r => runtime.server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
const checks = [], errors = [];
const check = (name, pass) => { checks.push({ name, pass: !!pass }); if (!pass) throw Error(name); };
page.on('pageerror', e => errors.push(e.message));
try {
  const html = (await readFile(resolve(appRoot, 'dist-m021-local/index.html'), 'utf8')).replace(/<script[^>]*>.*?<\/script>/g, '');
  await page.route(origin + '/', r => r.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(origin);
  await page.evaluate(async () => {
    const { createM021Dialog } = await import('/m021-dialog.js');
    const { installFixedLayout } = await import('/fixed-layout.js');
    document.body.innerHTML = '<main class="m021-workspace" style="height:var(--visible-height)"><button class="obs-button" id="trigger" style="position:absolute;top:260px">编辑</button></main>';
    const shell = document.querySelector('main'), trigger = document.querySelector('button');
    const viewport = new EventTarget(); Object.assign(viewport, { height: 844, width: 390, offsetTop: 0, offsetLeft: 0 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport }); window.fixtureViewport = viewport;
    installFixedLayout(shell);
    window.openFixture = (keyboard = true) => {
      window.dialog = createM021Dialog({ shell, trigger, title: '测试编辑', variant: keyboard ? 'edit' : 'standard', build: ({ body }) => {
        if (!keyboard) return;
        const input = document.createElement('textarea'); input.className = 'obs-text-editor'; body.append(input); return input;
      } });
    };
    trigger.onclick = () => window.openFixture();
  });
  await page.waitForTimeout(60);
  const backgroundHeight = await page.locator('main').evaluate(e => e.getBoundingClientRect().height);
  await page.click('#trigger');
  for (const height of [760, 640, 540, 440]) {
    await page.evaluate(height => { fixtureViewport.height = height; fixtureViewport.dispatchEvent(new Event('resize')); }, height);
    await page.waitForTimeout(45);
  }
  await page.waitForTimeout(800);
  check('background stays fixed while keyboard resizes', await page.locator('main').evaluate(e => e.getBoundingClientRect().height) === backgroundHeight);
  check('editor fits above simulated keyboard', await page.locator('dialog').evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 11 && r.bottom <= 429; }));
  await page.evaluate(() => dialog.close());
  for (const height of [540, 640, 760, 844]) { await page.evaluate(height => { fixtureViewport.height = height; fixtureViewport.dispatchEvent(new Event('resize')); }, height); await page.waitForTimeout(45); }
  await page.waitForTimeout(1000);
  check('keyboard close releases layout lock and removes dialog', await page.evaluate(() => !document.querySelector('dialog') && !document.documentElement.hasAttribute('data-m021-keyboard-modal')));
  check('touch restoration has no persistent focus outline', await page.locator('#trigger').evaluate(e => getComputedStyle(e).outlineStyle === 'none'));
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
  check('keyboard focus remains visible', await page.locator('#trigger').evaluate(e => e === document.activeElement && getComputedStyle(e).outlineStyle !== 'none'));
  await page.evaluate(() => openFixture(false)); await page.waitForTimeout(800);
  check('history backdrop transparent and heading has no outline', await page.locator('dialog').evaluate(e => getComputedStyle(e, '::backdrop').backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(e.querySelector('h2')).outlineStyle === 'none'));
  await page.evaluate(() => dialog.close(true));
  await page.click('#trigger'); await page.waitForTimeout(50); await page.evaluate(() => dialog.close()); await page.waitForTimeout(800);
  check('rapid reversal leaves no dialog or layout lock', await page.evaluate(() => !document.querySelector('dialog') && !document.documentElement.hasAttribute('data-m021-keyboard-modal')));
  check('no browser errors', errors.length === 0);
} finally {
  await writeFile(resolve(appRoot, 'evidence/m021-real/dialog-fixes.json'), JSON.stringify({ sha256: bundled.manifest.sha256, checks, errors, simulatedKeyboard: true }, null, 2));
  await browser.close(); await new Promise(r => { runtime.server.close(r); runtime.server.closeAllConnections(); });
}
console.log(JSON.stringify({ passed: true, checks: checks.length, simulatedKeyboard: true }));
