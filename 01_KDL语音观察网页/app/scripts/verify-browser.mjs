import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from './build.mjs';
import { createFrontendServer } from './serve.mjs';
import { appRoot, hash } from './files.mjs';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch {
  if (!process.env.KDL_TEST_MODULES) throw new Error('请设置KDL_TEST_MODULES为本机Playwright依赖目录；不自动联网下载');
  playwright = require(resolve(process.env.KDL_TEST_MODULES, 'playwright'));
}
const manifest = await build();
const output = resolve(appRoot, 'evidence/m008-motion');
await mkdir(output, { recursive: true });
const server = await createFrontendServer({ built: true });
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await playwright.chromium.launch({ headless: true, ...(process.env.KDL_TEST_BROWSER ? { executablePath: process.env.KDL_TEST_BROWSER } : {}) });
const results = { kind: 'desktop-browser-emulation-only', browser: await browser.version(), sourceRevision: manifest.sha256, checks: [], screenshots: [], network: [], apiCalls: [], consoleErrors: [], limitations: ['非安卓或iPhone真机', '未接入后端、录音、ASR、持久化或导出', '不证明云函数已部署', 'Logo仍为原透明资产；高清修复未完成'] };
const check = (name, pass, details) => results.checks.push({ name, pass: Boolean(pass), details });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const approvedPaths = new Set(Object.keys(manifest.files).map(name => '/' + name));
  approvedPaths.add('/'); approvedPaths.add('/favicon.ico');
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    const permitted = url.origin === origin && approvedPaths.has(url.pathname) && request.method() === 'GET';
    results.network.push({ path: url.pathname, sameOrigin: url.origin === origin, method: request.method(), permitted });
    return permitted ? route.continue() : route.abort('blockedbyclient');
  });
  await context.addInitScript(() => {
    window.__m008Audit = [];
    const blocked = name => function () { window.__m008Audit.push(name); throw new Error(`M008不允许此能力：${name}`); };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder', 'AudioContext', 'webkitAudioContext']) {
      Object.defineProperty(window, name, { configurable: true, value: blocked(name) });
    }
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: blocked('getUserMedia') });
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: blocked('sendBeacon') });
    if (window.IDBFactory) IDBFactory.prototype.open = blocked('indexedDB.open');
    for (const name of ['getItem', 'setItem', 'removeItem', 'clear']) Storage.prototype[name] = blocked(`storage.${name}`);
    Object.defineProperty(document, 'cookie', { configurable: true, get() { window.__m008Audit.push('cookie.read'); return ''; }, set() { window.__m008Audit.push('cookie.write'); } });
  });
  const page = await context.newPage();
  let downloads = 0;
  page.on('download', () => downloads++);
  page.on('pageerror', error => results.consoleErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') results.consoleErrors.push(message.text()); });
  const response = await page.goto(origin);
  await page.getByTestId('home-shell').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const headers = response.headers();
  check('实际HTTP响应禁止连接与麦克风', headers['content-security-policy']?.includes("connect-src 'none'") && headers['permissions-policy']?.includes('microphone=()'));
  check('初始空值GO禁用', await page.getByTestId('start-button').isDisabled());
  check('两个输入有稳定可访问名称', await page.getByLabel('观察者', { exact: true }).count() === 1 && await page.getByLabel('观察对象', { exact: true }).count() === 1);

  for (const width of [320, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    const metrics = await page.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth, shellWidth: document.querySelector('[data-testid="home-shell"]').getBoundingClientRect().width }));
    check(`视口${width}无横向溢出`, metrics.documentWidth <= width + 1 && metrics.shellWidth <= Math.min(width, 430) + 1, metrics);
    const filename = `homepage-empty-${width}.png`;
    await page.screenshot({ path: resolve(output, filename), fullPage: true });
    results.screenshots.push(filename);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  check('同版本390空态截图回归一致', hash(await page.screenshot({ fullPage: true })) === hash(await readFile(resolve(output, 'homepage-empty-390.png'))));
  check('减少动态偏好生效', await page.getByTestId('start-button').evaluate(el => getComputedStyle(el).transitionDuration === '0s'));
  await page.getByTestId('observer-input').focus();
  await page.keyboard.type('demo');
  await page.keyboard.press('Tab');
  check('键盘按字段顺序移动', await page.getByTestId('target-input').evaluate(el => el === document.activeElement));
  const focused = await page.getByTestId('target-input').evaluate(el => ({ outlineStyle: getComputedStyle(el).outlineStyle, outlineWidth: getComputedStyle(el).outlineWidth, boxShadow: getComputedStyle(el).boxShadow }));
  check('键盘焦点可见', focused.outlineStyle !== 'none' && parseFloat(focused.outlineWidth) >= 2, focused);
  await page.keyboard.type('蓝3');
  check('填写后GO可用', await page.getByTestId('start-button').isEnabled());
  check('填入后占位符隐藏', !(await page.getByTestId('observer-input').evaluate(el => el.matches(':placeholder-shown'))));
  await page.getByTestId('home-shell').screenshot({ path: resolve(output, 'homepage-filled-390.png') });
  results.screenshots.push('homepage-filled-390.png');
  await page.getByTestId('start-button').focus();
  await page.keyboard.press('Enter');
  check('GO只给预览提示不进入观察', page.url() === origin + '/' && (await page.getByTestId('home-shell').innerText()).includes('尚未开始观察'));

  const tools = page.getByTestId('demo-panel').locator('details');
  if (!(await tools.getAttribute('open'))) await tools.locator('summary').click();
  await page.getByTestId('demo-error').click();
  check('错误模拟有文字与字段关联', await page.getByTestId('observer-input').getAttribute('aria-invalid') === 'true');
  await page.getByTestId('home-shell').screenshot({ path: resolve(output, 'homepage-error-390.png') });
  results.screenshots.push('homepage-error-390.png');
  await page.getByTestId('demo-busy').click();
  check('忙碌模拟禁用GO', await page.getByTestId('start-button').isDisabled());
  await page.getByTestId('demo-reset').click();
  check('重置回空值，不创建会话', await page.getByTestId('observer-input').inputValue() === '' && await page.getByTestId('start-button').isDisabled());

  await page.getByTestId('observer-input').fill('<img src=x onerror=alert(1)>');
  await page.getByTestId('target-input').fill('虚构对象');
  await page.getByTestId('start-button').click();
  check('输入不作为HTML执行', await page.locator('img[src="x"]').count() === 0);
  await page.getByTestId('demo-filled').click();
  const geometry = await page.evaluate(() => {
    const field = document.querySelector('[data-testid="observer-input"]');
    const button = document.querySelector('[data-testid="start-button"]');
    return { fieldRadius: getComputedStyle(field).borderRadius, fieldHeight: field.getBoundingClientRect().height, goWidth: button.getBoundingClientRect().width, goHeight: button.getBoundingClientRect().height };
  });
  check('主要控件遵循V4尺寸', geometry.fieldRadius === '30px' && geometry.fieldHeight >= 60 && geometry.goWidth === 112 && geometry.goHeight >= 112, geometry);
  await page.evaluate(() => {
    const elements = [...document.querySelectorAll('body *')];
    const sizes = elements.map(el => ({ el, size: parseFloat(getComputedStyle(el).fontSize), line: parseFloat(getComputedStyle(el).lineHeight) }));
    document.documentElement.style.fontSize = '200%';
    for (const { el, size, line } of sizes) { el.style.fontSize = `${size * 2}px`; if (Number.isFinite(line)) el.style.lineHeight = `${line * 2}px`; }
  });
  check('文字放大200%无页面横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  check('文字放大200%时GO扩容且文字在按钮内', await page.getByTestId('start-button').evaluate(el => {
    const bounds = el.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(el); const text = range.getBoundingClientRect();
    return bounds.width > 112 && bounds.width === bounds.height && text.left >= bounds.left && text.right <= bounds.right && text.top >= bounds.top && text.bottom <= bounds.bottom;
  }));
  await page.screenshot({ path: resolve(output, 'homepage-text-200.png'), fullPage: true });
  results.screenshots.push('homepage-text-200.png');
  results.apiCalls = await page.evaluate(() => window.__m008Audit);
  check('无麦克风API网络或持久化调用', results.apiCalls.length === 0, results.apiCalls);
  check('无下载行为', downloads === 0, downloads);
  check('仅加载自身静态资源', results.network.every(item => item.permitted));
  check('浏览器无脚本或策略错误', results.consoleErrors.length === 0, results.consoleErrors);
  await context.close();
} catch (error) {
  check('浏览器验收脚本完整执行', false, `${error.name}: ${error.message}`);
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
  results.passed = results.checks.every(item => item.pass);
  await writeFile(resolve(output, 'browser-checks.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify({ passed: results.passed, checks: results.checks.length, failed: results.checks.filter(item => !item.pass), report: resolve(output, 'browser-checks.json') }, null, 2));
  if (!results.passed) process.exitCode = 1;
}
