import { createRequire } from 'node:module';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from './build.mjs';
import { createFrontendServer } from './serve.mjs';
import { appRoot, hash } from './files.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(resolve(process.env.KDL_TEST_MODULES, 'playwright'));
const manifest = await build();
const output = resolve(appRoot, 'evidence/m008-motion');
await mkdir(output, { recursive: true });
const server = await createFrontendServer({ built: true });
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.KDL_TEST_BROWSER });
const result = { sourceRevision: manifest.sha256, browser: browser.version(), checks: [], network: [], errors: [], apiCalls: [], screenshots: [], limitations: ['桌面Chrome模拟，不是安卓/iPhone真机', '无真实录音、识别、存储或导出', '录屏由实际浏览器生成；抽帧检查使用暂停后的真实动画时间', 'Logo仍为原透明图，高清修复未完成'] };
const check = (name, pass, detail) => result.checks.push({ name, pass: Boolean(pass), detail });
const allowed = new Set(['/', ...Object.keys(manifest.files).map(x => '/' + x)]);
async function setup(context) {
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    const permitted = url.origin === origin && allowed.has(url.pathname) && request.method() === 'GET';
    result.network.push({ path: url.pathname, permitted });
    return permitted ? route.continue() : route.abort();
  });
  await context.addInitScript(() => {
    window.__audit = [];
    const block = name => () => { window.__audit.push(name); throw new Error(name); };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder', 'AudioContext']) window[name] = block(name);
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = block('getUserMedia');
    navigator.sendBeacon = block('sendBeacon');
    if (window.IDBFactory) IDBFactory.prototype.open = block('indexedDB');
    for (const name of ['getItem', 'setItem', 'removeItem', 'clear']) Storage.prototype[name] = block(`storage.${name}`);
  });
  context.on('page', page => {
    page.on('pageerror', error => result.errors.push(error.message));
    page.on('download', () => result.errors.push('unexpected download'));
  });
}
const done = page => page.waitForFunction(() => document.querySelector('.home-shell')?.dataset.introState === 'completed', null, { timeout: 5000 });
const replay = async page => {
  await page.getByTestId('demo-replay').evaluate(el => el.click());
  await page.waitForFunction(() => document.querySelector('.home-shell').dataset.introState === 'running');
};
try {
  const filmed = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', serviceWorkers: 'block', recordVideo: { dir: resolve(output, 'recordings'), size: { width: 390, height: 844 } } });
  await setup(filmed);
  const filmPage = await filmed.newPage();
  await filmPage.goto(origin);
  await done(filmPage);
  await filmPage.waitForTimeout(450);
  check('自动开场播放完成', await filmPage.getByTestId('home-shell').getAttribute('data-intro-state') === 'completed');
  result.apiCalls.push(...await filmPage.evaluate(() => window.__audit));
  const video = filmPage.video();
  await filmed.close();
  await copyFile(await video.path(), resolve(output, 'homepage-intro.webm'));
  result.video = 'homepage-intro.webm';

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', serviceWorkers: 'block' });
  await setup(context);
  const page = await context.newPage();
  await page.goto(origin); await done(page);
  check('播放结束取消全部动画、移除粒子与装饰层', await page.evaluate(() => document.getAnimations().length === 0 && !document.querySelector('.intro-stage') && !document.querySelector('.home-form').inert));
  check('未填写仍禁用GO', await page.getByTestId('start-button').isDisabled());
  await replay(page);
  await page.evaluate(() => document.getAnimations().forEach(a => a.pause()));
  for (const time of [120, 780, 1200, 1600, 1950]) {
    await page.evaluate(time => document.getAnimations().forEach(a => { a.currentTime = time; }), time);
    await page.waitForTimeout(20);
    const geometry = await page.evaluate(() => {
      const measure = selector => { const el = document.querySelector(selector); const r = el.getBoundingClientRect(); return { width: r.width, top: r.top, opacity: Number(getComputedStyle(el).opacity) }; };
      return { logo: measure('.kdl-brand__logo'), disc: measure('.intro-disc'), text: measure('.intro-go'), observer: measure('[data-testid="observer-field"]'), target: measure('[data-testid="target-field"]'), button: measure('.kdl-start__button'), inert: document.querySelector('.home-form').inert };
    });
    if (time === 120) check('先显示大Logo、隐藏输入框与GO字样', geometry.logo.width > 250 && geometry.observer.opacity === 0 && geometry.text.opacity === 0, geometry);
    if (time === 780) check('红色圆盘超出标准大小但实际按钮尺寸不动', geometry.disc.width > 120 && geometry.button.width === 112 && geometry.inert, geometry);
    if (time === 1200) check('按钮落稳后GO字样弹入、Logo已归位', geometry.logo.width === 180 && geometry.text.opacity > .5 && geometry.observer.opacity === 0, geometry);
    if (time === 1600) check('观察者先于观察对象滑入', geometry.observer.opacity > geometry.target.opacity && geometry.target.opacity > 0, geometry);
    const name = `intro-${time}ms.png`;
    await page.screenshot({ path: resolve(output, name) }); result.screenshots.push(name);
  }
  await page.evaluate(() => document.getAnimations().forEach(a => a.play())); await done(page);
  const completed = hash(await page.getByTestId('home-shell').screenshot());
  await replay(page); await page.getByTestId('intro-skip').click();
  check('跳过立即显示完整页且未触发GO', await page.getByTestId('home-shell').getAttribute('data-intro-state') === 'skipped' && await page.getByTestId('home-feedback').isHidden());
  await page.getByTestId('observer-input').evaluate(el => el.blur()); await page.waitForTimeout(200);
  check('完整播放与跳过的最终帧一致', completed === hash(await page.getByTestId('home-shell').screenshot()));
  await replay(page); await page.keyboard.press('Tab');
  check('键盘Tab跳过并聚焦首个字段', await page.getByTestId('home-shell').getAttribute('data-intro-state') === 'keyboard' && await page.getByTestId('observer-input').evaluate(el => el === document.activeElement));
  await page.getByTestId('observer-input').fill('demo'); await page.getByTestId('target-input').fill('蓝3');
  const runs = await page.getByTestId('home-shell').getAttribute('data-intro-runs');
  await page.getByTestId('start-button').click();
  check('填写和GO不重播、不创建观察', runs === await page.getByTestId('home-shell').getAttribute('data-intro-runs') && (await page.getByTestId('home-feedback').textContent()).includes('尚未开始观察'));
  await replay(page); await page.getByTestId('intro-skip').click();
  check('重播不丢失输入且不会提交', await page.getByTestId('observer-input').inputValue() === 'demo' && await page.getByTestId('target-input').inputValue() === '蓝3');
  await replay(page); await page.emulateMedia({ reducedMotion: 'reduce' });
  check('播放中切换减少动态立即清理', await page.waitForFunction(() => document.querySelector('.home-shell').dataset.introState === 'reduced-motion').then(() => true));
  await page.getByTestId('demo-replay').evaluate(el => el.click());
  check('减少动态不重播', await page.getByTestId('intro-stage').count() === 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await replay(page); await page.setViewportSize({ width: 430, height: 844 });
  await page.waitForFunction(() => document.querySelector('.home-shell').dataset.introState === 'resized');
  check('窗口改变安全回退', await page.getByTestId('home-shell').getAttribute('data-intro-state') === 'resized');
  for (const width of [320, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await replay(page); await done(page);
    check(`${width}宽度动画落稳后无溢出`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await replay(page); await done(page);
  check('200%根字号动画完成、输入可用且无横向溢出', await page.evaluate(() => !document.querySelector('.home-form').inert && document.documentElement.scrollWidth <= innerWidth + 1));
  result.apiCalls.push(...await page.evaluate(() => window.__audit));
  await context.close();
  const broken = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await setup(broken);
  await broken.route('**/assets/kdl-logo.png', route => route.abort());
  const fallback = await broken.newPage(); await fallback.goto(origin);
  await fallback.waitForFunction(() => document.querySelector('.home-shell')?.dataset.introState === 'fallback');
  check('Logo失败不困在开屏', await fallback.getByTestId('observer-input').isEditable() && await fallback.getByTestId('intro-skip').isHidden());
  await broken.close();
  check('仅本机静态请求', result.network.every(x => x.permitted));
  check('无录音、API、存储或下载调用', result.apiCalls.length === 0, result.apiCalls);
  check('无脚本异常', result.errors.length === 0, result.errors);
} catch (error) { check('动效测试完整执行', false, error.stack); }
finally {
  await browser.close(); await new Promise(done => server.close(done));
  result.passed = result.checks.every(x => x.pass);
  await writeFile(resolve(output, 'motion-checks.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failed: result.checks.filter(x => !x.pass), sourceRevision: manifest.sha256 }, null, 2));
  if (!result.passed) process.exitCode = 1;
}
