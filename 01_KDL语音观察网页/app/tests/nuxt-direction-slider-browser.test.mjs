import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const component = 'frontend-pilot/src/components/DirectionSlider.vue';
const motion = 'frontend-pilot/src/motion/direction-slider.ts';
const styles = 'frontend/fusion-card-review.css';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

const fixture = `
import {createApp,h,nextTick,ref} from 'vue';
import DirectionSlider from './frontend-pilot/src/components/DirectionSlider.vue';
const value=ref('neutral'),readonly=ref(false),shown=ref(true),changes=[];
const app=createApp({setup(){return()=>h('main',{'data-testid':'fictional-slider-fixture'},[
 h('h1','虚构组件交互检查'),h('p','仅检查方向控件，不是课堂模型判断。'),
 shown.value?h(DirectionSlider,{id:'fictional-direction',title:'虚构组件',modelValue:value.value,disabled:readonly.value,'onUpdate:modelValue':next=>{changes.push(next);value.value=next;}}):null,
 h('output',{'data-testid':'fictional-value'},value.value)
]);}});
window.__directionFixture={setValue:async next=>{value.value=next;await nextTick();},setReadonly:async next=>{readonly.value=next;await nextTick();},
 unmount:async()=>{window.__retiredDirection={rail:document.querySelector('.rail'),thumb:document.querySelector('.thumb'),checkbox:document.querySelector('.fusion-unable input')};shown.value=false;await nextTick();},
 remount:async()=>{shown.value=true;await nextTick();},state:()=>({value:value.value,readonly:readonly.value,shown:shown.value,changes:[...changes]})};
app.mount('#app');
`;

function installProbe() {
  const raf = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window), Resize = window.ResizeObserver;
  const frames = new Set(), observers = new Set(), pointers = [];
  window.requestAnimationFrame = callback => { let id; id = raf(time => { frames.delete(id); callback(time); }); frames.add(id); return id; };
  window.cancelAnimationFrame = id => { frames.delete(id); cancel(id); };
  window.ResizeObserver = class extends Resize {
    observe(...args) { observers.add(this); return super.observe(...args); }
    disconnect() { observers.delete(this); return super.disconnect(); }
  };
  for (const name of ['pointerdown', 'pointerup']) document.addEventListener(name, event => {
    if (event.target instanceof Element && event.target.closest('.fusion-direction')) pointers.push({ type: name, trusted: event.isTrusted, id: event.pointerId });
  }, true);
  window.__directionProbe = { snapshot: () => ({ pendingFrames: frames.size, observers: observers.size, pointers: [...pointers] }) };
}

