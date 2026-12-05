import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import net from 'node:net';
import https from 'node:https';
import tls from 'node:tls';
import {createFitnessServer} from '../server/server.mjs';
import {createTeamServer} from '../dist/release/backend/m025-server.mjs';
import {config} from '../../app/tests/m013/helpers.mjs';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/horizontal-projects');await mkdir(out,{recursive:true});
const report={checks:[],limitations:['实际发布HTTPS网关+体测API+JSON持久化；Chrome模拟键盘视口和不可靠联网标记，不替代微信设备。']};
const check=(name,ok)=>{assert(ok,name);report.checks.push({name,pass:true});};
const holder=net.createServer();await new Promise(r=>holder.listen(0,'127.0.0.1',r));const port=holder.address().port;await new Promise(r=>holder.close(r));const origin='https://127.0.0.1:'+port;
const token='f'.repeat(43),generation=randomUUID(),stateDir=await mkdtemp(join(out,'full-chain-state-'));await writeFile(join(stateDir,'roster.json'),JSON.stringify({people:[{id:'F001',number:'1',name:'虚构学生',gender:'',grade:'',school:''}]}));await writeFile(join(stateDir,'results.json'),JSON.stringify({generation,events:[],captures:[]}));
let fitness,gateway,browser;
try{
 fitness=await createFitnessServer({root,stateDir,token,origin,proxyAsr:async()=>{throw Error('ASR_NOT_USED_IN_THIS_TEST');}});
 gateway=await createTeamServer({port,origin,certificate:{key:await readFile(join(root,'evidence/project-connection/tls/server.key')),cert:await readFile(join(root,'evidence/project-connection/tls/server.crt'))},assets:new Map(),manifest:{sha256:'isolated'},configuration:{...config(),ready:true},authorization:{enabled:true,expiresAt:new Date(Date.now()+3600000).toISOString(),remaining:()=>Infinity,allow(){}},members:{check(){},active(){},authenticate(){throw Error('ORIGINAL_ASR_NOT_USED');},rate(){}},fitnessBackend:{host:'127.0.0.1',port:fitness.port},dependencies:{transcribe:async()=>{throw Error('NO_CLOUD_CALLS');}}});
 const agent=new https.Agent({keepAlive:true,maxSockets:1,ca:await readFile(join(root,'evidence/project-connection/tls/server.crt'))});const sockets=new Set();
 async function call(path,{method='GET',body,cookie,headers={}}={}){const bytes=body===undefined?undefined:Buffer.from(JSON.stringify(body));return new Promise((done,reject)=>{const req=https.request(origin+path,{agent,method,headers:{origin,'sec-fetch-site':'same-origin','x-fitness-request':'1','x-fitness-version':'12','x-fitness-generation':generation,...(cookie?{cookie}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{}),...headers}},res=>{sockets.add(req.socket.localPort);const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>done({status:res.statusCode,headers:res.headers,body:JSON.parse(Buffer.concat(chunks).toString())}));res.on('error',reject);});req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('TEST_REQUEST_TIMEOUT')));req.end(bytes);});}
 const authCookie='kdl_fitness='+token;
 check('unauthorized state denied',(await call('/fitness/api/state')).status===401);
 check('login through reused TLS succeeds',(await call('/fitness/api/login',{method:'POST',body:{token}})).status===200);
 for(let i=0;i<24;i++)assert.equal((await call('/fitness/api/state',{cookie:authCookie})).status,200);
 check('26 sequential fitness requests reuse one encrypted socket',sockets.size===1);
 check('fitness advertises keep-alive',(await call('/fitness/health')).headers.connection==='keep-alive');
 check('foreign origin denied',(await call('/fitness/api/state',{cookie:authCookie,headers:{origin:'https://wrong.invalid'}})).status===403);
 check('foreign fetch site writes denied',(await call('/fitness/api/projects',{method:'POST',body:{id:'invalid'},cookie:authCookie,headers:{'sec-fetch-site':'cross-site'}})).status===403);
 check('old client write denied',(await call('/fitness/api/projects',{method:'POST',body:{id:'invalid'},cookie:authCookie,headers:{'x-fitness-version':'9'}})).status===409);
 check('wrong generation write denied',(await call('/fitness/api/projects',{method:'POST',body:{id:'invalid'},cookie:authCookie,headers:{'x-fitness-generation':'stale'}})).status===409);
 check('invalid project still denied',(await call('/fitness/api/projects',{method:'POST',body:{id:'invalid'},cookie:authCookie})).status===400);
 const original=await call('/healthz');check('original voice route still closes TLS connection',original.status===200&&original.headers.connection==='close');const count=sockets.size;await call('/fitness/health');check('request after original route creates new socket',sockets.size===count+1);
 const awaitCertificate=await readFile(join(root,'evidence/project-connection/tls/server.crt'));const pipeline=await new Promise(done=>{const socket=tls.connect({host:'127.0.0.1',port,ca:Buffer.from(awaitCertificate),servername:'localhost'});let data='';let timer=setTimeout(()=>{socket.destroy();done({timeout:true,data});},3000);socket.on('secureConnect',()=>{const request='GET /fitness/api/state HTTP/1.1\r\nHost: 127.0.0.1:'+port+'\r\nCookie: '+authCookie+'\r\nx-fitness-request: 1\r\n\r\n';socket.write(request+request);});socket.on('data',b=>data+=b.toString());socket.on('error',()=>{});socket.on('close',()=>{clearTimeout(timer);done({timeout:false,data});});});
 check('concurrent HTTP pipeline rejected',!pipeline.timeout&&(pipeline.data.match(/HTTP\/1\.1/g)||[]).length<=1);
 agent.destroy();
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},hasTouch:true,permissions:['microphone'],serviceWorkers:'block'});
 await context.addInitScript(()=>{Object.defineProperty(screen,'height',{get:()=>844});Object.defineProperty(navigator,'onLine',{get:()=>false});});
 const page=await context.newPage();page.setDefaultTimeout(20000);let projectPosts=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/api/projects'))projectPosts++;});
 await page.goto(origin+'/fitness/#key='+token);await page.locator('#workspace').waitFor({state:'visible'});check('HTTPS private login succeeds with false online flag',await page.locator('#connection').textContent()==='已连接');check('simulated OS flag is false',await page.evaluate(()=>navigator.onLine)===false);
 const state=async()=>page.evaluate(async()=> (await fetch('/fitness/api/state',{headers:{'x-fitness-request':'1'}})).json());
 // Reproduce a physical display that stays tall while the keyboard reduces visual viewport.
 for(const [name,format]of [['虚构分秒','clock'],['虚构秒数','seconds'],['虚构距离','meters']]){
  await page.setViewportSize({width:390,height:844});await page.locator('#manage-projects').click();await page.locator('#new-project-format').selectOption(format);await page.locator('#new-project-name').fill(name);await page.setViewportSize({width:390,height:350});await page.waitForFunction(()=>document.documentElement.dataset.keyboard==='true');check(name+' keyboard layout active',true);
  const count=projectPosts;await page.locator('#project-submit').click();await page.locator('#project-dialog').waitFor({state:'hidden'});check(name+' one tap sends exactly one request',projectPosts===count+1);await page.setViewportSize({width:390,height:844});await page.waitForTimeout(50);
  check(name+' persisted through HTTPS gateway',Object.values((await state()).projects).some(p=>p.name===name&&p.format===format));
  const active=page.locator('#project-cards [aria-pressed=true]');check(name+' selected and fully visible',await active.evaluate(e=>{const r=e.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1&&r.top>=p.top-1&&r.bottom<=p.bottom+1;}));check(name+' card name visible',await active.locator('.project-name').textContent()===name);
 }
 check('original four cards plus three custom cards retained',await page.locator('#project-cards button').count()===7);
 const cdp=await context.newCDPSession(page);
 async function swipe(from,to,y){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:from,y}]});for(let i=1;i<=10;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from+(to-from)*i/10,y}]});await page.waitForTimeout(20);}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(450);}
 for(const size of [{width:390,height:844},{width:320,height:568},{width:430,height:932},{width:844,height:390}]){
  await page.setViewportSize(size);await page.waitForTimeout(100);
  const cards=page.locator('#project-cards');await cards.evaluate(e=>e.scrollLeft=0);await page.waitForTimeout(100);
  const layout=await cards.evaluate(e=>({overflowX:getComputedStyle(e).overflowX,overflowY:getComputedStyle(e).overflowY,touch:getComputedStyle(e).touchAction,horizontal:e.scrollWidth>e.clientWidth,vertical:e.scrollHeight<=e.clientHeight,oneRow:[...e.children].every(c=>Math.abs(c.getBoundingClientRect().top-e.firstElementChild.getBoundingClientRect().top)<1)}));
  check(size.width+' one horizontal row with no vertical scroll',layout.horizontal&&layout.vertical&&layout.oneRow&&layout.overflowX==='auto'&&layout.overflowY==='hidden'&&layout.touch==='pan-x');
  const box=await cards.boundingBox();await swipe(box.x+box.width-15,box.x+15,box.y+box.height/2);
  const left=await cards.evaluate(e=>e.scrollLeft);check(size.width+' real touch swipe reveals later project cards',left>20);
  check(size.width+' swipe preserves selected project and page position',await page.locator('#project-cards [aria-pressed=true] .project-name').textContent()==='虚构距离'&&await page.evaluate(()=>scrollX===0&&scrollY===0&&document.documentElement.scrollHeight===innerHeight&&document.documentElement.scrollWidth===innerWidth));
  await swipe(box.x+15,box.x+box.width-15,box.y+box.height/2);check(size.width+' reverse swipe returns towards original cards',await cards.evaluate(e=>e.scrollLeft)<left);
 }
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(100);await page.locator('#project-cards').evaluate(e=>e.scrollLeft=0);await page.waitForTimeout(100);
 await page.locator('#project-cards button').last().focus();check('keyboard focus exposes final project without moving page',await page.locator('#project-cards button').last().evaluate(e=>{const r=e.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1;})&&await page.evaluate(()=>scrollY===0));
 await page.keyboard.press('Enter');check('keyboard activates focused custom project',await page.locator('#project-title').textContent()==='虚构距离');

 // Same primary tap handling also protects the other two input forms.
 await page.locator('[data-target=attendance]').click();await page.locator('#new-lesson').click();await page.locator('#lesson-title').fill('虚构课堂');await page.setViewportSize({width:390,height:350});await page.locator('#lesson-submit').click();await page.locator('#lesson-dialog').waitFor({state:'hidden'});check('new class one tap with keyboard and false online flag',(await state()).sessions.length===1);
 await page.setViewportSize({width:390,height:844});await page.locator('#add-person').click();await page.locator('#new-person-name').fill('虚构新生');await page.setViewportSize({width:390,height:350});await page.locator('#person-submit').click();await page.locator('#person-dialog').waitFor({state:'hidden'});check('new student one tap with keyboard and false online flag',(await state()).roster.people.length===2);
 await page.setViewportSize({width:390,height:844});await page.locator('[data-target=entry]').click();await page.locator('#project-cards [data-project=run1000]').click();check('base project selection scrolls back into view',await page.locator('#project-cards [aria-pressed=true]').evaluate(e=>{const r=e.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1&&r.top>=p.top-1&&r.bottom<=p.bottom+1;}));
 await page.locator('#mode-manual').click();await page.locator('#minutes').fill('4');await page.locator('#seconds').fill('20');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('已同步'));check('score upload despite false OS offline flag',(await state()).events.length===1);
 // A second device writes while the first still reports navigator.onLine=false.
 const peer=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},serviceWorkers:'block'}),other=await peer.newPage();await other.goto(origin+'/fitness/#key='+token);await other.locator('#workspace').waitFor({state:'visible'});
 await other.locator('#mode-manual').click();await other.locator('#minutes').fill('4');await other.locator('#seconds').fill('30');await other.locator('#save').click();await other.waitForFunction(()=>document.querySelector('#current').textContent.includes('已同步'));await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('4:30'),{},{timeout:15000});check('foreground polling continues with false OS offline flag',true);
 const checks=await page.evaluate(async()=>{const results=[];for(let i=0;i<24;i++){const r=await fetch('/fitness/api/state',{headers:{'x-fitness-request':'1'}});results.push({status:r.status,ok:(await r.json()).ok});}return results;});check('24 consecutive full HTTPS JSON requests succeed',checks.every(r=>r.status===200&&r.ok));
 await page.reload();await page.locator('#workspace').waitFor({state:'visible'});check('projects survive refresh and backend disk persists',Object.keys((await state()).projects).length===7&&JSON.parse(await readFile(join(stateDir,'results.json'),'utf8')).events.length===2);
 check('no page script errors',errors.length===0);check('fixed page dimensions preserved',await page.evaluate(()=>document.documentElement.scrollHeight===innerHeight&&document.documentElement.scrollWidth<=innerWidth));
 await page.locator('#project-cards [data-project=run1000]').click();await page.screenshot({path:join(out,'fixed-projects.png')});
 const catalog=(await state()).projects,custom=Object.keys(catalog).find(k=>catalog[k].name==='虚构距离');await page.locator('#project-cards [data-project="'+custom+'"]').click();await page.screenshot({path:join(out,'selected-custom.png')});
 report.passed=report.checks.length;report.stateDir=stateDir;console.log(JSON.stringify({passed:report.passed,projectPosts,cloudCalls:0,httpsRequests:24}));
}catch(e){report.failure=e.message;console.error(e.stack);process.exitCode=1;}finally{await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2));await browser?.close();await gateway?.stop();if(fitness){fitness.server.closeAllConnections();await fitness.close();}}
