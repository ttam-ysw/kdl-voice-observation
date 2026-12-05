import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM014Server } from './m014-demo.mjs';
import { transcriptionScenarios } from '../frontend/mock-transcription-controller.js';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m014-r1'); await mkdir(resolve(out, 'screenshots'), { recursive: true });
const { server, manifest } = await createM014Server(); await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const result = { sourceFingerprint: manifest.sha256, checks: [], errors: [], externalRequests: [], screenshots: [], forbidden: [], limitations: ['Fictitious UI only; synthetic input and memory-only recovery. No microphone, media, IndexedDB, ASR, real-device or backend verification.'] };
const check = (name, pass, details) => { result.checks.push({ name, pass: !!pass, details }); if (!pass) console.error('FAIL', name, JSON.stringify(details)); };
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [];
async function pageFor(width = 390, height = 844, reduced = false) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduced ? 'reduce' : 'no-preference' }); contexts.push(ctx);
  await ctx.addInitScript(() => {
    window.__forbidden = [];
    const deny = key => function () { window.__forbidden.push(key); throw new Error('Forbidden demo effect: ' + key); };
    for (const key of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, key, { configurable: true, get: deny(key) });
    window.fetch = deny('fetch'); window.WebSocket = deny('WebSocket'); window.XMLHttpRequest = deny('XHR'); navigator.sendBeacon = deny('beacon');
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = deny('microphone'); window.HTMLMediaElement.prototype.play = deny('media');
  });
  const p = await ctx.newPage(); p.setDefaultTimeout(10000); p.on('pageerror', e => result.errors.push(e.message)); p.on('request', req => { if (!req.url().startsWith(origin + '/')) result.externalRequests.push(req.url()); });
  return p;
}
const by = (p, id) => p.getByTestId(id);
async function go(p, scenario) { if (p.url().startsWith(origin)) result.forbidden.push(...await p.evaluate(() => window.__forbidden)); await p.goto(`${origin}/?scenario=${scenario}`); await by(p, scenario === 'home' ? 'home-shell' : scenario === 'ended' ? 'export-page' : 'observation-page').waitFor(); await p.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase !== 'recovering'); await p.waitForTimeout(250); }
async function state(p, order, status) { await p.waitForFunction(([order, status]) => document.querySelector(`[data-testid="audio-capture-${order}"]`)?.dataset.transcriptionState === status, [order, status], { timeout: 10000 }); }
async function prepare(p) { await by(p, 'record-button').click(); await p.waitForFunction(() => document.querySelector('.audio-observation')?.dataset.state === 'ready'); }
async function hold(p, duration = 950) { const b = await by(p, 'record-button').boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(duration); await p.mouse.up(); }
async function panel(p, id) { await by(p, 'm014-scenes-toggle').click(); await by(p, id).click(); }
async function shot(p, name) { const path = `screenshots/${name}.png`; await p.screenshot({ path: resolve(out, path) }); result.screenshots.push(path); }
async function geometry(p) { return p.evaluate(() => { const box = n => n?.getBoundingClientRect().toJSON(); return { overflow: document.documentElement.scrollWidth > innerWidth, scrollY, button: box(document.querySelector('[data-testid="record-button"]')), list: box(document.querySelector('.obs-records')), dialog: box(document.querySelector('[data-testid="transcription-dialog"]')) }; }); }
try {
  const p = await pageFor();
  await go(p, 'home'); await p.waitForFunction(() => !document.querySelector('.home-form').inert);
  await by(p, 'observer-input').fill('虚构老师'); await by(p, 'target-input').fill('虚构蓝三'); await by(p, 'start-button').click(); await by(p, 'observation-page').waitFor(); await p.waitForTimeout(2800);
  check('home uses shared entry and locked observation context', (await by(p, 'observation-context').textContent()).includes('虚构蓝三'));
  await prepare(p); await hold(p); await state(p, 1, 'recognizing');
  check('record button available during ASR', await by(p, 'record-button').isEnabled());
  await hold(p); await state(p, 1, 'archived'); await state(p, 2, 'archived');
  check('continuous capture archives two original texts in acquisition order', await p.locator('.transcription-archived').count() === 2 && (await by(p, 'transcription-text-1').textContent()) === '黄三第一次没有接到球。' && (await by(p, 'transcription-text-2').textContent()) === '不是黄三失误，是蓝三没有接稳。');
  const play = p.locator('[data-testid^="audio-play-"]').first(); await play.click(); await p.waitForTimeout(700);
  check('original horizontal player and duration remain, without visible percentage', (await p.locator('.obs-play-track').first().getAttribute('aria-valuenow')) > 0 && /^\d\d:\d\d$/.test(await p.locator('.obs-duration').first().textContent()) && !(await p.locator('.obs-records').innerText()).includes('%'));
  await shot(p, 'normal-playing');
  await panel(p, 'm014-recover'); await p.waitForTimeout(1000);
  check('mock recovery keeps original texts/count and resets recording preparation', (await by(p, 'observation-summary').textContent()).includes('记录 2') && (await by(p, 'record-button').textContent()).includes('准备'));
  await by(p, 'end-observation').click(); await by(p, 'export-page').waitFor();
  check('all resolved records may end, export remains disabled', (await p.locator('.export-ended__summary').textContent()).includes('2 条记录') && await by(p, 'export-unavailable').isDisabled());
  await by(p, 'new-class').click(); await by(p, 'home-shell').waitFor();
  check('new classroom returns to home', await by(p, 'home-shell').isVisible());
  await go(p, 'out-of-order');
  check('later result waits with text but no formal sequence', (await by(p, 'audio-capture-2').innerText()).includes('等待前序处理') && await p.locator('.transcription-archived').count() === 0);
  await by(p, 'end-observation').focus(); await p.keyboard.press('Enter'); check('end gate explains unresolved items', (await by(p, 'capture-feedback').textContent()).includes('待处理'));
  await panel(p, 'm014-advance'); await state(p, 2, 'archived');
  check('out-of-order completion yields stable original order', (await p.locator('.obs-pending-meta').allTextContents()).every((s, i) => s.startsWith(`第 ${i + 1} 条`)));
  await go(p, 'failed'); await by(p, 'asr-retry-1').dblclick(); await state(p, 1, 'archived');
  check('double retry resolves one existing card without duplicate record', await p.locator('.audio-capture-card').count() === 1); await shot(p, 'retry-succeeded');
  await go(p, 'expired'); await by(p, 'asr-retry-1').click(); await by(p, 'transcription-dialog').waitFor(); await p.waitForTimeout(500);
  check('unknown retry requires visible possible-charge confirmation', (await by(p, 'transcription-dialog').innerText()).includes('再次计费')); await shot(p, 'unknown-confirm');
  await by(p, 'transcription-cancel').click(); await by(p, 'transcription-dialog').waitFor({ state: 'detached' });
  check('cancelling does not create a new work item', await by(p, 'audio-capture-1').getAttribute('data-transcription-state') === 'expired');
  check('dialog returns keyboard focus to its trigger', await by(p, 'asr-retry-1').evaluate(n => n === document.activeElement));
  await by(p, 'asr-retry-1').click(); await p.waitForTimeout(500); await by(p, 'transcription-confirm').click(); await state(p, 1, 'archived');
  await go(p, 'unknown'); await by(p, 'asr-query-1').click(); await state(p, 1, 'archived'); check('unknown query displays original result', (await by(p, 'transcription-text-1').textContent()).includes('黄三'));
  await go(p, 'save-text-unknown'); await by(p, 'asr-query-1').click(); await state(p, 1, 'archived'); check('unknown local commit has a distinct verification action', await p.locator('.transcription-archived').count() === 1);
  await go(p, 'missing'); check('missing audio has no fake player', await p.locator('.obs-player:visible').count() === 0);
  await by(p, 'asr-manual-1').click(); await p.waitForTimeout(500); await by(p, 'transcription-text').fill('蓝三站在边线旁。');
  check('manual without audio requires separate acknowledgement', await by(p, 'transcription-confirm').isDisabled()); await shot(p, 'missing-manual');
  await by(p, 'transcription-missing-confirm').check(); await by(p, 'transcription-confirm').click(); await state(p, 1, 'archived');
  check('manual preserves exact original and permanent missing label', (await by(p, 'transcription-text-1').textContent()) === '蓝三站在边线旁。' && (await by(p, 'audio-capture-1').innerText()).includes('手动输入 · 无原音'));
  await prepare(p); await hold(p); await state(p, 2, 'archived'); check('resolved missing-audio manual allows the next capture', await p.locator('.audio-capture-card').count() === 2);
  await go(p, 'late'); await by(p, 'asr-rerecord-1').click(); await prepare(p); await hold(p); await state(p, 1, 'archived');
  const original = await by(p, 'transcription-text-1').textContent(); await panel(p, 'm014-late');
  check('late old result does not overwrite rerecorded original', (await by(p, 'transcription-text-1').textContent()) === original && await p.locator('.capture-attempt').count() === 2);
  await go(p, 'offline'); await p.waitForTimeout(800); check('unsent offline work stays pending', await by(p, 'audio-capture-1').getAttribute('data-transcription-state') === 'offline'); await panel(p, 'm014-advance'); await state(p, 1, 'archived');
  await go(p, 'disabled'); await p.waitForTimeout(800); check('unconfigured channel does not invent text', await p.locator('.transcription-text:visible').count() === 0 && (await by(p, 'audio-capture-1').innerText()).includes('暂不可用'));
  await go(p, 'old-session'); await panel(p, 'm014-advance'); check('old session stays explicitly unauthorized', await by(p, 'audio-capture-1').getAttribute('data-transcription-state') === 'old-session');
  await go(p, 'other-page'); check('other page ownership locks recording and end', await by(p, 'record-button').isDisabled() && await by(p, 'end-observation').getAttribute('aria-disabled') === 'true');
  await panel(p, 'm014-release-owner'); await p.waitForTimeout(700); check('releasing fixture ownership permits preparation', await by(p, 'record-button').isEnabled());
  for (const [scenario] of transcriptionScenarios.filter(([name]) => !['home', 'ended'].includes(name))) {
    await go(p, scenario); const g = await geometry(p);
    check(`scene ${scenario}: shared UI remains accessible`, !g.overflow && g.scrollY === 0 && g.button.bottom <= 845 && g.list.height > 50, g);
    if (['recognizing', 'failed', 'out-of-order', 'recovery', 'many'].includes(scenario)) await shot(p, scenario);
  }
  for (const [width, font, reduced] of [[320, 100, false], [390, 100, false], [430, 100, false], [768, 100, false], [390, 200, false], [390, 100, true]]) {
    const q = await pageFor(width, 844, reduced); await go(q, 'missing');
    if (font === 200) await q.evaluate(() => document.documentElement.style.fontSize = '200%');
    await by(q, 'asr-manual-1').click(); await q.waitForTimeout(600); const g = await geometry(q);
    check(`${width}/${font}/${reduced}: dialog stays in viewport`, !g.overflow && g.dialog.x >= 11 && g.dialog.right <= width - 11 && g.dialog.y >= 11 && g.dialog.bottom <= 833, g);
    await shot(q, `manual-${width}-${font}-${reduced}`);
    await by(q, 'transcription-text').fill('未提交的文字'); await by(q, 'transcription-cancel').click(); await by(q, 'transcription-dialog').waitFor({ state: 'detached' });
    await by(q, 'asr-manual-1').click(); await q.waitForTimeout(500); check(`${width}/${font}: close discards only unsaved input`, await by(q, 'transcription-text').inputValue() === '');
    await by(q, 'transcription-cancel').click(); await by(q, 'transcription-dialog').waitFor({ state: 'detached' });
    await go(q, 'normal'); await prepare(q); await by(q, 'record-button').focus(); await q.keyboard.down(' '); await q.waitForTimeout(900); await q.keyboard.up(' '); await state(q, 1, 'archived');
    check(`${width}/${font}/${reduced}: keyboard hold/release reaches archive`, await q.locator('.transcription-archived').count() === 1);
  }
  const headers = await fetch(origin).then(r => Object.fromEntries(r.headers));
  check('runtime sends no-connect/no-microphone policies and build identity', headers['content-security-policy'].includes("connect-src 'none'") && headers['permissions-policy'].includes('microphone=()') && headers['x-kdl-source-sha256'] === manifest.sha256);
  for (const path of ['/api/v1/asr/jobs', '/backend/asr-server.mjs', '/.env', '/build-manifest.json']) check(`private route ${path} excluded`, (await fetch(origin + path)).status === 404);
  check('submission rejected by static server', (await fetch(origin, { method: 'POST', body: 'test' })).status === 405);
} catch (error) { result.errors.push(error.stack); check('suite completed', false, error.message); for (const ctx of contexts) for (const p of ctx.pages()) await p.screenshot({path: resolve(out, 'screenshots/failure.png')}).catch(() => {}); }
finally {
  for (const ctx of contexts) { for (const p of ctx.pages()) result.forbidden.push(...await p.evaluate(() => window.__forbidden).catch(() => [])); await ctx.close(); }
  await browser.close(); await new Promise(r => server.close(r));
  check('no forbidden effects or external requests', !result.forbidden.length && !result.externalRequests.length && !result.errors.length, { forbidden: result.forbidden, externalRequests: result.externalRequests, errors: result.errors });
  result.passed = result.checks.every(c => c.pass); await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(c => !c.pass), errors: result.errors })); if (!result.passed) process.exitCode = 1;
}
