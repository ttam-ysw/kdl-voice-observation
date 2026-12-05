import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/live-v18');await mkdir(out,{recursive:true});
const cfg=JSON.parse(await readFile(join(root,'.private/access-live.json'),'utf8'));
const report={checks:[],requestFailures:[],productionWrites:0,cloudAsrCalls:0,limitations:['上海真实HTTPS，只有登录及只读请求；短暂故障在浏览器拦截注入，不是微信实体设备。']};
const check=(name,pass)=>{if(!pass)throw Error(name);report.checks.push({name,pass:true});};
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const context=await browser.newContext({serviceWorkers:'block',permissions:['microphone'],viewport:{width:390,height:720}});let failStates=0,pings=0,blocked=0;
 await context.route('**/fitness/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(route.request().method()!=='GET'&&!path.endsWith('/login')){blocked++;return route.abort();}
  if(path.endsWith('/ping'))pings++;
  if(path.endsWith('/state')&&failStates-- >0)return route.fulfill({status:503,json:{ok:false,error:{code:'SERVER_ERROR'}}});
  await route.continue();
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('requestfailed',r=>report.requestFailures.push({path:new URL(r.url()).pathname,error:r.failure()?.errorText}));
 await page.goto(cfg.origin+'/fitness/#key='+cfg.token);await page.locator('#workspace').waitFor({state:'visible'});
 const getState=()=>page.evaluate(async()=>{const r=await fetch('/fitness/api/state',{headers:{'x-fitness-request':'1'},signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('STATE_FAILED');return r.json();});
 const before=await getState(),digest=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex');report.beforeDigest=digest(before);report.dataCounts={people:before.roster.people.length,events:before.events.length,captures:before.captures.length,classrooms:before.sessions.length};
 check('private token cleared from URL',!page.url().includes(cfg.token));check('initial cloud connection healthy',await page.locator('#connection').getAttribute('data-state')==='connected');
 const replies=await page.evaluate(async()=>{const rows=[];for(let i=0;i<12;i++){const start=performance.now(),r=await fetch('/fitness/api/state',{headers:{'x-fitness-request':'1'},signal:AbortSignal.timeout(15000)});rows.push({status:r.status,ok:(await r.json()).ok,ms:Math.round(performance.now()-start)});}return rows;});report.requests=replies;check('twelve regular domain state requests successful',replies.every(r=>r.status===200&&r.ok));
 const ping=await page.evaluate(async()=>{const r=await fetch('/fitness/api/ping',{headers:{'x-fitness-request':'1'}});return {status:r.status,body:await r.json()};});check('new authenticated ping deployed',ping.status===200&&ping.body.ok);
 check('ping does not carry classroom data',Object.keys(ping.body).length===1);
 const anon=await browser.newContext({serviceWorkers:'block'}),anonPage=await anon.newPage();await anonPage.goto(cfg.origin+'/fitness/');check('anonymous ping denied',await anonPage.evaluate(async()=> (await fetch('/fitness/api/ping',{headers:{'x-fitness-request':'1'}})).status)===401);await anon.close();
 await page.locator('[data-target=results]').click();failStates=2;await page.locator('#sync').click();await page.waitForFunction(()=>!document.querySelector('#sync').disabled&&document.querySelector('#connection').dataset.state==='recovering');
 check('brief failure uses gentle recovery badge',await page.locator('#connection').textContent()==='连接恢复中');
 await page.locator('[data-target=entry]').click();await page.locator('#manage-projects').click();check('project input remains blank',await page.locator('#new-project-name').inputValue()==='');
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(()=>document.querySelector('#connection').dataset.state==='connected');
 check('foreground probe recovers even with project dialog',pings>0&&await page.locator('#project-dialog').isVisible());
 await page.locator('[data-close=project-dialog]').click();await page.waitForFunction(()=>!document.querySelector('#sync').disabled&&document.querySelector('#connection').dataset.state==='connected');
 check('closing dialog resumes synchronization',await page.locator('#connection').textContent()==='已连接');
 check('original horizontal project cards retained',await page.locator('#project-cards').evaluate(e=>getComputedStyle(e).overflowX==='auto'&&getComputedStyle(e).overflowY==='hidden'));
 check('fixed viewport retained',await page.evaluate(()=>document.documentElement.scrollHeight===innerHeight&&document.documentElement.scrollWidth===innerWidth));
 check('original voice button retained',await page.locator('#recorder-host #record').count()===1);
 check('status has accessible detail',await page.locator('#connection').getAttribute('aria-live')==='polite'&&await page.locator('#connection').getAttribute('aria-label').then(t=>t.includes('云端连接正常')));
 check('five separate screens remain',await page.locator('[data-page]').count()===5);
 check('deletion manager retained',await page.locator('#manage-data').isVisible());
 check('filing identifiers retained',await page.locator('.site-registration a').count()===2);
 const after=await getState();report.afterDigest=digest(after);check('production data unchanged',report.beforeDigest===report.afterDigest);check('no nonlogin mutations attempted',blocked===0);check('no browser errors',errors.length===0);check('no failed transport requests',report.requestFailures.length===0);
 await page.screenshot({path:join(out,'entry.png')});report.passed=report.checks.length;console.log(JSON.stringify({passed:report.passed,dataCounts:report.dataCounts,productionWrites:0,cloudAsrCalls:0}));
}catch(e){report.failure=e.message.replaceAll(cfg.token,'[redacted]');console.error(report.failure);process.exitCode=1;}
finally{await browser?.close();await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2));}
