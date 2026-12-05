import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r5'); await mkdir(resolve(out, 'screenshots'), { recursive: true });
const fingerprint = await sourceFingerprint();
const report = { sourceFingerprint: fingerprint.sha256, checkedAt: new Date().toISOString(), checks: [], errors: [], screenshots: [], videos: [], limitations: ['Desktop Chrome touch emulation; no physical phone or real soft keyboard.', 'Only fictional memory state; no real microphone, storage, ASR or export.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass: !!pass, details }); if (!pass) console.error(name, details); };
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [];
const by = (page, id) => page.getByTestId(id);
async function make(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', ...options }); contexts.push(context);
  const page = await context.newPage(); page.setDefaultTimeout(7000); page.on('pageerror', error => report.errors.push(error.message)); return page;
}
async function go(page, scenario) { await page.goto(`${origin}/m011.html?scenario=${scenario}`); await by(page, 'page-viewport').waitFor(); }
async function open(page, id = 'edit-1') { await by(page, id).click(); await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open'); }
async function shot(page, name) { const path = `screenshots/${name}.png`; await page.screenshot({ path: resolve(out, path) }); report.screenshots.push(path); }
const fixedRects = page => page.evaluate(() => Object.fromEntries(['.obs-header', '.obs-recorder', '.obs-footer'].map(selector => [selector, document.querySelector(selector).getBoundingClientRect().toJSON()])));
const rectsEqual = (a, b) => Object.keys(a).every(key => ['x', 'y', 'width', 'height'].every(prop => Math.abs(a[key][prop] - b[key][prop]) < 1));
const controlsFit = (page, ids) => page.evaluate(ids => ids.map(id => {
  const node = document.querySelector(`[data-testid="${id}"]`), rect = node.getBoundingClientRect();
  return { id, pass: rect.width >= 40 && rect.height >= 40 && rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1, rect: rect.toJSON() };
}), ids);
try {
  const motion = await make({ reducedMotion: 'no-preference', hasTouch: true, isMobile: true, recordVideo: { dir: resolve(out, 'recordings'), size: { width: 390, height: 844 } } });
  await go(motion, 'editor'); await open(motion);
  const circles = await motion.locator('dialog').evaluate(node => {
    const read = selector => { const item = node.querySelector(selector), style = getComputedStyle(item); return { rect: item.getBoundingClientRect().toJSON(), radius: style.borderRadius, border: style.borderTopWidth, bg: style.backgroundColor }; };
    return { card: node.getBoundingClientRect().toJSON(), exit: read('.obs-editor-exit'), save: read('.obs-save-check') };
  });
  check('exit and save are symmetric 48px outlined circles', circles.exit.rect.width === 48 && circles.save.rect.width === 48 && circles.save.rect.height === 48 && circles.exit.radius === '50%' && circles.save.radius === '50%' && circles.save.border === '1px' && circles.exit.bg === circles.save.bg && Math.abs(circles.exit.rect.x - circles.card.x - (circles.card.right - circles.save.rect.right)) < 1, circles);
  await shot(motion, 'circular-editor-normal'); await by(motion, 'exit-record-text').click();
  check('X begins animated return', await motion.locator('dialog').getAttribute('data-morph') === 'closing'); await motion.waitForTimeout(550);
  for (const [scenario, trigger] of [['editor', 'edit-1'], ['editor', 'details-1'], ['manual', 'manual-capture']]) {
    await go(motion, scenario);
    for (const action of ['tap', 'drag', 'wheel', 'escape']) {
      await open(motion, trigger);
      if (action === 'tap' || action === 'drag') {
        await motion.mouse.move(8, 220); await motion.mouse.down(); await motion.waitForTimeout(70);
        check(`${trigger}/${action}: outside down holds`, await motion.locator('dialog').getAttribute('data-morph') === 'open');
        if (action === 'drag') await motion.mouse.move(8, 232);
        else await motion.mouse.up();
      } else if (action === 'wheel') { await motion.mouse.move(8, 220); await motion.mouse.wheel(0, 80); await motion.waitForTimeout(40); }
      else await motion.keyboard.press('Escape');
      const closing = await motion.locator('dialog').evaluate(node => ({ phase: node.dataset.morph, durations: node.getAnimations().map(animation => animation.effect.getTiming().duration) }));
      check(`${trigger}/${action}: 460ms return`, closing.phase === 'closing' && closing.durations.includes(460), closing);
      if (action === 'drag') await motion.mouse.up();
      await motion.waitForTimeout(550);
      check(`${trigger}/${action}: return clears all layers`, await motion.locator('dialog,.obs-compact-dismiss-surface,.obs-history-morph-icons').count() === 0);
    }
  }
  await go(motion, 'editor'); await open(motion); await by(motion, 'observation-text-editor').fill('虚构修订，验证勾号保存动画。'); await by(motion, 'save-record-text').click();
  check('save keeps animated outline while updating record', await motion.locator('dialog').getAttribute('data-morph') === 'closing' && (await by(motion, 'record-1').innerText()).includes('验证勾号保存动画')); await motion.waitForTimeout(550);
  await go(motion, 'many-records'); const fixedBefore = await fixedRects(motion);
  await open(motion, 'edit-13');
  const cdp = await motion.context().newCDPSession(motion);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x: 24, y: 580 }]); await touch('touchMove', [{ x: 24, y: 560 }]);
  check('native outside touch drag starts return before release', await motion.locator('dialog').getAttribute('data-morph') === 'closing');
  for (const y of [535, 510, 485]) await touch('touchMove', [{ x: 24, y }]);
  const movingTarget = await motion.evaluate(() => {
    const end = document.querySelector('dialog')?.getAnimations()[0]?.effect.getKeyframes().at(-1);
    const trigger = document.querySelector('[data-testid="edit-13"]')?.closest('.obs-action-capsule').getBoundingClientRect();
    return { endpoint: end?.top, trigger: trigger?.top, scroll: document.querySelector('.obs-records').scrollTop };
  });
  check('return follows the button while its list scrolls', movingTarget.scroll > 20 && Math.abs(parseFloat(movingTarget.endpoint) - movingTarget.trigger) < 3, movingTarget);
  await touch('touchEnd', []); await motion.waitForTimeout(700);
  check('native pan keeps header and recorder fixed', rectsEqual(fixedBefore, await fixedRects(motion)) && await motion.evaluate(() => scrollY) === 0);
  await shot(motion, 'fixed-list-after-touch');
  await by(motion, 'observation-records').evaluate(node => node.scrollTop = node.scrollHeight); await motion.waitForTimeout(100);
  await motion.mouse.move(180, 420); await motion.mouse.wheel(0, 1600); await motion.waitForTimeout(180);
  check('bottom overscroll cannot move app controls', rectsEqual(fixedBefore, await fixedRects(motion)) && await motion.evaluate(() => scrollY) === 0);
  await by(motion, 'observation-records').evaluate(node => node.scrollTop = 0); await motion.mouse.wheel(0, -1600); await motion.waitForTimeout(180);
  check('top overscroll cannot move app controls', rectsEqual(fixedBefore, await fixedRects(motion)) && await motion.evaluate(() => scrollY) === 0);
  await by(motion, 'observation-records').evaluate(node => node.scrollTop = 110); const listBefore = await by(motion, 'observation-records').evaluate(node => node.scrollTop);
  const recording = await by(motion, 'record-button').boundingBox(); await motion.mouse.move(recording.x + 60, recording.y + 30); await motion.mouse.down(); await motion.waitForTimeout(950);
  check('recording label and wave do not move fixed controls', rectsEqual(fixedBefore, await fixedRects(motion)));
  await motion.mouse.up(); await motion.waitForTimeout(2600);
  check('new recording reveals the latest record at the bottom', await by(motion, 'observation-records').evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) < 2) && rectsEqual(fixedBefore, await fixedRects(motion)));
  await go(motion, 'manual'); await open(motion, 'manual-capture'); await shot(motion, 'manual-circular-editor'); await by(motion, 'observation-text-editor').fill('虚构无原音手动输入。'); await by(motion, 'missing-audio-confirm').check(); await by(motion, 'save-record-text').click(); await motion.waitForTimeout(550);
  await shot(motion, 'manual-source-marked');
  const video = motion.video(); await motion.waitForTimeout(450); await motion.close(); await video.saveAs(resolve(out, 'recordings/m011-r5-return-and-fixed-scroll.webm')); report.videos.push('recordings/m011-r5-return-and-fixed-scroll.webm');

  for (const [width, height, font] of [[320, 844, 100], [390, 844, 100], [430, 844, 100], [768, 844, 100], [320, 700, 200], [390, 430, 100]]) {
    const page = await make({ viewport: { width, height } }); await go(page, 'filled'); await page.waitForFunction(() => document.querySelector('[data-testid="observer-input"]')?.value);
    await page.evaluate(font => document.documentElement.style.fontSize = `${font}%`, font); await page.waitForTimeout(120);
    const form = await controlsFit(page, ['observer-input', 'target-input', 'start-button']);
    check(`${width}x${height}/${font}% home controls fit fixed viewport`, form.every(item => item.pass), form);
    await page.mouse.move(width / 2, height / 2); await page.mouse.wheel(0, 900); await page.waitForTimeout(100);
    check(`${width}x${height}/${font}% homepage cannot drag vertically`, await page.evaluate(() => scrollY === 0 && document.documentElement.scrollHeight <= innerHeight + 1));
    await shot(page, `fixed-home-${width}-${height}-${font}`);
    await by(page, 'start-button').click(); await by(page, 'observation-page').waitFor();
    const observation = await controlsFit(page, ['end-observation', 'record-button', 'undo-record', 'restore-record']);
    check(`${width}x${height}/${font}% fixed observation controls fit`, observation.every(item => item.pass), observation);
    await by(page, 'end-observation').click(); await by(page, 'export-panel').waitFor();
    check(`${width}x${height}/${font}% save page reached after end`, await by(page, 'export-close').isVisible() && await by(page, 'new-class').isHidden());
  }
  const page = await make(); await go(page, 'editor'); await by(page, 'end-observation').click(); await by(page, 'export-panel').waitFor();
  check('fixture end reaches export with record counts', /2 条记录已入账/.test(await page.locator('.export-ended__summary').innerText()));
  await by(page, 'export-ledger').click(); await page.waitForFunction(() => document.querySelector('[data-testid="export-audio"]')?.disabled === false); await by(page, 'export-audio').click(); await page.waitForFunction(() => document.querySelector('[data-testid="export-confirm"]')?.disabled === false); await by(page, 'export-confirm').click();
  check('reused save flow progresses through two mock deliveries', await by(page, 'export-cleanup').isVisible());
  await by(page, 'export-close').click(); await by(page, 'new-class').click(); await by(page, 'home-shell').waitFor();
  check('new class returns to an empty home form', await by(page, 'observer-input').inputValue() === '' && await by(page, 'start-button').isDisabled());
  await go(page, 'manual'); await open(page, 'manual-capture'); await by(page, 'observation-text-editor').fill('草稿未保存'); await by(page, 'exit-record-text').click(); await open(page, 'manual-capture');
  check('manual X discards uncommitted text without saving', await by(page, 'observation-text-editor').inputValue() === '' && await by(page, 'record-1').count() === 0);
  check('no browser exception', report.errors.length === 0, report.errors);
} catch (error) { report.errors.push(error.stack); check('supplement completed', false, error.message); }
finally {
  for (const context of contexts) await context.close(); await browser.close(); await new Promise(done => server.close(done));
  check('source remained unchanged', (await sourceFingerprint()).sha256 === fingerprint.sha256);
  report.passed = report.checks.every(item => item.pass) && report.errors.length === 0;
  await writeFile(resolve(out, 'details-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failures: report.checks.filter(item => !item.pass), errors: report.errors }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
