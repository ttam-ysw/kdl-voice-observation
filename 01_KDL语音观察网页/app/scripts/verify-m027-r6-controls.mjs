import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createM027Server} from './m027-demo.mjs';
import {appRoot} from './files.mjs';
const {chromium,webkit}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m027-demo-r6-controls');await mkdir(out,{recursive:true});
const {server,manifest}=await createM027Server();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const report={sha256:manifest.sha256,checks:[],errors:[],harnessWarnings:[],limitations:['Fictional UI; desktop Chrome and WebKit emulation. Touch injection does not prove a physical phone or keyboard.']};
const check=(name,pass,details)=>{report.checks.push({name,pass,details});if(!pass)throw Error(name+': '+JSON.stringify(details));};
let browser;
try{
 for(const [engine,type,options]of [['chromium',chromium,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}],['webkit',webkit,{}]]){
  browser=await type.launch({headless:true,...options});const page=await browser.newPage({viewport:{width:1440,height:900},hasTouch:true});page.setDefaultTimeout(7000);
  let phase='load';
  page.on('pageerror',e=>report.errors.push({engine,phase,message:e.message}));
  page.on('console',e=>{if(e.type()==='error'&&/Content Security Policy|Refused to apply inline style/i.test(e.text()))report.errors.push({engine,phase,message:e.text(),location:e.location()});});
  await page.addInitScript(()=>{window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push({directive:e.effectiveDirective,blocked:e.blockedURI,source:e.sourceFile,line:e.lineNumber,column:e.columnNumber,sample:e.sample}));});
  const c=(n,p,d)=>{phase=n;check(engine+': '+n,p,d);},open=()=>page.waitForFunction(()=>document.querySelector('dialog[data-morph="open"]'));
  const screenshot=async name=>{
   const before=report.errors.length;
   await page.evaluate(()=>{window.__shotStyles=[];window.__shotObserver=new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeName==='STYLE')window.__shotStyles.push(n.textContent);});window.__shotObserver.observe(document,{childList:true,subtree:true});});
   await page.screenshot({path:resolve(out,engine+'-'+name+'.png'),caret:'initial'});
   const styles=await page.evaluate(()=>{window.__shotObserver.disconnect();return window.__shotStyles;});
   const added=report.errors.slice(before);
   // Playwright's WebKit screenshot sync injects `body {}` (coreBundle.js,
   // inPagePrepareForScreenshots). Keep that proven harness warning separately;
   // all application CSP errors still fail, and the response policy stays intact.
   if(engine==='webkit'&&styles.length===1&&styles[0]==='body {}'&&added.length===1&&added[0].message.startsWith('Refused to apply a stylesheet')){
    report.harnessWarnings.push({...added[0],injectedStyle:styles[0],source:'Playwright WebKit screenshot animation synchronization'});report.errors.splice(before,1);
   }
  };
  const close=async()=>{await page.keyboard.press('Escape');await closed();};
  const closed=async()=>{await page.waitForFunction(()=>!document.querySelector('dialog[open]'));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));};
  for(const viewport of [{width:1440,height:900},{width:768,height:1024},{width:430,height:932},{width:390,height:844},{width:320,height:568}]){
   await page.setViewportSize(viewport);await page.goto(origin);
   const b=await page.locator('#app').boundingBox();
   const stacked=await page.evaluate(()=>{const main=document.querySelector('.portal-main').getBoundingClientRect(),nav=document.querySelector('.portal-sidebar').getBoundingClientRect();return {stack:main.top>=nav.bottom-1,overflow:document.documentElement.scrollWidth-innerWidth};});
   c('portrait workbench '+viewport.width,b.width<=431&&b.height>b.width&&stacked.stack&&stacked.overflow<=1,{b,stacked});
   if(viewport.width===1440)await screenshot('desktop-portrait');
   await page.getByTestId('enter-class').click();
   const layout=await page.evaluate(()=>{const root=document.querySelector('#app').getBoundingClientRect(),record=document.querySelector('[data-testid="record-button"]').getBoundingClientRect(),list=document.querySelector('.fusion-original .obs-records').getBoundingClientRect();return {width:root.width,recordBottom:record.bottom,rootBottom:root.bottom,listHeight:list.height,aside:getComputedStyle(document.querySelector('.fusion-aside')).display};});
   c('portrait observation keeps recorder and list '+viewport.width,layout.aside==='none'&&layout.recordBottom<=layout.rootBottom+1&&layout.listHeight>70,layout);
  }
  await page.setViewportSize({width:390,height:844});await page.goto(origin+'/?scenario=normal');await page.getByTestId('details-r1').click();await open();
  c('direction is always visible without dropdown or disclosure',await page.locator('input[type="range"]').count()===2&&await page.locator('.fusion-adjust,select[id^="direction-"]').count()===0);
  const symmetry=await page.locator('.m021-record-detail-head').evaluate(head=>{const a=head.querySelector('[data-testid="revoke-record"]').getBoundingClientRect(),b=head.querySelector('[data-testid="detail-close"]').getBoundingClientRect(),h=head.getBoundingClientRect();return {left:a.left-h.left,right:h.right-b.right,y:a.top-b.top,width:a.width,closeWidth:b.width};});
  c('original trash icon mirrors close button',Math.abs(symmetry.left-symmetry.right)<=1&&Math.abs(symmetry.y)<=1&&symmetry.width===44&&symmetry.closeWidth===44,symmetry);
  c('revoke only exists in header',await page.locator('.fusion-source-tools [data-testid="revoke-record"]').count()===0&&await page.getByTestId('revoke-record').locator('svg').count()===1);
  const raw=await page.locator('.fusion-dialog blockquote').textContent(),slider=page.getByTestId('direction-U007');
  await slider.focus();await page.keyboard.press('Home');
  for(const label of ['反向','中性','正向']){
   c('named slider step '+label,await slider.getAttribute('aria-valuetext')===label&&await page.locator('#direction-U007-value').textContent()===label);
   await page.keyboard.press('ArrowRight');
  }
  const dots=await page.locator('.fusion-direction-rail').first().locator('i').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().left));
  c('three distinct tick marks rendered',dots.length===3&&dots.every((v,i)=>i===0||v>dots[i-1]+20),dots);
  const unavailable=page.getByTestId('direction-U007-unavailable');
  await unavailable.check();
  c('separate unavailable option disables and dims the slider',await slider.isDisabled()&&await page.locator('#direction-U007-value').textContent()==='无法评价'&&await page.locator('.fusion-direction-control').first().evaluate(e=>Number(getComputedStyle(e).opacity)<.5));
  await screenshot('unavailable-disabled');
  await unavailable.uncheck();
  c('unchecking restores the prior slider position and brightness',await slider.isEnabled()&&await slider.getAttribute('aria-valuetext')==='正向'&&await page.locator('.fusion-direction-control').first().evaluate(e=>getComputedStyle(e).opacity==='1'));
  await unavailable.check();
  await close();await page.getByTestId('details-r1').click();await open();
  c('closing without confirmation discards direction draft',await slider.getAttribute('aria-valuetext')==='正向'&&await slider.isEnabled()&&!await unavailable.isChecked());
  await slider.scrollIntoViewIfNeeded();const rect=await slider.boundingBox(),cy=rect.y+rect.height/2;
  // Drag the actual native thumb, including touch events on Chrome.
  const x=step=>rect.x+20+(rect.width-40)*step/2;
  if(engine==='chromium'){
   const cdp=await page.context().newCDPSession(page);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x(2),y:cy,id:1}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x(1),y:cy,id:1}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x(0),y:cy,id:1}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
  }else{await page.mouse.move(x(2),cy);await page.mouse.down();await page.mouse.move(x(0),cy,{steps:8});await page.mouse.up();}
  c('thumb drag changes named direction',await slider.getAttribute('aria-valuetext')==='反向');
  await page.getByTestId('confirm-record').click();await closed();
  c('confirmed direction updates original card',await page.getByTestId('analysis-r1').textContent().then(t=>t.includes('反向')&&t.includes('教师已确认')));
  await page.getByTestId('details-r1').click();await open();c('direction edit preserves original words',await page.locator('.fusion-dialog blockquote').textContent()===raw);
  await unavailable.check();await page.getByTestId('confirm-record').click();await closed();
  c('separate not evaluable choice is saved on confirmation',await page.getByTestId('analysis-r1').textContent().then(t=>t.includes('无法评价')));
  await page.getByTestId('details-r1').click();await open();
  c('reopening not evaluable retains disabled slider and checked option',await slider.isDisabled()&&await unavailable.isChecked());
  await unavailable.uncheck();await slider.focus();await page.keyboard.press('End');await page.getByTestId('confirm-record').click();await closed();
  c('can return from not evaluable to support',await page.getByTestId('analysis-r1').textContent().then(t=>t.includes('正向')&&!t.includes('无法评价')));
  await page.getByTestId('details-r1').click();await open();await screenshot('slider-and-trash');
  await page.getByTestId('revoke-record').click();await closed();await page.locator('.fusion-recovery summary').click();await page.getByTestId('restore-r1').click();
  await page.getByTestId('details-r1').click();await open();c('header revoke can restore original record',await page.locator('.fusion-dialog blockquote').textContent()===raw);await close();
  await page.getByTestId('details-r2').click();await open();c('context-only record does not acquire a direction scale',await page.locator('input[type="range"]').count()===0&&await page.getByTestId('judgment-U031').textContent().then(t=>t.includes('暂不能评价')));await close();
  await page.emulateMedia({reducedMotion:'reduce'});await page.getByTestId('details-r1').click();await open();await slider.focus();await page.keyboard.press('ArrowLeft');
  c('slider works with reduced motion',await slider.getAttribute('aria-valuetext')==='中性'&&await page.locator('dialog').evaluate(e=>e.getAnimations({subtree:true}).length===0));await close();
  report[engine+'CspEvents']=await page.evaluate(()=>window.__csp);
  await browser.close();browser=null;
 }
 check('no application script or content security errors',report.errors.length===0,report.errors);
}catch(e){report.errors.push(e.stack);}finally{await browser?.close();await new Promise(r=>server.close(r));report.passed=report.checks.every(c=>c.pass)&&!report.errors.length;await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,errors:report.errors}));if(!report.passed)process.exitCode=1;}
