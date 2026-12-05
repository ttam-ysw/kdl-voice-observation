import { createRequire } from 'node:module';
import { writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, 'evidence/m009-r8');
await mkdir(output, { recursive: true });
const source = await sourceFingerprint(), checks = [], errors = [], measurements = {};
const server = await createFrontendServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const pixels = await browser.newPage();
page.on('pageerror', error => errors.push(error.message));
const by = id => page.getByTestId(id);
const click = id => by(id).evaluate(n => n.click());
const check = (name, pass, details) => { checks.push({ name, passed: Boolean(pass), details }); assert.ok(pass, name + ': ' + JSON.stringify(details)); };
const shot = name => page.screenshot({ path: resolve(output, `${name}.png`) });
const sample = async (selector, time) => page.locator(selector).evaluate((n, time) => { for (const a of n.getAnimations({ subtree: true })) { a.pause(); a.currentTime = time; } }, time);
const finish = async selector => { await page.locator(selector).evaluate(n => n.getAnimations({ subtree: true }).forEach(a => { if (a.effect.getTiming().iterations !== Infinity) a.finish(); })); await page.waitForTimeout(20); };
const layout = selector => page.locator(selector).evaluate(n => ({ ...n.getBoundingClientRect().toJSON(), opacity: Number(getComputedStyle(n).opacity), transform: getComputedStyle(n).transform }));
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await click('demo-page-observation'); await click('demo-scenario-many-records');
  await page.evaluate(() => scrollTo(0, 0));
  const capsule = await layout('.obs-history-capsule');
  await click('undo-record');
  await sample('.obs-history-surface', 0);
  const start = await layout('.obs-history-surface');
  check('展开从原胶囊的位置和尺寸起步', Math.abs(start.x - capsule.x) < 1 && Math.abs(start.y - capsule.y) < 1 && Math.abs(start.width - capsule.width) < 1, { start, capsule });
  await shot('popover-00-source');
  await sample('.obs-history-surface', 90);
  const seed = await layout('.obs-history-surface');
  check('先收束成小圆且文字尚未出现', Math.abs(seed.width - seed.height) < 1 && seed.width < 50 && (await layout('.obs-history-popover__body')).opacity === 0, seed);
  await shot('popover-01-seed');
  await sample('.obs-history-surface', 350);
  const opening = await layout('.obs-history-surface'), body = await layout('.obs-history-popover__body');
  check('外框展开时内容保持最终宽度，没有横向拉伸字形', opening.width > seed.width && body.width === 278 && !body.transform.includes('matrix(0.'), { opening, body });
  await shot('popover-02-expand');
  await finish('.obs-history-surface');
  check('展开结束归位且保留顶部操作区域', (await by('history-popover').getAttribute('data-morph')) === 'open' && (await layout('.obs-history-surface')).y >= capsule.bottom, await layout('.obs-history-surface'));
  await shot('popover-03-five-rows');
  const list = await page.locator('.obs-history-options').evaluate(n => {
    const r = n.getBoundingClientRect(), rows = [...n.children].map(b => ({ id: b.dataset.testid, ...b.getBoundingClientRect().toJSON() }));
    return { rect: r.toJSON(), height: n.clientHeight, scrollHeight: n.scrollHeight, rows, visible: rows.filter(b => b.top >= r.top - 1 && b.bottom <= r.bottom + 1).length };
  });
  check('12条候选只露出5条，其余在框内滚动', list.visible === 5 && list.scrollHeight > list.height && list.rows[0].id === 'confirm-undo-24' && list.rows.at(-1).id === 'confirm-undo-13', list);
  await page.keyboard.press('End');
  check('键盘End可到达最旧候选，框内自动滚动', await by('confirm-undo-13').evaluate(n => n === document.activeElement) && await page.locator('.obs-history-options').evaluate(n => n.scrollTop > 100));
  await page.keyboard.press('Escape');
  await sample('.obs-history-morph-closing', 313);
  const closing = await layout('.obs-history-morph-closing');
  check('收回途中先变成圆，关闭层不接收点击', Math.abs(closing.width - closing.height) < 1 && await page.locator('.obs-history-morph-closing').evaluate(n => n.inert && getComputedStyle(n).pointerEvents === 'none'), closing);
  await shot('popover-04-close-seed');
  await finish('.obs-history-morph-closing');
  check('收回后原胶囊完整恢复且焦点归位', await page.locator('.obs-history-surface').count() === 0 && await by('undo-record').evaluate(n => n === document.activeElement) && await page.locator('.obs-history-capsule').getAttribute('data-morph') === null);
  await click('restore-record'); await finish('.obs-history-surface');
  check('恢复候选也按最新记录在前', await page.locator('.obs-history-option').first().getAttribute('data-testid') === 'confirm-restore-12');
  await click('confirm-restore-12');
  check('选择立即更新记录，收回动画只留下不可交互轮廓', await by('record-12').count() === 1 && await by('history-popover').count() === 0 && await page.locator('.obs-history-morph-closing').count() === 1);
  await finish('.obs-history-morph-closing');
  // Reverse in the middle of expansion: the first closing frame must equal the painted frame.
  await click('undo-record'); await sample('.obs-history-surface', 330);
  const beforeReverse = await layout('.obs-history-surface');
  await page.keyboard.press('Escape'); await sample('.obs-history-morph-closing', 0);
  const afterReverse = await layout('.obs-history-morph-closing');
  check('展开中途关闭从当前轮廓接续，不跳到完整尺寸', ['x','y','width','height'].every(key => Math.abs(beforeReverse[key] - afterReverse[key]) < 1), { beforeReverse, afterReverse });
  await click('restore-record'); await page.waitForTimeout(750);
  check('收回中切换另一选择框无双层或失踪胶囊', await by('history-popover').count() === 1 && await page.locator('.obs-history-surface').count() === 1);
  // Outside tap must dismiss only, never activate the end control beneath it.
  await by('end-observation').click(); await page.waitForTimeout(520);
  check('点框外结束按钮只关闭选择框，没有误结束课堂', await by('observation-page').count() === 1 && await by('export-page').count() === 0);

  for (const [width, textScale] of [[320,1],[390,1],[430,1],[1440,1],[320,2]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(scale => { document.documentElement.style.fontSize = `${scale * 100}%`; scrollTo(0, 0); }, textScale);
    await click('undo-record'); await finish('.obs-history-surface');
    const bounds = await layout('.obs-history-surface');
    check(`${width}px及${textScale * 100}%字号下选择框不超出屏幕`, bounds.left >= 0 && bounds.right <= width + 1 && bounds.bottom <= 829, bounds);
    if (textScale === 2) await shot('popover-320-text200');
    await click('undo-record'); await finish('.obs-history-morph-closing');
    await click('demo-scenario-recording'); await by('record-button').scrollIntoViewIfNeeded();
    // Check the maximum bar height against the actual painted gradient, at both bar tips.
    const tips = await page.locator('.obs-wave').evaluate(n => {
      for (const a of n.getAnimations({subtree:true})) { a.pause(); a.currentTime = 680; }
      return [...n.children].map(b => { const r=b.getBoundingClientRect(); return [{x:r.x+r.width/2,y:r.y+1},{x:r.x+r.width/2,y:r.bottom-1}]; }).flat();
    });
    await shot(`wave-${width}-text${textScale * 100}`);
    check(`${width}px录音状态去掉松开结束提示`, !(await page.locator('.obs-recorder').textContent()).includes('松开结束') && await page.locator('.obs-recorder-help').textContent() === '');
    await page.locator('.obs-wave').evaluate(n => n.style.visibility = 'hidden');
    const png = await page.screenshot();
    const colors = await pixels.evaluate(async ({ png, tips }) => {
      const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
      const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
      const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0);
      return tips.map(({x,y})=>Array.from(ctx.getImageData(Math.round(x),Math.round(y),1,1).data));
    }, { png: png.toString('base64'), tips });
    check(`${width}px及${textScale * 100}%字号下所有声纹端点都落在蓝色渐变内`, colors.every(([r,g,b,a])=>a===255 && b-r>55 && b>g+10), colors.filter(([r,g,b])=>!(b-r>55&&b>g+10)));
    await page.locator('.obs-wave').evaluate(n => n.style.visibility = '');
    await click('demo-scenario-many-records');
  }
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(()=>document.documentElement.style.fontSize='100%');
  await click('demo-scenario-filled');
  await by('end-observation').scrollIntoViewIfNeeded();
  const hit = await by('end-observation').boundingBox();
  await page.mouse.move(hit.x+hit.width/2, hit.y+hit.height/2); await page.mouse.down(); await page.waitForTimeout(190);
  const enlarged=await layout('.press-copy');
  check('普通按钮放大8.5%，真实命中区仍不变化', Math.abs(enlarged.width/hit.width-1.085)<.003 && Math.abs((await by('end-observation').boundingBox()).width-hit.width)<.1);
  await page.mouse.move(1,1); await page.mouse.up();
  await click('demo-page-export'); await page.waitForTimeout(700);
  const slotBefore = await layout('[data-testid="export-ledger-card"] .export-step__action-slot');
  const audioBefore = await layout('[data-testid="export-audio-card"]');
  await by('export-ledger').click();
  check('导出立即锁定操作但保留旧文字过渡层', await by('export-ledger-card').getAttribute('aria-busy')==='true' && await page.locator('.export-step__previous-label').count()===1 && await page.locator('.press-copy').count()===0);
  await sample('[data-testid=export-ledger-card] .export-step__action-slot', 140);
  check('新准备文字在旧文字淡出前不抢先出现', (await layout('[data-testid="export-ledger-status"]')).opacity===0);
  await shot('export-01-label-out');
  await sample('[data-testid=export-ledger-card] .export-step__action-slot', 420); await shot('export-02-preparing-in');
  await finish('[data-testid=export-ledger-card] .export-step__action-slot');
  const slotAfter=await layout('[data-testid="export-ledger-card"] .export-step__action-slot');
  const audioAfter=await layout('[data-testid="export-audio-card"]');
  check('导出按钮变准备框时高度不跳动，下方音频卡不移位', Math.abs(slotAfter.height-slotBefore.height)<1 && Math.abs(audioBefore.y-audioAfter.y)<1, {slotBefore,slotAfter,audioBefore,audioAfter});
  check('准备状态有可辨识的停留而非立即闪过', await by('export-ledger-card').getAttribute('data-state')==='busy');
  await page.waitForFunction(()=>document.querySelector('[data-testid="export-ledger-card"]').dataset.state==='handed-off');
  await page.waitForTimeout(700); await shot('export-03-delivered');
  check('准备完成后只解锁音频，仍须人工确认', await by('export-audio').isEnabled() && await by('export-confirm').isDisabled());
  await by('export-audio').click(); await by('export-close').click(); await page.waitForTimeout(280);
  check('准备中关闭不留下旧标签或按钮覆盖层', await by('export-panel').isHidden() && await page.locator('.export-step__previous-label').count()===0);
  await by('export-continue').click(); await page.waitForTimeout(700);
  check('继续导出正常回到当前状态且无残留副本', await by('export-panel').isVisible() && await page.locator('.press-copy').count()===0);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await click('demo-page-observation'); await click('demo-scenario-many-records'); await click('undo-record');
  check('减少动态时直接显示最终选择框，无轮廓和内容动画', await page.locator('.obs-history-surface').evaluate(n=>n.getAnimations({subtree:true}).length===0));
  await page.keyboard.press('Escape');
  check('减少动态时关闭无残留且焦点归位', await page.locator('.obs-history-surface').count()===0 && await by('undo-record').evaluate(n=>n===document.activeElement));
  check('无浏览器异常，验证期间源码未变', errors.length===0 && (await sourceFingerprint()).sha256===source.sha256, errors);
} catch (error) { errors.push(error.stack); console.error(error.stack); process.exitCode=1; }
finally {
  await writeFile(resolve(output,'motion-report.json'),JSON.stringify({sourceRevision:source.sha256,createdAt:new Date().toISOString(),checks,errors,measurements,limitations:['本机Chrome模拟视口及实际像素取样，不是安卓或iPhone真机证据。']},null,2));
  await browser.close(); await new Promise(r=>server.close(r));
  console.log(JSON.stringify({passed:checks.filter(c=>c.passed).length,total:checks.length,errors}));
}


