import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { buildM014Local, localAssets } from './m014-local.mjs';

const output = resolve('evidence/m027-u031-result-view-20261002'); await mkdir(output, { recursive: true });
const outputDirectory = resolve(output,'build');
const manifest = await buildM014Local({ teamEntry: true, fusionEntry: true, outputDirectory }), { assets } = await localAssets({outputDirectory});
const report = { scope: 'Actual live controller, local IndexedDB and card UI; fictional answers through an in-memory API; no microphone, ASR or model calls',
  buildSha256: manifest.sha256, resources: Object.keys(manifest.files).length, checks: [], errors: [], externalRequests: [] };
const html = (await readFile('frontend/fusion-live.html', 'utf8')).replace('./fusion-live-portal.js', './result-view-fixture.js');
const fixture = await readFile('tests/m027/result-view-browser-fixture.js');
const scenarios = await readFile('tests/m010/scenarios.mjs');
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  const data = path === '/' ? { bytes: Buffer.from(html), type: 'text/html' }
    : path === '/result-view-fixture.js' ? { bytes: fixture, type: 'text/javascript' }
    : path === '/tests/m010/scenarios.mjs' ? { bytes: scenarios, type: 'text/javascript' } : assets.get(path);
  res.writeHead(data ? 200 : 404, { 'content-type': (data?.type || 'text/plain') + '; charset=utf-8', 'cache-control': 'no-store' }); res.end(data?.bytes);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const check = (name, value) => { report.checks.push({ name, pass: !!value }); assert.ok(value, name); };
