import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r5');
await mkdir(resolve(output, 'screenshots'), { recursive: true });
await mkdir(resolve(output, 'recordings'), { recursive: true });
const fingerprint = await sourceFingerprint();
const report = { startedAt: new Date().toISOString(), sourceFingerprint: fingerprint.sha256, sourceFiles: fingerprint.files, checks: [], screenshots: [], videos: [], network: [], capabilities: [], errors: [], limitations: ['Fictitious memory adapter only; actual reload clears all demo state.', 'Desktop Chrome emulation, not Android or iPhone hardware or a real virtual keyboard.', 'No microphone, ASR, real API, backend, external network, persistent sessions or exports.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass: Boolean(pass), details }); if (!pass) console.error('FAIL', name, details); };
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
report.browser = await browser.version();
const contexts = [], pages = [];
async function makePage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block', ...options }); contexts.push(context);
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    const allowed = url.origin === origin && (url.pathname === '/' || url.pathname === '/favicon.ico' || Object.hasOwn(fingerprint.files, url.pathname.slice(1))) && req.method() === 'GET';
    report.network.push({ path: url.pathname, sameOrigin: url.origin === origin, allowed, method: req.method() });
    return allowed ? route.continue() : route.abort();
  });
  await context.addInitScript(() => {
    window.__m011Calls = [];
    const blocked = name => function () { window.__m011Calls.push(name); throw new Error(`Forbidden demo capability ${name}`); };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder', 'Audio', 'AudioContext']) Object.defineProperty(window, name, { configurable: true, value: blocked(name) });
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = blocked('microphone');
    if (window.IDBFactory) IDBFactory.prototype.open = blocked('database');
    for (const name of ['getItem', 'setItem', 'removeItem', 'clear']) Storage.prototype[name] = blocked(`storage.${name}`);
    for (const name of ['share', 'sendBeacon']) Object.defineProperty(navigator, name, { configurable: true, value: blocked(name) });
    HTMLMediaElement.prototype.play = blocked('media.play');
    URL.createObjectURL = blocked('objectURL');
  });
  const page = await context.newPage(); pages.push(page); page.setDefaultTimeout(9000);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') report.errors.push(msg.text()); });
  page.on('download', () => report.capabilities.push('download'));
  return page;
}
const by = (page, id) => page.getByTestId(id);
const phase = (page, value) => page.waitForFunction(value => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === value, value);
async function go(page, scenario) { report.capabilities.push(...await page.evaluate(() => window.__m011Calls || [])); await page.goto(`${origin}/m011.html?scenario=${scenario}`); await by(page, 'page-viewport').waitFor(); }
async function shot(page, name) { const file = `screenshots/${name}.png`; await page.screenshot({ path: resolve(output, file) }); report.screenshots.push(file); }
async function settledDialog(page) { await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open'); }
const dialogCount = page => page.locator('dialog').count();
const press = locator => locator.evaluate(node => node.click());
async function open(page, id = 'edit-1') { await by(page, id).click(); await settledDialog(page); }
const outside = { x: 8, y: 220 };

try {
  const page = await makePage();
  await go(page, 'empty'); await phase(page, 'empty');
  check('launch / empty prevents Go', await by(page, 'start-button').isDisabled());
  await by(page, 'observer-input').fill('虚构观察者'); check('one missing field prevents Go', await by(page, 'start-button').isDisabled());
  await by(page, 'target-input').fill('虚构蓝3'); await shot(page, 'home-filled-390');
  await press(by(page, 'start-button'));
  check('saving stays on home with locked input', await by(page, 'home-shell').count() === 1 && await by(page, 'observer-input').getAttribute('readonly') !== null);
  await press(by(page, 'start-button')); await phase(page, 'observing');
  const firstId = await by(page, 'observation-page').getAttribute('data-session-id');
  check('double Go makes one class', /：1 场/.test(await by(page, 'm011-retained').innerText()));
  check('mock session empty preserves counts and offers simulated recording', /0 条记录 · 0 条待处理/.test(await by(page, 'observation-summary').innerText()) && await by(page, 'record-button').isEnabled());
  await shot(page, 'observing-empty-390');
  await press(by(page, 'm011-recover')); await phase(page, 'observing');
  check('simulated reopen preserves identity without new-class transition', await by(page, 'observation-page').getAttribute('data-session-id') === firstId && await by(page, 'flight-layer').count() === 0);
  await press(by(page, 'end-observation'));
  check('end waits for readback', await by(page, 'new-class').count() === 0 && await by(page, 'end-observation').isDisabled());
  await phase(page, 'ended'); await by(page, 'export-panel').waitFor(); await shot(page, 'ended-390'); check('end opens the save page', await by(page, 'export-ledger').isVisible()); await by(page, 'export-close').click();
  await press(by(page, 'new-class')); await by(page, 'observer-input').fill('虚构观察者'); await by(page, 'target-input').fill('虚构红5');
  await press(by(page, 'start-button')); await phase(page, 'observing');
  check('next class isolated with previous class preserved', await by(page, 'observation-page').getAttribute('data-session-id') !== firstId && /：2 场 · 已结束 1 场/.test(await by(page, 'm011-retained').innerText()));
  await page.goto(`${origin}/m011.html`); await phase(page, 'empty');
  check('actual reload is explicitly nonpersistent', /：0 场/.test(await by(page, 'm011-retained').innerText()));

  for (const scenario of ['start-error', 'unconfirmed']) {
    await go(page, scenario); await phase(page, scenario); await shot(page, scenario);
    check(`${scenario} keeps input on home`, await by(page, 'observer-input').inputValue() === '虚构观察者' && await by(page, 'observation-page').count() === 0);
    await press(by(page, 'start-button')); await phase(page, 'observing');
    check(`${scenario} retry has one class`, /：1 场/.test(await by(page, 'm011-retained').innerText()));
  }
  await go(page, 'resumed'); await phase(page, 'resumed'); await shot(page, 'resumed-unstarted');
  check('unstarted recovery locks original context', await by(page, 'observer-input').getAttribute('readonly') !== null);
  await press(by(page, 'start-button')); await phase(page, 'observing');
  check('unstarted recovery reuses class', await by(page, 'observation-page').getAttribute('data-session-id') === 'fictional-class-1');
  for (const scenario of ['end-error', 'end-unconfirmed']) {
    await go(page, scenario); await phase(page, 'observing'); await press(by(page, 'end-observation')); await phase(page, scenario); await shot(page, scenario);
    check(`${scenario} cannot start next class`, await by(page, 'new-class').count() === 0);
    await press(by(page, 'session-retry')); await phase(page, 'ended');
    check(`${scenario} checks confirmed result before next class`, await by(page, 'new-class').count() === 1);
  }
  for (const [scenario, text] of [['records', '3 条记录'], ['pending', '2 条待处理'], ['issues', '1 项需检查']]) {
    await go(page, scenario); await phase(page, 'observing');
    check(`${scenario} is preserved and blocks end without mock records`, (await by(page, 'observation-summary').innerText()).includes(text) && await by(page, 'end-observation').isDisabled() && await page.locator('.obs-record-card').count() === 0);
    await shot(page, `recovery-${scenario}`);
  }
  for (const scenario of ['ambiguous', 'recovery-error']) {
    await go(page, scenario); await phase(page, 'recovery-error'); await shot(page, scenario);
    check(`${scenario} blocks Go and permits recheck`, await by(page, 'start-button').isDisabled() && await by(page, 'home-retry').isVisible());
    await press(by(page, 'home-retry')); await phase(page, 'recovery-error');
  }
  await go(page, 'recovering'); await phase(page, 'recovering'); await shot(page, 'recovering');
  check('recovering blocks start before inspection', await by(page, 'start-button').isDisabled());
  await phase(page, 'empty');
  await go(page, 'saving'); await phase(page, 'saving'); await shot(page, 'saving');
  check('saving gives visible feedback', /正在保存课堂/.test(await by(page, 'home-feedback').innerText())); await phase(page, 'observing');

  await go(page, 'editor'); await open(page);
  const geometry = await page.locator('dialog').evaluate(node => ({ card: node.getBoundingClientRect().toJSON(), save: node.querySelector('button').getBoundingClientRect().toJSON(), editor: node.querySelector('textarea').getBoundingClientRect().toJSON(), buttons: node.firstElementChild.querySelectorAll('button').length, textSize: getComputedStyle(node.querySelector('textarea')).fontSize }));
  check('reference proportions: 58 percent canvas and 0.92 aspect', Math.abs(geometry.card.width / 390 - .58) < .01 && Math.abs(geometry.card.width / geometry.card.height - .92) < .01, geometry);
  check('two circular controls plus textarea, without old title and hints', geometry.buttons === 2 && geometry.save.width >= 48 && geometry.save.height >= 48 && await page.getByRole('button', { name: '关闭弹层' }).count() === 0 && await page.locator('dialog .obs-dialog-description').count() === 0);
  await shot(page, 'editor-390');
  const original = await by(page, 'observation-text-editor').inputValue();
  await by(page, 'observation-text-editor').fill('尚未保存的虚构草稿');
  await page.mouse.move(outside.x, outside.y); await page.mouse.down();
  check('outside down keeps editor open', await dialogCount(page) === 1);
  await page.mouse.move(outside.x + 2, outside.y + 2);
  check('small pointer jitter keeps editor open', await dialogCount(page) === 1);
  await page.mouse.up(); check('outside up closes immediately without save', await dialogCount(page) === 0 && (await by(page, 'record-1').innerText()).includes(original));
  await open(page); check('outside dismissal discards uncommitted editor text', await by(page, 'observation-text-editor').inputValue() === original);
  const rect = await by(page, 'observation-text-editor').boundingBox();
  await page.mouse.move(rect.x + 30, rect.y + 50); await page.mouse.down(); await page.mouse.move(8, rect.y + 50); await page.mouse.up();
  check('selection starting inside stays open when dragged outside', await dialogCount(page) === 1);
  await by(page, 'observation-text-editor').fill('   '); check('blank text disables save check', await by(page, 'save-record-text').isDisabled());
  await by(page, 'observation-text-editor').fill('虚构蓝3完成传球。\n修订说明保留换行。');
  await by(page, 'observation-text-editor').focus(); await page.keyboard.press('Shift+Tab');
  check('keyboard reaches the save check', await by(page, 'save-record-text').evaluate(node => node === document.activeElement));
  await page.keyboard.press('Enter'); check('keyboard save closes editor and shows edited text', await dialogCount(page) === 0 && (await by(page, 'record-1').innerText()).includes('修订说明保留换行。'));
  await open(page, 'details-1');
  check('original and appended revision remain visible in renamed reader', (await page.locator('dialog').innerText()).includes(original) && (await page.locator('dialog').innerText()).includes('虚构蓝3完成传球。') && await page.getByRole('button', { name: '查看第 1 条原文修订', exact: true }).count() === 1);
  await shot(page, 'original-revision-390');
  await page.keyboard.press('Escape'); check('Escape returns focus to the reader trigger', await by(page, 'details-1').evaluate(node => node === document.activeElement));
  for (const id of ['edit-1', 'details-1']) {
    await open(page, id); await page.mouse.move(outside.x, outside.y); await page.mouse.down();
    check(`${id} outside down is not a close`, await dialogCount(page) === 1);
    await page.mouse.move(outside.x, outside.y + 8);
    check(`${id} outside movement closes before release`, await dialogCount(page) === 0);
    await page.mouse.up(); await open(page, id);
    await page.evaluate(() => {
      const surface = document.querySelector('.obs-compact-dismiss-surface');
      surface.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 81, isPrimary: true, clientX: 5, clientY: 100 }));
      surface.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 81, isPrimary: true, clientX: 5, clientY: 100 }));
    });
    check(`${id} outside cancellation clears dialog and backdrop`, await dialogCount(page) === 0 && await page.locator('.obs-compact-dismiss-surface').count() === 0);
  }
  await open(page); const endBox = await by(page, 'end-observation').boundingBox();
  await page.mouse.click(endBox.x + endBox.width / 2, endBox.y + 15);
  check('outside tap does not click through to end', await dialogCount(page) === 0 && await by(page, 'observation-page').getAttribute('data-state') !== 'ended');
  await open(page); await page.keyboard.press('Escape'); await open(page, 'details-1'); await page.waitForTimeout(850);
  check('rapid reopen survives stale callbacks', await dialogCount(page) === 1);
  await page.keyboard.press('Escape');
  check('no detached dialog decoration remains', await page.locator('.obs-history-morph-icons,.obs-compact-dismiss-surface').count() === 0);

  await go(page, 'manual'); await by(page, 'manual-capture').click(); await settledDialog(page);
  check('manual editor shares circular controls and keeps missing-audio acknowledgement', await by(page, 'missing-audio-confirm').count() === 1 && await by(page, 'exit-record-text').count() === 1);
  await by(page, 'observation-text-editor').fill('虚构手动原文'); await press(by(page, 'save-record-text'));
  check('manual save still requires explicit missing-audio confirmation', await page.locator('dialog').count() === 1 && (await page.locator('dialog').innerText()).includes('请先确认原音证据缺失'));
  await by(page, 'missing-audio-confirm').check(); await press(by(page, 'save-record-text'));
  check('manual source and missing evidence stay marked', /手动输入/.test(await by(page, 'record-1').innerText()) && /原音证据缺失/.test(await by(page, 'record-1').innerText()));
  await go(page, 'editor'); await by(page, 'undo-record').click();
  await by(page, 'confirm-undo-2').click(); await by(page, 'restore-record').click(); await by(page, 'confirm-restore-2').click();
  check('top undo/restore chooser still works', await by(page, 'record-2').count() === 1 && await by(page, 'restore-record').isDisabled());

  for (const width of [320, 390, 430, 768]) {
    const responsive = await makePage({ viewport: { width, height: 844 } });
    await go(responsive, 'editor'); await open(responsive); await shot(responsive, `editor-${width}-responsive`);
    const boxes = await responsive.evaluate(() => {
      const card = document.querySelector('dialog'), textarea = card.querySelector('textarea'), save = card.querySelector('button');
      return { card: card.getBoundingClientRect().toJSON(), save: save.getBoundingClientRect().toJSON(), textarea: textarea.getBoundingClientRect().toJSON(), canvas: document.querySelector('.observation-shell').getBoundingClientRect().width, scroll: document.documentElement.scrollWidth, viewport: innerWidth };
    });
    check(`${width}px reference sizing and all editor controls in bounds`, boxes.card.x >= 11 && boxes.card.right <= width - 11 && boxes.card.y >= 11 && boxes.card.bottom <= 833 && boxes.save.right < boxes.card.right && boxes.textarea.bottom < boxes.card.bottom && Math.abs(boxes.card.width / boxes.canvas - .58) < .01 && boxes.scroll <= width + 1, boxes);
    await responsive.keyboard.press('Escape'); await go(responsive, 'ended'); await phase(responsive, 'ended');
    check(`${width}px session controls reachable without horizontal overflow`, await responsive.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await shot(responsive, `ended-${width}-responsive`);
  }
  const large = await makePage({ viewport: { width: 320, height: 700 } });
  await go(large, 'editor'); await large.evaluate(() => document.documentElement.style.fontSize = '200%'); await open(large);
  const largeBox = await large.locator('dialog').evaluate(node => ({ card: node.getBoundingClientRect().toJSON(), panel: node.firstElementChild.getBoundingClientRect().toJSON(), save: node.querySelector('button').getBoundingClientRect().toJSON(), textSize: getComputedStyle(node.querySelector('textarea')).fontSize }));
  check('200 percent text expands card and keeps 48px save reachable', largeBox.card.width > 290 && largeBox.save.right <= largeBox.card.right && largeBox.save.y >= largeBox.card.y && largeBox.textSize === '32px', largeBox);
  await shot(large, 'editor-320-text200'); await large.keyboard.press('Escape');
  await by(large, 'm011-open-session').evaluate(node => node.click()); await phase(large, 'empty');
  await by(large, 'observer-input').fill('虚构观察者'); await by(large, 'target-input').fill('虚构对象');
  await by(large, 'target-input').press('Enter'); await phase(large, 'observing');
  check('200 percent text keyboard form flow works without overflow', await large.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const short = await makePage({ viewport: { width: 390, height: 430 } });
  await go(short, 'editor'); await open(short); await shot(short, 'editor-short-viewport');
  check('short visible viewport keeps card within 12px edges', await short.locator('dialog').evaluate(node => { const rect = node.getBoundingClientRect(); return rect.top >= 11 && rect.bottom <= innerHeight - 11; }));

  const touch = await makePage({ hasTouch: true, isMobile: true });
  await go(touch, 'many-records'); await open(touch, 'edit-13');
  const cdp = await touch.context().newCDPSession(touch);
  const touchEvent = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touchEvent('touchStart', [{ x: 8, y: 600 }]);
  check('touch down outside holds card', await dialogCount(touch) === 1);
  await touchEvent('touchEnd', []); check('touch release outside closes card', await dialogCount(touch) === 0);
  await open(touch, 'edit-13');
  const beforeScroll = await by(touch, 'observation-records').evaluate(node => node.scrollTop);
  await touchEvent('touchStart', [{ x: 24, y: 560 }]);
  await touchEvent('touchMove', [{ x: 24, y: 540 }]);
  check('touch pan closes card before finger release', await dialogCount(touch) === 0);
  for (const y of [510, 480, 450, 420, 390]) await touchEvent('touchMove', [{ x: 24, y }]);
  await touchEvent('touchEnd', []); await touch.waitForTimeout(180);
  check('outside pan scrolls only the record list', await by(touch, 'observation-records').evaluate(node => node.scrollTop) > beforeScroll + 20 && await touch.evaluate(() => scrollY) === 0, { beforeScroll, afterScroll: await by(touch, 'observation-records').evaluate(node => node.scrollTop) });
  await by(touch, 'observation-records').evaluate(node => node.scrollTop = 0); await open(touch, 'edit-13');
  await by(touch, 'observation-text-editor').fill(Array.from({ length: 25 }, (_, index) => `第 ${index + 1} 行虚构文字`).join('\n'));
  const tb = await by(touch, 'observation-text-editor').boundingBox();
  await touchEvent('touchStart', [{ x: tb.x + 30, y: tb.y + tb.height - 20 }]);
  await touchEvent('touchMove', [{ x: tb.x + 30, y: tb.y + 30 }]); await touchEvent('touchEnd', []);
  check('touch scrolling starting inside editor keeps card open', await dialogCount(touch) === 1);
  await touch.keyboard.press('Escape');

  const motion = await makePage({ reducedMotion: 'no-preference', recordVideo: { dir: resolve(output, 'recordings'), size: { width: 390, height: 844 } } });
  await go(motion, 'editor'); await by(motion, 'edit-1').click();
  const duration = await motion.locator('dialog').evaluate(node => node.getAnimations().map(animation => animation.effect.getTiming().duration));
  check('compact card retains 460ms opening morph', duration.includes(460), duration);
  await settledDialog(motion); await motion.waitForTimeout(300); await motion.mouse.move(8, 220); await motion.mouse.down();
  await motion.waitForTimeout(150); check('normal motion outside hold remains expanded', await dialogCount(motion) === 1);
  await motion.mouse.move(8, 232); check('outside pan starts 460ms return before release', await motion.locator('dialog').getAttribute('data-morph') === 'closing'); await motion.waitForTimeout(550); check('outside pan finishes return and removes card', await dialogCount(motion) === 0);
  await motion.mouse.up(); await open(motion, 'details-1'); await motion.waitForTimeout(250); await motion.keyboard.press('Escape'); await motion.waitForTimeout(550);
  await go(motion, 'filled'); await phase(motion, 'empty');
  await motion.waitForTimeout(2100); await press(by(motion, 'start-button')); await phase(motion, 'observing');
  check('M009 home-to-observation transition is reused after commit', await by(motion, 'flight-layer').count() === 1);
  await motion.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]').dataset.transition !== 'running');
  check('transition finishes with usable session', await by(motion, 'end-observation').isEnabled()); await motion.waitForTimeout(300); await by(motion, 'end-observation').click(); await by(motion, 'export-panel').waitFor(); await motion.waitForTimeout(1000); check('normal motion three-page flow reaches export', await by(motion, 'export-ledger').isVisible());
  report.capabilities.push(...await motion.evaluate(() => window.__m011Calls || []));
  const video = motion.video(); await motion.close(); await video.saveAs(resolve(output, 'recordings/m011-cards-and-start.webm')); report.videos.push('recordings/m011-cards-and-start.webm');

  const regression = await makePage(); await regression.goto(origin);
  await press(by(regression, 'demo-page-export')); await by(regression, 'export-page').waitFor();
  check('existing export screen remains available as a fictitious demo', await by(regression, 'export-page').count() === 1);
  for (const page of pages) if (!page.isClosed()) report.capabilities.push(...await page.evaluate(() => window.__m011Calls || []));
  check('no forbidden capability used', report.capabilities.length === 0, report.capabilities);
  check('only public local frontend assets requested', report.network.every(item => item.allowed), report.network.filter(item => !item.allowed));
  check('no browser errors', report.errors.length === 0, report.errors);
} catch (error) { report.errors.push(error.stack); check('browser suite completed', false, error.message); }
finally {
  for (const context of contexts) await context.close(); await browser.close(); await new Promise(done => server.close(done));
  check('source stayed unchanged during verification', (await sourceFingerprint()).sha256 === report.sourceFingerprint);
  report.finishedAt = new Date().toISOString(); report.passed = report.checks.every(item => item.pass) && report.errors.length === 0;
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failures: report.checks.filter(item => !item.pass), errors: report.errors, sourceFingerprint: report.sourceFingerprint }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
