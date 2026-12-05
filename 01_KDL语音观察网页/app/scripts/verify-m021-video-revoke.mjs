import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { createM021Server } from './m021-demo.mjs';
const { webkit, chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const baseline = process.argv.includes('--baseline');
const { server } = await createM021Server(baseline ? 'dist-m021-r8-playback' : 'dist-m021-r8-video-jump');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const report = { baseline, controlledRevisionMessages: true, checks: [] };
try {
  for (const engine of ['webkit', 'chromium']) {
    const browser = await ({ webkit, chromium }[engine]).launch({ headless: true, ...(engine === 'chromium' ? { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' } : {}) });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(`http://127.0.0.1:${server.address().port}/?scenario=paint-long`);
      await page.evaluate(async () => {
        const { createM021Mock } = await import('/m021-mock.js');
        const { createM021Workspace } = await import('/m021-workspace.js');
        const controller = createM021Mock({ scenario: 'paint-long' }), subscribe = controller.subscribe, revise = controller.revise;
        let currentListener, notice = '';
        controller.subscribe = fn => { currentListener = fn; return subscribe(s => fn({ ...s, message: notice })); };
        controller.revise = async (...args) => { notice = ''; const result = await revise(...args); notice = args[2] ? '记录已恢复' : '记录已撤销，原文和原音仍保留'; currentListener({ ...controller.snapshot(), message: notice }); return result; };
        const workspace = createM021Workspace({ controller, paint: true });
        document.querySelector('.m021-workspace').replaceWith(workspace.element);
      });
      await page.waitForTimeout(350);
      for (const id of ['r24', 'r23', 'r22']) {
        await page.getByTestId('observation-records').evaluate(list => { list.scrollTop = list.scrollHeight; });
        await page.getByTestId(`details-${id}`).click(); await page.waitForTimeout(550);
        await page.evaluate(id => {
          const root = document.querySelector(`[data-record-id="${id}"]`), list = root.parentElement;
          window.trace = { active: true, frames: [] };
          const tick = () => { if (!trace.active) return; const r = root.getBoundingClientRect(); trace.frames.push({ top: r.top, height: r.height, phase: root.dataset.exitPhase, hidden: root.hidden, scroll: list.scrollTop, listTop: list.getBoundingClientRect().top, dialog: !!document.querySelector('dialog') }); requestAnimationFrame(tick); }; tick();
        }, id);
        await page.getByTestId(`revoke-${id}`).click(); await page.locator(`[data-record-id="${id}"]`).waitFor({ state: 'hidden' }); await page.waitForTimeout(50);
        const frames = await page.evaluate(() => { trace.active = false; return trace.frames; });
        const waiting = frames.filter(f => f.phase === 'waiting'), leaving = frames.filter(f => f.phase === 'leaving');
        const stable = waiting.length > 0 && waiting.every(f => Math.abs(f.top - frames[0].top) < 2 && Math.abs(f.listTop - frames[0].listTop) < 1)
          && leaving.length > 0 && Math.abs(leaving[0].top - waiting.at(-1).top) < 3;
        report.checks.push({ engine, id, stable, hidden: frames.at(-1).hidden, frames });
      }
    } finally { await browser.close(); }
  }
  report.passed = report.checks.every(c => c.stable && c.hidden);
  if (!report.passed && !baseline) process.exitCode = 1;
} finally {
  await new Promise(r => server.close(r)); await mkdir('evidence/m021-r8-video-jump', { recursive: true });
  await writeFile(`evidence/m021-r8-video-jump/revoke-${baseline ? 'baseline' : 'verification'}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.map(({ frames, ...rest }) => rest) }));
}