try {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 430, height: 932 }]) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, reducedMotion: viewport.width === 320 ? 'reduce' : 'no-preference' });
    await context.route('**/*', route => { if (new URL(route.request().url()).origin === origin) return route.continue(); report.externalRequests.push('[blocked]'); return route.abort(); });
    const page = await context.newPage(); page.on('pageerror', e => report.errors.push(e.message));
    page.setDefaultTimeout(15000); await page.goto(origin); await page.waitForFunction(() => window.fixtureReady);
    await page.waitForFunction(() => document.querySelector('.m027-card-portal')?.dataset.entry === 'settled');
    check('trial scope visible in workbench ' + viewport.width, (await page.locator('.service-notice').innerText()).includes('其余34项尚未分析'));
    check('non-match retains saved object attribution ' + viewport.width, await page.evaluate(() => fixture.control.snapshot().records[0].subjectNames.join() === '虚构蓝1'));
    await page.locator('.review-deck [data-mode="review"]').first().tap();
    await page.waitForFunction(() => document.querySelector('#subject-panel')?.dataset.morph === 'open');
    check('object history keeps all six raw observations ' + viewport.width, await page.locator('#subject-panel .record').count() === 6);
    await page.locator('#subject-panel [data-record]').first().click();
    await page.waitForFunction(() => document.querySelector('.fusion-bounded-review')?.dataset.morph === 'open');
    check('object history uses the same non-match detail ' + viewport.width, await page.getByRole('slider').count() === 0 && (await page.getByTestId('analysis-status').innerText()).includes('未涉及 U031'));
    await page.getByTestId('detail-close').click(); await page.waitForFunction(() => !document.querySelector('.fusion-bounded-review'));
    await page.locator('[data-action="close-subject"]').click(); await page.waitForFunction(() => !document.querySelector('#subject-panel').open);
    await page.locator('[data-action="continue"]').tap(); await page.getByTestId('fusion-workspace').waitFor();
    const ids = await page.evaluate(() => Object.fromEntries(fixture.cases.map(c => [c.name, c.id])));
    const open = async name => { await page.getByTestId('details-' + ids[name]).click(); await page.waitForFunction(() => document.querySelector('.fusion-bounded-review')?.dataset.morph === 'open'); };
    const close = async () => { await page.getByTestId('detail-close').click(); await page.waitForFunction(() => !document.querySelector('.fusion-bounded-review')); };
    check('non-match card has no indicator tag ' + viewport.width, await page.getByTestId('analysis-' + ids.unrelated).locator('.fusion-tag').count() === 0);
    check('non-match card has truthful status ' + viewport.width, (await page.getByTestId('analysis-' + ids.unrelated).innerText()).includes('本条未涉及 U031'));
    await open('unrelated');
    check('non-match detail has no direction or confirmation ' + viewport.width, await page.getByRole('slider').count() === 0 && await page.getByTestId('confirm-record').count() === 0);
    check('non-match detail includes trial scope ' + viewport.width, (await page.getByTestId('analysis-scope').innerText()).includes('其余34项尚未分析'));
    await page.getByText('原文与记录',{exact:true}).click();
    check('original unrelated text remains visible ' + viewport.width, (await page.locator('.fusion-source-tools').last().innerText()).includes('传球技术练习'));
    await page.screenshot({ path: resolve(output, 'unrelated-' + viewport.width + '.png') }); await close();
    check('controller refuses forged confirmation without API write ' + viewport.width, await page.evaluate(async id => {
      const record = fixture.control.snapshot().records.find(r => r.id === id), before = fixture.reviewCalls.length;
      try { await fixture.control.review(id, record.revision, {}); return false; }
      catch (e) { return e.message.includes('无候选判断') && fixture.reviewCalls.length === before; }
    }, ids.unrelated));
    await open('context');
    check('external limitation remains distinct and reviewable ' + viewport.width, (await page.locator('.fusion-judgment').innerText()).includes('外部因素限制归因') && await page.getByRole('slider').isDisabled() && await page.getByTestId('confirm-record').isVisible());
    await page.screenshot({ path: resolve(output, 'context-' + viewport.width + '.png') }); await close();
    await open('insufficient');
    check('insufficient evidence is not a non-match ' + viewport.width, (await page.locator('.fusion-judgment').innerText()).includes('证据不足') && await page.locator('.fusion-unable input').isChecked()); await close();
    for (const [name, value] of [['positive', '1'], ['negative', '-1'], ['neutral', '0']]) {
      await open(name); check(name + ' answer has its own slider value ' + viewport.width, await page.getByRole('slider').getAttribute('aria-valuenow') === value && !await page.locator('.fusion-unable input').isChecked());
      if (name === 'positive') {
        await page.getByRole('slider').press('ArrowLeft'); await page.getByTestId('confirm-record').click();
        await page.waitForFunction(() => !document.querySelector('.fusion-bounded-review'));
        check('review saves only the selected candidate ' + viewport.width, await page.evaluate(() => fixture.reviewCalls.length === 1 && fixture.reviewCalls[0].judgmentId === 'judgment-positive' && fixture.reviewCalls[0].teacherDirection === 'neutral'));
      } else await close();
    }
    check('raw records unchanged after presentation and review ' + viewport.width, await page.evaluate(async () => JSON.stringify((await fixture.read()).records) === JSON.stringify(fixture.before.records)));
    check('fixed screen has no horizontal or page overflow ' + viewport.width, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight));
    await page.screenshot({ path: resolve(output, 'observation-' + viewport.width + '.png') });
    await page.reload(); await page.waitForFunction(() => window.fixtureReady);
    check('refresh keeps raw records and suppresses the same non-match ' + viewport.width, await page.evaluate(() => fixture.control.snapshot().records.length === 6 && fixture.control.snapshot().records[0].judgments.length === 0));
    await context.close();
  }
  check('no external requests', report.externalRequests.length === 0); check('no uncaught browser errors', report.errors.length === 0);
  report.pass = true;
} catch (e) { report.failure = e.message; process.exitCode = 1; }
finally { await writeFile(resolve(output, 'browser-report.json'), JSON.stringify(report, null, 2)); await browser.close(); await new Promise(r => server.close(r)); console.log(JSON.stringify(report)); }
