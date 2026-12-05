// Validate the registered r6 bytes without rebuilding any accepted snapshot.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r6/shared-ui');
await mkdir(out, { recursive: true });
const { server, manifest } = await createM021Server(resolve(appRoot, 'dist-m021-r6'));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = { sha256: manifest.sha256, simulated: true, checks: [], errors: [], effects: [], external: [], limitations: ['Mock data, desktop Chrome; no real keyboard, phone, recording, ZIP files or persistence.'] };
const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); if (!pass) throw Error(name); };
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
await context.exposeBinding('reportEffect', (_, name) => report.effects.push(name));
await context.addInitScript(() => {
  for (const [host, key] of [[window, 'fetch'], [window, 'WebSocket'], [window, 'Audio'], [window, 'MediaRecorder'], [indexedDB, 'open']])
    Object.defineProperty(host, key, { value: () => { window.reportEffect(key); throw Error('Forbidden effect: ' + key); } });
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { window.reportEffect('microphone'); return Promise.reject(Error('Forbidden')); };
});
const page = await context.newPage(); page.setDefaultTimeout(6000);
page.on('pageerror', e => report.errors.push(e.stack));
page.on('request', r => { if (!r.url().startsWith(origin)) report.external.push(r.url()); });
const by = name => page.getByTestId(name);
const scene = async name => { await page.goto(origin + '/?scenario=' + name); await by('observation-page').waitFor(); };
const close = async id => { await by(id).click(); await by('m021-dialog').waitFor({ state: 'detached' }); };
const shot = name => page.screenshot({ path: resolve(out, name + '.png') });
try {
  await scene('paint');
  check('shared card has named history and edit controls', (await by('details-r1').getAttribute('aria-label')).includes('第 1 条原文与历史') && !!await by('edit-r1').getAttribute('aria-label'));
  await by('edit-r2').click();
  check('editor receives input focus', await by('record-text-input').evaluate(e => e === document.activeElement));
  await by('record-text-input').fill('虚构修改：学生主动传球。');
  await by('observation-records').evaluate(e => { e.scrollTop = 10000; });
  await close('save-record-text');
  const edited = await page.locator('[data-record-id="r2"]').evaluate(e => {
    const r = e.getBoundingClientRect(), list = e.parentElement.getBoundingClientRect();
    return e.classList.contains('m021-just-edited') && document.activeElement === e && r.top >= list.top - 1 && r.top < list.bottom && e.textContent.includes('虚构修改');
  });
  check('edit reveals and highlights the exact record', edited); await shot('edited-record');
  await by('details-r2').click();
  check('history retains first text and the revision', (await by('m021-dialog').innerText()).includes('学生练习接球后') && (await by('m021-dialog').innerText()).includes('虚构修改'));
  await close('dialog-close');
  await by('undo-record').click(); await close('choose-undo-r2');
  check('undo directly hides the chosen record without a second confirmation', !await page.locator('[data-record-id="r2"]').isVisible() && await page.locator('[data-record-id="r2"]').getAttribute('data-revoked') === 'true');
  await by('restore-record').click();
  check('hidden record remains selectable for recovery', (await by('choose-restore-r2').innerText()).includes('虚构修改'));
  await close('choose-restore-r2');
  check('restore preserves record order', (await page.locator('[data-record-id]:visible').evaluateAll(es => es.map(e => e.dataset.recordId))).join() === 'r1,r2,r3');
  for (const name of ['edit-fail', 'edit-conflict']) {
    await scene(name); await by('edit-r1').click(); await by('record-text-input').fill('失败保留草稿'); await by('save-record-text').click(); await page.waitForTimeout(450);
    check(name + ' retains draft without success highlight', await by('m021-dialog').isVisible() && await by('record-text-input').inputValue() === '失败保留草稿' && await page.locator('.m021-just-edited').count() === 0);
  }
  await scene('manual'); await by('end-observation').click();
  check('pending item blocks ending in the same dialog', await by('confirm-end').isDisabled() && await by('end-pending-p4').isVisible()); await shot('end-pending');
  await close('end-pending-p4'); await by('manual-p4').click(); await by('record-text-input').fill('虚构手动原文'); await close('save-record-text');
  check('manual input creates the matching record', await by('edit-p4').isVisible());
  await scene('missing'); await by('manual-p4').click(); await by('record-text-input').fill('无原音手动输入');
  check('missing audio requires explicit acknowledgement', await by('save-record-text').isDisabled());
  await by('missing-audio-confirm').check(); check('acknowledgement enables manual save', await by('save-record-text').isEnabled());
  await scene('end-fail'); await by('end-observation').click(); await close('cancel-end');
  check('cancel ending returns to observation', await by('observation-page').isVisible());
  await by('end-observation').click(); await by('confirm-end').click(); await page.waitForTimeout(450);
  check('failed end stays recoverable', await by('m021-dialog').isVisible() && await by('observation-page').isVisible());
  await by('confirm-end').click(); await by('export-page').waitFor();
  check('confirmed ending enters export directly', await by('export-page').isVisible());
  await by('export-close').click();
  check('closing export enters the ended landing', await by('ended-title').isVisible() && await by('new-class').isVisible());
  await by('continue-export').click();
  check('each export card has one visible button', await page.locator('.m021-export-card').evaluateAll(es => es.length === 4 && es.every(e => [...e.querySelectorAll('button')].filter(b => b.getBoundingClientRect().height).length === 1)));
  check('audio export and confirmation are initially gated', await by('export-audio').isDisabled() && await by('export-confirm').isDisabled());
  await by('export-ledger').click(); await page.waitForTimeout(700); await by('export-audio').click(); await page.waitForTimeout(700);
  check('both mock handoffs enable file confirmation', await by('export-confirm').isEnabled()); await shot('export-ready');
  await by('export-confirm').click(); await page.waitForTimeout(700); await by('export-cleanup').click(); await close('cleanup-cancel');
  check('cancel cleanup retains local-audio mock', await by('export-card-cleanup').getAttribute('data-phase') === 'ready');
  await by('export-cleanup').click(); await close('cleanup-confirm');
  check('explicit mock cleanup completes and blocks redownload', await by('export-card-cleanup').getAttribute('data-phase') === 'done' && await by('export-audio').isDisabled());
  await by('export-close').click(); await by('new-class').click(); check('new class returns to home', await by('home-shell').isVisible());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const [name, trigger] of [['manual', 'manual-p4'], ['paint', 'edit-r1'], ['paint', 'undo-record']]) {
    await scene(name); await by(trigger).click(); await page.waitForTimeout(50);
    check(trigger + ' does not leave a duplicate entrance', await by(trigger).evaluate(e => getComputedStyle(e).opacity === '0') && await page.locator('.press-copy').count() === 0);
    await page.waitForTimeout(500); await shot('dialog-' + trigger); await close('dialog-close');
    check(trigger + ' returns its entrance after closing', await by(trigger).evaluate(e => getComputedStyle(e).opacity === '1') && await page.locator('dialog').count() === 0);
  }
  await scene('paint'); await by('edit-r1').click(); await page.waitForTimeout(500); await by('save-record-text').focus(); await page.keyboard.press('Tab');
  check('keyboard focus remains inside the modal', await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement)));
  await close('dialog-close');
  const response = await fetch(origin);
  check('headers deny microphone and network API access', response.headers.get('permissions-policy').includes('microphone=()') && response.headers.get('content-security-policy').includes("connect-src 'none'"));
  check('no real effects or external requests', !report.effects.length && !report.external.length);
  check('no browser errors', !report.errors.length);
} catch (e) { report.errors.push(e.stack); }
finally {
  await browser.close(); await new Promise(r => server.close(r));
  report.passed = report.checks.every(c => c.pass) && !report.errors.length;
  await writeFile(resolve(out, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failures: report.checks.filter(c => !c.pass), errors: report.errors }));
  if (!report.passed) process.exitCode = 1;
}
