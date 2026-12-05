import { createRequire } from 'node:module';
import { writeFile, copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, 'evidence/m009-r8');
await mkdir(resolve(output, 'recovery-recordings'), { recursive: true });
const source = await sourceFingerprint(), checks = [], errors = [], measurements = {};
const server = await createFrontendServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.on('pageerror', error => errors.push(error.message));
const by = id => page.getByTestId(id);
const click = id => by(id).evaluate(n => n.click());
const check = (name, pass, details) => { checks.push({ name, passed: Boolean(pass), details }); assert.ok(pass, name + ': ' + JSON.stringify(details)); };
const sample = async (selector, time) => page.locator(selector).evaluate((n, time) => { for (const a of n.getAnimations({ subtree: true })) { a.pause(); a.currentTime = time; } }, time);
const finish = async selector => { await page.locator(selector).evaluate(n => n.getAnimations({ subtree: true }).forEach(a => { if (a.effect.getTiming().iterations !== Infinity) a.finish(); })); await page.waitForTimeout(20); };
const layout = selector => page.locator(selector).evaluate(n => ({ ...n.getBoundingClientRect().toJSON(), opacity: Number(getComputedStyle(n).opacity), scale: new DOMMatrixReadOnly(getComputedStyle(n).transform).a, color: getComputedStyle(n).backgroundColor }));
async function scenario(name) { await click(`demo-scenario-${name}`); await page.waitForTimeout(480); }
async function press(id) {
  await by(id).scrollIntoViewIfNeeded();
  const box = await by(id).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(190);
}
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`); await click('demo-page-observation');
  await scenario('many-records'); await page.evaluate(() => scrollTo(0, 0)); await click('undo-record');
  const curve = [];
  for (const time of [0,90,116,129,147,166,185,216,247,279,310,347,397,460]) {
    await sample('.obs-history-surface', time); curve.push({ time, ...(await layout('.obs-history-surface')) });
  }
  measurements.popover = curve;
  const widthAt = time => curve.find(item => item.time === time).width;
  const initial = (widthAt(129)-widthAt(116))/13;
  const fast = (widthAt(185)-widthAt(147))/38;
  const braking = (widthAt(279)-widthAt(247))/32;
  const overshoot = Math.max(...curve.map(item=>item.width))/widthAt(460);
  check('460ms选择框保留26ms蓄力后停顿', Math.abs(widthAt(90)-44)<1 && Math.abs(widthAt(116)-44)<1);
  check('展开实际速度先加速，再明显减速', fast>initial*2 && braking<fast*.35 && braking>0, {initial,fast,braking});
  check('完整尺寸附近只有小幅回弹', overshoot>1.001 && overshoot<1.025, {overshoot});
  await finish('.obs-history-surface'); await page.keyboard.press('Escape'); await finish('.obs-history-morph-closing');

  for (const name of ['error','storage-error','short','interrupted','missing-audio']) {
    await scenario(name);
    const retry = ['error','storage-error'].includes(name), id = retry ? 'retry-capture' : 'rerecord-capture';
    const before = await layout('[data-testid=pending-capture]');
    await press(id);
    check(`${name}按下副本位于所属卡片内部`, await page.locator('[data-testid=pending-capture] .press-copy').count()===1);
    await page.mouse.up();
    check(`${name}状态切换后旧按钮和副本在下一帧前清理`, await page.locator('.press-copy').count()===0 && await by(id).count()===0 && await page.locator('.obs-recovery-before button').count()===0);
    const card = '[data-testid=pending-capture]';
    check(`${name}只保留一个可访问的待处理卡片`, await by('pending-capture').count()===1 && await page.locator('.obs-recovery-before').evaluate(n=>n.inert&&n.getAttribute('aria-hidden')==='true'));
    await sample(card, 0); const start = await layout(card);
    check(`${name}过渡从原卡片尺寸和颜色连续起步`, Math.abs(start.height-before.height)<1 && start.color===before.color, {before,start});
    await sample(card, 210.8); const peak = await layout(card);
    check(`${name}先放大4.5%，峰值仍保持原色`, Math.abs(peak.scale-1.045)<.001 && peak.color===before.color, peak);
    if(name==='error') await page.screenshot({path:resolve(output,'retry-01-red-peak.png')});
    await sample(card, 420); const returning = await layout(card);
    if(retry) check(`${name}回缩阶段才开始渐变黄色`, returning.color!==peak.color && returning.scale<peak.scale && returning.scale>1, returning);
    if(name==='error') await page.screenshot({path:resolve(output,'retry-02-color-return.png')});
    await finish(card); const done = await layout(card);
    check(`${name}结束后尺寸归位，无动画层或内联高度残留`, done.scale===1 && await page.locator('.obs-recovery-before,.press-copy,[data-recovery]').count()===0 && await by('pending-capture').evaluate(n=>n.style.height===''&&n.style.overflow===''));
    if(name==='error') await page.screenshot({path:resolve(output,'retry-03-yellow-settled.png')});
    if(!retry) check(`${name}焦点交给重新录音按钮且可以立即操作`, await by('record-button').evaluate(n=>n===document.activeElement&&!n.disabled));
    measurements[name]={before,start,peak,returning,done};
  }

  await scenario('error'); await by('retry-capture').focus(); await page.keyboard.press('Enter');
  check('键盘重试同样没有旧按钮层且焦点交给处理中卡片', await page.locator('.press-copy').count()===0 && await by('pending-capture').evaluate(n=>n===document.activeElement));
  await page.setViewportSize({width:320,height:844});
  check('变更屏幕尺寸会安全结束卡片动画', await page.locator('.obs-recovery-before,[data-recovery]').count()===0);
  await scenario('short'); await click('rerecord-capture'); await by('record-button').focus(); await page.keyboard.down(' '); await page.waitForTimeout(120); await page.keyboard.up(' ');
  check('回弹途中可开始并松开下一次录音，不等待动画结束', await by('pending-capture').getAttribute('data-capture-status')==='short' && await page.locator('.obs-recovery-before').count()===0);
  await scenario('error'); await click('retry-capture'); await click('demo-page-home');
  check('卡片过渡中离开观察页无残留', await page.locator('.obs-recovery-before,.press-copy').count()===0);
  await page.emulateMedia({reducedMotion:'reduce'}); await click('demo-page-observation'); await scenario('error'); await by('retry-capture').click();
  check('减少动态时直接转为黄色，无回弹或旧按钮层', await by('pending-capture').getAttribute('data-capture-status')==='pending' && await page.locator('.obs-recovery-before,.press-copy').count()===0 && await by('pending-capture').evaluate(n=>n.getAnimations({subtree:true}).length===0));

  // Capture actual uninterrupted interaction, separate from sampled diagnostic frames.
  const film = await browser.newContext({viewport:{width:390,height:844},recordVideo:{dir:resolve(output,'recovery-recordings'),size:{width:390,height:844}}});
  const filming = await film.newPage(); filming.on('pageerror',e=>errors.push(e.message));
  await filming.goto(`http://127.0.0.1:${server.address().port}`);
  const filmClick = id => filming.getByTestId(id).evaluate(n=>n.click());
  await filmClick('demo-page-observation'); await filmClick('demo-scenario-error'); await filming.waitForTimeout(700);
  const filmedPress = async id => { const n=filming.getByTestId(id);await n.scrollIntoViewIfNeeded();const b=await n.boundingBox();await filming.mouse.move(b.x+b.width/2,b.y+b.height/2);await filming.mouse.down();await filming.waitForTimeout(250);await filming.mouse.up(); };
  await filmedPress('retry-capture'); await filming.waitForTimeout(1150);
  await filmClick('demo-scenario-short'); await filming.waitForTimeout(550); await filmedPress('rerecord-capture'); await filming.waitForTimeout(800);
  await filmClick('demo-scenario-many-records'); await filming.evaluate(()=>scrollTo(0,0)); await filming.waitForTimeout(450);
  await filmedPress('undo-record'); await filming.waitForTimeout(1050); await filming.keyboard.press('Escape'); await filming.waitForTimeout(650);
  await filmedPress('restore-record'); await filming.waitForTimeout(1050); await filming.keyboard.press('Escape'); await filming.waitForTimeout(650);
  const video=filming.video(); await film.close(); await copyFile(await video.path(),resolve(output,'recovery-and-curve.webm'));
  check('无浏览器异常，验证期间源码未变', errors.length===0 && (await sourceFingerprint()).sha256===source.sha256, errors);
} catch(error) { errors.push(error.stack); console.error(error.stack); process.exitCode=1; }
finally {
  await writeFile(resolve(output,'recovery-report.json'),JSON.stringify({sourceRevision:source.sha256,createdAt:new Date().toISOString(),checks,errors,measurements,limitations:['桌面Chrome模拟与实际录屏；未验证手机真机、真实录音或ASR。']},null,2));
  await browser.close(); await new Promise(r=>server.close(r));
  console.log(JSON.stringify({passed:checks.filter(c=>c.passed).length,total:checks.length,errors}));
}

