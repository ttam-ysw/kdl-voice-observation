import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createM027Server } from './m027-demo.mjs';
import { appRoot, hash } from './files.mjs';
const {chromium,webkit}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m027-demo-r6-motion');await mkdir(out,{recursive:true});
const {server,manifest}=await createM027Server();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const report={sha256:manifest.sha256,checks:[],errors:[],limitations:['Fictional in-memory Demo. WebKit is desktop browser emulation, not an iPhone. No microphone, model, backend, persistence or production validation.']};
let browser,activePage;
const check=(name,pass,detail)=>{report.checks.push({name,pass,detail});if(!pass)throw Error(name+': '+JSON.stringify(detail));};
try{
 for(const [engine,launcher,options]of [['chromium',chromium,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}],['webkit',webkit,{}]]){
  browser=await launcher.launch({headless:true,...options});
  const page=await browser.newPage({viewport:{width:1280,height:900}});activePage=page;page.setDefaultTimeout(6000);
  page.on('pageerror',e=>report.errors.push(engine+': '+e.message));
  const open=()=>page.waitForFunction(()=>document.querySelector('dialog[data-morph="open"]'));
  const closed=async()=>{await page.waitForFunction(()=>!document.querySelector('dialog[open]'));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));};
  const clean=()=>page.evaluate(()=>!document.querySelector('.obs-history-morph-icons,.obs-compact-dismiss-surface,.press-copy,[data-morph="active"]'));
  const c=(name,pass,detail)=>check(engine+': '+name,pass,detail);
  await page.goto(origin);
  const phase=await page.getByTestId('new-class').evaluate(b=>{b.click();const d=document.querySelector('dialog');return {phase:d.dataset.morph,durations:d.getAnimations().map(a=>a.effect.getTiming().duration)};});
  c('library outline begins at trigger',phase.phase==='opening'&&phase.durations.includes(460),phase);
  await open();c('form focused without waiting for animation',await page.getByTestId('class-name').evaluate(e=>e===document.activeElement));
  await page.screenshot({path:resolve(out,engine+'-create-class.png')});
  await page.keyboard.press('Escape');await closed();c('escape restores trigger and removes layers',await clean()&&await page.getByTestId('new-class').evaluate(e=>e===document.activeElement));
  await page.getByTestId('add-candidates').evaluate(b=>b.click());await page.keyboard.press('Escape');await closed();c('close during expansion leaves no ghost',await clean());

  const enter=page.getByTestId('enter-class'),before=await enter.boundingBox();
  await enter.hover();await page.mouse.down();await page.waitForTimeout(180);
  const pressed=await page.evaluate(()=>{const e=document.querySelector('[data-testid="enter-class"]'),copy=document.querySelector('.press-copy');return {active:e.dataset.pressing,scale:copy?new DOMMatrixReadOnly(getComputedStyle(copy).transform).a:0};});
  const during=await enter.boundingBox();c('press scales copy while hit area stays fixed',pressed.active==='true'&&pressed.scale>1.04&&Object.keys(before).every(k=>Math.abs(before[k]-during[k])<1),{pressed,before,during});
  await page.setViewportSize({width:1240,height:900});await page.mouse.move(1,1);await page.mouse.up();c('resize cleans held-button copy',await clean());

  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:width===320?568:844});await page.goto(origin+'/?scenario=normal');
   await page.getByTestId('details-r1').click();await open();
   const bounds=await page.locator('dialog').evaluate(e=>{const b=e.getBoundingClientRect(),body=e.querySelector('.fusion-motion-body');return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,vw:innerWidth,vh:innerHeight,overflow:body.scrollWidth-body.clientWidth};});
   c('dialog stays in viewport at '+width,bounds.left>=10&&bounds.right<=bounds.vw-10&&bounds.top>=10&&bounds.bottom<=bounds.vh-10&&bounds.overflow<=1,bounds);
   if(width===390){
    await page.screenshot({path:resolve(out,engine+'-mobile-detail.png')});
    await page.locator('.fusion-dialog-head h2').focus();await page.keyboard.press('Tab');await page.keyboard.press('Tab');await page.keyboard.press('Tab');
    c('direction controls always visible and keyboard reachable',await page.getByTestId('direction-U007').evaluate(e=>e===document.activeElement&&e.type==='range')&&await page.locator('.fusion-adjust').count()===0);
    await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
    c('reverse tab returns to direction slider',await page.getByTestId('direction-U007').evaluate(e=>e===document.activeElement));
    await page.keyboard.press('ArrowLeft');await page.getByTestId('confirm-record').click();await closed();
    await page.waitForFunction(()=>document.querySelector('.m021-just-edited'));
    c('review locates and highlights updated card',await page.locator('.m021-card[data-record-id="r1"]').evaluate(e=>e===document.activeElement&&e.classList.contains('m021-just-edited')&&e.querySelector('.m021-edited-marker').textContent==='刚刚更新')&&await page.getByTestId('analysis-r1').textContent().then(t=>t.includes('教师已确认')&&t.includes('中性')));
    await page.screenshot({path:resolve(out,engine+'-review-feedback.png')});
   }else{await page.keyboard.press('Escape');await closed();}
   c('dialog cleanup at '+width,await clean());
  }
  await page.setViewportSize({width:390,height:844});await page.goto(origin+'/?scenario=normal');
  await page.getByTestId('details-r1').evaluate(e=>e.click());await page.emulateMedia({reducedMotion:'reduce'});await open();
  c('changing motion preference settles open dialog',await page.locator('dialog').evaluate(e=>e.getAnimations({subtree:true}).filter(a=>a.playState==='running').length===0));
  await page.keyboard.press('Escape');await closed();
  await page.getByTestId('demo-settings').click();await open();
  c('reduced motion opens without outline animation',await page.locator('dialog').evaluate(e=>e.getAnimations({subtree:true}).length===0));
  await page.keyboard.press('Tab');c('settings select remains keyboard reachable',await page.getByTestId('scene-select').evaluate(e=>e===document.activeElement)||await page.getByTestId('apply-scene').evaluate(e=>e===document.activeElement));
  await page.getByTestId('scene-select').selectOption('long');await page.getByTestId('apply-scene').click();await closed();
  c('reset destroys old dialog and effects',await clean()&&await page.locator('.m021-card[data-record-id]').count()===16);
  await page.getByTestId('details-r16').click();await open();await page.getByTestId('confirm-record').click();await closed();
  c('long-list review reveals selected record',await page.locator('.m021-card[data-record-id="r16"]').evaluate(e=>{const b=e.getBoundingClientRect(),l=e.closest('.obs-records').getBoundingClientRect();return e===document.activeElement&&b.top>=l.top-1&&b.top<l.bottom;}));
  await page.getByTestId('back-workbench').click();c('navigation clears card highlight and listeners',await clean()&&await page.locator('.m021-just-edited').count()===0);
  await page.emulateMedia({reducedMotion:'no-preference'});
  for(let i=0;i<3;i++){await page.getByTestId('new-class').click();await open();await page.keyboard.press('Escape');await closed();}
  c('repeated modal use leaves no residual layers',await clean()&&await page.locator('dialog').count()===0);
  await page.setViewportSize({width:390,height:844});await page.goto(origin+'/?scenario=normal');await page.evaluate(()=>document.documentElement.style.fontSize='32px');
  await page.getByTestId('details-r1').click();await open();
  c('200 percent text remains scrollable without horizontal clipping',await page.locator('.fusion-motion-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.scrollHeight>e.clientHeight));
  await page.screenshot({path:resolve(out,engine+'-large-text.png')});
  await page.keyboard.press('Escape');await closed();await browser.close();browser=null;
 }
 const sourceMap={'m021-dialog.js':'静态UI','history-popover-motion.js':'动态效果','interaction-motion.js':'动态效果','interaction-tokens.js':'动态效果','m021-edit-reveal.js':'动态效果','interaction.css':'静态UI','m021.css':'静态UI'};
 for(const [name,category]of Object.entries(sourceMap)){
  const library=await readFile(resolve(appRoot,'../../02_AI共创开发工具/UI资源库',category,'智能观察',name));
  check('integrated primitive matches pinned library: '+name,hash(library)===manifest.files[name]);
 }
 check('no browser errors',report.errors.length===0,report.errors);
}catch(e){report.errors.push(e.stack);if(activePage&&!activePage.isClosed()){report.failureState=await activePage.evaluate(()=>({dialogs:[...document.querySelectorAll('dialog')].map(d=>({open:d.open,morph:d.dataset.morph,inert:d.inert,animations:d.getAnimations({subtree:true}).map(a=>({state:a.playState,time:a.currentTime}))})),focus:document.activeElement?.outerHTML,recordList:document.querySelector('.obs-records')?.getBoundingClientRect().toJSON()}));await activePage.screenshot({path:resolve(out,'failure.png'),caret:'initial'});}}finally{
 await browser?.close();await new Promise(r=>server.close(r));report.passed=report.checks.every(c=>c.pass)&&!report.errors.length;
 await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,errors:report.errors}));if(!report.passed)process.exitCode=1;
}
