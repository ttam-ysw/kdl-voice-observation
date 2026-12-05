// Exercises the actual LAN pairing entry in isolated browsers; no classroom data or model calls.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const runtimeDirectory = process.env.KDL_M027_ENTRY_RUNTIME;
const output = process.env.KDL_M027_ENTRY_EVIDENCE;
if (!runtimeDirectory || !output) throw Error('ENTRY_RUNTIME_AND_EVIDENCE_REQUIRED');
const runtime = JSON.parse(await readFile(resolve(runtimeDirectory, 'stdout.log'), 'utf8'));
const links = JSON.parse(await readFile(resolve(runtimeDirectory, 'entry-links.json'), 'utf8'));
const require = createRequire(import.meta.url);
const playwright = require(resolve(process.env.KDL_TEST_MODULES ??
  'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), origin: runtime.origin,
  scope: 'Isolated desktop browsers; certificate trust checked separately; no phone evidence.', cases: [] };

for (const engine of ['chromium', 'webkit']) {
  const browser = await playwright[engine].launch({ headless: true,
    ...(engine === 'chromium' ? { executablePath: process.env.KDL_TEST_BROWSER ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe' } : {}) });
  try {
    for (const [role, url, memberId] of [
      ['teacher', links.teacher, 'fictional-teacher'],
      ['observer', links.observer, 'fictional-observer'],
      ['invalid', runtime.origin + new URL(links.teacher).pathname + '#member=' + 'A'.repeat(43), null],
    ]) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true,
        viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      const item = { engine, role, passed: false, javascriptResponses: {}, errors: [], externalRequests: 0 };
      const standalone = new URL(url).pathname === '/m027-connect.html';
      report.cases.push(item);
      try {
        await context.route('**/*', async route => {
          if (new URL(route.request().url()).origin !== runtime.origin) {
            item.externalRequests++; await route.abort();
          } else await route.continue();
        });
        const page = await context.newPage();
        page.on('pageerror', error => item.errors.push(error.message));
        page.on('response', response => {
          const path = new URL(response.url()).pathname;
          if (/\.(?:m?js)$/.test(path)) item.javascriptResponses[path] = response.status();
        });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
        if (memberId) {
          const entryPath = process.env.KDL_M027_ENTRY_PAGE || '/local-transcription.html';
          await page.waitForURL(runtime.origin + entryPath, { timeout: 8000 });
          if(entryPath === '/fusion-live.html') await page.getByTestId('workbench').waitFor();
          else {
            await page.waitForFunction(() => document.querySelector('[data-testid="home-shell"]')?.getAttribute('aria-busy') === 'false', null, { timeout: 8000 });
            if (await page.getByTestId('intro-skip').isVisible()) await page.getByTestId('intro-skip').click();
            await page.getByLabel('观察者', { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
          }
          const session = await page.evaluate(async () => {
            const response = await fetch('/api/fusion/session', { headers: { 'x-kdl-request': '1' } });
            const value = await response.json();
            return { status: response.status, memberId: value.memberId };
          });
          assert.equal(session.status, 200); assert.equal(session.memberId, memberId);
          item.memberId = session.memberId;
          item.homeReady = true;
          assert.equal(new URL(page.url()).hash, '');
        } else {
          await page.waitForFunction(text => document.querySelector('#status')?.textContent
            .includes(text), standalone ? '配对未通过' : '入口已失效', { timeout: 8000 });
          assert.equal((await context.cookies()).some(cookie => cookie.name === 'kdl_team'), false);
          item.invalidPairingRejected = true;
        }
        assert.equal(item.javascriptResponses[standalone ? '/m027-connect.js' : '/m025-connect.js'], 200);
        if (!standalone) assert.equal(item.javascriptResponses['/m025-copy.js'], 200);
        assert.equal(Object.values(item.javascriptResponses).every(status => status === 200), true);
        assert.deepEqual(item.errors, []); assert.equal(item.externalRequests, 0);
        await page.screenshot({ path: resolve(output, engine + '-' + role + '.png') });
        item.passed = true;
      } catch (error) {
        // Do not persist the full URL: it contains a member capability.
        item.failure = error.name + ': ' + (String(error.message).includes('Timeout')
          ? 'Entry did not reach the expected browser state before timeout.'
          : String(error.message).replace(/#[^\s"']+/g, '#[redacted]'));
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
report.passed = report.cases.every(item => item.passed);
await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, cases: report.cases.map(item => ({
  engine: item.engine, role: item.role, passed: item.passed,
  dependencyHttp: item.javascriptResponses['/m027-connect.js'] ?? item.javascriptResponses['/m025-copy.js'], failure: item.failure,
})), report: resolve(output, 'report.json') }));
if (!report.passed) process.exitCode = 1;
