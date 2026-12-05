import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, sourceFingerprint } from './files.mjs';
import { createFrontendServer } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
const out = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r8'); await mkdir(out, { recursive: true });
const fingerprint = await sourceFingerprint();
const report = { checkedAt: new Date().toISOString(), sourceFingerprint: fingerprint.sha256, checks: [], errors: [], limitations: ['Desktop Chrome touch emulation; Android device confirmation remains pending.', 'Memory-only demo, no microphone or classroom storage.'] };
const check = (name, pass, detail) => { report.checks.push({ name, pass: Boolean(pass), detail }); if (!pass) throw new Error(name); };
const server = await createFrontendServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' });
const page = await context.newPage(), cdp = await context.newCDPSession(page); page.on('pageerror', e => report.errors.push(e.message));
const list = page.getByTestId('observation-records');
async function swipe(x, y, distance = -140) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let step = 1; step <= 14; step++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + distance * step / 14 }] });
    await page.waitForTimeout(22);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(350);
}
const position = () => page.evaluate(() => {
  const list = document.querySelector('.obs-records'), body = list.querySelector('.obs-record-content'), r = body.getBoundingClientRect();
  const x = r.x + r.width * .55, y = Math.min(r.y + Math.min(160, r.height - 12), list.getBoundingClientRect().bottom - 12);
  return { x, y, hit: document.elementFromPoint(x, y)?.className, listTop: list.scrollTop, bodyTop: body.scrollTop, bodyOverflow: body.scrollHeight - body.clientHeight };
});
async function reset() { await list.evaluate(n => { n.scrollTop = 0; n.querySelectorAll('.obs-record-content').forEach(c => c.scrollTop = 0); }); await page.waitForTimeout(80); }
try {
  await page.goto(`${origin}/m011.html?scenario=many-records`); await list.waitFor(); await reset();
  const fixedBefore = await page.locator('.obs-header').boundingBox();
  // Reproduce with the one old property, then remove it and repeat the identical native touch gesture.
  await page.locator('.obs-record-content').evaluateAll(nodes => nodes.forEach(n => n.style.overscrollBehaviorY = 'contain'));
  let p = await position(); check('fixture is a short card body', p.bodyOverflow <= 1, p);
  await swipe(p.x, p.y); const beforeFix = await list.evaluate(n => n.scrollTop);
  check('old contain rule reproduces blocked drag from card body', beforeFix < 2, { beforeFix });
  await page.locator('.obs-record-content').evaluateAll(nodes => nodes.forEach(n => n.style.removeProperty('overscroll-behavior-y'))); await reset();
  p = await position(); await swipe(p.x, p.y); const afterFix = await list.evaluate(n => n.scrollTop);
  check('fixed rule allows native drag from same card body', afterFix > 40, { afterFix });
  const fixedAfter = await page.locator('.obs-header').boundingBox();
  check('header stays fixed during card drag', Math.abs(fixedBefore.y - fixedAfter.y) < 1 && await page.evaluate(() => scrollY === 0));
  await reset();
  const gap = await list.evaluate(n => { const card = n.firstElementChild.getBoundingClientRect(); return { x: card.x + card.width / 2, y: card.bottom + 5 }; });
  await swipe(gap.x, gap.y); check('gap-origin gestures still scroll', await list.evaluate(n => n.scrollTop) > 30);
  await reset();
  // Long cards retain internal scroll, then hand off subsequent boundary gestures to the list.
  await page.locator('.obs-record-content').first().evaluate(n => { n.querySelector('.obs-record-text-content').textContent = '明确虚构长记录。'.repeat(70); });
  p = await position(); check('long record has real internal overflow', p.bodyOverflow > 100);
  await swipe(p.x, p.y); check('long card text remains scrollable', await page.locator('.obs-record-content').first().evaluate(n => n.scrollTop) > 30);
  // Reach the boundary using real gestures instead of jumping a compositor scroller in JS.
  for (let count = 0; count < 15; count++) {
    p = await position(); if (p.bodyTop >= p.bodyOverflow - 1) break;
    await swipe(p.x, p.y);
  }
  p = await position(); check('native gestures reach the long text boundary', p.bodyTop >= p.bodyOverflow - 1, p);
  p = await position(); await swipe(p.x, p.y);
  const chained = await list.evaluate(n => n.scrollTop) > 30;
  check('long card at bottom hands drag to record list', chained, { before: p, after: await position() });
  await page.goto(`${origin}/m011.html?scenario=editor`); await page.getByTestId('edit-1').click();
  await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open');
  const editor = page.locator('textarea'); await editor.fill('明确虚构编辑文字\n'.repeat(70));
  const rect = await editor.boundingBox(); await swipe(rect.x + rect.width / 2, rect.y + rect.height - 18, -Math.min(80, rect.height - 28));
  check('editor stays open and scrolls internally', await page.locator('dialog[open]').count() === 1 && await editor.evaluate(n => n.scrollTop > 0));
  await page.screenshot({ path: resolve(out, 'card-touch-editor.png') });
  check('no browser errors', report.errors.length === 0, report.errors);
  report.passed = true;
} catch (e) { report.passed = false; report.failure = e.stack; process.exitCode = 1; await page.screenshot({ path: resolve(out, 'card-scroll-failure.png') }).catch(() => {}); }
finally {
  await browser.close(); await new Promise(done => server.close(done));
  await writeFile(resolve(out, 'card-scroll-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