test('production Vue direction slider retains native pointer keyboard readonly and disposal behavior in an isolated fictional component app', { timeout: 120000 }, async t => {
  const output = resolve(root, process.env.KDL_NUXT_DIRECTION_SLIDER_EVIDENCE || 'evidence/nuxt-direction-slider-browser-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { scope: 'ISOLATED_PRODUCTION_VUE_DIRECTION_SLIDER_COMPONENT', completed: false,
    boundary: 'Actual production DirectionSlider.vue and its TypeScript motion helper in a separate fictional test application, bundled locally with installed Vue/compiler/esbuild. This is not the Nuxt classroom review journey; no model judgment, account, real material, microphone, storage migration, API, external supplier, fee, physical phone or user acceptance is exercised.',
    checkedAt: new Date().toISOString(), sourceHashes: {}, checks: [], errors: [], external: [], unexpectedRequests: [], screenshots: [] };
  const check = (name, passed, detail) => { report.checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); assert.ok(passed, name); };
  for (const file of [component, motion, styles]) report.sourceHashes[file] = sha(await readFile(resolve(root, file)));
  report.testSourceSha256 = sha(await readFile(fileURLToPath(import.meta.url)));
  const bundle = await build({ absWorkingDir: root, stdin: { contents: fixture, resolveDir: root, sourcefile: 'fictional-direction-slider-fixture.ts', loader: 'ts' }, bundle: true, write: false,
    format: 'esm', platform: 'browser', target: 'es2022', metafile: true, define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
    plugins: [{ name: 'production-vue-component', setup(builder) { builder.onLoad({ filter: /\.vue$/ }, async args => {
      assert.equal(resolve(args.path), resolve(root, component), 'only the declared production component is compiled');
      const { descriptor, errors } = parse(await readFile(args.path, 'utf8'), { filename: args.path }); assert.deepEqual(errors, []);
      const compiled = compileScript(descriptor, { id: 'fictional-direction-component', inlineTemplate: true, genDefaultAs: '__component' });
      return { contents: compiled.content + '\nexport default __component;', loader: 'ts', resolveDir: dirname(args.path) };
    }); } }],
  });
  const javascript = bundle.outputFiles[0].contents;
  report.bundleSha256 = sha(javascript); report.bundleInputs = Object.keys(bundle.metafile.inputs).sort();
  const css = await readFile(resolve(root, styles));
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/fixture.css"><style>html,body{height:100%;margin:0;overflow:hidden;font-family:system-ui,"Microsoft YaHei",sans-serif;background:#f7f8f6}*{box-sizing:border-box}main{padding:24px;max-width:430px;margin:auto}h1{font-size:18px}p,output{font-size:13px}output{display:block;padding-top:16px}</style><title>Fictional direction component</title><body><div id="app"></div><script type="module" src="/fixture.js"></script></body></html>';
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://fictional.invalid').pathname;
    const files = { '/': ['text/html; charset=utf-8', html], '/fixture.js': ['text/javascript; charset=utf-8', javascript], '/fixture.css': ['text/css; charset=utf-8', css] }, file = files[pathname];
    if (request.method !== 'GET' || !file) { report.unexpectedRequests.push({ method: request.method, path: pathname }); response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': file[0], 'cache-control': 'no-store' }); response.end(file[1]);
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port, require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server', '--disable-background-networking'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', serviceWorkers: 'block' });
  t.after(() => context.close()); await context.addInitScript(installProbe);
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin && request.method() === 'GET') return route.continue();
    report.external.push({ origin: url.origin, path: url.pathname, method: request.method() }); return route.abort();
  });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  const thumb = page.getByTestId('fictional-direction'), checkbox = page.getByTestId('fictional-direction-unavailable');
  const state = () => page.evaluate(() => ({ ...window.__directionFixture.state(), probe: window.__directionProbe.snapshot(), root: document.querySelector('.direction') ? { ...document.querySelector('.direction').dataset } : null }));
  async function settle(position) { await page.waitForFunction(p => { const node = document.querySelector('.direction'); return node && Math.abs(Number(node.dataset.position) - p) < .0002 && Math.abs(Number(node.dataset.scale) - 1) < .001 && Math.abs(Number(node.dataset.lift)) < .02; }, position, { polling: 30 }); }
  async function setValue(value, position) { await page.evaluate(value => window.__directionFixture.setValue(value), value); await settle(position); }
  async function pointerTarget(position, finish = true) {
    const rail = await page.locator('.rail').boundingBox(), handle = await thumb.boundingBox(); assert.ok(rail && handle);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
    await page.mouse.move(rail.x + 4 + handle.width / 2 + (rail.width - handle.width - 8) * position, rail.y + rail.height / 2, { steps: 12 });
    if (finish) { await page.mouse.up(); await settle(position); }
  }
  async function screenshot(name) { const file = resolve(output, name); await page.screenshot({ path: file }); report.screenshots.push(name); }
  try {
    await page.goto(origin); await thumb.waitFor(); await settle(.5); report.browser = await page.evaluate(() => navigator.userAgent);
    check('production component initially displays neutral with the original three labels and accessible slider bounds', await thumb.getAttribute('aria-valuenow') === '0' && await thumb.getAttribute('aria-valuemin') === '-1' && await thumb.getAttribute('aria-valuemax') === '1' && await page.locator('.tick').allTextContents().then(values => values.join('/') === '反/中/正'));
    for (const [key, value, position, color, label] of [['Home','reverse',0,'201,52,48','反向'],['ArrowRight','neutral',.5,'21,94,239','中性'],['End','support',1,'36,134,65','正向']]) {
      await thumb.focus(); await page.keyboard.press(key); await settle(position); const current = await state();
      check('keyboard ' + key + ' preserves ' + value + ' business value and original color', current.value === value && current.root.color === color && await thumb.getAttribute('aria-valuetext') === label);
    }
    await page.keyboard.press('ArrowRight'); await settle(1); check('keyboard movement beyond the support endpoint remains clamped', (await state()).value === 'support' && await thumb.getAttribute('aria-valuenow') === '1');
    await setValue('neutral', .5); await pointerTarget(1, false);
    await page.waitForFunction(() => Number(document.querySelector('.direction').dataset.scale) > 1.08, undefined, { polling: 30 });
    check('actual native pointer hold retains the 1.14 spring enlargement', Number((await state()).root.scale) > 1.08);
    await page.mouse.up(); await settle(1); check('native pointer drag commits support and crosses a visible tick', (await state()).value === 'support' && Number((await state()).root.tickCount) >= 1);
    await pointerTarget(0); check('native pointer drag can cross all the way back to reverse', (await state()).value === 'reverse' && (await state()).root.color === '201,52,48');
    await pointerTarget(.5); check('native pointer drag snaps to neutral in the middle', (await state()).value === 'neutral' && (await state()).root.color === '21,94,239');
    const trusted = (await state()).probe.pointers; check('pointer interactions came from native browser input', trusted.length >= 6 && trusted.every(event => event.trusted), trusted);
    await thumb.focus(); await page.keyboard.press('End'); await settle(1); await checkbox.check();
    await page.waitForFunction(() => window.__directionFixture.state().value === 'not_evaluable');
    check('unable-to-evaluate is independent and disables direction while keeping its checkbox available', await thumb.isDisabled() && await checkbox.isEnabled() && await checkbox.isChecked());
    await checkbox.uncheck(); await settle(1); check('cancelling unable-to-evaluate restores the original support direction', (await state()).value === 'support' && await thumb.isEnabled());
    await setValue('neutral', .5); const beforeReadonly = (await state()).changes.length; await pointerTarget(1, false);
    await page.evaluate(() => window.__directionFixture.setReadonly(true)); await page.mouse.up(); await settle(.5);
    const readonlyState = await state();
    check('readonly arriving during native drag cancels ownership without emitting a changed judgment', readonlyState.changes.length === beforeReadonly && readonlyState.value === 'neutral' && await thumb.isDisabled() && await checkbox.isDisabled() && await page.locator('.fusion-direction').evaluate(node => node.inert));
    await page.keyboard.press('End'); await page.mouse.click(30, 190);
    check('readonly input cannot alter the bound value', (await state()).changes.length === beforeReadonly && (await state()).value === 'neutral');
    await page.evaluate(() => window.__directionFixture.setReadonly(false)); await thumb.focus(); await page.keyboard.press('End'); await settle(1);
    check('explicitly leaving readonly restores keyboard operation', (await state()).value === 'support' && await checkbox.isEnabled());
    await setValue('neutral', .5); await pointerTarget(1, false); const beforeUnmount = (await state()).changes.length;
    await page.evaluate(() => window.__directionFixture.unmount()); await page.mouse.up();
    await page.waitForFunction(() => window.__directionProbe.snapshot().pendingFrames === 0 && window.__directionProbe.snapshot().observers === 0, undefined, { polling: 30 });
    check('unmount during a native drag removes its component and releases motion observers and frames', await thumb.count() === 0 && (await state()).probe.observers === 0 && (await state()).probe.pendingFrames === 0);
    await page.evaluate(() => { const old = window.__retiredDirection; old.thumb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); old.checkbox.checked = true; old.checkbox.dispatchEvent(new Event('change', { bubbles: true })); });
    check('retired component nodes cannot emit a late value after unmount', (await state()).changes.length === beforeUnmount);
    await page.evaluate(() => window.__directionFixture.remount()); await thumb.waitFor(); await settle(.5);
    check('remount uses the same retained neutral value without another user change', (await state()).value === 'neutral' && (await state()).changes.length === beforeUnmount);
    for (const width of [320,390,430]) {
      await page.setViewportSize({ width, height: 844 });
      check('original direction and unavailable controls remain reachable at ' + width + 'px', await thumb.isVisible() && await checkbox.isVisible() && await page.evaluate(() => { const box = document.querySelector('.fusion-direction').getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight && document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1; }));
      await screenshot('direction-' + width + '.png');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' }); await setValue('neutral', .5); const beforeTick = Number((await state()).root.tickCount || 0);
    await pointerTarget(1, false); const heldReduced = await state(); await page.mouse.up(); await settle(1);
    check('actual reduced-motion preference skips spring and tick animation but preserves pointer value', heldReduced.root.scale === '1.0000' && heldReduced.root.lift === '0.000' && Number((await state()).root.tickCount || 0) === beforeTick && (await state()).value === 'support' && await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
    await thumb.focus(); await page.keyboard.press('Home'); await settle(0);
    check('reduced-motion keyboard keeps the same reverse business value and leaves no frames', (await state()).value === 'reverse' && (await state()).probe.pendingFrames === 0);
    await screenshot('direction-reduced-motion.png');
    check('fixture issued no foreign request API mutation or browser error', report.errors.length === 0 && report.external.length === 0 && report.unexpectedRequests.length === 0);
    report.completed = true;
  } catch (error) { report.error = error.message; await screenshot('failure.png').catch(() => {}); throw error; }
  finally {
    report.finalState = await state().catch(() => null);
    await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n'); t.diagnostic(output);
  }
});
