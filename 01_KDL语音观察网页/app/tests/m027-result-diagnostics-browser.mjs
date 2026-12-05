// Real card/controller/IndexedDB replay with fictional provider responses only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { buildM014Local, localAssets } from '../scripts/m014-local.mjs';

const output = resolve('evidence/m027-result-diagnostics-20261003');
await mkdir(output, { recursive: true });
const outputDirectory = resolve(output, 'build');
const manifest = await buildM014Local({ teamEntry: true, fusionEntry: true, outputDirectory });
const { assets } = await localAssets({ outputDirectory });
const report = { scope: 'Actual controller, local IndexedDB and detail UI; fictional replay of involvement/disagreement; no microphone, ASR or model calls',
  buildSha256: manifest.sha256, checks: [], errors: [], externalRequests: [] };
const html = (await readFile('frontend/fusion-live.html', 'utf8')).replace('./fusion-live-portal.js', './diagnostics-fixture.js');
let fixture = await readFile('tests/m027/result-view-browser-fixture.js', 'utf8');
fixture = fixture.replace("supportedIndicators: ['U031']", "supportedIndicators: ['U031','U030']")
  .replace("text: '虚构蓝1完成一次传球技术练习。'", "text: '虚构蓝1和虚构红2都在传球练习中主动提醒同伴接球。'")
  .replace('  rows.set(event.record_id,', `
  const unrelated = { ...j, judgment_id: 'diagnostic-' + c.name, indicator_id: 'U030',
    answers: { q1: false, q2: 'not_recorded', q3: 'not_evaluable', q4: 'not_recorded', q1_probability: null },
    direction: 'not_evaluable', evidence_status: 'not_recorded', evaluation_use: 'unresolved',
    review_flags: ['NEEDS_REVIEW','PROVIDERS_DISAGREE'], metadata: { provider: 'deepseek', indicator_title: '条件变化后调整行动',
      comparison: { provider: 'jev', answers: { q1: null, q1_probability: 0.14, q2: 'insufficient', q3: 'not_evaluable', q4: 'not_recorded' }, disagreements: ['q2'] } } };
  if (c.name === 'positive') j.metadata = { provider: 'deepseek', comparison: { provider: 'jev',
    answers: { ...j.answers, q1: null, q1_probability: 0.95, q3: 'neutral' }, disagreements: ['q3'] } };
  rows.set(event.record_id,`)
  .replace("analysis_state: 'needs_review', judgments: [j]", "analysis_state: 'needs_review', supported_indicators: ['U031','U030'], judgments: c.name === 'unrelated' ? [unrelated] : c.name === 'positive' ? [j, unrelated] : [j]");
const scenarios = await readFile('tests/m010/scenarios.mjs');
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  const data = path === '/' ? { bytes: html, type: 'text/html' }
    : path === '/diagnostics-fixture.js' ? { bytes: fixture, type: 'text/javascript' }
    : path === '/tests/m010/scenarios.mjs' ? { bytes: scenarios, type: 'text/javascript' } : assets.get(path);
  res.writeHead(data ? 200 : 404, { 'content-type': (data?.type || 'text/plain') + '; charset=utf-8', 'cache-control': 'no-store' }); res.end(data?.bytes);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const check = (name, value) => { report.checks.push({ name, pass: !!value }); assert.ok(value, name); };
try {
  for (const width of [320, 390, 430]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await context.route('**/*', route => { if (new URL(route.request().url()).origin === origin) return route.continue(); report.externalRequests.push('[blocked]'); return route.abort(); });
    const page = await context.newPage(); page.on('pageerror', e => report.errors.push(e.message));
    await page.goto(origin); await page.waitForFunction(() => window.fixtureReady);
    await page.waitForFunction(() => document.querySelector('.m027-card-portal')?.dataset.entry === 'settled');
    await page.locator('[data-action="continue"]').tap(); await page.getByTestId('fusion-workspace').waitFor();
    const ids = await page.evaluate(() => Object.fromEntries(fixture.cases.map(c => [c.name, c.id])));
    const open = async name => { await page.getByTestId('details-' + ids[name]).click(); await page.waitForFunction(() => document.querySelector('.fusion-bounded-review')?.dataset.morph === 'open'); };
    const close = async () => { await page.getByTestId('detail-close').click(); await page.waitForFunction(() => !document.querySelector('.fusion-bounded-review')); };
    check('unrelated disagreement has no indicator chip ' + width, await page.getByTestId('analysis-' + ids.unrelated).locator('.fusion-tag').count() === 0);
    await open('unrelated');
    check('diagnostic-only result has no direction or forced confirmation ' + width, await page.getByRole('slider').count() === 0 && await page.getByTestId('confirm-record').count() === 0);
    const diagnostics = page.getByTestId('model-diagnostics');
    check('separate diagnostic entrance remains discoverable ' + width, (await diagnostics.locator('summary').first().innerText()).includes('另有 1 项模型回答未列为相关指标，其中 1 项存在差异'));
    await diagnostics.locator('summary').first().click();
    await page.getByTestId('diagnostic-diagnostic-unrelated').locator('summary').click();
    const text = await diagnostics.innerText();
    check('diagnostics show Q2 discrepancy and uncalibrated score ' + width, text.includes('0.14（未校准阈值）') && text.includes('DeepSeek：未记录；JEV：证据不足'));
    check('diagnostics never add direction controls ' + width, await diagnostics.getByRole('slider').count() === 0);
    check('expanded diagnostics fit bounded mobile modal ' + width, await page.evaluate(() => [...document.querySelectorAll('.fusion-review-body')].every(e => e.scrollWidth <= e.clientWidth + 1)));
    await page.screenshot({ path: resolve(output, 'diagnostics-' + width + '.png') }); await close();
    await open('positive');
    check('mixed result asks for one candidate only ' + width, await page.getByRole('slider').count() === 1 && await page.locator('.fusion-judgment').count() === 1);
    check('relevant direction difference is explicit ' + width, (await page.locator('.fusion-judgment').innerText()).includes('证据方向（Q3）：DeepSeek为“正向”，JEV为“中性”'));
    await page.getByTestId('confirm-record').click(); await page.waitForFunction(() => !document.querySelector('.fusion-bounded-review'));
    check('confirmation sends no unrelated diagnostic judgment ' + width, await page.evaluate(() => fixture.reviewCalls.length === 1 && fixture.reviewCalls[0].judgmentId === 'judgment-positive'));
    check('original ledger is unchanged ' + width, await page.evaluate(async () => JSON.stringify((await fixture.read()).records) === JSON.stringify(fixture.before.records)));
    await page.reload(); await page.waitForFunction(() => window.fixtureReady);
    check('reload preserves distinction and diagnostic answers ' + width, await page.evaluate(() => { const r = fixture.control.snapshot().records[0]; return r.judgments.length === 0 && r.modelDiagnostics.length === 1 && r.modelDiagnostics[0].answers[0].answers[1].text.includes('0.14'); }));
    await context.close();
  }
  check('no external requests', report.externalRequests.length === 0);
  check('no uncaught browser errors', report.errors.length === 0);
  report.pass = true;
} catch (error) { report.failure = error.message; process.exitCode = 1; }
finally {
  await writeFile(resolve(output, 'browser-report.json'), JSON.stringify(report, null, 2));
  await browser.close(); await new Promise(r => server.close(r)); console.log(JSON.stringify(report));
}
