import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, relative, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { sourceFingerprint } from './files.mjs';
import { schemaErrors } from '../../tests/m006/schema-check.mjs';
import { validateLocalInvariants, validateSnapshotTransition } from '../../tests/m006/invariants.mjs';
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(resolve(process.env.KDL_TEST_MODULES ?? 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright')); }
const app = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(app, 'evidence/m010'); await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'kdl-m010-fictional-'));
const browserPath = process.env.KDL_TEST_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const before = await sourceFingerprint();
const report = { kind: 'real-desktop-chrome-indexeddb', checks: [], network: [], browserErrors: [], snapshots: [],
  limits: ['Only fictitious text and explicitly non-audio test bytes', 'No product UI integration, microphone, ASR, playback, ZIP or external API', 'Not Android or iPhone evidence', 'No OS crash, power-loss, storage eviction or user-cleared-site-data guarantee'] };
const check = (name, pass, detail = '') => { report.checks.push({ name, pass: Boolean(pass), detail }); if (!pass) throw new Error(name); };
const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>M010 数据层自动验证</title><body><h1>M010 数据层自动验证</h1><p>虚构数据与非音频测试字节；不是正式课堂页面。</p><pre id="result">自动检查运行中</pre><script type="module" src="/tests/m010/browser-entry.mjs"></script></body></html>';
const allowed = path => /^(data\/(?:generated\/)?[a-z-]+\.mjs|tests\/m010\/(scenarios|browser-entry)\.mjs)$/.test(path);
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'none'; style-src 'none'; img-src 'none'; base-uri 'none'");
  res.setHeader('Permissions-Policy', 'microphone=(), camera=()');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' || !['127.0.0.1:'+server.address().port].includes(req.headers.host)) { res.writeHead(403).end(); return; }
  if (req.url === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(html); return; }
  const path = req.url.slice(1);
  if (!allowed(path)) { res.writeHead(404).end(); return; }
  try { res.setHeader('Content-Type','text/javascript; charset=utf-8'); res.end(await readFile(resolve(app,path))); }
  catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
