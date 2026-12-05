import { createRequire } from 'node:module';
import { writeFile, copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, 'evidence/m009-r8'); await mkdir(resolve(output,'surface-recordings'),{recursive:true});
const source=await sourceFingerprint(),checks=[],errors=[],measurements={};
const server=await createFrontendServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const page=await browser.newPage({viewport:{width:390,height:844}});page.on('pageerror',e=>errors.push(e.message));
page.setDefaultTimeout(7000);
const by=id=>page.getByTestId(id), click=id=>by(id).evaluate(n=>n.click());
const check=(name,pass,details)=>{checks.push({name,passed:Boolean(pass),details});assert.ok(pass,name+': '+JSON.stringify(details));};
const sample=(selector,time)=>page.locator(selector).evaluate((n,t)=>{for(const a of n.getAnimations({subtree:true})){a.pause();a.currentTime=t;}},time);
const finish=async selector=>{await page.locator(selector).evaluate(n=>n.getAnimations({subtree:true}).forEach(a=>{if(a.effect.getTiming().iterations!==Infinity)a.finish();}));await page.waitForTimeout(20);};
const box=selector=>page.locator(selector).evaluate(n=>({...n.getBoundingClientRect().toJSON(),color:getComputedStyle(n).backgroundColor,scale:new DOMMatrixReadOnly(getComputedStyle(n).transform).a}));
async function scenario(name){await click(`demo-scenario-${name}`);await page.waitForTimeout(450);}
async function place(id,fraction){await by(id).evaluate((n,f)=>{const r=n.getBoundingClientRect();scrollTo(0,scrollY+(r.top+r.bottom)/2-innerHeight*f);},fraction);await page.waitForTimeout(40);}
async function cardMorph(label,old){
  const sel='[data-testid="record-1"]';await by('record-1').waitFor();await sample(sel,0);const start=await box(sel);
  check(`${label}白卡从同一条黄卡的尺寸与黄色起步`,start.color===old.color&&Math.abs(start.height-old.height)<1,{old,start});
  await sample(sel,210.8);const peak=await box(sel);check(`${label}先放大4.5%且峰值仍为黄色`,Math.abs(peak.scale-1.045)<.001&&peak.color===old.color,peak);
  await page.screenshot({path:resolve(output,`${label}-yellow-peak.png`)});
  await sample(sel,420);const returning=await box(sel);check(`${label}回缩时渐变白色`,returning.scale<peak.scale&&returning.scale>1&&returning.color!==old.color,returning);
  await finish(sel);check(`${label}归位后白色清晰且临时层已清理`,(await box(sel)).color==='rgb(255, 255, 255)'&&await page.locator('.obs-recovery-before,[data-recovery]').count()===0);
  measurements[label]={old,start,peak,returning};
}
try{
  await page.goto(`http://127.0.0.1:${server.address().port}`);await click('demo-page-observation');await scenario('pending');
  const yellow=await box('[data-testid=pending-capture]');await cardMorph('asr-finalize',yellow);
  check('两项文字操作共用一个完整椭圆胶囊',await page.locator('[data-testid=record-1] .obs-action-capsule').evaluate(n=>n.children.length===2&&parseFloat(getComputedStyle(n).borderRadius)>100));
  check('语音转写标签没有背景、边框或背景占位',await page.locator('.obs-source-tag').evaluate(n=>getComputedStyle(n).backgroundColor==='rgba(0, 0, 0, 0)'&&parseFloat(getComputedStyle(n).borderWidth)===0&&getComputedStyle(n).padding==='0px'));
  await place('details-1',.28);
  await by('details-1').evaluate(n=>n.addEventListener('click',()=>{
    window.__surfaceFrames=[];const start=performance.now();
    const tick=()=>{const d=document.querySelector('[data-testid=observation-dialog]');window.__surfaceFrames.push({elapsed:performance.now()-start,state:d?.dataset.morph,height:d?.getBoundingClientRect().height});if(performance.now()-start<580)requestAnimationFrame(tick);};requestAnimationFrame(tick);
  },{once:true}));
  await by('details-1').click();await page.waitForTimeout(610);const actualFrames=await page.evaluate(()=>window.__surfaceFrames);measurements.actualOpening=actualFrames;
  const complete=actualFrames.find(f=>f.state==='open');
  check('真实点击后仍完整播放460ms，没有被自动定位提前跳过',complete?.elapsed>=430&&complete?.elapsed<560&&actualFrames.some(f=>f.elapsed>80&&f.elapsed<180&&f.state==='opening'),{complete,frames:actualFrames});
  await page.keyboard.press('Escape');await page.waitForTimeout(500);

  for(const type of ['details','edit','manual'])for(const direction of ['down','up']){
    await scenario(type==='manual'?'interrupted':'filled');
    const id=type==='manual'?'manual-capture':`${type}-${direction==='up'?2:1}`;
    if(type==='manual'&&direction==='up')await by(id).evaluate(n=>{n.closest('.obs-pending-card').style.marginTop='300px';});
    await place(id,direction==='down'?.28:.65);
    const sourceBox=await by(id).evaluate(n=>(n.closest('.obs-action-capsule')||n).getBoundingClientRect().toJSON());
    const trigger=await by(id).boundingBox();await by(id).click();
    const surface='[data-testid=observation-dialog]';await sample(surface,0);
    const start=await box(surface),times=await by('observation-dialog').evaluate(n=>n.getAnimations({subtree:true}).map(a=>a.effect.getComputedTiming().endTime));
    check(`${type}/${direction}从原按钮胶囊位置连续展开`,['x','y','width','height'].every(k=>Math.abs(start[k]-sourceBox[k])<1),{start,sourceBox});
    check(`${type}/${direction}完整展开时长统一460ms`,Math.max(...times)===460,times);
    await sample(surface,90);const seed=await box(surface);check(`${type}/${direction}沿用先收圆的动作`,Math.abs(seed.width-44)<1&&Math.abs(seed.height-44)<1,seed);
    await finish(surface);const final=await box(surface);
    check(`${type}/${direction}自动判断并展开到按钮对应一侧`,await by('observation-dialog').getAttribute('data-direction')===direction&&(direction==='down'?final.top>=trigger.y+trigger.height-1:final.bottom<=trigger.y+1),{final,trigger});
    check(`${type}/${direction}边界在屏幕内且文字不缩放`,final.left>=11&&final.right<=379&&final.top>=11&&final.bottom<=833&&await page.locator('.obs-anchored-dialog .obs-dialog-content').evaluate(n=>getComputedStyle(n).transform==='none'),final);
    if(type!=='details')check(`${type}/${direction}展开后焦点交给输入框`,await by('observation-text-editor').evaluate(n=>n===document.activeElement));
    await page.screenshot({path:resolve(output,`${type}-${direction}.png`)});
    await page.keyboard.press('Escape');await sample(surface,0);const closeStart=await box(surface);
    check(`${type}/${direction}收回从当前尺寸起步且同为460ms`,Math.abs(final.height-closeStart.height)<1&&await by('observation-dialog').evaluate(n=>Math.max(...n.getAnimations({subtree:true}).map(a=>a.effect.getComputedTiming().endTime))===460));
    await finish(surface);check(`${type}/${direction}收回后无残留并返回触发按钮`,await by('observation-dialog').count()===0&&await by(id).evaluate(n=>n===document.activeElement&&(getComputedStyle(n.closest('.obs-action-capsule')||n).opacity==='1')));
  }

  await scenario('missing-audio');await place('manual-capture',.28);await by('manual-capture').click();await finish('[data-testid=observation-dialog]');
  await by('observation-text-editor').fill('蓝3主动接应队友。');await by('save-record-text').click();
  check('缺少原音时仍需明确确认，不被新弹层绕过',await by('record-1').count()===0&&await by('observation-dialog').textContent().then(t=>t.includes('请先确认原音证据缺失')));
  await by('missing-audio-confirm').check();const manualYellow=await box('[data-testid=pending-capture]');await by('save-record-text').click();await cardMorph('manual-finalize',manualYellow);
  await page.waitForTimeout(500);check('手动入账保留缺失标记且没有虚假播放按钮',await by('play-1').count()===0&&(await by('record-1').textContent()).includes('原音证据缺失'));
  await scenario('filled');await place('edit-1',.28);await by('edit-1').click();await sample('[data-testid=observation-dialog]',220);
  const beforeReverse=await box('[data-testid=observation-dialog]');await page.keyboard.press('Escape');await sample('[data-testid=observation-dialog]',0);
  check('展开中途收回从当前画面接续',Math.abs((await box('[data-testid=observation-dialog]')).height-beforeReverse.height)<1);
  await click('details-2');await finish('[data-testid=observation-dialog]');check('收回中切换另一入口只保留一个弹层',await page.locator('dialog[open]').count()===1);
  await page.keyboard.press('Escape');await finish('[data-testid=observation-dialog]');

  for(const [width,scale]of [[320,1],[430,1],[1440,1],[320,2]]){
    await page.setViewportSize({width,height:844});await page.evaluate(s=>document.documentElement.style.fontSize=`${s*100}%`,scale);await scenario('filled');
    await place('edit-2',.65);await by('edit-2').click();await finish('[data-testid=observation-dialog]');const rect=await box('[data-testid=observation-dialog]');
    check(`${width}px/${scale*100}%字号下编辑框在可见范围内`,rect.left>=11&&rect.right<=width-11&&rect.top>=11&&rect.bottom<=833,rect);
    await by('observation-text-editor').fill('蓝3完成两次传接球。');await by('save-record-text').click();await page.waitForTimeout(490);
    check(`${width}px/${scale*100}%字号下可以保存修订且首次原文保留`,(await by('record-2').textContent()).includes('蓝3完成两次传接球。')&&(await by('record-2').textContent()).includes('原文完整保留'));
  }

  for(const [width,scale]of [[390,1],[320,2]]){
    await page.setViewportSize({width,height:844});await page.evaluate(s=>document.documentElement.style.fontSize=`${s*100}%`,scale);await click('demo-page-export');await click('demo-scenario-confirmed');await page.waitForTimeout(700);
    await by('export-cleanup').click();await page.waitForTimeout(500);
    for(const id of ['export-delete-audio','export-delete-all','export-cancel-cleanup']){
      await by(id).scrollIntoViewIfNeeded();const original=await by(id).boundingBox();await page.mouse.move(original.x+original.width/2,original.y+original.height/2);await page.mouse.down();await page.waitForTimeout(200);
      const copy=await box('.press-copy'),live=await by(id).boundingBox();
      const dx=copy.x+copy.width/2-(live.x+live.width/2),dy=copy.y+copy.height/2-(live.y+live.height/2);
      check(`${id}/${width}px按下放大中心保持原位`,Math.abs(dx)<1&&Math.abs(dy)<1&&Math.abs(copy.width/live.width-1.085)<.003,{dx,dy,copy,live});
      check(`${id}/${width}px副本位于当前清理卡片且不继承外边距`,await page.locator('.export-cleanup-sheet > .press-copy').count()===1&&await page.locator('.press-copy').evaluate(n=>getComputedStyle(n).margin==='0px'));
      if(scale===1)await page.screenshot({path:resolve(output,`${id}-pressed.png`)});
      await page.mouse.move(1,1);await page.mouse.up();
    }
    await by('export-delete-all').click();await page.waitForTimeout(500);check(`${width}px进入二次确认后没有旧按钮层`,await by('export-confirm-delete').count()===1&&await page.locator('.press-copy').count()===0);
    await by('export-cancel-delete').click();await page.waitForTimeout(450);await by('export-cancel-cleanup').click();await page.waitForTimeout(250);check(`${width}px收起清理界面无残留`,await by('export-cleanup-dialog').count()===0&&await page.locator('.press-copy').count()===0);
  }
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>document.documentElement.style.fontSize='100%');await click('demo-page-observation');await scenario('filled');
  await by('record-button').focus();await page.keyboard.down(' ');await page.waitForTimeout(900);await page.keyboard.up(' ');await page.waitForTimeout(690);
  await place('edit-1',.28);await by('edit-1').click();await page.waitForTimeout(1900);
  check('后台识别完成刷新卡片时编辑弹层保持打开',await by('record-3').count()===1&&await by('observation-dialog').count()===1);
  check('编辑中的新胶囊继续隐藏，不与弹层重复显示',await by('edit-1').evaluate(n=>n.closest('.obs-action-capsule').dataset.morph==='active'));
  await page.keyboard.press('Escape');await page.waitForTimeout(490);check('后台更新后收回仍回到当前胶囊并恢复焦点',await by('edit-1').evaluate(n=>n===document.activeElement&&getComputedStyle(n.closest('.obs-action-capsule')).opacity==='1'));
  await by('edit-1').click();await page.waitForTimeout(200);await page.setViewportSize({width:320,height:600});await page.waitForTimeout(80);
  const resized=await box('[data-testid=observation-dialog]');check('展开中改变视口后落稳在新可见范围内',resized.top>=11&&resized.bottom<=589&&resized.right<=309,resized);
  await page.keyboard.press('Escape');await page.waitForTimeout(490);
  await page.emulateMedia({reducedMotion:'reduce'});await click('demo-page-observation');await scenario('filled');await click('edit-1');
  check('减少动态时直接定位编辑框，无展开动画',await by('observation-dialog').evaluate(n=>n.getAnimations({subtree:true}).length===0&&n.dataset.morph==='open'));
  await page.keyboard.press('Escape');check('减少动态时关闭立即归位',await by('observation-dialog').count()===0);
  check('全部专项无浏览器异常，源码未在验证中变化',errors.length===0&&(await sourceFingerprint()).sha256===source.sha256,errors);
}catch(error){errors.push(error.stack);console.error(error.stack);process.exitCode=1;}
finally{await writeFile(resolve(output,'surfaces-report.json'),JSON.stringify({sourceRevision:source.sha256,createdAt:new Date().toISOString(),checks,errors,measurements,limitations:['桌面Chrome模拟视口，未验证手机真机或虚拟键盘。']},null,2));await browser.close();await new Promise(r=>server.close(r));console.log(JSON.stringify({passed:checks.filter(c=>c.passed).length,total:checks.length,errors}));}
