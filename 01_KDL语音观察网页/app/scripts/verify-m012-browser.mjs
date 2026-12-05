import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
import { captureScenarios } from '../frontend/mock-capture-adapter.js';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, process.env.M012_EVIDENCE_DIR || 'evidence/m012-r1'); await mkdir(resolve(output, 'screenshots'), { recursive: true });
const source = await sourceFingerprint();
const result = { sourceFingerprint: source.sha256, checks: [], errors: [], requests: [], screenshots: [], limitations: ['Desktop Chrome with synthetic interactions and fictitious in-memory metadata only.', 'No microphone, audio bytes, real playback, persistence, ASR, device or backend evidence.'] };
const check = (name, pass, details) => { result.checks.push({ name, pass: !!pass, details }); if (!pass) console.error('FAIL', name, JSON.stringify(details)); };
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [];
const by = (p, id) => p.getByTestId(id);
async function make(width = 390, height = 844, extra = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...extra }); contexts.push(context);
  await context.addInitScript(() => {
    window.__forbidden = [];
    const deny = name => function () { window.__forbidden.push(name); throw new Error('Forbidden in mock: ' + name); };
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = deny('microphone');
    window.fetch = deny('fetch'); window.WebSocket = deny('WebSocket'); window.XMLHttpRequest = deny('XHR');
    for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { configurable: true, get: deny(name) });
    window.HTMLMediaElement.prototype.play = deny('real media');
  });
  const page = await context.newPage();
  page.on('pageerror', e => result.errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith(origin + '/')) result.requests.push(r.url()); });
  return page;
}
async function go(p, scenario) { await p.goto(`${origin}/m012.html?scenario=${scenario}`); await by(p, scenario === 'home' ? 'home-shell' : scenario === 'ended' ? 'export-page' : 'observation-page').waitFor(); await p.waitForTimeout(250); }
async function shot(p, name) { const path = `screenshots/${name}.png`; await p.screenshot({ path: resolve(output, path) }); result.screenshots.push(path); }
async function prepare(p) { await by(p, 'record-button').click(); await p.waitForFunction(() => document.querySelector('.audio-observation')?.dataset.state === 'ready'); }
async function hold(p, duration = 1100) { const box = await by(p, 'record-button').boundingBox(); await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down(); await p.waitForTimeout(duration); await p.mouse.up(); }
async function settled(p, status = 'pending') { await p.waitForFunction(status => [...document.querySelectorAll('.audio-capture-card')].at(-1)?.dataset.captureStatus === status, status); }
async function geometry(p) { return p.evaluate(() => { const box = n => n?.getBoundingClientRect().toJSON(); const page = document.querySelector('.observation-shell'), records = document.querySelector('.obs-records'), recorder = document.querySelector('.obs-recorder'); return { page: box(page), records: box(records), recorder: box(recorder), button: box(document.querySelector('[data-testid="record-button"]')), last: box(records.lastElementChild), pageY: scrollY, overflow: document.documentElement.scrollWidth > innerWidth, font: getComputedStyle(document.documentElement).fontSize }; }); }
try {
  const p = await make(); await go(p, 'prepare');
  check('boundary notice remains visible', await p.getByText('虚构交互演示，不录音、不保存', { exact: true }).isVisible());
  await prepare(p); check('preparation alone creates no card', await p.locator('.audio-capture-card').count() === 0);
  await hold(p); await settled(p);
  check('one hold produces one pending audio card, without records or generated text', await p.locator('.audio-capture-card').count() === 1 && await p.locator('[data-record-id]').count() === 0 && await by(p, 'observation-summary').textContent() === '记录 0 · 待处理音频 1');
  await by(p, 'end-observation').click({ force: true });
  check('pending audio blocks empty-class ending', (await by(p, 'capture-feedback').textContent()).includes('待转写') && await by(p, 'observation-page').isVisible());
  const first = await p.locator('.audio-capture-card').first().getAttribute('data-capture-id');
  await p.locator('.audio-capture-card .obs-play-button').first().click();
  await p.waitForFunction(() => Number(document.querySelector('.audio-capture-card .obs-play-track')?.getAttribute('aria-valuenow')) > 0);
  const progressBefore = Number(await p.locator('.audio-capture-card .obs-play-track').first().getAttribute('aria-valuenow'));
  await p.waitForTimeout(160);
  check('restored shared playback bar advances without visible percentage', Number(await p.locator('.audio-capture-card .obs-play-track').first().getAttribute('aria-valuenow')) > progressBefore && !(await p.locator('.audio-capture-card').first().innerText()).includes('%') && await p.locator('.audio-capture-card .obs-duration').first().isVisible());
  await shot(p, 'playing');
  await hold(p); await settled(p);
  check('next capture stops mock playback and keeps prior card/order', await p.locator('.audio-capture-card').count() === 2 && await p.locator('.audio-capture-card').first().getAttribute('data-capture-id') === first && await p.locator('.obs-play-button[data-playing="true"]').count() === 0);
  await by(p, 'record-button').focus(); await p.keyboard.down(' '); await p.waitForTimeout(1000); await p.keyboard.up(' '); await settled(p);
  check('keyboard hold and release works without scrolling the page', await p.locator('.audio-capture-card').count() === 3 && await p.evaluate(() => scrollY) === 0);
  await by(p, 'm012-scenes-toggle').click(); await by(p, 'm012-recover').click();
  await p.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent === '准备录音');
  check('simulated reopen retains cards, resets readiness, and preserves first association', await p.locator('.audio-capture-card').count() === 3 && await p.locator('.audio-capture-card').first().getAttribute('data-capture-id') === first);
  await p.reload(); await by(p, 'capture-empty').waitFor(); check('actual reload resets memory instead of claiming persistence', await p.locator('.audio-capture-card').count() === 0);
  for (const [scenario] of captureScenarios.filter(([s]) => !['home', 'prepare'].includes(s))) {
    await go(p, scenario); await p.waitForTimeout(scenario === 'permission-wait' ? 50 : 850);
    check(`${scenario}: scenario loads`, await by(p, scenario === 'ended' ? 'export-page' : 'observation-page').isVisible());
    if (['denied', 'no-device', 'unsupported'].includes(scenario)) { check(`${scenario}: unavailable feedback is shown`, await by(p, 'record-button').textContent() === '重新准备'); await prepare(p); check(`${scenario}: explicit retry can prepare`, await by(p, 'record-button').isEnabled()); }
    if (['save-error', 'unconfirmed'].includes(scenario)) { await p.locator('.audio-capture-card button').filter({ hasText: scenario === 'save-error' ? '重试保存' : '重新核对' }).click(); await settled(p); check(`${scenario}: retry keeps one card and attempt`, await p.locator('.audio-capture-card').count() === 1 && await p.locator('.capture-attempt').count() === 1); }
    if (['other-page', 'unknown-owner', 'storage-fault'].includes(scenario)) check(`${scenario}: recorder is blocked`, await by(p, 'record-button').isDisabled());
    if (scenario === 'unavailable') check('no audio does not render a usable play button', await p.locator('.obs-play-button:visible').count() === 0);
    if (scenario === 'short') { await prepare(p); await p.getByRole('button', { name: '重新录音', exact: true }).click(); await hold(p); await settled(p); await p.getByText('查看录音尝试', { exact: true }).click(); check('rerecord preserves old attempt and same fragment', await p.locator('.audio-capture-card').count() === 1 && await p.locator('.capture-attempt').count() === 2); await shot(p, 'rerecord-history'); }
    if (scenario === 'play-error') { await p.locator('.obs-play-button').first().click(); await p.waitForTimeout(500); check('play failure is visible instead of fake success', (await p.locator('.capture-playback-state').first().textContent()).includes('失败')); }
    check(`${scenario}: no forbidden API attempted`, await p.evaluate(() => window.__forbidden.length === 0));
  }
  await go(p, 'permission-wait'); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(3800);
  check('late permission result cannot create capture after hidden-page cancellation', await p.locator('.audio-capture-card').count() === 0 && await by(p, 'record-button').textContent() === '准备录音');
  for (const [width, height, font, reduced] of [[320, 700, 100, false], [390, 844, 100, false], [430, 932, 100, false], [768, 900, 100, false], [320, 700, 200, false], [390, 844, 100, true]]) {
    const q = await make(width, height, { reducedMotion: reduced ? 'reduce' : 'no-preference' }); await go(q, 'many');
    if (font !== 100) { await q.evaluate(font => document.documentElement.style.fontSize = `${font}%`, font); await q.waitForTimeout(250); }
    await prepare(q); await by(q, 'observation-records').evaluate(n => n.scrollTop = 0); await hold(q); await settled(q); await q.waitForTimeout(700);
    const g = await geometry(q); check(`${width}/${font}/${reduced}: controls visible and no page overflow`, !g.overflow && g.pageY === 0 && g.button.x >= 0 && g.button.y >= 0 && g.button.bottom <= height + 1 && g.records.height > 70, g);
    check(`${width}/${font}/${reduced}: latest card wholly reachable inside list`, g.last.top >= g.records.top - 1 && g.last.bottom <= g.records.bottom + 1, g);
    await shot(q, `saved-${width}-${font}-${reduced}`);
    await by(q, 'record-button').focus(); await q.keyboard.down(' '); await q.waitForTimeout(200); await shot(q, `recording-${width}-${font}-${reduced}`); await q.keyboard.up(' '); await settled(q, 'short');
    check(`${width}/${font}/${reduced}: quick release is abnormal`, await q.locator('.audio-capture-card').last().getAttribute('data-capture-status') === 'short');
  }
  await go(p, 'prepare'); await by(p, 'end-observation').click(); await by(p, 'export-page').waitFor();
  check('empty class ends with explicitly memory-only notice', (await p.locator('.export-ended__status').textContent()).includes('刷新会重置'));
  await by(p, 'new-class').click(); await by(p, 'home-shell').waitFor();
  check('new class returns to clean shared home', await p.locator('.audio-capture-card').count() === 0);
  check('no browser exceptions or external requests', !result.errors.length && !result.requests.length, { errors: result.errors, requests: result.requests });
} catch (error) { result.errors.push(error.stack); check('browser suite completed', false, error.message); }
finally {
  for (const context of contexts) await context.close(); await browser.close(); await new Promise(done => server.close(done));
  check('source unchanged while verified', (await sourceFingerprint()).sha256 === source.sha256);
  result.passed = result.checks.every(c => c.pass) && !result.errors.length;
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(c => !c.pass), errors: result.errors }));
  if (!result.passed) process.exitCode = 1;
}
