import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM020Server } from './m020-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const out = resolve(appRoot, 'evidence/m020-observation-demo'); await mkdir(resolve(out, 'screenshots'), { recursive: true });
const { server, manifest } = await createM020Server(); await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const origin = `http://127.0.0.1:${server.address().port}`;
const result = { sourceFingerprint: manifest.sha256, checks: [], errors: [], forbidden: [], externalRequests: [], screenshots: [], limitations: ['Fictitious memory-only UI Demo. No microphone, media, IndexedDB, backend, ASR, real-device, export or deployment verification.'] };
const check = (name, pass, details) => { result.checks.push({ name, pass: Boolean(pass), details }); if (!pass) console.error('FAIL', name, JSON.stringify(details)); };
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [];
async function pageFor(width = 390, height = 844, reducedMotion = false) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: reducedMotion ? 'reduce' : 'no-preference' }); contexts.push(context);
  await context.addInitScript(() => {
    window.__forbidden = [];
    const deny = name => function () { window.__forbidden.push(name); throw new Error(`Forbidden demo effect: ${name}`); };
    for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { configurable: true, get: deny(name) });
    window.fetch = deny('fetch'); window.WebSocket = deny('WebSocket'); window.XMLHttpRequest = deny('XHR'); navigator.sendBeacon = deny('beacon');
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = deny('microphone'); window.HTMLMediaElement.prototype.play = deny('media');
  });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('request', request => { if (!request.url().startsWith(origin + '/')) result.externalRequests.push(request.url()); });
  return page;
}
const by = (page, id) => page.getByTestId(id);
async function go(page, scenario) { if (page.url().startsWith(origin)) result.forbidden.push(...await page.evaluate(() => window.__forbidden)); await page.goto(`${origin}/?scenario=${scenario}`); await by(page, 'observation-page').waitFor(); await page.waitForTimeout(250); }
async function screenshot(page, name) { const path = `screenshots/${name}.png`; await page.screenshot({ path: resolve(out, path) }); result.screenshots.push(path); }
async function geometry(page) { return page.evaluate(() => { const rect = node => node?.getBoundingClientRect().toJSON(); return { overflow: document.documentElement.scrollWidth > innerWidth, scrollY, viewport: rect(document.querySelector('[data-testid="page-viewport"]')), list: rect(document.querySelector('.obs-records')), dialog: rect(document.querySelector('[data-testid="observation-dialog"]')) }; }); }

