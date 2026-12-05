import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r7'); await mkdir(out, { recursive: true });
const report = { checks: [], errors: [], effects: [], external: [], simulated: true, paidCalls: 0 };
const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`); if (!pass) throw Error(name); };
const servers = [], browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
let page;
async function entry(version) {
  const r = await createM021Server(resolve(appRoot, `dist-m021-${version}`)); servers.push(r.server);
  await new Promise(done => r.server.listen(0, '127.0.0.1', done)); return { origin: `http://127.0.0.1:${r.server.address().port}`, sha: r.manifest.sha256 };
}
async function fixture(origin) {
  await page.goto(origin + '/?scenario=paint');
  await page.evaluate(async () => {
    const { createM021Workspace } = await import('/m021-workspace.js');
    const { createM021Mock } = await import('/m021-mock.js');
    const model = createM021Mock({ scenario: 'paint' }), s = model.snapshot(), sample = s.records[0];
    s.records = Array.from({ length: 20 }, (_, i) => ({ ...sample, id: `r${i + 1}`, sequence: i + 1 }));
    s.pending = []; let render;
    const workspace = createM021Workspace({ paint: true, controller: { ...model, snapshot: () => s, subscribe: fn => { render = fn; fn(s); return () => {}; } } });
    document.querySelector('[data-testid="page-viewport"]').replaceChildren(workspace.element);
    window.fixture = { s, render, sample, add(n) { s.pending.push({ id: `draft${n}`, sequence: n, at: sample.at, paintPhase: 'transcribing', reason: '正在转写', hasAudio: true, durationMs: 1200 }); render(s); },
      complete(n) { s.pending = s.pending.filter(p => p.id !== `draft${n}`); s.records.push({ ...sample, id: `record${n}`, sequence: n, paintSourceId: `draft${n}`, rawText: '这是一条虚构的较长观察原文。'.repeat(10) }); render(s); } };
  });
  await page.waitForTimeout(300);
}
async function complete(n) {
  return page.evaluate(async n => {
    const list = document.querySelector('[data-testid="observation-records"]'); list.scrollTop = list.scrollHeight;
    fixture.complete(n);
    const gaps = [], until = performance.now() + 600;
    do { await new Promise(requestAnimationFrame); gaps.push(list.scrollHeight - list.clientHeight - list.scrollTop); } while (performance.now() < until);
    return { maxGap: Math.max(...gaps), finalGap: gaps.at(-1) };
  }, n);
}
try {
  const old = await entry('r6'), next = await entry('r7'); report.sha256 = next.sha;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.exposeBinding('effect', (_, name) => report.effects.push(name));
  await context.addInitScript(() => { for (const [host, key] of [[window, 'fetch'], [window, 'WebSocket'], [window, 'MediaRecorder'], [indexedDB, 'open']]) Object.defineProperty(host, key, { value: () => { window.effect(key); throw Error('Demo side effect'); } }); });
  page = await context.newPage(); page.setDefaultTimeout(7000); page.on('pageerror', e => report.errors.push(e.message));
  page.on('request', r => { if (![old.origin, next.origin].some(o => r.url().startsWith(o))) report.external.push(r.url()); });
  await fixture(old.origin); await page.evaluate(() => fixture.add(21)); await page.waitForTimeout(350);
  const before = await complete(21); check('accepted build reproduces completion scroll jump', before.finalGap > 60, before);
  for (const [width, height, motion] of [[390,844,'no-preference'],[320,568,'no-preference'],[844,390,'no-preference'],[430,932,'reduce']]) {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: motion });
    await fixture(next.origin); await page.evaluate(() => fixture.add(21)); await page.waitForTimeout(350);
    const after = await complete(21); check(`latest long card stays visible throughout completion ${width}x${height}/${motion}`, after.maxGap <= 3, after);
    check(`no horizontal overflow ${width}x${height}`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fixture(next.origin); await page.evaluate(() => { fixture.add(21); fixture.add(22); }); await page.waitForTimeout(350);
  check('older result does not displace latest pending card', (await complete(21)).maxGap <= 3);
  check('latest result remains at list bottom', (await complete(22)).maxGap <= 3);
  await fixture(next.origin); await page.evaluate(() => { fixture.add(21); fixture.add(22); }); await page.waitForTimeout(350);
  await complete(22); check('out-of-order older completion retains latest card', (await complete(21)).maxGap <= 3);
  await fixture(next.origin); await page.evaluate(() => fixture.add(21)); await page.waitForTimeout(350);
  await page.evaluate(() => { document.querySelector('[data-testid="observation-records"]').scrollTop = 0; fixture.complete(21); }); await page.waitForTimeout(600);
  check('reading older cards is not overridden by an ASR result', await page.getByTestId('observation-records').evaluate(e => e.scrollTop < 10));
  await page.goto(next.origin + '/?scenario=paint-long'); const by = id => page.getByTestId(id);
  await page.waitForTimeout(300);
  check('header exposes only restore and no undo', await by('undo-record').count() === 0 && await page.locator('.obs-history-capsule button').count() === 1);
  await by('details-r24').click(); await page.waitForTimeout(600);
  const geometry = await by('m021-dialog').evaluate(e => { const h=e.querySelector('.m021-record-detail-head').getBoundingClientRect(), a=e.querySelector('[data-testid="revoke-r24"]').getBoundingClientRect(), b=e.querySelector('[data-testid="dialog-close"]').getBoundingClientRect(); return { dy:Math.abs(a.top-b.top), edgeDifference:Math.abs((a.left-h.left)-(h.right-b.right)), widths:[a.width,b.width] }; });
  check('trash and close are symmetric 44px header controls', geometry.dy<2 && geometry.edgeDifference<2 && geometry.widths.every(w=>w>=43.9), geometry);
  await page.screenshot({ path: resolve(out, 'record-details.png') });
  await by('revoke-r24').click(); await by('m021-dialog').waitFor({ state: 'detached' });
  check('trash directly revokes only selected card', await page.locator('[data-record-id="r24"]').isHidden() && await page.locator('.m021-card:not([hidden])').count() === 23 && await by('restore-record').isEnabled());
  check('focus moves to restore after revoke', await by('restore-record').evaluate(e => e === document.activeElement));
  await by('restore-record').click(); await by('choose-restore-r24').click(); await by('m021-dialog').waitFor({ state: 'detached' });
  check('restore returns selected card and its original audio control', await by('play-r24').isVisible() && await page.locator('.m021-card:not([hidden])').count() === 24);
  await by('details-r24').click(); check('revoke and restore remain in record history', (await by('m021-dialog').innerText()).includes('撤销记录') && (await by('m021-dialog').innerText()).includes('恢复记录')); await by('dialog-close').click(); await by('m021-dialog').waitFor({ state:'detached' });
  for (const scenario of ['undo-fail','undo-conflict']) {
    await page.goto(next.origin + '/?scenario=' + scenario); await by('details-r3').click(); await by('revoke-r3').click(); await page.locator('.m021-error:not([hidden])').waitFor();
    check(`${scenario} keeps dialog open and card unchanged`, await page.locator('[data-record-id="r3"]').getAttribute('data-revoked') === 'false' && await by('revoke-r3').isEnabled());
  }
  for (const [width,height] of [[320,568],[844,390]]) {
    await page.setViewportSize({width,height}); await page.goto(next.origin+'/?scenario=normal'); await by('details-r3').click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="m021-dialog"]')?.dataset.morph==='open');
    check(`detail controls and title fit ${width}x${height}`, await by('m021-dialog').evaluate(e=>{const box=e.getBoundingClientRect(), buttons=[...e.querySelector('.m021-record-detail-head').children].map(n=>n.getBoundingClientRect());return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&buttons[0].right<=buttons[1].left+1&&buttons[1].right<=buttons[2].left+1;}));
    await page.keyboard.press('Escape'); await by('m021-dialog').waitFor({state:'detached'});
    check(`dismiss preserves selected card ${width}x${height}`,await page.locator('[data-record-id="r3"]').getAttribute('data-revoked')==='false');
  }
  await page.setViewportSize({width:390,height:844}); await page.goto(next.origin+'/?scenario=normal'); await by('details-r3').click();
  await by('revoke-r3').focus(); await page.keyboard.press('Enter'); await by('m021-dialog').waitFor({state:'detached'});
  check('keyboard can revoke selected card without confirmation',await page.locator('[data-record-id="r3"]').isHidden());
  await page.goto(next.origin+'/?scenario=paint-long'); await by('edit-r24').click(); await by('record-text-input').fill('虚构修改后的观察文字。'); await by('save-record-text').click(); await by('m021-dialog').waitFor({state:'detached'}); await page.waitForTimeout(400);
  check('editing still highlights and reveals the edited card',await page.locator('[data-record-id="r24"]').evaluate(e=>e.classList.contains('m021-just-edited')&&e.getBoundingClientRect().bottom<=e.parentElement.getBoundingClientRect().bottom+2));
  await page.goto(next.origin + '/?scenario=paint-long'); await by('record-button').click(); await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]').dataset.phase === 'ready');
  const box = await by('record-button').boundingBox(); await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down(); await page.waitForTimeout(1000); await page.mouse.up();
  await page.locator('[data-record-id="p25"] .obs-record-text-content').waitFor(); await page.waitForTimeout(650);
  check('full mock capture to transcription keeps newest card visible', await by('observation-records').evaluate(e => e.scrollHeight-e.clientHeight-e.scrollTop<=3));
  await page.screenshot({ path: resolve(out,'latest-record.png') });
  check('demo uses no backend/storage/device or external requests', !report.effects.length && !report.external.length && !report.errors.length);
  report.passed = true;
} catch(e) { report.errors.push(e.stack); process.exitCode=1; await page?.screenshot({path:resolve(out,'failure.png')}).catch(()=>{}); }
finally { await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2)); await browser.close(); for(const server of servers){server.closeAllConnections();await new Promise(r=>server.close(r));} }
