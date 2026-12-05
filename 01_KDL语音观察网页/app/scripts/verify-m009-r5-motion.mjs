import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint, hash } from './files.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output=resolve(appRoot,'evidence/m009-r5');await mkdir(output,{recursive:true});
const server=await createFrontendServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1100}});
const source=await sourceFingerprint(),checks=[],errors=[];
page.on('pageerror',e=>errors.push(e.message));
async function check(name,fn){try{await fn();checks.push({name,passed:true});}catch(e){checks.push({name,passed:false,error:e.message});throw e;}}
const go=async()=>{await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForTimeout(2200);};
const sample=async ms=>page.evaluate(ms=>{for(const a of document.getAnimations()){a.pause();a.currentTime=ms;}},ms);
const transform=selector=>page.locator(selector).evaluate(n=>{const m=new DOMMatrixReadOnly(getComputedStyle(n).transform);return{x:m.m41,y:m.m42,scale:m.a,opacity:Number(getComputedStyle(n).opacity),rect:n.getBoundingClientRect().toJSON()};});
const shot=name=>page.screenshot({path:resolve(output,`motion-${name}.png`)});
try{
  await go();
  await check('首页真实加载1881px高清透明Logo',async()=>assert.equal(await page.getByTestId('kdl-logo').evaluate(n=>n.naturalWidth),1881));
  await check('HD图片采用真实RGBA，原图、参考视频和159份此前资料字节不变',async()=>{
    const png=await readFile(resolve(appRoot,'frontend/assets/kdl-logo-hd.png'));assert.equal(png[25],6);
    const frozen=JSON.parse((await readFile(resolve(output,'frozen-before.json'),'utf8')).trim());
    for(const [path,fingerprint] of Object.entries(frozen))assert.equal(hash(await readFile(path)),fingerprint,path);
    assert.equal(Object.keys(frozen).length,159);
  });
  await page.getByTestId('observer-input').fill('演示教师');await page.getByTestId('target-input').fill('蓝3');
  await sample(300);
  await check('Go激活弹跳保持112px真实命中区，12滴水花，视觉峰值超过原尺寸',async()=>{
    const b=await page.getByTestId('start-button').boundingBox(),disc=await page.locator('.activation-disc').boundingBox();
    assert.equal(b.width,112);assert.ok(disc.width>b.width*1.1);assert.equal(await page.locator('.activation-layer .intro-particle').count(),12);assert.equal(await page.getByTestId('start-button').isDisabled(),false);
  });await shot('go-splash');
  // Actual DOM click remains possible while the visual Go layer is running.
  await page.getByTestId('start-button').click();await sample(380);
  await check('清场段仅保留三字，输入和Go已消失',async()=>{
    assert.equal(await page.locator('.flight-letter').count(),3);assert.equal((await transform('.home-fields')).opacity,0);
    assert.equal((await transform('.kdl-start__button')).opacity,0);assert.equal((await transform('.incoming-page')).opacity,0);
  });await shot('letters-only');
  await sample(800);
  await check('KDL一起竖直上退蓄力，不向中间聚拢',async()=>{
    const k=await transform('[data-letter=K]'),d=await transform('[data-letter=D]'),l=await transform('[data-letter=L]');
    assert.ok(Math.abs(k.x)<.1&&k.y<0);assert.ok(Math.abs(d.x)<.1&&d.y<0);assert.ok(Math.abs(l.x)<.1&&l.y<0);
    assert.ok(Math.abs(k.y-d.y)<.1&&Math.abs(l.y-d.y)<.1);
  });await shot('anticipation');
  await sample(1100);
  await check('KDL刚开始下行时观察页仍无可见元素',async()=>{
    const d=await transform('[data-letter=D]');
    const incoming=await transform('.incoming-page');
    const groups=await page.locator('[data-page-enter]').evaluateAll(ns=>ns.map(n=>Number(getComputedStyle(n).opacity)));
    assert.ok(d.y<10);assert.equal(incoming.opacity,0);assert.deepEqual(groups,[0,0,0,0,0]);
  });
  await sample(1450);
  await check('三字滑过一段距离后才开始观察页顶部登场',async()=>{
    const k=await transform('[data-letter=K]'),d=await transform('[data-letter=D]'),l=await transform('[data-letter=L]');
    const header=await transform('.obs-header');
    assert.ok(k.x<0&&k.y>0);assert.ok(Math.abs(d.x)<.1&&d.y>0);assert.ok(l.x>0&&l.y>0);assert.ok((await transform('.incoming-page')).opacity>.8);
    const groups=await page.locator('[data-page-enter]').evaluateAll(ns=>ns.map(n=>Number(getComputedStyle(n).opacity)));
    assert.equal(groups.length,5);assert.ok(header.opacity>0);assert.equal(groups[1],0);assert.equal(groups[2],0);assert.equal(groups[3],0);assert.equal(groups[4],0);assert.equal(await page.locator('.incoming-page').evaluate(n=>n.inert),true);
  });await shot('page-handoff');

  await check('观察页使用延后且更柔和的分组登场参数',async()=>{
    const timing=await page.locator('[data-letter=D]').evaluate(n=>n.getAnimations()[0].effect.getTiming());
    assert.equal(timing.duration,1860);
    const tokens=await page.evaluate(()=>import('/interaction-tokens.js').then(module=>module.motionTokens));
    assert.equal(tokens.enterStagger,170);assert.equal(tokens.pageRevealDelay,1280);assert.equal(tokens.pageEnterDelay,1400);assert.equal(tokens.pageEnterDuration,460);assert.equal(tokens.pageEnterStartScale,.94);assert.equal(tokens.pageEnterPeak,1.018);assert.equal(tokens.recorderRevealDelay,110);
    const delayed=await page.locator('[data-page-enter-after-flight]').evaluateAll(ns=>ns.map(n=>n.getAnimations()[0]?.effect.getTiming().delay));
    assert.deepEqual(delayed,[1970,2080]);
    const frames=await page.locator('.obs-header').evaluate(n=>n.getAnimations()[0]?.effect.getKeyframes().map(frame=>frame.transform));
    assert.ok(frames.some(frame=>frame.includes('scale(0.94)')));assert.ok(frames.some(frame=>frame.includes('scale(1.018)')));
  });
  await check('下半程密集采样速度连续，无中途降至零或速度重启',async()=>{
    const speeds=await page.locator('[data-letter=D]').evaluate(n=>{
      const a=n.getAnimations()[0],duration=a.effect.getTiming().duration,ys=[];a.pause();
      for(let i=65;i<=94;i++){a.currentTime=duration*i/100;ys.push(new DOMMatrixReadOnly(getComputedStyle(n).transform).m42);}
      return ys.slice(1).map((y,i)=>y-ys[i]);
    });
    assert.ok(speeds.every(v=>v>.1));for(let i=1;i<speeds.length;i++)assert.ok(speeds[i]>speeds[i-1]*.8&&speeds[i]<speeds[i-1]*1.25);
  });

  await sample(1860);
  await check('三字完全冲出画面底边时录音控件仍未出现',async()=>{
    const clip=await page.getByTestId('flight-layer').boundingBox();for(const c of ['K','D','L'])assert.ok((await transform(`[data-letter=${c}]`)).rect.top>=clip.y+clip.height);
    assert.equal((await transform('.obs-recorder')).opacity,0);
  });
  await sample(2100);
  await check('三字完成后按住说话才开始登场',async()=>assert.ok((await transform('.obs-recorder')).opacity>0));
  await page.getByTestId('transition-skip').click();await page.waitForTimeout(40);
  await check('跳过完成后移除飞字、恢复控制并聚焦观察页标题',async()=>{
    assert.equal(await page.locator('.flight-layer').count(),0);assert.equal(await page.getByTestId('record-button').isDisabled(),false);assert.equal(await page.evaluate(()=>document.activeElement.id),'observation-title');
  });
  const record=page.getByTestId('record-button'),box=await record.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(140);
  await check('按住模拟录音时复制层声波可见，真实按钮命中区不放大',async()=>{
    assert.equal(await page.locator('.obs-recorder .press-copy .obs-wave').evaluate(n=>getComputedStyle(n).display),'flex');
    assert.equal((await record.boundingBox()).width,box.width);assert.equal(await page.getByTestId('observation-page').getAttribute('data-state'),'recording');
  });await shot('record-held');
  await page.waitForTimeout(750);await page.mouse.up();
  await check('松手立即进入保存等待，反馈不延迟停止',async()=>assert.equal(await page.getByTestId('observation-page').getAttribute('data-state'),'saving'));
  await page.waitForTimeout(660);
  await check('回弹后复制层清除',async()=>assert.equal(await page.locator('.press-copy').count(),0));
  await page.getByTestId('demo-scenario-filled').click();await page.waitForTimeout(650);
  const endButton=page.getByTestId('end-observation'),endBox=await endButton.boundingBox();
  await page.mouse.move(endBox.x+endBox.width/2,endBox.y+endBox.height/2);await page.mouse.down();await page.waitForTimeout(110);
  await check('普通按钮按下视觉放大，原命中区保持不变',async()=>{assert.ok((await transform('.press-copy')).rect.width>endBox.width);assert.equal((await endButton.boundingBox()).width,endBox.width);});
  // Dispatch release for the motion without activating the end action.
  await page.evaluate(({x,y})=>window.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y})),{x:endBox.x+endBox.width/2,y:endBox.y+endBox.height/2});
  const samples=[];
  for(const t of [235.2,392,559]){await page.locator('.press-copy').evaluate((n,t)=>{for(const a of n.getAnimations()){a.pause();a.currentTime=t;}},t);samples.push(await transform('.press-copy'));}
  await check('松开560ms仅缩小、轻弹放大再落稳；没有上下或左右位移',async()=>{assert.ok(samples[0].scale<1);assert.ok(samples[1].scale>1);assert.ok(Math.abs(samples[2].scale-1)<.004);assert.ok(samples.every(s=>s.x===0&&s.y===0));});
  await page.mouse.move(5,5);await page.mouse.up();await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await check('窗口失焦不会遗留按钮复制层',async()=>assert.equal(await page.locator('.press-copy').count(),0));
  const undo=page.getByTestId('undo-record');
  await undo.click();await page.waitForTimeout(40);
  const historyPopover=page.getByTestId('history-popover');
  await check('撤销选择框从顶部触发器下方以横向圆角形展开，不使用底部模态层',async()=>{
    const trigger=await undo.boundingBox(),layout=await historyPopover.evaluate(node=>({
      shellTop:node.closest('.observation-shell').getBoundingClientRect().top,
      top:Number.parseFloat(node.style.top),width:Number.parseFloat(node.style.width),
    }));
    assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(await historyPopover.getAttribute('aria-modal'),'false');
    assert.ok(layout.shellTop+layout.top>=trigger.y+trigger.height);assert.ok(layout.width>trigger.width*2);
  });
  const popoverFrames=await historyPopover.evaluate(node=>{
    const animation=node.getAnimations()[0];animation.pause();
    return [0,220,440].map(time=>{animation.currentTime=time;const style=getComputedStyle(node);return{opacity:Number(style.opacity),scale:new DOMMatrixReadOnly(style.transform).a};});
  });
  await check('选择框先收束、再横向展开，内容延后落稳',async()=>{
    assert.ok(popoverFrames[0].opacity<.05&&popoverFrames[0].scale<.25);
    assert.ok(popoverFrames[1].opacity>.9&&popoverFrames[1].scale>.6);
    assert.ok(Math.abs(popoverFrames[2].scale-1)<.03);
  });
  await historyPopover.evaluate(node=>{for(const animation of node.getAnimations({subtree:true})){animation.pause();animation.currentTime=600;}});
  await shot('history-popover');
  await page.getByTestId('confirm-undo-1').click();
  await check('选择后立即关闭浮层且不遗留点击复制层',async()=>assert.equal(await historyPopover.count(),0));
  for(const reason of ['resize','hidden','rapid-switch']){
    await page.getByTestId('demo-page-home').click();await page.getByTestId('intro-skip').click();await page.getByTestId('demo-scenario-filled').click();await page.getByTestId('start-button').click();
    if(reason==='resize')await page.setViewportSize({width:1430,height:1100});
    if(reason==='hidden')await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
    if(reason==='rapid-switch')await page.getByTestId('demo-page-export').click();
    await page.waitForTimeout(2750);
    await check(`转场中断 ${reason} 不遗留旧页或锁住控件`,async()=>{assert.equal(await page.locator('.flight-layer,.incoming-page').count(),0);assert.equal(await page.getByTestId('page-viewport').getAttribute('data-page'),reason==='rapid-switch'?'export':'observation');});
    if(reason==='hidden')await page.evaluate(()=>delete document.hidden);
  }
  await page.emulateMedia({reducedMotion:'reduce'});await page.getByTestId('demo-page-home').click();await page.getByTestId('demo-scenario-filled').click();await page.getByTestId('start-button').click();
  await check('减少动态直接到观察页，没有飞字水花或弹跳层',async()=>assert.equal(await page.locator('.flight-layer,.activation-layer,.press-copy').count(),0));
  await check('页面运行无异常且测试期间源码不漂移',async()=>{assert.deepEqual(errors,[]);assert.equal((await sourceFingerprint()).sha256,source.sha256);});
}catch(e){console.error(e.stack);process.exitCode=1;}
finally{
  await writeFile(resolve(output,'motion-report.json'),JSON.stringify({createdAt:new Date().toISOString(),environment:{browser:await browser.version(),kind:'DESKTOP_BROWSER',headless:true},sourceRevision:source.sha256,checks,errors,limits:['仅浏览器模拟','时间轴截图使用实际WAAPI定格，真实连续录屏另见browser-report','不证明真机或业务功能']},null,2));
  await browser.close();await new Promise(r=>server.close(r));console.log(`${checks.filter(c=>c.passed).length}/${checks.length} motion checks passed`);
}
