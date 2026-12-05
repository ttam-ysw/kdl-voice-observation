import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r5'); await mkdir(resolve(output, 'screenshots'), { recursive: true });
const source = await sourceFingerprint();
const report = { sourceFingerprint: source.sha256, checks: [], errors: [], samples: [], screenshots: [], limitations: ['Actual Chrome rendering and touch emulation, not physical iPhone or Android.', 'Fictitious in-memory recording/recognition only; no microphone, storage or remote request.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass: !!pass, details }); if (!pass) console.error('FAIL', name, details); };
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [], by = (page, id) => page.getByTestId(id);
async function make(width = 390, height = 844, options = {}) { const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'no-preference', ...options }); contexts.push(context); const page = await context.newPage(); page.setDefaultTimeout(9000); page.on('pageerror', error => report.errors.push(error.message)); return page; }
async function go(page, scenario) { await page.goto(`${origin}/m011.html?scenario=${scenario}`); await by(page, 'page-viewport').waitFor(); await page.waitForTimeout(450); }
async function shot(page, name) { const path = `screenshots/${name}.png`; await page.screenshot({ path: resolve(output, path) }); report.screenshots.push(path); }
const bottom = page => by(page, 'observation-records').evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) < 2);
async function down(page) { const rect = await by(page, 'record-button').boundingBox(); await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2); await page.mouse.down(); }
async function armFrames(page, id) {
  await page.evaluate(id => {
    window.__captureFrames = []; window.__captureDone = false; window.__uninterrupted = null;
    const watch = new MutationObserver(() => {
      const node = document.querySelector(`[data-testid="record-${id}"][data-recovery="running"]`); if (!node) return;
      watch.disconnect(); const animation = node.getAnimations()[0]; window.__uninterrupted = { node, animation, finished: false };
      animation.finished.then(() => window.__uninterrupted.finished = true, () => {});
      const began = performance.now();
      const sample = () => {
        const list = document.querySelector('.obs-records'), card = node.getBoundingClientRect(), canvas = list.getBoundingClientRect(), recorder = document.querySelector('.obs-recorder').getBoundingClientRect();
        window.__captureFrames.push({ elapsed: performance.now() - began, phase: node.dataset.recovery || 'settled', card: card.toJSON(), canvas: canvas.toJSON(), recorderTop: recorder.top, scroll: list.scrollTop, height: list.scrollHeight });
        if (performance.now() - began < 760) requestAnimationFrame(sample); else window.__captureDone = true;
      }; requestAnimationFrame(sample);
    }); watch.observe(document.querySelector('.obs-records'), { childList: true, subtree: true, attributes: true, attributeFilter: ['data-recovery'] });
  }, id);
}
try {
  for (const [width, height, font] of [[296, 640, 100], [320, 700, 100], [390, 844, 100], [430, 932, 100], [768, 500, 100], [320, 700, 200]]) {
    const page = await make(width, height); await go(page, 'editor');
    await page.evaluate(font => document.documentElement.style.fontSize = `${font}%`, font); await page.waitForTimeout(100);
    const buttonBefore = await by(page, 'record-button').boundingBox(); await down(page); await page.waitForTimeout(850);
    const geometry = await page.evaluate(() => {
      const glow = document.querySelector('.obs-recorder-glow'), oval = glow.getBoundingClientRect(), wave = document.querySelector('.obs-recorder .press-copy .obs-wave') || document.querySelector('.obs-wave');
      const centerX = (oval.left + oval.right) / 2, centerY = (oval.top + oval.bottom) / 2;
      let maximum = 0;
      for (const bar of wave.children) { const r = bar.getBoundingClientRect(); for (const x of [r.left, r.right]) for (const y of [r.top, r.bottom]) maximum = Math.max(maximum, ((x-centerX)/(oval.width/2))**2 + ((y-centerY)/(oval.height/2))**2); }
      return { oval: oval.toJSON(), maximum, barCount: wave.children.length, background: getComputedStyle(glow).backgroundImage, radius: getComputedStyle(glow).borderRadius, button: document.querySelector('[data-testid="record-button"]').getBoundingClientRect().toJSON(), pageY: scrollY };
    });
    check(`${width}x${height}/${font}%: full centered oval contains all 47 bars`, geometry.maximum < .82 && geometry.barCount === 47 && geometry.radius === '50%' && geometry.oval.top >= 0 && geometry.oval.bottom <= height && /closest-side/.test(geometry.background), geometry);
    check(`${width}x${height}/${font}%: recording keeps button rectangle and page fixed`, Math.abs(buttonBefore.y - geometry.button.y) < 1 && Math.abs(buttonBefore.height - geometry.button.height) < 1 && geometry.pageY === 0, { before: buttonBefore, during: geometry.button });
    await shot(page, `oval-${width}-${height}-${font}`); await page.mouse.up();
    check(`${width}x${height}/${font}%: release immediately reveals the latest fragment`, await bottom(page));
  }
  const page = await make(390, 844, { recordVideo: { dir: resolve(output, 'recordings'), size: { width: 390, height: 844 } } });
  await go(page, 'many-records'); await by(page, 'observation-records').evaluate(node => node.scrollTop = 0);
  const headerBefore = await page.locator('.obs-header').boundingBox(); await armFrames(page, 25);
  await down(page); await page.waitForTimeout(920); await shot(page, 'recording-complete-oval'); await page.mouse.up();
  check('recording from the top jumps straight to the newest pending card on release', await bottom(page));
  await page.waitForFunction(() => window.__uninterrupted?.animation);
  // A new capture is allowed while the previous record finishes its visual transition.
  await down(page); await page.waitForTimeout(220);
  check('starting the next capture preserves the previous card and its animation object', await page.evaluate(() => { const { node, animation } = window.__uninterrupted; return node === document.querySelector('[data-testid="record-25"]') && node.getAnimations().includes(animation); }));
  await page.waitForFunction(() => window.__captureDone);
  const frames = await page.evaluate(() => window.__captureFrames); report.samples.push({ case: '620ms-finalization-with-next-capture', frames });
  check('previous record completes all 620ms despite the next capture', await page.evaluate(() => window.__uninterrupted.finished) && frames.some(frame => frame.phase === 'settled'));
  // Once a new capture is deliberately started, it becomes the newest card. Audit
  // clipping up to that explicit interaction separately from the later list position.
  const stableFrames = frames.filter(frame => frame.elapsed < 150);
  check('finalization starts fully inside the record canvas with side and bottom room', stableFrames.length > 2 && stableFrames.every(frame => frame.card.left >= frame.canvas.left && frame.card.right <= frame.canvas.right && frame.card.top >= frame.canvas.top && frame.card.bottom <= Math.min(frame.canvas.bottom, frame.recorderTop) + 1), stableFrames);
  await page.waitForTimeout(250); await page.mouse.up();
  await by(page, 'record-26').waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-testid="record-26"]')?.dataset.recovery);
  await page.waitForTimeout(120); await shot(page, 'latest-record-fully-visible');
  check('the next capture becomes record 26 and rests at the bottom without a pending fragment', await bottom(page) && await by(page, 'record-26').count() === 1 && await by(page, 'pending-capture').count() === 0);
  const headerAfter = await page.locator('.obs-header').boundingBox(); check('automatic reveal never moves the header', Math.abs(headerBefore.y - headerAfter.y) < 1 && await page.evaluate(() => scrollY) === 0);
  await page.waitForTimeout(350); const video = page.video(); await page.close(); await video.saveAs(resolve(output, 'recordings/m011-r5-oval-and-latest.webm'));
  // A full, uninterrupted finalization is measured frame by frame at the smallest normal width.
  const narrow = await make(296, 640); await go(narrow, 'many-records'); await armFrames(narrow, 25); await down(narrow); await narrow.waitForTimeout(900); await narrow.mouse.up();
  await narrow.waitForFunction(() => window.__captureDone); const narrowFrames = await narrow.evaluate(() => window.__captureFrames); report.samples.push({ case: 'narrow-finalization', frames: narrowFrames });
  check('narrow-screen card animation stays visible from first frame to settled frame', narrowFrames.length > 20 && narrowFrames.every(frame => frame.card.left >= frame.canvas.left - 1 && frame.card.right <= frame.canvas.right + 1 && frame.card.top >= frame.canvas.top - 1 && frame.card.bottom <= Math.min(frame.canvas.bottom, frame.recorderTop) + 1), narrowFrames.filter(frame => frame.card.top < frame.canvas.top - 1 || frame.card.bottom > frame.canvas.bottom + 1));
  await shot(narrow, 'narrow-latest-record');
  // The affected compact home state in the supplied phone video.
  for (const [width, height, font] of [[296, 640, 100], [320, 700, 100], [390, 700, 100], [390, 844, 100], [430, 932, 100], [768, 500, 100], [390, 430, 100], [320, 700, 200]]) {
    const recordFlight = width === 296 && height === 640;
    const flight = await make(width, height, recordFlight ? { recordVideo: { dir: resolve(output, 'recordings'), size: { width, height } } } : {}); await go(flight, 'start-error'); await flight.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'start-error');
    await flight.evaluate(font => document.documentElement.style.fontSize = `${font}%`, font); await flight.waitForTimeout(100); await by(flight, 'start-button').click();
    await flight.waitForFunction(() => document.querySelectorAll('.flight-letter').length === 3);
    const letters = await flight.evaluate(() => {
      const image = document.querySelector('.home-shell .kdl-brand__logo'), rect = image.getBoundingClientRect(), ratio = Math.min((rect.width || Math.min(180, document.querySelector('.page-viewport').clientWidth - 32))/1881, (rect.height || 80)/836);
      return { box: rect.toJSON(), paintedWidth: 1881 * ratio, paintedHeight: 836 * ratio, density: document.querySelector('.home-shell').dataset.density, letters: [...document.querySelectorAll('.flight-letter')].map(node => {
        const image = node.querySelector('img'), frames = node.getAnimations()[0].effect.getKeyframes();
        return { width: parseFloat(image.style.width), height: parseFloat(image.style.height), uniform: frames.every(frame => { const m = new DOMMatrixReadOnly(frame.transform); return Math.abs(m.a - m.d) < .0001; }) };
      }) };
    });
    check(`${width}x${height}/${font}%: every outgoing letter uses the painted logo ratio throughout flight`, letters.letters.every(letter => Math.abs(letter.width / letter.height - 1881/836) < .001 && Math.abs(letter.width - letters.paintedWidth) < .1 && letter.uniform), letters);
    await flight.waitForTimeout(500); await shot(flight, `letter-flight-${width}-${height}-${font}`);
    if (width === 390 && height === 700) { await flight.setViewportSize({ width: 700, height: 390 }); check('rotation during flight clears decorative copies and leaves usable controls', await flight.locator('.flight-letter').count() === 0 && await by(flight, 'end-observation').isEnabled()); }
    else await flight.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
    check(`${width}x${height}/${font}%: responsive transition ends in usable observation`, await by(flight, 'end-observation').isEnabled());
    if (recordFlight) { await flight.waitForTimeout(350); const video = flight.video(); await flight.close(); await video.saveAs(resolve(output, 'recordings/m011-r5-narrow-flight.webm')); }
  }
  check('no browser exceptions', report.errors.length === 0, report.errors);
} catch (error) { report.errors.push(error.stack); check('recording and ratio suite completed', false, error.message); }
finally { for (const context of contexts) await context.close(); await browser.close(); await new Promise(done => server.close(done)); check('source unchanged during capture', (await sourceFingerprint()).sha256 === source.sha256); report.passed = report.checks.every(item => item.pass) && !report.errors.length; await writeFile(resolve(output, 'recording-results.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failures: report.checks.filter(item => !item.pass), errors: report.errors })); if (!report.passed) process.exitCode = 1; }
