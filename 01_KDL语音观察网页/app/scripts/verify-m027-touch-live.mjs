import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {watchM027Assets} from './m027-live-assets.mjs';
const runtime=JSON.parse(await readFile(process.env.KDL_M027_LIVE_RUNTIME,'utf8'));
const out=resolve('evidence/m027-touch-cards-20260929');
const report={at:new Date().toISOString(),scope:'Actual HTTPS service, no asset overlay; one empty fictional class and synthetic microphone. All ASR writes blocked.',checks:[],errors:[],blocked:[]};
const{chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const check=(name,value)=>{report.checks.push({name,pass:!!value});assert.ok(value,name);};
const setupContext=async options=>{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,ignoreHTTPSErrors:true,serviceWorkers:'block',...options});
 await context.addInitScript(()=>{window.micRequests=[];const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=(options)=>{window.micRequests.push({trustedActivation:navigator.userActivation.isActive});return gum(options);};});
 await context.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==runtime.origin)return route.abort();if(url.pathname.startsWith('/api/asr/')&&['POST','PUT'].includes(req.method())){report.blocked.push(url.pathname);return route.abort();}return route.continue();});
 const page=await context.newPage();page.setDefaultTimeout(18000);page.on('pageerror',e=>report.errors.push(e.message));await page.goto(runtime.pairedUrl);await settled(page);return{page,context};
};
const settled=page=>page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
const config=page=>page.evaluate(async()=>(await fetch('/api/fusion/config',{headers:{'x-kdl-request':'1'}})).json());
try{
 const old=await setupContext({storageState:resolve(process.env.TEMP,'kdl-m027-cloud-browser-private.json')});
 report.before=await config(old.page);
 const manifest=JSON.parse(await readFile('dist-m014-local/build-manifest.json','utf8'));report.buildSha256=manifest.sha256;
 const assets=await Promise.all(Object.entries(manifest.files).map(async([name,sha])=>{const response=await old.context.request.get(runtime.origin+'/'+name);return response.ok()&&createHash('sha256').update(await response.body()).digest('hex')===sha;}));
 check('All '+assets.length+' public assets match running HTTPS service',assets.every(Boolean));
 check('Model connection remains configured',report.before.modelRoute==='enabled');
 await old.page.locator('.review-deck .subject-card').last().tap();await old.page.waitForFunction(()=>document.querySelector('#subject-panel').dataset.morph==='open');
 check('Existing fictional class and reviewed record retained',(await old.page.locator('.records-panel').innerText()).includes('1 条观察记录'));
 await old.page.locator('[data-record]').first().tap();await old.page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 const box=await old.page.locator('.fusion-bounded-review').boundingBox();check('Review still occupies bounded area',box.width<=358&&box.height<=680&&box.y>=40);
 check('Review object select uses 16px font',await old.page.locator('.fusion-subject-field select').evaluate(n=>parseFloat(getComputedStyle(n).fontSize)>=16));
 await old.page.screenshot({path:resolve(out,'live-review.png')});await old.context.close();
 const{page,context}=await setupContext({});
 await page.locator('[data-action="create"]').tap();await page.locator('#class-name').fill('虚构 GO 准备验证');await page.locator('[data-panel-ok]').tap();await settled(page);
 await page.locator('[data-action="objects"]').first().tap();await page.locator('#candidate-names').fill('1号、红1、蓝2、绿3、5号、6号');await page.locator('[data-panel-ok]').tap();await settled(page);
 await page.locator('.candidate-card').last().tap();await page.locator('.go').tap();
 await page.getByTestId('fusion-workspace').waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready');
 check('GO reaches ready-to-hold state with no separate preparation click',await page.getByTestId('record-button').getAttribute('aria-label')==='按住说话');
 check('Actual getUserMedia ran once inside trusted GO gesture',await page.evaluate(()=>micRequests.length===1&&micRequests[0].trustedActivation));
 check('Original pigment recording renderer preserved',await page.locator('[data-paint-flow="true"]').count()===1);
 check('Microphone preparation did not create a record',await page.locator('.m021-card[data-record-id]').count()===0);
 await page.screenshot({path:resolve(out,'live-microphone-ready.png')});
 await page.getByTestId('back-workbench').tap();await settled(page);await page.locator('[data-action="continue"]').tap();await page.getByTestId('fusion-workspace').waitFor();
 check('Continue reuses the already prepared microphone',await page.evaluate(()=>micRequests.length===1)&&await page.getByTestId('recorder').getAttribute('data-phase')==='ready');
 await page.getByTestId('finish-observation').tap();await page.getByTestId('confirm-finish').tap();await settled(page);
 report.after=await config(page);check('No added model calls',report.after.remainingCalls===report.before.remainingCalls);check('No ASR submissions',report.blocked.length===0);check('No browser exceptions',report.errors.length===0);
 await context.close();
 const targetAssets=new Map(),targetManifest={sha256:'previous-build'},stop=watchM027Assets({assets:targetAssets,manifest:targetManifest,intervalMs:10});
 try{for(let i=0;i<100&&targetManifest.sha256!==manifest.sha256;i++)await new Promise(r=>setTimeout(r,20));check('Routine public reload replaces a complete validated build',targetManifest.sha256===manifest.sha256&&targetAssets.size===assets.length);}finally{stop();}
 targetAssets.clear();await new Promise(r=>setTimeout(r,40));check('Reload watcher stops cleanly',targetAssets.size===0);report.pass=true;
}catch(e){report.failure=e.message;process.exitCode=1;}
finally{await writeFile(resolve(out,'live-report.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({pass:report.pass,checks:report.checks,failure:report.failure,errors:report.errors,blocked:report.blocked}));}
