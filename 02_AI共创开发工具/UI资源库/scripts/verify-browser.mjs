import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createLibraryServer } from './serve.mjs';
import { libraryRoot } from './catalog.mjs';
const require=createRequire(import.meta.url);
let playwright;
try{playwright=require('playwright');}catch{
  if(!process.env.KDL_TEST_MODULES)throw Error('设置 KDL_TEST_MODULES 为已有 Playwright 的 node_modules 路径；不自动下载依赖。');
  playwright=require(resolve(process.env.KDL_TEST_MODULES,'playwright'));
}
const output=resolve(libraryRoot,'验证');await mkdir(output,{recursive:true});
const report={checkedAt:new Date().toISOString(),baseline:JSON.parse(await readFile(resolve(libraryRoot,'来源清单.json'),'utf8')).buildSha256,checks:[],errors:[],external:[],forbidden:[],limitations:['桌面 Chromium 及尺寸模拟，不是真机测试。','资源预览，不验证录音、语音识别、存储或产品功能。']};
const check=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});if(!pass)throw Error(name+': '+JSON.stringify(detail));};
const server=createLibraryServer();await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${server.address().port}`;
let browser;
try{
  browser=await playwright.chromium.launch({headless:true,...(process.env.KDL_TEST_BROWSER?{executablePath:process.env.KDL_TEST_BROWSER}:{})});
  report.browser=await browser.version();
  const context=await browser.newContext({viewport:{width:1440,height:1100},serviceWorkers:'block'});
  await context.exposeBinding('reportForbidden',(_,name)=>report.forbidden.push(name));
  await context.addInitScript(()=>{
    for(const [host,key]of [[window,'fetch'],[window,'WebSocket'],[window,'XMLHttpRequest'],[window,'MediaRecorder'],[indexedDB,'open'],[Storage.prototype,'getItem'],[Storage.prototype,'setItem']]){
      Object.defineProperty(host,key,{value:()=>{window.reportForbidden(key);throw Error(`Forbidden: ${key}`);}});
    }
    if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.reportForbidden('microphone');throw Error('Forbidden microphone');};
  });
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==origin){report.external.push(route.request().url());return route.abort();}return route.continue();});
  const page=await context.newPage();page.setDefaultTimeout(7000);
  page.on('pageerror',error=>report.errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
  await page.goto(origin);await page.frameLocator('#sample').locator('.sample-swatches').waitFor();
  check('two category buttons',await page.locator('nav button').count()===2);
  check('static category has three entries',await page.locator('#resource-list button').count()===3);
  check('real HD logo',await page.frameLocator('#sample').locator('.sample-logo').evaluate(image=>image.naturalWidth===1881));
  await page.screenshot({path:resolve(output,'静态UI-桌面.png'),fullPage:true});
  await page.locator('#motion-tab').click();check('motion category has five entries',await page.locator('#resource-list button').count()===5);
  await page.locator('[data-scene="paint"]').click();await page.frameLocator('#sample').getByTestId('record-button').waitFor();
  await page.locator('#replay').click();await page.frameLocator('#sample').getByTestId('record-button').waitFor();check('reset reloads selected sample',await page.frameLocator('#sample').locator('.m021-paint-card').count()===0);
  await page.screenshot({path:resolve(output,'动态效果-桌面.png'),fullPage:true});
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:900});await page.goto(origin);await page.frameLocator('#sample').locator('.sample-swatches').waitFor();
    check(`gallery no overflow ${width}`,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(width===390)await page.screenshot({path:resolve(output,'资源库-手机宽度.png'),fullPage:true});
  }
  const sample=async(scene)=>{await page.goto(`${origin}/sample.html?scene=${scene}`);await page.waitForTimeout(120);};
  const scenes=['foundation','home','cards','intro','transition','paint','dialog','exit'];
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:844});
    for(const scene of scenes){await sample(scene);check(`sample ${scene} no overflow ${width}`,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
  }
  await page.setViewportSize({width:390,height:844});await sample('intro');await page.waitForTimeout(3000);
  check('intro completes with fields usable',await page.getByTestId('observer-input').isEditable());
  await sample('transition');await page.getByTestId('observer-input').fill('演示观察员');await page.getByTestId('target-input').fill('虚构班级');await page.getByTestId('start-button').click();await page.waitForTimeout(3200);
  check('original page transition reaches observation sample',await page.locator('.m021-observation').isVisible()&&await page.locator('.flight-layer').count()===0);
  await sample('paint');const button=page.getByTestId('record-button');await button.focus();await page.keyboard.down('Space');await page.waitForTimeout(1300);
  check('original pigment recording state',await page.locator('.m021-recorder').getAttribute('data-phase')==='recording');
  await page.screenshot({path:resolve(output,'动态效果-颜料喷射.png')});await page.keyboard.up('Space');await page.waitForTimeout(250);
  check('pigment card uses captured original splash',await page.locator('.m021-card-pigment').getAttribute('data-material-source')==='splash');await page.screenshot({path:resolve(output,'动态效果-颜料成卡.png')});await page.waitForTimeout(2400);
  check('paint reveals fictional record',await page.locator('.obs-record-card').count()===1);check('recorder returns to ready',await page.locator('.m021-recorder').getAttribute('data-phase')==='ready');
  await button.focus();await page.keyboard.down('Space');await page.waitForTimeout(100);await page.keyboard.up('Space');await page.waitForTimeout(550);check('short press cancels without extra record',await page.locator('.obs-record-card').count()===1&&await page.locator('.m021-paint-card').count()===0);
  await sample('dialog');await page.getByTestId('open-dialog').click();check('original dialog opens',await page.getByTestId('m021-dialog').isVisible());await page.screenshot({path:resolve(output,'动态效果-弹窗.png')});await page.waitForTimeout(500);await page.keyboard.press('Escape');await page.waitForTimeout(800);check('dialog closes and returns focus',await page.getByTestId('m021-dialog').count()===0&&await page.getByTestId('open-dialog').evaluate(element=>element===document.activeElement));
  await sample('exit');await page.getByTestId('reveal').click();await page.waitForTimeout(600);check('update reveal retains card',await page.locator('.obs-record-card').first().isVisible());await page.getByTestId('exit').click();await page.waitForTimeout(600);check('exit hides only first sample',await page.locator('.obs-record-card').first().isHidden()&&await page.locator('.obs-record-card').last().isVisible());
  await page.emulateMedia({reducedMotion:'reduce'});await sample('dialog');await page.getByTestId('open-dialog').click();check('reduced motion dialog usable',await page.getByTestId('m021-dialog').isVisible());await page.keyboard.press('Escape');await page.waitForTimeout(400);
  await sample('paint');await page.getByTestId('record-button').focus();await page.keyboard.down('Space');await page.waitForTimeout(1100);await page.keyboard.up('Space');await page.waitForTimeout(2500);check('reduced motion still produces sample card',await page.locator('.obs-record-card').count()===1);
  check('no browser errors',report.errors.length===0,report.errors);check('no external requests',report.external.length===0,report.external);check('no microphone, storage or business API calls',report.forbidden.length===0,report.forbidden);
}catch(error){report.failure=error.stack;process.exitCode=1;}
finally{await browser?.close();await new Promise(done=>server.close(done));await writeFile(resolve(output,'浏览器验证.json'),JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({checks:report.checks.length,passed:report.checks.filter(check=>check.pass).length,failure:report.failure,errors:report.errors,forbidden:report.forbidden}));
