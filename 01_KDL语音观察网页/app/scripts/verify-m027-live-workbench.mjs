import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const runtime = JSON.parse(await readFile(resolve(process.env.KDL_M027_ENTRY_RUNTIME, 'stdout.log'), 'utf8'));
const output = resolve('evidence/m027-ui-alignment-20260929/live'); await mkdir(output, { recursive: true });
const playwright = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report = { scope: 'Desktop Chrome synthetic microphone and desktop WebKit; real local persistence and LAN API. No phone or provider-call evidence.', checks: [], errors: [], external: [] };
function check(name, value) { report.checks.push({ name, pass: !!value }); assert.ok(value, name); }
for (const engine of ['chromium', 'webkit']) {
  const browser = await playwright[engine].launch({ headless: true, ...(engine === 'chromium' ? {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } : {}) });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const by = id => page.getByTestId(id), gone = () => page.waitForFunction(() => !document.querySelector('dialog[open]'));
  page.on('pageerror', e => report.errors.push({ engine, message: e.message }));
  await context.route('**/*', async route => { if (new URL(route.request().url()).origin !== runtime.origin) { report.external.push(new URL(route.request().url()).origin); await route.abort(); } else await route.continue(); });
  try {
    await page.goto(runtime.pairedUrl); await page.waitForURL(runtime.origin + '/fusion-live.html'); await by('workbench').waitFor();
    check(engine + ' pairing lands on new workbench', await by('new-class').isVisible());
    check(engine + ' real identity, no fictional demo teacher', !(await page.locator('body').innerText()).includes('林老师'));
    await by('new-class').click(); await by('class-name').fill('虚构足球 · UI接入验证'); await by('create-class').click(); await gone();
    await by('add-candidates').click(); await by('candidate-names').fill('蓝07、红03'); await by('save-candidates').click(); await gone();
    await by('choose-0').check();await page.waitForFunction(()=>document.querySelector('[data-testid="inline-candidates"]').getAttribute('aria-busy')==='false');
    await page.reload(); await by('workbench').waitFor();
    check(engine + ' draft and selected candidates survive refresh', await by('choose-0').isChecked());
    await page.screenshot({ path: resolve(output, engine + '-workbench.png') });
    await by('start-class').click(); check(engine + ' fictional confirmation required', await by('confirm-start').isDisabled());
    await by('fictional-confirm').check(); await by('confirm-start').click(); await by('fusion-workspace').waitFor(); await gone();
    check(engine + ' accepted paint renderer attached', await page.locator('[data-paint-flow="true"]').count() === 1);
    await page.screenshot({ path: resolve(output, engine + '-workspace.png') });
    if (engine === 'chromium') {
      await by('record-button').click(); await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]').dataset.phase === 'ready');
      const box = await by('record-button').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
      await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]').dataset.phase === 'recording');
      await page.waitForTimeout(1700); await page.screenshot({ path: resolve(output, 'chromium-paint-recording.png') }); await page.mouse.up();
      await page.locator('[data-testid^="manual-"]').first().waitFor();
      check('recording creates durable pending audio', await page.locator('[data-pending-id]').count() === 1);
      await page.locator('[data-testid^="manual-"]').first().click(); await by('record-text-input').fill('蓝07在虚构小场比赛中跑向空位接球。');
      if (await by('missing-audio-confirm').isVisible()) await by('missing-audio-confirm').check();
      await by('save-record-text').click(); await gone();
      await page.waitForFunction(() => document.querySelector('.fusion-inline-analysis')?.textContent.includes('原文已同步'));
      check('real source sync appears on same card', await page.locator('.m021-card:visible .fusion-inline-analysis').count() === 1);
      check('disabled model does not fabricate analysis', await page.locator('.fusion-inline-analysis .fusion-tag').count() === 0);
      await page.screenshot({ path: resolve(output, 'chromium-same-card.png') });
      await page.reload(); await by('enter-class').click(); await by('fusion-workspace').waitFor();
      await page.locator('[data-testid^="details-"]').first().click();
      check('reload preserves original record', (await page.locator('dialog blockquote').innerText()).includes('跑向空位'));
      await page.screenshot({ path: resolve(output, 'chromium-detail.png') });
      await page.locator('.fusion-source-tools summary').click(); await page.locator('#edit-record-text').fill('蓝07在虚构小场比赛中向左侧空位跑动接球。'); await by('save-edit').click(); await gone();
      await page.waitForFunction(() => document.querySelector('.obs-records')?.textContent.includes('向左侧空位'));
      await page.locator('[data-testid^="details-"]').first().click();
      check('edit preserves first original text', (await page.locator('.fusion-source').textContent()).includes('跑向空位接球'));
      await by('revoke-record').click(); await gone();
      await page.locator('.fusion-recovery summary').click(); await page.locator('[data-testid^="restore-"]').filter({ hasText: '恢复第' }).click();
      await page.waitForFunction(() => document.querySelector('.m021-card:not([hidden])')?.textContent.includes('向左侧空位'));
      check('revoke and restore complete through real ledger', await page.locator('.m021-card:not([hidden])').count() === 1);
    }
    const closedOnServer = page.waitForResponse(r => r.url().endsWith('/close') && r.request().method() === 'POST');
    await by('finish-observation').click(); await by('confirm-finish').click(); await gone(); await by('workbench').waitFor();
    check(engine + ' server classroom close acknowledged', (await closedOnServer).status() === 200);
    check(engine + ' ended classroom returns to accepted workbench', (await page.locator('.portal-class-link').first().innerText()).includes('已结束'));
    await page.reload(); await by('enter-class').click(); await by('fusion-workspace').waitFor();
    check(engine + ' ended state survives reload', await by('finish-observation').isHidden());
    if (engine === 'chromium') check('ended original record remains visible', await page.locator('.m021-card:not([hidden])').count() === 1);
    await by('demo-settings').click(); await by('fusion-exports').click(); await gone();
    await by('export-back-workbench').waitFor();
    check(engine + ' actual export workspace accessible', await by('export-back-workbench').isVisible());
    await page.waitForFunction(() => [...document.querySelectorAll('.m021-export-card')].length === 4
      && [...document.querySelectorAll('.m021-export-card')].every(e => Number(getComputedStyle(e).opacity) > .99 && e.getBoundingClientRect().height > 0));
    await by('export-ledger').click({ trial: true });
    await page.screenshot({ path: resolve(output, engine + '-exports.png') });
    await by('export-back-workbench').click();
    for (const width of [320, 390, 430]) { await page.setViewportSize({ width, height: 844 }); check(engine + ' no horizontal overflow ' + width, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    check(engine + ' no JavaScript errors', report.errors.filter(e => e.engine === engine).length === 0);
  } catch (e) {
    report.failure = { engine, message: String(e.message).replace(/#member=\S+/g, '#member=[redacted]') };
    await page.screenshot({ path: resolve(output, engine + '-failure.png') });
    report.bodyAtFailure = (await page.locator('body').innerText()).slice(0, 3500);
    break;
  } finally { await context.close(); await browser.close(); }
}
check('no external requests', report.external.length === 0);
report.passed = !report.failure && report.errors.length === 0 && report.checks.every(c => c.pass);
await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report)); if (!report.passed) process.exitCode = 1;
