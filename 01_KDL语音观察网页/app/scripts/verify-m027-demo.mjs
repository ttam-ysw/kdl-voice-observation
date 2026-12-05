import { createRequire } from 'node:module';
import { mkdir,writeFile,readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createM027Server } from './m027-demo.mjs';
import { appRoot,hash } from './files.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m027-demo-r1');await mkdir(out,{recursive:true});
const {server,manifest}=await createM027Server();await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
const report={sha256:manifest.sha256,checks:[],errors:[],external:[],effects:[],limitations:['Fictional UI only. No model, API, recording, persistence, real device or deployment evidence.']};
const check=(name,pass,details)=>{report.checks.push({name,pass,details});if(!pass)throw Error(name+': '+JSON.stringify(details));};
let browser;
try{
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.exposeBinding('reportForbidden',(_,key)=>report.effects.push(key));
 await context.addInitScript(()=>{for(const [host,key]of [[window,'fetch'],[window,'WebSocket'],[window,'MediaRecorder'],[window,'Audio'],[indexedDB,'open'],[Storage.prototype,'setItem'],[Storage.prototype,'getItem']])Object.defineProperty(host,key,{value:()=>{window.reportForbidden(key);throw Error('Demo effect forbidden');}});if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.reportForbidden('microphone');throw Error('Forbidden');};});
 const page=await context.newPage();page.setDefaultTimeout(6000);page.on('pageerror',e=>report.errors.push(e.stack));page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
 const go=async(scene='normal')=>{await page.goto(origin+'/?scenario='+scene);await page.getByTestId('record-button').waitFor();await page.waitForTimeout(450);};
 const shot=name=>page.screenshot({path:resolve(out,name+'.png')});
 await go();await shot('desktop-observe');
 check('original logo loaded',await page.locator('.fusion-header').getByTestId('kdl-logo').evaluate(e=>e.complete&&e.naturalWidth===1881));
 check('only two work areas',await page.locator('.fusion-tabs button').count()===2);
 check('original recorder and paint canvas reused',await page.locator('.fusion-original .m021-paint-canvas').count()===1);
 check('analysis appended to original formal card',await page.getByTestId('analysis-r1').isVisible());
 await page.getByTestId('analysis-r1').click();check('multi indicator details',await page.getByTestId('judgment-U007').isVisible()&&await page.getByTestId('judgment-U011').isVisible());
 await page.getByTestId('judgment-U007').locator('.fusion-evidence summary').click();check('four questions separated',await page.getByTestId('judgment-U007').locator('dt').count()===4);await shot('desktop-detail');
 await page.getByTestId('confirm-record').click();check('teacher confirmation reflected',await page.getByTestId('analysis-r1').textContent().then(t=>t.includes('教师已确认')));
 await page.getByTestId('analysis-r2').click();check('injury retained as related and not evaluable',await page.getByTestId('judgment-U031').textContent().then(t=>t.includes('已涉及 · 暂不能评价')));check('injury action preserves context',await page.getByTestId('confirm-record').textContent()==='保留情境关联');await page.getByTestId('confirm-record').click();
 await page.getByTestId('tab-analysis').click();check('same class navigation',await page.getByTestId('card-r1').isVisible()&&!(await page.getByTestId('record-button').isVisible()));await shot('desktop-analysis');
 await page.getByTestId('open-r1').click();await page.locator('.fusion-source-tools summary').click();await page.getByTestId('revoke-record').click();check('revoke removed from active cards',await page.getByTestId('card-r1').count()===0);await page.locator('.fusion-recovery summary').click();await page.getByTestId('restore-r1').click();check('restore returns record',await page.getByTestId('card-r1').isVisible());
 await page.getByTestId('open-r1').click();await page.locator('.fusion-source-tools summary').click();await page.locator('#edit-record-text').fill('修订后的虚构文字。');await page.getByTestId('save-edit').click();check('edited source requires new review',await page.getByTestId('card-r1').textContent().then(t=>t.includes('待重新核对')));
 await go('error');await page.getByTestId('tab-analysis').click();await page.getByTestId('retry-record').click();check('retry pending visible',await page.getByTestId('card-r1').textContent().then(t=>t.includes('分析中')));await page.waitForTimeout(1600);check('retry resolves in mock',await page.getByTestId('card-r1').textContent().then(t=>t.includes('持球进攻技术')));
 await go('unclear');await page.getByTestId('analysis-r1').click();check('unknown student cannot be confirmed',await page.getByTestId('confirm-record').count()===0);await page.keyboard.press('Escape');
 // Exercise the actual original pigment pipeline with normal motion enabled.
 await page.setViewportSize({width:390,height:844});await go('empty');await shot('mobile-empty');
 const button=page.getByTestId('record-button'),box=await button.boundingBox();check('record button inside phone viewport',box.y>=0&&box.y+box.height<=844,box);
 await page.evaluate(()=>{window.paintFrames=[];new MutationObserver(()=>{for(const e of document.querySelectorAll('.m021-card-revealing,.m021-card-pigment-completing'))window.paintFrames.push(e.className);}).observe(document.querySelector('.fusion-original'),{subtree:true,childList:true,attributes:true,attributeFilter:['class']});});
 await button.focus();await page.keyboard.down('Space');await page.waitForTimeout(1200);check('navigation locked while recording',await page.getByTestId('tab-analysis').isDisabled());await shot('mobile-paint-recording');await page.keyboard.up('Space');
 await page.waitForTimeout(400);check('original pigment pending card exists',await page.locator('.m021-paint-card').count()===1);check('paint card uses actual splash snapshot',await page.locator('.m021-card-pigment').getAttribute('data-material-source')==='splash');await shot('mobile-paint-pending');
 await page.waitForTimeout(2300);check('original card reveal pipeline used',await page.locator('.m021-card[data-record-id="r1"]').count()===1);await page.waitForTimeout(1800);check('pigment fusion and reveal actually observed',await page.evaluate(()=>paintFrames.some(c=>c.includes('m021-card-revealing'))&&paintFrames.some(c=>c.includes('m021-card-pigment-completing'))));check('analysis feedback appears after paint card settles',await page.getByTestId('analysis-r1').isVisible());await shot('mobile-observe');
 await page.getByTestId('tab-analysis').click();await shot('mobile-analysis');await page.getByTestId('open-r1').click();await shot('mobile-detail');await page.keyboard.press('Escape');check('dialog returns focus',await page.getByTestId('open-r1').evaluate(e=>document.activeElement===e));
 for(const viewport of [{width:320,height:568},{width:390,height:844},{width:768,height:1024},{width:1440,height:900}]){
  await page.setViewportSize(viewport);await go();const measure=await page.evaluate(()=>{const b=document.querySelector('[data-testid="record-button"]').getBoundingClientRect();return {scroll:document.documentElement.scrollWidth,width:innerWidth,bottom:b.bottom,height:innerHeight,top:b.top};});check(`layout ${viewport.width}`,measure.scroll<=measure.width+1&&measure.bottom<=measure.height+1&&measure.top>=0,measure);await shot('layout-'+viewport.width);
 }
 await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'reduce'});await go('context');await page.getByTestId('analysis-r1').click();check('reduced motion keeps detail usable',await page.getByTestId('confirm-record').isVisible());await page.keyboard.press('Escape');
 await page.getByTestId('demo-settings').click();await page.getByTestId('scene-select').selectOption('empty');await page.getByTestId('apply-scene').click();check('scene reset works',await page.getByTestId('observation-empty').isVisible());
 await page.setViewportSize({width:390,height:844});await go('long');await page.getByTestId('observation-records').evaluate(e=>e.scrollTop=120);const before=await page.getByTestId('observation-records').evaluate(e=>e.scrollTop);await page.getByTestId('tab-analysis').click();await page.getByTestId('tab-observe').click();check('observation scroll survives navigation',Math.abs(await page.getByTestId('observation-records').evaluate(e=>e.scrollTop)-before)<2);
 await go();await page.evaluate(()=>document.documentElement.style.fontSize='24px');await shot('mobile-large-text');check('150 percent text has no horizontal overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 const preserved=['m021-paint.js','m021-paint-card.js','m021-pigment-mesh.js','m021-recorder.js','m021-workspace.js','m021-record-exit.js','m021.css'];
 const fingerprints={};for(const f of preserved){fingerprints[f]=hash(await readFile(resolve(appRoot,'frontend',f)));check('shared original and M025 byte identity '+f,fingerprints[f]===manifest.files[f]&&fingerprints[f]===hash(await readFile(resolve(appRoot,'dist-m025-team',f))));}report.originalAnimationFiles=fingerprints;
 check('no real effects or external requests',!report.effects.length&&!report.external.length,{effects:report.effects,external:report.external});check('no browser errors',report.errors.length===0,report.errors);
}catch(e){report.errors.push(e.stack);}finally{await browser?.close();await new Promise(r=>server.close(r));report.passed=report.checks.every(c=>c.pass)&&!report.errors.length;await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,errors:report.errors}));if(!report.passed)process.exitCode=1;}

