import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createFitnessServer} from '../server/server.mjs';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/connection-recovery');await mkdir(out,{recursive:true});
const report={checks:[],limitations:['真实本机服务和Chrome，注入网络/API故障；不能确定用户微信当时失败的具体原因。']};const check=(name,ok)=>{assert(ok,name);report.checks.push({name,pass:true});};
const stateDir=await mkdtemp(join(out,'state-')),token='d'.repeat(43),generation=randomUUID(),student={id:'F001',number:'1',name:'虚构学生',gender:'',grade:'',school:''};
await writeFile(join(stateDir,'roster.json'),JSON.stringify({people:[student]}));await writeFile(join(stateDir,'results.json'),JSON.stringify({generation,events:[],captures:[]}));
let browser,runtime;
try{
 runtime=await createFitnessServer({root,stateDir,token});const origin='http://127.0.0.1:'+runtime.port;
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const context=await browser.newContext({permissions:['microphone'],serviceWorkers:'block',viewport:{width:390,height:720}}),page=await context.newPage();page.setDefaultTimeout(20000);
 let failLogin=1,logins=0,stateFailures=0,failState=0,failCreate=0,failEvents=false;
 await context.route('**/fitness/api/**',async route=>{const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/login')){logins++;if(failLogin-- >0)return route.abort('connectionreset');}
  if(path.endsWith('/state')&&failState-- >0){stateFailures++;return route.fulfill({status:503,json:{ok:false,error:{code:'SERVER_ERROR'}}});}
  if(path.endsWith('/sessions')&&failCreate-- >0){const response=await route.fetch();check('create reached server before reply lost',response.status()===200);return route.abort('connectionreset');}
  if(path.endsWith('/events')&&failEvents)return route.fulfill({status:409,json:{ok:false,error:{code:'IDENTITY_CONFLICT'}}});
  await route.continue();
 });
 await page.goto(origin+'/fitness/#key='+token);await page.locator('#workspace').waitFor({state:'visible'});check('temporary login failure retried',logins===2);check('entry secret removed from visible URL',!page.url().includes(token));
 await context.clearCookies();await page.locator('[data-target=results]').click();await page.locator('#sync').click();await page.waitForFunction(()=>document.querySelector('#connection').textContent==='已连接');check('lost login cookie renewed without reopening',logins===3);
 failState=1;await page.locator('#sync').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已同步到上海'));check('HTTP503 recovers despite browser online',stateFailures===1&&await page.locator('#connection').textContent()==='已连接');
 await page.locator('[data-target=attendance]').click();await page.locator('#new-lesson').click();await page.locator('#lesson-title').fill('虚构断连课堂');failCreate=1;await page.locator('#lesson-submit').click();await page.locator('#lesson-dialog').waitFor({state:'hidden'});
 const readState=async()=>page.evaluate(async()=> (await fetch('/fitness/api/state',{headers:{'x-fitness-request':'1'}})).json());check('lost management reply creates exactly one class',(await readState()).sessions.length===1);check('successful management indicates connected',await page.locator('#connection').textContent()==='已连接');
 await page.locator('[data-student=F001]').click();await page.waitForFunction(()=>document.querySelector('#person').options.length===1);await page.locator('[data-target=entry]').click();await page.locator('#manage-projects').click();await page.locator('#new-project-name').fill('立定跳远');await page.locator('#project-submit').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已有同名项目'));check('validation rejection is not described as offline',!await page.locator('#notice').textContent().then(t=>t.includes('联网'))&&await page.locator('#project-dialog').isVisible());await page.locator('[data-close=project-dialog]').click();
 // One malformed pending record must not prevent another valid record from uploading.
 await page.evaluate(async()=>{const store=await import('/fitness/store.js');await store.put('events',{id:crypto.randomUUID(),type:'score',at:new Date().toISOString(),studentId:'F001',project:'jump',status:'normal',source:'manual',value:100000,_synced:false});});
 await page.locator('#mode-manual').click();await page.locator('#minutes').fill('4');await page.locator('#seconds').fill('20');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('4:20')&&document.querySelector('#current').textContent.includes('已同步'));check('valid score uploads past rejected pending record',(await readState()).events.length===1);check('reachable server remains connected with pending record',await page.locator('#connection').textContent()==='待同步 1');check('rejected record remains locally inspectable',await page.evaluate(async()=>{const {all}=await import('/fitness/store.js');return (await all('events')).some(e=>e.value===100000&&!e._synced);}));check('error reason displayed without offline instruction',await page.locator('#notice').textContent().then(t=>t.includes('INVALID_SCORE')&&!t.includes('联网后')));
 await page.evaluate(async()=>{const {all,put}=await import('/fitness/store.js');const bad=(await all('events')).find(e=>e.value===100000);await put('events',{...bad,_synced:true});});
 failEvents=true;await page.locator('#minutes').fill('4');await page.locator('#seconds').fill('30');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('不一致'));check('conflict retains new local score',await page.locator('#current').textContent().then(t=>t.includes('4:30')&&t.includes('待同步')));failEvents=false;
 await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('4:30')&&document.querySelector('#current').textContent.includes('已同步'),{},{timeout:20000});check('foreground poll retries and clears pending count',await page.locator('#connection').textContent()==='已连接');check('automatic recovery avoids duplicate saves',(await readState()).events.length===2);
 await page.screenshot({path:join(out,'recovered.png')});
 // Without the private link, cached data remains usable and expired login is explicit.
 await context.clearCookies();await page.reload();await page.locator('#workspace').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#connection').textContent==='登录已失效');check('expired auth is distinct from network failure',await page.locator('#connection').textContent()==='登录已失效');check('cached scores preserved after auth expiry',await page.locator('#recognized-score').inputValue()==='4:30');check('cached attendance preserved after auth expiry',await page.locator('#person option').count()===1);
 report.passed=report.checks.length;console.log(JSON.stringify({passed:report.passed}));
}catch(e){report.failure=e.message;console.error(e.stack);process.exitCode=1;}finally{await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2));await browser?.close();await runtime?.close();}
