import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { m014Headers } from '../backend/m014-server.mjs';

const output = resolve('evidence/m027-safari-entry-20261002');
await mkdir(output, { recursive: true });
const resources = new Map(await Promise.all(['m027-connect.html', 'm027-connect.js', 'site-registration.css']
  .map(async name => ['/' + name, await readFile(resolve('frontend', name))])));
let mode = 'success', pairs = 0, sessions = 0;
const received = [];
const server = createServer(async (req, res) => {
  const send = (status, value, extra = {}) => {
    res.writeHead(status, { ...m014Headers, 'content-type': 'application/json', ...extra });
    res.end(JSON.stringify(value));
  };
  if (req.url === '/m025-connect') {
    pairs++;
    let body = ''; for await (const part of req) body += part;
    received.push({ body: JSON.parse(body), origin: req.headers.origin,
      requestHeader: req.headers['x-kdl-request'], contentType: req.headers['content-type'] });
    if (mode === 'timeout') return;
    if (mode === 'network') { req.socket.destroy(); return; }
    if (mode === 'denied') { send(403, { ok: false }); return; }
    if (mode === 'response') { res.writeHead(200); res.end('invalid'); return; }
    send(200, { ok: true }); return;
  }
  if (req.url === '/api/fusion/session') {
    sessions++;
    send(mode === 'cookie' || mode === 'unpaired' ? 401 : 200,
      { memberId: 'fictional-entry-member', csrfToken: 'b'.repeat(64) }); return;
  }
  if (req.url === '/fusion-live.html') {
    res.writeHead(200, { ...m014Headers, 'content-type': 'text/html' });
    res.end('<!doctype html><title>Fictional destination</title><p id="destination">Entry completed</p>'); return;
  }
  const bytes = resources.get(req.url);
  res.writeHead(bytes ? 200 : 404, { ...m014Headers,
    'content-type': req.url.endsWith('.js') ? 'text/javascript' : req.url.endsWith('.css') ? 'text/css' : 'text/html' });
  res.end(bytes);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const { chromium, webkit, devices } = createRequire(import.meta.url)(
  'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report = { checkedAt: new Date().toISOString(), scope: 'Fictional local pairing and failure behavior; no cloud calls', checks: [] };
const check = (name, passed) => { report.checks.push({ name, passed: !!passed }); assert.ok(passed, name); };
let browser;
try {
  for (const [engineName, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    browser = await engine.launch({ headless: true, ...(engineName === 'chromium' ? {
      executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--no-proxy-server'],
    } : {}) });
    for (const scenario of ['success', 'timeout', 'network', 'denied', 'response', 'cookie', 'unpaired', 'existing', 'invalid', 'javascript-off']) {
      mode = scenario; pairs = 0; sessions = 0; received.length = 0;
      const context = await browser.newContext({ ...devices['iPhone 13'], javaScriptEnabled: scenario !== 'javascript-off' });
      await context.addInitScript(() => {
        const send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function (body) {
          if (typeof body === 'string') window.pairingSubmissions = (window.pairingSubmissions || 0) + 1;
          return send.call(this, body);
        };
      });
      let external = 0;
      const errors = [];
      await context.route('**/*', async route => {
        if (new URL(route.request().url()).origin !== origin) { external++; await route.abort(); }
        else await route.continue();
      });
      const page = await context.newPage(); page.setDefaultTimeout(13000);
      page.on('pageerror', e => errors.push(e.name));
      const token = scenario === 'invalid' ? 'short' : 'A'.repeat(43);
      const fragment = ['existing', 'unpaired'].includes(scenario) ? '' : '#member=' + token;
      await page.goto(origin + '/m027-connect.html' + fragment);
      const name = engineName + ' ' + scenario;
      if (scenario === 'success' || scenario === 'existing') {
        await page.locator('#destination').waitFor();
        check(name + ' reaches workbench route after session check', sessions === 1 && pairs === (scenario === 'success' ? 1 : 0));
      } else if (scenario === 'javascript-off') {
        check(name + ' explains disabled JavaScript', (await page.locator('noscript').innerText()).includes('禁用了 JavaScript'));
        check(name + ' sends no pairing request', pairs === 0 && sessions === 0);
      } else if (scenario === 'invalid') {
        await page.getByText('配对信息不完整', { exact: true }).waitFor();
        check(name + ' rejects malformed capability without request', pairs === 0 && sessions === 0);
      } else if (scenario === 'unpaired') {
        await page.getByText('需要重新配对', { exact: true }).waitFor();
        check(name + ' asks for new scan without authentication write', pairs === 0 && sessions === 1 && !await page.locator('#retry').isVisible());
      } else {
        const message = { timeout: '连接超时', network: '未能连接测试服务', denied: '配对未通过',
          response: '连接暂未完成', cookie: '浏览器未保留登录状态' }[scenario];
        await page.getByText(message, { exact: true }).waitFor();
        // A browser may replay a transport-level failure; count application submissions.
        check(name + ' exposes failure without an automatic application retry', await page.evaluate(() => pairingSubmissions) === 1);
        check(name + ' only checks session after successful pairing', sessions === (scenario === 'cookie' ? 1 : 0));
        if (scenario !== 'denied') {
          check(name + ' offers explicit retry', await page.locator('#retry').isEnabled());
          await page.screenshot({ path: resolve(output, engineName + '-' + scenario + '.png') });
          mode = 'success'; await page.locator('#retry').click();
          await page.locator('#destination').waitFor();
          check(name + ' manual retry recovers', pairs >= 2);
        }
      }
      if (scenario !== 'javascript-off') check(name + ' removes URL fragment', new URL(page.url()).hash === '');
      check(name + ' no external requests or script errors', external === 0 && errors.length === 0);
      check(name + ' pairing body and same-origin headers stay exact', received.every(item =>
        item.body.token === token && Object.keys(item.body).join() === 'token'
        && item.origin === origin && item.requestHeader === '1' && item.contentType === 'application/json'));
      await context.close();
    }
    await browser.close(); browser = null;
  }
  report.passed = true;
} catch (error) {
  report.passed = false; report.error = error.message; process.exitCode = 1;
} finally {
  await browser?.close(); server.closeAllConnections(); await new Promise(done => server.close(done));
  await writeFile(resolve(output, 'connection-behavior-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, error: report.error, report: resolve(output, 'connection-behavior-report.json') }));
}