try {
  const page = await pageFor();
  await go(page, 'm015-edited');
  const firstRaw = await by(page, 'details-1').click().then(() => page.locator('.obs-original-text').textContent());
  await page.keyboard.press('Escape');
  await by(page, 'edit-1').click();
  check('edit shows immutable first text and current editor together', await page.locator('.obs-original-text').textContent() === firstRaw && await by(page, 'observation-text-editor').isVisible());
  await by(page, 'observation-text-editor').fill('虚构蓝3接球后主动传向左侧。'); await by(page, 'save-record-text').click();
  check('edit updates current text and leaves first-text marker', (await by(page, 'record-1').innerText()).includes('虚构蓝3接球后主动传向左侧。') && (await by(page, 'record-1').innerText()).includes('首次原文完整保留'));
  await by(page, 'details-1').click();
  check('history presents first text, current text and edit event', (await by(page, 'observation-dialog').innerText()).includes('首次原始转写') && (await by(page, 'observation-dialog').innerText()).includes('当前有效文字') && (await by(page, 'observation-dialog').innerText()).includes('修改文字'));
  await page.waitForTimeout(550); await screenshot(page, 'edited-history'); await page.keyboard.press('Escape');

  await go(page, 'm015-revoked');
  check('revoked record remains at original position with explicit status and audio', await by(page, 'record-2').isVisible() && (await by(page, 'record-2').innerText()).includes('已撤销 · 原文和原音仍保留') && await by(page, 'record-2').locator('.obs-player').isVisible());
  check('revoked record cannot edit before restore', await by(page, 'edit-2').count() === 0 && await by(page, 'restore-card-2').isVisible());
  await by(page, 'restore-card-2').click();
  check('restore asks for explicit confirmation', (await by(page, 'observation-dialog').innerText()).includes('恢复后记录重新计入有效记录'));
  await by(page, 'submit-restore-2').click();
  check('restore returns the same card to active state', await by(page, 'record-2').getAttribute('data-revoked') === 'false' && await by(page, 'edit-2').isVisible());

  await go(page, 'm015-history'); await by(page, 'undo-record').click(); await by(page, 'confirm-undo-3').click();
  check('revoke selection does not mutate before confirmation', await by(page, 'record-3').getAttribute('data-revoked') === 'false' && await by(page, 'submit-revoke-3').isVisible());
  await by(page, 'cancel-revoke-3').click();
  check('cancelled revoke writes no state', await by(page, 'record-3').getAttribute('data-revoked') === 'false');
  await by(page, 'undo-record').click(); await by(page, 'confirm-undo-3').click(); await by(page, 'submit-revoke-3').click();
  check('confirmed revoke keeps all three cards and stable numbering', await page.locator('.obs-record-card').count() === 3 && await by(page, 'record-3').getAttribute('data-revoked') === 'true');
  await screenshot(page, 'revoked-retained');

  await go(page, 'm015-conflict-edit'); await by(page, 'edit-1').click(); await by(page, 'observation-text-editor').fill('本页尚未保存的虚构文字'); await by(page, 'save-record-text').click();
  check('stale edit stays visible and is not silently saved', (await by(page, 'm015-write-issue').innerText()).includes('本次操作未保存') && (await by(page, 'm015-write-issue').innerText()).includes('本页尚未保存的虚构文字'));
  await page.waitForTimeout(550); await screenshot(page, 'edit-conflict'); await by(page, 'load-latest-record').click();
  check('load-latest explicitly shows the other page version', (await by(page, 'record-1').innerText()).includes('另一页面已更新'));

  await go(page, 'm015-result-unknown'); await by(page, 'edit-1').click(); await by(page, 'observation-text-editor').fill('虚构待确认修订'); await by(page, 'save-record-text').click();
  check('unknown result requires querying original operation', (await by(page, 'm015-write-issue').innerText()).includes('可能已经提交') && await by(page, 'query-original-operation').isVisible());
  await by(page, 'query-original-operation').click(); await by(page, 'details-1').click();
  check('original-operation query creates exactly one edit history', await page.locator('.obs-history-entry').filter({ hasText: '修改文字' }).count() === 1); await page.keyboard.press('Escape');

  await go(page, 'm015-ended');
  check('ended classroom is read-only', await by(page, 'edit-1').count() === 0 && await by(page, 'undo-record').isDisabled() && await by(page, 'restore-record').isDisabled());

  await go(page, 'm015-many-records');
  check('many records remain in one independently scrolling list', await page.locator('.obs-record-card').count() === 24 && (await by(page, 'observation-summary').innerText()).includes('已撤销 6 条'));
  await screenshot(page, 'many-records');

  for (const [width, font, reduced] of [[320, 100, false], [390, 100, false], [430, 100, false], [768, 100, false], [390, 200, false], [390, 100, true]]) {
    const responsive = await pageFor(width, 844, reduced); await go(responsive, 'm015-edited');
    if (font === 200) await responsive.evaluate(() => document.documentElement.style.fontSize = '200%');
    await by(responsive, 'edit-1').click(); await responsive.waitForTimeout(550); const box = await geometry(responsive);
    check(`${width}/${font}/${reduced}: edit dialog stays inside viewport`, !box.overflow && box.scrollY === 0 && box.dialog.x >= 11 && box.dialog.right <= width - 11 && box.dialog.y >= 11 && box.dialog.bottom <= 833, box);
    await screenshot(responsive, `edit-${width}-${font}-${reduced}`);
  }

  await go(page, 'pending');
  check('M014 pending-record representative state still works', await by(page, 'pending-capture').isVisible() && (await by(page, 'pending-capture').innerText()).includes('文字待识别'));
  await go(page, 'error');
  check('M014 failure representative state still works', await by(page, 'retry-capture').isVisible());

  const headers = await fetch(origin).then(response => Object.fromEntries(response.headers));
  check('runtime blocks network and microphone and identifies the build', headers['content-security-policy'].includes("connect-src 'none'") && headers['permissions-policy'].includes('microphone=()') && headers['x-kdl-source-sha256'] === manifest.sha256);
  for (const path of ['/api/v1/asr/jobs', '/backend/local-server.mjs', '/.env', '/build-manifest.json']) check(`private route ${path} excluded`, (await fetch(origin + path)).status === 404);
  check('static server rejects submission', (await fetch(origin, { method: 'POST', body: 'test' })).status === 405);
} catch (error) {
  result.errors.push(error.stack); check('suite completed', false, error.message);
  for (const context of contexts) for (const page of context.pages()) await page.screenshot({ path: resolve(out, 'screenshots/failure.png') }).catch(() => {});
} finally {
  for (const context of contexts) { for (const page of context.pages()) result.forbidden.push(...await page.evaluate(() => window.__forbidden).catch(() => [])); await context.close(); }
  await browser.close(); await new Promise(resolveClose => server.close(resolveClose));
  check('no forbidden effects or external requests', !result.forbidden.length && !result.externalRequests.length && !result.errors.length, { forbidden: result.forbidden, externalRequests: result.externalRequests, errors: result.errors });
  result.passed = result.checks.every(item => item.pass); await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(item => !item.pass), errors: result.errors })); if (!result.passed) process.exitCode = 1;
}
