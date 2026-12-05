import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r3'); await mkdir(out, { recursive: true });
const { server, manifest } = await createM021Server(); await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = { sha256: manifest.sha256, checks: [], errors: [], external: [], effects: [], limitations: ['Fictitious frontend effects only; no real audio, export, persistence or phone evidence.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass, details }); if (!pass) throw Error(name + ': ' + JSON.stringify(details)); };
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
await context.exposeBinding('reportEffect', (_, key) => report.effects.push(key));
await context.addInitScript(() => {
  for (const [host, key] of [[window, 'fetch'], [window, 'WebSocket'], [window, 'Audio'], [window, 'MediaRecorder'], [indexedDB, 'open']]) Object.defineProperty(host, key, { value: () => { window.reportEffect(key); throw Error('Forbidden Demo effect'); } });
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { window.reportEffect('microphone'); return Promise.reject(Error('Forbidden')); };
});
const page = await context.newPage(); page.setDefaultTimeout(5000);
page.on('pageerror', e => report.errors.push(e.stack)); page.on('request', r => { if (!r.url().startsWith(origin)) report.external.push(r.url()); });
const goto = async scene => { await page.goto(origin + '/?scenario=' + scene); await page.waitForTimeout(100); };
const visibleIds = () => page.locator('.m021-card:visible').evaluateAll(a => a.map(e => e.dataset.recordId));
const shot = name => page.screenshot({ path: resolve(out, name + '.png') });
const revise = async (id, restoring) => { await page.getByTestId(restoring ? 'restore-record' : 'undo-record').click(); await page.getByTestId(`choose-${restoring ? 'restore' : 'undo'}-${id}`).click(); await page.getByTestId('m021-dialog').waitFor({ state: 'detached' }); };
const bounds = () => page.getByTestId('record-button').boundingBox();
try {
  await goto('normal');
  await page.evaluate(async () => {
    const { createM021Mock } = await import('./m021-mock.js'); const { createM021Workspace } = await import('./m021-workspace.js');
    window.fixture = createM021Mock({ scenario: 'normal' });
    document.querySelector('[data-testid="page-viewport"]').replaceChildren(createM021Workspace({ controller: fixture }).element);
  });
  const original = await page.evaluate(() => fixture.snapshot());
  await page.getByTestId('play-r2').click(); await page.waitForTimeout(250); await revise('r2', false);
  check('successful undo removes card from visible list with original sequence gaps', JSON.stringify(await visibleIds()) === JSON.stringify(['r1', 'r3']));
  check('undo returns focus to enabled recovery entry and reports count', await page.getByTestId('restore-record').evaluate(e => document.activeElement === e && !e.disabled) && (await page.getByTestId('observation-summary').textContent()).includes('已撤销 1 条'));
  const hidden = await page.evaluate(() => fixture.snapshot());
  const source = r => [r.id, r.sequence, r.at, r.rawText, r.editedText, r.durationMs, r.hasAudio, r.source];
  check('hiding does not delete or rewrite retained source evidence', hidden.records.length === original.records.length && JSON.stringify(hidden.records.map(source)) === JSON.stringify(original.records.map(source)) && hidden.records[1].revoked && hidden.records[1].history.at(-1).text === '撤销记录');
  check('hidden audio stops playing', hidden.playback?.playing === false);
  await page.getByTestId('restore-record').click(); check('hidden record is selectable with text in recovery list', (await page.getByTestId('choose-restore-r2').textContent()).includes(original.records[1].rawText)); await shot('restore-menu-v3');
  await page.getByTestId('choose-restore-r2').click(); await page.getByTestId('m021-dialog').waitFor({ state: 'detached' });
  check('restore preserves order and reveals restored card', JSON.stringify(await visibleIds()) === JSON.stringify(['r1', 'r2', 'r3']) && await page.locator('[data-record-id="r2"]').evaluate(e => { const r = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); return document.activeElement === e && r.top >= b.top - 1 && r.top < b.bottom; }));
  const restored = await page.evaluate(() => fixture.snapshot());
  check('undo and restore append history without losing original evidence', JSON.stringify(restored.records.map(source)) === JSON.stringify(original.records.map(source)) && restored.records[1].history.slice(-2).map(h => h.text).join(',') === '撤销记录,恢复记录');
  for (const scene of ['undo-fail', 'undo-conflict']) { await goto(scene); await page.getByTestId('undo-record').click(); await page.getByTestId('choose-undo-r2').click(); await page.waitForTimeout(420); check(scene + ' retains visible card and modal', (await visibleIds()).includes('r2') && await page.getByTestId('m021-dialog').isVisible()); }
  await goto('restore-conflict'); await page.getByTestId('restore-record').click(); await page.getByTestId('choose-restore-r2').click(); await page.waitForTimeout(420); check('failed restore does not show card prematurely', !(await visibleIds()).includes('r2') && await page.getByTestId('m021-dialog').isVisible());
  await goto('all-revoked'); check('all revoked shows an honest empty state with recovery', (await visibleIds()).length === 0 && (await page.getByTestId('observation-empty').textContent()).includes('当前没有有效观察') && await page.getByTestId('restore-record').isEnabled()); await shot('all-revoked-v3');
  await revise('r2', true); check('restoration removes empty state', (await visibleIds()).join() === 'r2' && await page.getByTestId('observation-empty').count() === 0);
  await goto('pending-revoked'); check('pending remains visible when all formal records are revoked', (await visibleIds()).join() === 'p4' && await page.getByTestId('manual-p4').isVisible());
  await page.getByTestId('end-observation').click(); check('pending still blocks ending', await page.getByTestId('confirm-end').isDisabled() && await page.getByTestId('end-pending-p4').isVisible());
  await goto('normal'); await page.getByTestId('record-button').click(); await page.waitForTimeout(800);
  const colors = await page.evaluate(() => ({ dots: [...document.querySelector('[data-testid="details-r1"]').querySelectorAll('circle')].map(e => getComputedStyle(e).fill), pencil: getComputedStyle(document.querySelector('[data-testid="edit-r1"]')).color, progress: getComputedStyle(document.querySelector('.obs-play-fill')).backgroundColor, point: getComputedStyle(document.querySelector('.obs-play-track'), '::before').backgroundColor }));
  check('KDL accents are applied to the real shared card', colors.dots.join() === ['rgb(36, 134, 65)', 'rgb(21, 94, 239)', 'rgb(201, 52, 48)'].join() && colors.pencil === 'rgb(36, 134, 65)' && colors.progress === 'rgb(201, 52, 48)' && colors.point === colors.progress, colors);
  await page.getByTestId('details-r1').click(); check('three dots still open a single history action', await page.getByTestId('m021-dialog').count() === 1 && (await page.getByTestId('m021-dialog').textContent()).includes('首次原文')); await page.getByTestId('dialog-close').click();
  await page.getByTestId('play-r1').click(); await page.waitForTimeout(1250); await page.getByTestId('play-r1').click();
  const progress = await page.locator('[data-record-id="r1"] .obs-play-track').evaluate(e => { const rect = e.getBoundingClientRect(), fill = e.querySelector('.obs-play-fill').getBoundingClientRect(); return { point: parseFloat(getComputedStyle(e, '::before').left), filled: fill.width, width: rect.width, accessible: Number(e.getAttribute('aria-valuenow')) }; });
  check('red point follows actual played segment instead of staying at start', progress.point > 0 && Math.abs(progress.point - progress.filled) < 1 && Math.abs(progress.point / progress.width * 100 - progress.accessible) < 1, progress); await shot('theme-observation-v3');
  const initial = await bounds(); check('portrait ready button is compact 72px', initial.height === 72, initial);
  await page.getByTestId('record-button').focus(); await page.keyboard.down('Space'); await page.waitForTimeout(250);
  const active = await bounds(); check('recording preserves button bounds and clears unused row', active.y === initial.y && active.height === initial.height && await page.locator('.m021-wave').isVisible()); await shot('theme-recording-v3'); await page.keyboard.up('Space'); await page.waitForTimeout(400);
  const after = await bounds(); check('short cancel preserves button position', after.y === initial.y && after.height === initial.height);
  const b = await bounds(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(260);
  const edge = await page.locator('.m021-cancel-boundary').boundingBox(); check('slide cancel boundary follows the compact button', Math.abs(edge.y - (b.y - 24)) < 1 && Math.abs(edge.height - (Math.min(844, b.y + b.height + 24) - edge.y)) < 1, { button: b, edge }); await page.mouse.move(b.x + b.width / 2, b.y - 30); await page.mouse.up(); await page.waitForTimeout(200);
  for (const [width, height, font] of [[320,568,100], [844,390,100], [390,844,200], [844,390,200]]) {
    await page.setViewportSize({ width, height }); await goto('empty'); await page.evaluate(font => document.documentElement.style.fontSize = font + '%', font);
    await page.getByTestId('record-button').click(); await page.waitForTimeout(800); const ready = await bounds();
    await page.getByTestId('record-button').focus(); await page.keyboard.down('Space'); await page.waitForTimeout(250);
    const fits = await page.getByTestId('record-button').evaluate(e => { const b = e.getBoundingClientRect(), label = e.querySelector('.m021-record-label').getBoundingClientRect(), hint = e.querySelector('.m021-slide-hint').getBoundingClientRect(); return { height: b.height, y: b.y, label, hint, inside: label.left >= b.left && label.right <= b.right + 1 && label.top >= b.top && label.bottom <= hint.top + 1 && hint.bottom <= b.bottom }; });
    check(`compact recording layout ${width}x${height} font${font}`, fits.inside && fits.height === ready.height && fits.y === ready.y, fits); await shot(`theme-recording-${width}-${height}-${font}`); await page.keyboard.up('Space'); await page.waitForTimeout(250);
  }
  await page.setViewportSize({ width:390, height:844 }); await goto('export');
  const exported = await page.locator('.m021-export-card').evaluateAll(cards => cards.map(e => ({ icons: e.querySelectorAll('h3 svg').length, buttons: e.querySelectorAll('button').length, statusBackground: getComputedStyle(e.querySelector('.m021-export-status')).backgroundColor })));
  check('colored export headings do not create a second button', exported.every(c => c.buttons === 1 && c.statusBackground === 'rgba(0, 0, 0, 0)') && exported.slice(0,3).every(c => c.icons === 1), exported); await shot('theme-export-v3');
  check('no external or real effects across theme scenarios', !report.external.length && !report.effects.length, { external:report.external, effects:report.effects });
} catch (e) { report.errors.push(e.stack); }
finally { await browser.close(); await new Promise(r => server.close(r)); report.passed = report.checks.every(c => c.pass) && !report.errors.length; await writeFile(resolve(out,'theme-results.json'), JSON.stringify(report,null,2)); console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,errors:report.errors})); if(!report.passed)process.exitCode=1; }
