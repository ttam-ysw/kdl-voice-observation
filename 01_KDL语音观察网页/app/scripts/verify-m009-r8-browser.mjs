import { createRequire } from 'node:module';
import { mkdir, writeFile, copyFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, sourceFingerprint } from './files.mjs';
import { createFrontendServer } from './serve.mjs';

const require = createRequire(import.meta.url);
const modules = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = require(resolve(modules, 'playwright'));
const testServer = await createFrontendServer();
await new Promise(resolve => testServer.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${testServer.address().port}`;
const output = resolve(appRoot, 'evidence/m009-r8');
await mkdir(resolve(output, 'screenshots'), { recursive: true });
await mkdir(resolve(output, 'recordings'), { recursive: true });
const before = await sourceFingerprint();
const results = {
  kind: 'desktop-browser-emulation-only', startedAt: new Date().toISOString(), origin,
  sourceFingerprint: before.sha256, sourceFiles: before.files, checks: [], screenshots: [], videos: [],
  network: [], capabilityCalls: [], consoleErrors: [], downloads: 0,
  limitations: ['Chrome desktop browser, not an Android or iPhone device.', 'All observation, playback, storage and export states are fictional in-memory demonstrations.', 'No microphone, ASR, backend, persistence, generated ZIP or real file deletion is implemented.'],
};
const check = (name, pass, details) => results.checks.push({ name, pass: Boolean(pass), ...(details === undefined ? {} : { details }) });
const browser = await chromium.launch({ headless: true, executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
results.browser = await browser.version();
const allowedPaths = new Set(['/', '/favicon.ico', ...Object.keys(before.files).map(name => `/${name}`)]);
const contexts = [];
async function context(options = {}) {
  const instance = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block', ...options });
  contexts.push(instance);
  await instance.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    const allowed = url.origin === origin && allowedPaths.has(url.pathname) && request.method() === 'GET';
    results.network.push({ path: url.pathname, sameOrigin: url.origin === origin, method: request.method(), allowed });
    return allowed ? route.continue() : route.abort('blockedbyclient');
  });
  await instance.addInitScript(() => {
    window.__m009Audit = [];
    const blocked = name => function () { window.__m009Audit.push(name); throw new Error(`Forbidden preview capability: ${name}`); };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder', 'Audio', 'AudioContext', 'webkitAudioContext']) Object.defineProperty(window, name, { configurable: true, value: blocked(name) });
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: blocked('getUserMedia') });
    for (const name of ['share', 'sendBeacon']) Object.defineProperty(navigator, name, { configurable: true, value: blocked(name) });
    if (window.IDBFactory) IDBFactory.prototype.open = blocked('indexedDB.open');
    for (const name of ['getItem', 'setItem', 'removeItem', 'clear']) Storage.prototype[name] = blocked(`storage.${name}`);
    if (window.HTMLMediaElement) HTMLMediaElement.prototype.play = blocked('media.play');
    if (window.URL) URL.createObjectURL = blocked('URL.createObjectURL');
    Object.defineProperty(document, 'cookie', { configurable: true, get() { window.__m009Audit.push('cookie.read'); return ''; }, set() { window.__m009Audit.push('cookie.write'); } });
  });
  return instance;
}
async function makePage(instance) {
  const page = await instance.newPage();
  page.setDefaultTimeout(8000);
  page.on('download', () => results.downloads++);
  page.on('pageerror', error => results.consoleErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') results.consoleErrors.push(message.text()); });
  return page;
}
const by = (page, id) => page.getByTestId(id);
async function navigate(page, name) {
  await by(page, `demo-page-${name}`).evaluate(node => node.click());
  await by(page, name === 'home' ? 'home-shell' : `${name}-page`).waitFor();
  if (name === 'home') await by(page, 'demo-scenario-empty').evaluate(node => node.click());
  await page.waitForTimeout(30);
}
async function scenario(page, name) {
  await by(page, `demo-scenario-${name}`).evaluate(node => node.click());
  await page.waitForTimeout(30);
}
async function screenshot(page, name) {
  const path = `screenshots/${name}.png`;
  await by(page, 'page-viewport').screenshot({ path: resolve(output, path), animations: 'disabled' });
  results.screenshots.push(path);
}
async function collectAudit(page) {
  if (!page.isClosed()) results.capabilityCalls.push(...await page.evaluate(() => window.__m009Audit || []));
}
async function hold(page, milliseconds = 1050, key = null) {
  const target = by(page, 'record-button');
  await target.scrollIntoViewIfNeeded();
  if (key) { await target.focus(); await page.keyboard.down(key); await page.waitForTimeout(milliseconds); await page.keyboard.up(key); }
  else { const box = await target.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(milliseconds); await page.mouse.up(); }
}

try {
  const instance = await context();
  const page = await makePage(instance);
  const response = await page.goto(origin);
  await by(page, 'home-shell').waitFor();
  await page.evaluate(() => document.fonts.ready);
  check('HTTP succeeds', response.status() === 200);
  check('CSP blocks remote connections and media', response.headers()['content-security-policy'].includes("connect-src 'none'") && response.headers()['content-security-policy'].includes("media-src 'none'"));
  check('Permissions policy blocks microphone', response.headers()['permissions-policy'].includes('microphone=()'));
  check('Preview visibly labels fictional simulation', (await by(page, 'preview-notice').textContent()).includes('无真实录音'));
  check('Empty home disables GO', await by(page, 'start-button').isDisabled());
  check('Observer has stable accessible label', await page.getByLabel('观察者', { exact: true }).count() === 1);
  check('Target has stable accessible label', await page.getByLabel('观察对象', { exact: true }).count() === 1);
  await by(page, 'observer-input').fill('  '); await by(page, 'target-input').fill('蓝3');
  check('Whitespace observer does not enable GO', await by(page, 'start-button').isDisabled());
  await by(page, 'observer-input').fill('demo');
  check('Complete inputs immediately enable GO', await by(page, 'start-button').isEnabled());
  check('Reduced-motion activation produces no water particles', await by(page, 'go-activation').count() === 0);
  await scenario(page, 'error');
  check('Input error is visible and labelled invalid', await by(page, 'observer-error').isVisible() && await by(page, 'observer-input').getAttribute('aria-invalid') === 'true');
  await scenario(page, 'busy');
  check('Busy home disables GO and states simulation', await by(page, 'start-button').isDisabled() && (await by(page, 'home-feedback').textContent()).includes('模拟状态'));
  await scenario(page, 'start-error');
  check('Start failure visibly retains completed context', (await by(page, 'home-feedback').textContent()).includes('模拟开始检查失败') && await by(page, 'observer-input').inputValue() === 'demo' && await by(page, 'target-input').inputValue() === '蓝3');
  check('Start failure allows an explicit GO retry', await by(page, 'start-button').isEnabled());
  await by(page, 'start-button').focus(); await page.keyboard.press('Enter');
  await by(page, 'observation-page').waitFor();
  check('Keyboard GO retry reaches observation', await by(page, 'observation-page').isVisible());
  check('Keyboard focus enters observation heading', await page.evaluate(() => document.activeElement.id === 'observation-title'));
  check('GO transition starts observation empty', await page.locator('.obs-record-card').count() === 0 && await by(page, 'observation-empty').isVisible());
  check('Observation context is locked without input fields', await by(page, 'observation-context').textContent() === 'demo · 蓝3 · 本次观察' && await page.locator('.observation-shell input:not([type="checkbox"])').count() === 0);

  for (const width of [320, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ['home', 'observation', 'export']) {
      await navigate(page, name);
      if (name === 'observation') await scenario(page, 'filled');
      const geometry = await page.evaluate(() => {
        const viewport = document.querySelector('[data-testid="page-viewport"]').getBoundingClientRect();
        return { overflow: document.documentElement.scrollWidth > innerWidth, width: viewport.width, left: viewport.left, right: viewport.right };
      });
      check(`${name} fits ${width}px viewport`, !geometry.overflow && geometry.width <= 430.1, geometry);
      if (width === 390) {
        const image = page.locator('[data-testid="page-viewport"] .kdl-brand__logo,[data-testid="page-viewport"] .obs-logo').first();
        await image.evaluate(node => node.decode());
        check(`${name} uses the shared 1881px high-resolution logo`, await image.evaluate(node => node.naturalWidth === 1881));
      }
      if (width === 320 || width === 1440) await screenshot(page, `${name}-${width}`);
      if (name === 'observation') {
        const geometry = await page.locator('.obs-icon-button,.obs-end-button').evaluateAll(nodes => nodes.map(n => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; }));
        check(`Observation controls retain separate 48px hits at ${width}`, geometry.every(r => r.width >= 47.9 && r.height >= 47.9) && geometry[0].right <= geometry[1].left + .1 && geometry[1].right <= geometry[2].left + .1, geometry);
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => document.documentElement.style.fontSize = '200%');
  for (const name of ['home', 'observation', 'export']) {
    await navigate(page, name); if (name === 'observation') await scenario(page, 'filled');
    check(`${name} has no horizontal overflow at 200% text`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot(page, `${name}-320-text200`);
  }
  await page.evaluate(() => document.documentElement.style.fontSize = '');
  await page.setViewportSize({ width: 390, height: 844 });
  await navigate(page, 'observation');
  check('Empty history controls are disabled', await by(page, 'undo-record').isDisabled() && await by(page, 'restore-record').isDisabled());
  await screenshot(page, 'observation-empty');
  await hold(page);
  check('Release immediately enters saving', await by(page, 'observation-page').getAttribute('data-state') === 'saving');
  check('Saving blocks additional recording', await by(page, 'record-button').isDisabled());
  await page.waitForTimeout(750);
  check('Saved audio restores recorder before recognition', await by(page, 'record-button').isEnabled() && await page.locator('.obs-record-card').count() === 0 && await by(page, 'pending-capture').count() === 1);
  await hold(page, 1050, 'Space');
  check('Keyboard hold also stops immediately', await by(page, 'observation-page').getAttribute('data-state') === 'saving');
  await page.waitForTimeout(2800);
  check('Both captures archive in collection order', await page.locator('.obs-record-card').count() === 2 && (await page.locator('.obs-record-card').evaluateAll(nodes => nodes.map(n => n.dataset.recordId))).join(',') === '1,2');
  check('Recognized records contain no pending card', await by(page, 'pending-capture').count() === 0);
  await screenshot(page, 'observation-filled');
  await by(page, 'play-1').click(); await page.waitForTimeout(55);
  const switching = await by(page, 'play-1').evaluate(node => ({
    playing: node.dataset.playing, switching: node.classList.contains('obs-play-button--switching'),
    icons: node.querySelectorAll('svg').length, pulse: Boolean(node.querySelector('.obs-play-pulse')),
  }));
  await page.waitForTimeout(155);
  const glyph = await by(page, 'play-1').evaluate(node => ({
    playOpacity: Number(getComputedStyle(node.querySelector('.obs-play-icon--play')).opacity),
    pauseOpacity: Number(getComputedStyle(node.querySelector('.obs-play-icon--pause')).opacity),
  }));
  check('Playback uses an SVG play-to-pause swap with one plain color pulse', switching.playing === 'true' && switching.switching && switching.icons === 2 && switching.pulse && glyph.playOpacity < .1 && glyph.pauseOpacity > .9, { switching, glyph });
  const progress = Number(await page.locator('[data-progress-id="1"]').getAttribute('aria-valuenow'));
  check('Simulated playback advances a labelled progress indicator', progress > 0);
  await by(page, 'play-1').click();
  const paused = await page.locator('[data-progress-id="1"]').getAttribute('aria-valuenow');
  await page.waitForTimeout(250);
  check('Playback pause retains progress', paused === await page.locator('[data-progress-id="1"]').getAttribute('aria-valuenow'));
  const raw = await page.locator('[data-testid="record-1"] .obs-record-text-content').textContent();
  await by(page, 'edit-1').click(); await by(page, 'observation-text-editor').fill('<img src=x onerror=alert(1)>');
  await page.keyboard.press('Escape'); await by(page, 'edit-1').click();
  check('Closing edit preserves unconfirmed draft', await by(page, 'observation-text-editor').inputValue() === '<img src=x onerror=alert(1)>');
  await by(page, 'save-record-text').click();
  check('User text is displayed without HTML injection', (await page.locator('[data-testid="record-1"] .obs-record-text-content').textContent()) === '<img src=x onerror=alert(1)>' && await page.locator('.obs-record-card img').count() === 0);
  await by(page, 'details-1').click();
  check('Original text survives revision', (await page.locator('.obs-original-text').textContent()) === raw);
  check('Revision log records before and after', (await page.locator('.obs-history-entry').first().textContent()).includes(raw));
  await page.keyboard.press('Escape');
  const undoTrigger = by(page, 'undo-record');
  await undoTrigger.click();
  await page.waitForTimeout(470);
  const undoPopover = by(page, 'history-popover');
  const undoLayout = await page.evaluate(() => {
    const popup = document.querySelector('[data-testid="history-popover"]')?.getBoundingClientRect();
    const trigger = document.querySelector('[data-testid="undo-record"]')?.getBoundingClientRect();
    return popup && trigger ? { popup: popup.toJSON(), trigger: trigger.toJSON() } : null;
  });
  check('Undo opens an anchored Apple-style record picker instead of a bottom dialog', await undoPopover.isVisible() && await page.locator('dialog[open]').count() === 0 && undoLayout?.popup.top >= undoLayout?.trigger.bottom && undoLayout?.popup.width > undoLayout?.trigger.width * 2, undoLayout);
  check('Undo picker exposes a non-modal explicit record choice', await undoPopover.getAttribute('aria-modal') === 'false' && await by(page, 'confirm-undo-1').count() === 1 && await by(page, 'confirm-undo-2').count() === 1);
  await screenshot(page, 'observation-history-picker');
  await page.keyboard.press('Escape'); await page.waitForTimeout(210);
  check('Escape closes the picker and returns focus to its trigger', await undoPopover.count() === 0 && await undoTrigger.evaluate(node => node === document.activeElement));
  await undoTrigger.click();
  await by(page, 'confirm-undo-1').click();
  check('Revoked record leaves active list and enables restore', await by(page, 'record-1').count() === 0 && await by(page, 'restore-record').isEnabled());
  const restoreTrigger = by(page, 'restore-record');
  await restoreTrigger.click();
  check('Restore reuses the same top anchored picker', await by(page, 'history-popover').isVisible() && await page.locator('dialog[open]').count() === 0 && await by(page, 'confirm-restore-1').count() === 1);
  await by(page, 'confirm-restore-1').click();
  check('Restored record keeps its original sequence', await by(page, 'record-1').count() === 1);
  await by(page, 'details-1').click();
  check('Undo and restore remain in audit history', (await by(page, 'observation-dialog').textContent()).includes('撤销记录') && (await by(page, 'observation-dialog').textContent()).includes('恢复记录'));
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => document.documentElement.style.fontSize = '200%');
  await scenario(page, 'filled');
  await by(page, 'undo-record').click(); await page.waitForTimeout(470);
  const compactPicker = await page.evaluate(() => {
    const rect = document.querySelector('[data-testid="history-popover"]')?.getBoundingClientRect();
    return rect ? { left: rect.left, right: rect.right, width: rect.width, overflow: document.documentElement.scrollWidth > innerWidth } : null;
  });
  check('History picker remains inside a 320px viewport at 200% text', Boolean(compactPicker) && compactPicker.left >= 0 && compactPicker.right <= 320 && !compactPicker.overflow, compactPicker);
  await screenshot(page, 'observation-history-picker-320-text200');
  await page.keyboard.press('Escape'); await page.waitForTimeout(210);
  await page.evaluate(() => document.documentElement.style.fontSize = '');
  await page.setViewportSize({ width: 390, height: 844 });

  for (const name of ['recording', 'saving', 'pending', 'error', 'interrupted', 'short', 'missing-audio', 'storage-error']) {
    await scenario(page, name);
    check(`${name} remains unarchived`, await page.locator('.obs-record-card').count() === 0 && await by(page, 'pending-capture').count() === 1);
    await by(page, 'end-observation').click();
    check(`${name} blocks ending and opens pending tasks`, await by(page, 'observation-page').count() === 1 && await page.getByRole('heading', { name: '还有未完成事项' }).count() === 1);
    await by(page, 'continue-resolving').click();
  }
  await scenario(page, 'recording'); await screenshot(page, 'observation-recording');
  await scenario(page, 'error'); await screenshot(page, 'observation-recognition-error');
  await by(page, 'retry-capture').click(); await page.waitForTimeout(1900);
  check('Recognition failure can retry to archive', await by(page, 'record-1').count() === 1);
  await scenario(page, 'storage-error'); await by(page, 'retry-capture').click();
  check('Storage retry stays saving before success', await by(page, 'record-button').isDisabled());
  await page.waitForTimeout(2600);
  check('Storage retry completes without losing the capture', await by(page, 'record-1').count() === 1);
  await scenario(page, 'short');
  check('Short capture offers only rerecord or manual resolution', await by(page, 'rerecord-capture').count() === 1 && await by(page, 'manual-capture').count() === 1 && await by(page, 'retry-capture').count() === 0);
  await by(page, 'rerecord-capture').click(); await hold(page); await page.waitForTimeout(2600);
  check('Rerecord resolves into exactly one record', await page.locator('.obs-record-card').count() === 1 && await by(page, 'pending-capture').count() === 0);
  await scenario(page, 'interrupted'); await by(page, 'manual-capture').click(); await by(page, 'observation-text-editor').fill('中断后的手动原文'); await by(page, 'save-record-text').click();
  check('Interrupted capture accepts explicit manual text', (await page.locator('.obs-source-tag').textContent()) === '手动输入');
  await scenario(page, 'missing-audio'); await by(page, 'manual-capture').click(); await by(page, 'observation-text-editor').fill('无原音的手动原文'); await by(page, 'save-record-text').click();
  check('Missing audio cannot archive without acknowledgement', await page.locator('.obs-record-card').count() === 0 && (await by(page, 'observation-dialog').textContent()).includes('请先确认原音证据缺失'));
  await by(page, 'missing-audio-confirm').check(); await by(page, 'save-record-text').click();
  check('Confirmed missing audio is visibly labelled', (await by(page, 'record-1').textContent()).includes('原音证据缺失'));
  check('Missing audio record has no playback action', await by(page, 'play-1').count() === 0);
  await screenshot(page, 'observation-missing-audio');
  await by(page, 'observation-settings').click(); await by(page, 'clear-observation').click();
  check('Clear is protected by a second confirmation', await by(page, 'record-1').count() === 1 && await by(page, 'confirm-clear-observation').count() === 1);
  await by(page, 'confirm-clear-observation').click();
  check('Confirmed clear returns to empty in-memory state', await by(page, 'observation-empty').count() === 1 && await page.locator('.obs-record-card').count() === 0);
  await hold(page, 100);
  check('A real short pointer hold routes to short-capture resolution', await by(page, 'rerecord-capture').count() === 1 && await by(page, 'record-button').isDisabled());
  await scenario(page, 'empty');
  const recordButton = by(page, 'record-button'); await recordButton.focus(); await page.keyboard.down('Space'); await page.waitForTimeout(850);
  await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.keyboard.up('Space');
  check('Window interruption preserves unresolved capture', await by(page, 'observation-page').getAttribute('data-state') === 'interrupted' && await by(page, 'manual-capture').count() === 1);
  await scenario(page, 'filled'); await by(page, 'end-observation').click(); await by(page, 'export-page').waitFor();
  check('Resolved observation opens export with matching record count', (await page.locator('.export-ended__summary').textContent()).includes('2 条记录'));
  check('Export initially unlocks only ledger', await by(page, 'export-ledger').isEnabled() && await by(page, 'export-audio').isDisabled() && await by(page, 'export-confirm').isDisabled());
  await screenshot(page, 'export-ledger-ready');
  await by(page, 'export-ledger').click();
  check('Ledger wait has no invented percentage', await by(page, 'export-ledger-card').getAttribute('aria-busy') === 'true' && !(await by(page, 'export-ledger-status').textContent()).includes('%'));
  await page.waitForFunction(() => !document.querySelector('.export-step[aria-busy="true"]'));
  check('Ledger success unlocks audio but not final confirmation', await by(page, 'export-audio').isEnabled() && await by(page, 'export-confirm').isDisabled());
  await by(page, 'export-close').click();
  await page.waitForTimeout(285);
  check('Closing export shows sealed classroom without recorder', await by(page, 'export-panel').isHidden() && await by(page, 'record-button').count() === 0);
  const continuation = by(page, 'export-continue'); await continuation.scrollIntoViewIfNeeded(); const continuationBox = await continuation.boundingBox();
  await page.mouse.move(continuationBox.x + continuationBox.width / 2, continuationBox.y + continuationBox.height / 2); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(35);
  check('Continue export clears its old press layer before the sheet covers it', await by(page, 'export-panel').isVisible() && await page.locator('.press-copy').count() === 0 && await continuation.isHidden());
  check('Continue restores ledger success and audio readiness', await by(page, 'export-ledger-card').getAttribute('data-state') === 'handed-off' && await by(page, 'export-audio').isEnabled());
  await by(page, 'export-audio').click(); await page.waitForFunction(() => !document.querySelector('.export-step[aria-busy="true"]'));
  check('Both deliveries unlock independent user confirmation', await by(page, 'export-confirm').isEnabled() && (await by(page, 'export-help').textContent()).includes('检查后再确认'));
  await by(page, 'export-confirm').click();
  check('Manual confirmation starts seven-day reminder without auto-delete', (await by(page, 'export-confirmation').textContent()).includes('7 天后提醒清理，不会自动删除'));
  await screenshot(page, 'export-confirmed');
  for (const name of ['ledger-ready', 'ledger-busy', 'ledger-error', 'audio-ready', 'audio-busy', 'audio-error', 'delivered', 'confirmed', 'cleanup-due']) {
    await scenario(page, name);
    check(`Export ${name} scenario stays inspectable`, await by(page, 'export-panel').isVisible());
    if (name === 'ledger-busy' || name === 'audio-busy') check(`${name} disables duplicate operation`, await by(page, name === 'ledger-busy' ? 'export-ledger' : 'export-audio').isDisabled());
    if (name === 'ledger-error') check('Ledger failure retains audio lock', await by(page, 'export-ledger-error').isVisible() && await by(page, 'export-audio').isDisabled());
    if (name === 'audio-error') {
      check('Audio failure retains prior ledger delivery', await by(page, 'export-audio-error').isVisible() && await by(page, 'export-ledger-card').getAttribute('data-state') === 'handed-off');
      await screenshot(page, 'export-audio-error'); await by(page, 'export-audio').click(); await page.waitForFunction(() => !document.querySelector('.export-step[aria-busy="true"]'));
      check('Only failed audio step retries successfully', await by(page, 'export-ledger-card').getAttribute('data-state') === 'handed-off' && await by(page, 'export-confirm').isEnabled());
    }
  }
  check('Seven-day scenario is a reminder, not deletion', (await by(page, 'export-confirmation').textContent()).includes('网页不会自动删除') && await by(page, 'export-page').getAttribute('data-state') === 'confirmed');
  await by(page, 'export-cleanup').click(); await by(page, 'export-delete-all').click();
  check('Whole-session delete requires separate confirmation', await by(page, 'export-confirm-delete').count() === 1 && await by(page, 'export-panel').isVisible());
  await by(page, 'export-cancel-delete').click(); await by(page, 'export-delete-audio').click();
  check('Audio-only cleanup preserves evidence association wording', (await by(page, 'export-confirmation').textContent()).includes('文字及证据关联仍保留'));
  await by(page, 'export-cleanup').click(); await by(page, 'export-delete-all').click(); await by(page, 'export-confirm-delete').click();
  check('Confirmed demo deletion leaves explicit fictional cleared state', await by(page, 'export-page').getAttribute('data-state') === 'deleted' && (await by(page, 'ended-title').textContent()).includes('演示已清空'));
  await scenario(page, 'ledger-ready');
  await by(page, 'export-ledger').focus(); await page.keyboard.press('Shift+Tab');
  check('Export keyboard focus stays within the active panel', await page.evaluate(() => document.querySelector('[data-testid="export-panel"]').contains(document.activeElement)));
  await page.keyboard.press('Escape');
  check('Escape closes export and focuses continue', await by(page, 'export-panel').isHidden() && await by(page, 'export-continue').evaluate(node => node === document.activeElement));
  await collectAudit(page);

  const moving = await context({ reducedMotion: 'no-preference' });
  const motionPage = await makePage(moving);
  await motionPage.goto(origin); await motionPage.waitForTimeout(2200);
  await by(motionPage, 'observer-input').fill('demo'); await by(motionPage, 'target-input').fill('蓝3');
  check('Input completion creates exactly one activation layer', await by(motionPage, 'go-activation').count() === 1);
  check('GO activation emits twelve red water drops', await motionPage.locator('.activation-layer .intro-particle').count() === 12);
  check('GO remains available during activation', await by(motionPage, 'start-button').isEnabled());
  const goRect = await by(motionPage, 'start-button').boundingBox();
  await by(motionPage, 'start-button').click(); await motionPage.waitForTimeout(80);
  check('Clicking GO cancels activation remnants', await by(motionPage, 'go-activation').count() === 0);
  check('Transition creates exactly three original-brand letter slices', await motionPage.locator('.flight-letter img').count() === 3 && (await motionPage.locator('.flight-letter').evaluateAll(nodes => nodes.map(n => n.dataset.letter))).join('') === 'KDL');
  check('Flight layer is decorative and cannot intercept clicks', await by(motionPage, 'flight-layer').getAttribute('aria-hidden') === 'true' && await by(motionPage, 'flight-layer').evaluate(node => getComputedStyle(node).pointerEvents === 'none'));
  check('Incoming observation is inert during transition', await motionPage.locator('.incoming-page').evaluate(node => node.inert));
  const flightFrames = await motionPage.locator('.flight-letter').evaluateAll(nodes => nodes.map(node => ({ letter: node.dataset.letter, frames: node.getAnimations()[0]?.effect.getKeyframes().map(f => ({ offset: f.offset, transform: f.transform })) })));
  const compactTransform = value => value.replaceAll(' ', '');
  check('KDL frames include a shared vertical charge and downward split exit', flightFrames.length === 3 && flightFrames.every(item => item.frames.some(f => compactTransform(f.transform).includes('translate3d(0px,-28px,0px)'))) && flightFrames[0].frames.some(f => f.offset > .55 && compactTransform(f.transform).includes('translate3d(-')) && flightFrames[2].frames.some(f => f.offset > .55 && compactTransform(f.transform).includes('translate3d(') && !compactTransform(f.transform).includes('translate3d(-')), flightFrames);
  const sampleTransitionAt = async time => motionPage.evaluate(time => {
    for (const animation of document.getAnimations()) { animation.pause(); animation.currentTime = time; }
  }, time);
  await sampleTransitionAt(1100);
  const beforeReveal = await motionPage.evaluate(() => ({
    incoming: Number(getComputedStyle(document.querySelector('.incoming-page')).opacity),
    entries: [...document.querySelectorAll('[data-page-enter]')].map(node => Number(getComputedStyle(node).opacity)),
    letterY: new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-letter="D"]')).transform).m42,
  }));
  check('Observation controls remain hidden while KDL is still near its charge path', beforeReveal.incoming === 0 && beforeReveal.entries.every(value => value === 0) && beforeReveal.letterY < 10, beforeReveal);
  await sampleTransitionAt(1450);
  const afterTravel = await motionPage.evaluate(() => ({
    header: Number(getComputedStyle(document.querySelector('.obs-header')).opacity),
    summary: Number(getComputedStyle(document.querySelector('.obs-summary')).opacity),
    letterY: new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-letter="D"]')).transform).m42,
  }));
  check('Observation header begins only after KDL has visibly travelled downward', afterTravel.header > 0 && afterTravel.summary <= .05 && afterTravel.letterY > 80, afterTravel);
  await motionPage.evaluate(() => document.getAnimations().forEach(animation => animation.play()));
  await motionPage.waitForTimeout(2750);
  check('Completed transition removes all flying fragments and one old page', await by(motionPage, 'flight-layer').count() === 0 && await by(motionPage, 'home-shell').count() === 0 && await by(motionPage, 'observation-page').count() === 1);
  check('Transition settles with operable recorder', await by(motionPage, 'record-button').isEnabled() && await motionPage.locator('[inert]').count() === 0);
  await scenario(motionPage, 'filled');
  const playButton = by(motionPage, 'play-1'); await playButton.scrollIntoViewIfNeeded(); const hit = await playButton.boundingBox();
  await motionPage.mouse.move(hit.x + 24, hit.y + 24); await motionPage.mouse.down(); await motionPage.waitForTimeout(110);
  const heldRect = await playButton.boundingBox();
  check('Playback control uses local press feedback and no global visual copy', heldRect.width > hit.width && await playButton.getAttribute('data-motion') === 'none' && await motionPage.locator('.press-copy').count() === 0);
  await motionPage.mouse.up();
  await motionPage.waitForTimeout(70);
  check('Playback release replaces the glyph through its own pulse', await playButton.getAttribute('data-playing') === 'true' && await playButton.evaluate(node => node.classList.contains('obs-play-button--switching')) && await motionPage.locator('.press-copy').count() === 0);
  await scenario(motionPage, 'empty'); await hold(motionPage, 900);
  check('Recording release feedback survives synchronous saving-disabled state', await by(motionPage, 'record-button').isDisabled() && await by(motionPage, 'record-button').getAttribute('data-pressing') === 'releasing');
  await motionPage.waitForTimeout(660);
  check('Recording release removes the visual overlay', await motionPage.locator('.press-copy').count() === 0 && await motionPage.locator('.press-hidden').count() === 0);
  await navigate(motionPage, 'home'); await scenario(motionPage, 'filled'); await by(motionPage, 'start-button').click(); await motionPage.waitForTimeout(120); await motionPage.setViewportSize({ width: 430, height: 844 });
  await motionPage.waitForFunction(() => !document.querySelector('[data-testid="flight-layer"]'));
  check('Resize during transition settles into observation without remnants', await by(motionPage, 'observation-page').count() === 1 && await by(motionPage, 'flight-layer').count() === 0 && await by(motionPage, 'record-button').isEnabled());
  await navigate(motionPage, 'home'); await scenario(motionPage, 'filled'); await by(motionPage, 'start-button').click(); await motionPage.waitForTimeout(120); await by(motionPage, 'transition-skip').click();
  check('Explicit skip opens an operable observation page', await by(motionPage, 'flight-layer').count() === 0 && await by(motionPage, 'record-button').isEnabled());
  await navigate(motionPage, 'home'); await scenario(motionPage, 'filled'); await by(motionPage, 'start-button').evaluate(node => { node.click(); node.click(); }); await motionPage.waitForTimeout(2750);
  check('Rapid repeated GO activation creates only one observation page', await by(motionPage, 'observation-page').count() === 1 && await by(motionPage, 'flight-layer').count() === 0);
  await navigate(motionPage, 'home'); await scenario(motionPage, 'filled'); await by(motionPage, 'start-button').click(); await motionPage.waitForTimeout(100); await motionPage.emulateMedia({ reducedMotion: 'reduce' });
  await motionPage.waitForFunction(() => !document.querySelector('[data-testid="flight-layer"]'));
  check('Changing reduced-motion preference cancels flying decorations', await by(motionPage, 'flight-layer').count() === 0 && await by(motionPage, 'record-button').isEnabled());
  await motionPage.reload();
  check('Reload resets to an empty home without persisted classroom', await by(motionPage, 'start-button').isDisabled() && await by(motionPage, 'observer-input').inputValue() === '' && await by(motionPage, 'observation-page').count() === 0);
  // The preceding accessibility case intentionally turns reduced motion on; restore the
  // ordinary-motion setting before checking the export panel's press-layer transition.
  await motionPage.emulateMedia({ reducedMotion: 'no-preference' });
  await navigate(motionPage, 'export');
  const motionClose = by(motionPage, 'export-close'); await motionClose.scrollIntoViewIfNeeded(); const motionCloseBox = await motionClose.boundingBox();
  await motionPage.mouse.move(motionCloseBox.x + motionCloseBox.width / 2, motionCloseBox.y + motionCloseBox.height / 2); await motionPage.mouse.down(); await motionPage.waitForTimeout(40);
  const closeBefore = await motionPage.evaluate(() => {
    const panel = document.querySelector('[data-testid="export-panel"]'); const copy = panel?.querySelector('.press-copy');
    if (!panel || !copy) return null;
    const p = panel.getBoundingClientRect(), c = copy.getBoundingClientRect(); return { x: c.x + c.width / 2 - (p.x + p.width / 2), y: c.y + c.height / 2 - (p.y + p.height / 2) };
  });
  await motionPage.mouse.up(); await motionPage.waitForTimeout(85);
  const closeAfter = await motionPage.evaluate(() => {
    const panel = document.querySelector('[data-testid="export-panel"]'); const copy = panel?.querySelector('.press-copy');
    if (!panel || !copy) return null;
    const p = panel.getBoundingClientRect(), c = copy.getBoundingClientRect(); return {
      x: c.x + c.width / 2 - (p.x + p.width / 2),
      y: c.y + c.height / 2 - (p.y + p.height / 2),
      panelTransform: getComputedStyle(panel).transform,
    };
  });
  check('Closing export keeps its press layer inside the moving panel', closeBefore && closeAfter && closeAfter.panelTransform !== 'none' && Math.abs(closeBefore.x - closeAfter.x) < 1 && Math.abs(closeBefore.y - closeAfter.y) < 1, { closeBefore, closeAfter });
  await motionPage.waitForTimeout(600);
  check('Close animation completes without a detached press layer', await by(motionPage, 'export-panel').isHidden() && await motionPage.locator('.press-copy').count() === 0);
  await collectAudit(motionPage);

  const film = await context({ reducedMotion: 'no-preference', viewport: { width: 390, height: 844 }, recordVideo: { dir: resolve(output, 'recordings'), size: { width: 390, height: 844 } } });
  const filmPage = await makePage(film);
  await filmPage.goto(origin); await filmPage.waitForTimeout(2350);
  await by(filmPage, 'observer-input').fill('demo'); await by(filmPage, 'target-input').fill('蓝3');
  await filmPage.waitForTimeout(850); await by(filmPage, 'start-button').click(); await filmPage.waitForTimeout(2800);
  await hold(filmPage, 1800); await filmPage.waitForTimeout(2700);
  await scenario(filmPage, 'many-records');
  await by(filmPage, 'undo-record').click(); await filmPage.waitForTimeout(1150);
  await filmPage.locator('.obs-history-options').evaluate(node => node.scrollTo({top: 220, behavior: 'smooth'})); await filmPage.waitForTimeout(650);
  await filmPage.keyboard.press('Escape'); await filmPage.waitForTimeout(620);
  await by(filmPage, 'restore-record').click(); await filmPage.waitForTimeout(950);
  await by(filmPage, 'confirm-restore-12').click(); await filmPage.waitForTimeout(620);
  await scenario(filmPage, 'filled');
  await by(filmPage, 'end-observation').click(); await filmPage.waitForTimeout(900);
  await by(filmPage, 'export-ledger').click(); await filmPage.waitForTimeout(2500);
  await by(filmPage, 'export-audio').click(); await filmPage.waitForTimeout(2500);
  await by(filmPage, 'export-confirm').click(); await filmPage.waitForTimeout(900);
  await collectAudit(filmPage);
  const video = filmPage.video(); await film.close();
  await copyFile(await video.path(), resolve(output, 'three-page-interaction.webm'));
  const bytes = (await stat(resolve(output, 'three-page-interaction.webm'))).size;
  results.videos.push({ path: 'three-page-interaction.webm', bytes, kind: 'actual Playwright Chromium browser recording', viewport: { width: 390, height: 844 } });
  check('Actual three-page browser recording exists', bytes > 20000, { bytes });
} catch (error) {
  results.fatal = { message: error.message, stack: error.stack };
  check('Browser suite completed without fatal error', false, error.message);
} finally {
  for (const instance of contexts) { try { await instance.close(); } catch {} }
  await browser.close();
  await new Promise(resolve => testServer.close(resolve));
  const after = await sourceFingerprint();
  results.endingSourceFingerprint = after.sha256;
  check('Frontend source stayed unchanged during this run', before.sha256 === after.sha256, { before: before.sha256, after: after.sha256 });
  check('All network requests were allowed local static GETs', results.network.every(item => item.allowed));
  check('No forbidden capability was called', results.capabilityCalls.length === 0, results.capabilityCalls);
  check('No download was triggered', results.downloads === 0);
  check('No browser error was emitted', results.consoleErrors.length === 0, results.consoleErrors);
  results.finishedAt = new Date().toISOString();
  results.summary = { total: results.checks.length, passed: results.checks.filter(item => item.pass).length, failed: results.checks.filter(item => !item.pass).length };
  await writeFile(resolve(output, 'browser-report.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify({ ...results.summary, sourceFingerprint: results.sourceFingerprint, screenshots: results.screenshots.length, videos: results.videos, failed: results.checks.filter(item => !item.pass), fatal: results.fatal }, null, 2));
  if (results.summary.failed) process.exitCode = 1;
}


