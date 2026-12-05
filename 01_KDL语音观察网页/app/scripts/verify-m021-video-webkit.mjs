import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { createM021Server } from './m021-demo.mjs';
const { webkit: chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const baseline = process.argv.includes('--baseline');
const { server } = await createM021Server(baseline ? 'dist-m021-r8-playback' : 'dist-m021-r8-video-jump');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true });
const report = { simulatedPlayback: true, sizes: [] };
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    await page.goto(`http://127.0.0.1:${server.address().port}/?scenario=long`);
    await page.evaluate(async () => {
      const { createM021Workspace } = await import('/m021-workspace.js');
      const { createM021Mock } = await import('/m021-mock.js');
      const controller = createM021Mock({ scenario: 'long' });
      let state = controller.snapshot(), listener; for (const record of state.records) record.source = 'manual';
      controller.subscribe = fn => { listener = fn; fn(state); return () => {}; };
      controller.play = id => { state = { ...state, message: '正在读取原音…', playback: { id, playing: false, progress: 0 } }; listener(state); };
      const workspace = createM021Workspace({ controller, paint: true });
      document.querySelector('.m021-workspace').replaceWith(workspace.element);
      window.playbackState = (message, playing, progress) => { state = { ...state, message, playback: { id: 'r24', playing, progress } }; listener(state); };
    });
    await page.waitForTimeout(300);
    const list = page.getByTestId('observation-records');
    await list.evaluate(node => { node.scrollTop = node.scrollHeight; });
    const measure = () => page.evaluate(() => {
      const list = document.querySelector('[data-testid="observation-records"]');
      const card = list.querySelector('[data-record-id="r24"]');
      return { top: card.getBoundingClientRect().top, height: card.getBoundingClientRect().height, listTop: list.getBoundingClientRect().top, scrollTop: list.scrollTop, feedback: document.querySelector('[data-testid="observation-feedback"]').hidden };
    });
    const before = await measure(), frames = [];
    await page.getByTestId('play-r24').click(); frames.push(await measure());
    for (const [message, playing, progress] of [['正在播放原音', true, .25], ['播放已暂停', false, .25], ['正在读取原音…', false, .25], ['正在播放原音', true, .8], ['播放结束', false, 1]]) {
      await page.evaluate(args => window.playbackState(...args), [message, playing, progress]); frames.push(await measure());
    }
    const stable = frames.every(frame => Math.abs(frame.top - before.top) < 1 && Math.abs(frame.listTop - before.listTop) < 1 && Math.abs(frame.height - before.height) < 1 && Math.abs(frame.scrollTop - before.scrollTop) < 1);
    await page.evaluate(() => window.playbackState('原音播放失败，请重试', false, 0));
    const errorVisible = await page.getByTestId('observation-feedback').isVisible();
    report.sizes.push({ viewport, before, frames, stable, errorVisible });
    await page.close();
  }
  report.passed = report.sizes.every(row => row.stable && row.errorVisible);
  if (!report.passed && !baseline) process.exitCode = 1;
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
  await mkdir('evidence/m021-r8-video-jump/webkit', { recursive: true });
  await writeFile(`evidence/m021-r8-video-jump/webkit/${baseline ? 'baseline' : 'verification'}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