let context;
async function launch() {
  context = await playwright.chromium.launchPersistentContext(profile, { executablePath: browserPath, headless: true,
    viewport: { width: 1000, height: 780 }, serviceWorkers: 'block' });
  report.browser = context.browser()?.version() ?? 'Chrome persistent context';
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const permitted = url.origin === origin && (url.pathname === '/' || allowed(url.pathname.slice(1)));
    report.network.push({ sameOrigin: url.origin === origin, path: url.origin === origin ? url.pathname : '[external blocked]', permitted });
    return permitted ? route.continue() : route.abort();
  });
  await context.addInitScript(() => {
    const blocked = () => { throw new Error('M010 no media or external APIs'); };
    for (const name of ['fetch','XMLHttpRequest','WebSocket','EventSource','MediaRecorder','AudioContext']) Object.defineProperty(window,name,{value:blocked,configurable:true});
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:blocked,configurable:true});
  });
}
async function pageAtOrigin() {
  const page = await context.newPage();
  page.on('pageerror', e => report.browserErrors.push(e.message));
  await page.goto(origin); await page.waitForFunction(() => window.m010Ready); return page;
}
try {
  await launch(); let page = await pageAtOrigin();
  report.browser = await page.evaluate(() => navigator.userAgent);
  const outcomes = await page.evaluate(() => window.runM010Scenarios());
  for (const outcome of outcomes) check(outcome.name, outcome.pass, outcome.error ?? '');
  // Every actual IDB commit is checked again against the original Node M006 validators.
  const transitions = await page.evaluate(() => window.m010Snapshots);
  for (const { before, after } of transitions) {
    const errors = [...schemaErrors('observation-local', after), ...validateLocalInvariants(after), ...(before ? validateSnapshotTransition(before,after) : [])];
    if (errors.length) throw new Error('Original M006 validator rejected a browser transition: '+errors.join(';'));
  }
  report.validatedTransitions = transitions.length;
  check('所有真实浏览器提交通过原版M006校验', transitions.length > 60);
  await page.evaluate(() => window.seedM010Persistent());
  const baseline = await page.evaluate(() => window.readM010Persistent());
  await page.reload(); await page.waitForFunction(() => window.m010Ready);
  check('刷新后快照和原始测试字节一致', JSON.stringify(await page.evaluate(() => window.readM010Persistent())) === JSON.stringify(baseline));
  await page.close(); page = await pageAtOrigin();
  check('关闭页面后重新打开可恢复', JSON.stringify(await page.evaluate(() => window.readM010Persistent())) === JSON.stringify(baseline));
  await context.close(); context = null; await launch(); page = await pageAtOrigin();
  check('关闭整个浏览器后用同一测试配置重新启动可恢复', JSON.stringify(await page.evaluate(() => window.readM010Persistent())) === JSON.stringify(baseline));
  // Actual concurrent pages share the same origin/database; no shared JS instance.
  const second = await pageAtOrigin();
  await Promise.all([page.evaluate(() => window.prepareM010Concurrent()), second.evaluate(() => window.prepareM010Concurrent())]);
  const concurrency = await Promise.all([page.evaluate(() => window.concurrentM010()), second.evaluate(() => window.concurrentM010())]);
  check('两页面同时归档同一条只提交一次', concurrency.every(x => x.count === 2) && concurrency.filter(x => x.replayed).length === 1);
  await page.evaluate(() => window.seedDifferentM010());
  await Promise.all([page.evaluate(() => window.prepareDifferentM010(0)),second.evaluate(() => window.prepareDifferentM010(1))]);
  await Promise.all([page.evaluate(() => window.differentM010()),second.evaluate(() => window.differentM010())]);
  check('两页面同时归档不同记录不丢更新且顺序正确',await page.evaluate(() => window.readDifferentM010()));
  await second.close();
  await context.setOffline(true);
  check('断网期间仍能回读已保存记录', (await page.evaluate(() => window.readM010Persistent())).snapshot.records.length===2);
  await context.setOffline(false);
  check('缺失字节拒绝回读且不改写既有原文', await page.evaluate(() => window.damageM010('missing')));
  check('同长度字节篡改被SHA256校验拒绝', await page.evaluate(() => window.damageM010('corrupt')));
  check('保存后回读发生缺失/篡改时不释放前台、不产生正式记录', await page.evaluate(() => window.damageUnverifiedM010()));
  check('浏览器只读回读失败向调用者报告失败', await page.evaluate(() => window.readFailureM010()));
  check('浏览器空间不足注入会中止事务且原记录不变', await page.evaluate(() => window.quotaM010()));
  check('结束后刷新保留结束状态和修订历史', await page.evaluate(() => window.finishM010()));
  await page.reload(); await page.waitForFunction(() => window.m010Ready);
  check('刷新后的已结束会话不能重新采集', await page.evaluate(() => window.endedM010()));
  check('未发生外网请求', report.network.every(x => x.permitted && x.sameOrigin));
  check('未出现未处理浏览器错误', report.browserErrors.length === 0);
  const after = await sourceFingerprint(); check('M009正式前端源文件指纹保持一致', before.sha256 === after.sha256);
  report.frontendSha256 = after.sha256;
  await page.evaluate(text => { document.querySelector('#result').textContent = text; }, report.checks.map(c => `通过：${c.name}`).join('\n'));
  await page.screenshot({ path: resolve(output,'browser-results.png'), fullPage:true });
  report.result = 'PASSED';
} catch (error) {
  report.result = 'FAILED'; report.failure = error.message; process.exitCode = 1;
} finally {
  await context?.close(); await new Promise(done => server.close(done));
  report.profile = profile; report.checkedAt = new Date().toISOString();
  const { readdir } = await import('node:fs/promises');
  async function fingerprints(directory) {
    const result = {};
    for (const entry of await readdir(directory,{withFileTypes:true})) {
      const file = join(directory,entry.name);
      if(entry.isDirectory()) Object.assign(result,await fingerprints(file));
      else result[relative(app,file).replaceAll('\\','/')] = createHash('sha256').update(await readFile(file)).digest('hex');
    }
    return result;
  }
  report.dataSources = await fingerprints(join(app,'data'));
  report.testSources = await fingerprints(join(app,'tests/m010'));
  report.runnerSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
  await writeFile(resolve(output,'browser-results.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({ result: report.result, passed: report.checks.filter(c => c.pass).length, failure: report.failure, output },null,2));
}
