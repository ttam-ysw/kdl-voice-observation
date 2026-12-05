import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {buildM014Local,localAssets} from './m014-local.mjs';

const manifest=await buildM014Local({teamEntry:true,fusionEntry:true}),{assets}=await localAssets();
const output=resolve('evidence/m027-touch-cards-20260929');await mkdir(output,{recursive:true});
const report={scope:'Actual card/touch components; isolated local fixture, real prepared-microphone with synthetic Chrome input; no cloud services',buildSha256:manifest.sha256,checks:[],errors:[]};
const fixture=`import {createFusionCardPortal} from './fusion-card-portal.js';
import {installFusionTouch} from './fusion-touch.js';
import {createPreparedMicrophone} from './recording/prepared-microphone.mjs';
installFusionTouch();
const mic=createPreparedMicrophone(),events=window.fixtureEvents=[];
const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia=(options)=>{events.push({type:'gum',active:navigator.userActivation.isActive});return gum(options);};
const count=Number(new URLSearchParams(location.search).get('count')||6),names=['1','红01','蓝07','绿03','5','红09','7','8','9','10'].slice(0,count);
const saved=JSON.parse(localStorage.getItem('fixture')||'null')||{candidates:names,classes:[{id:'fictional-layout',title:'虚构课堂 · 布局验证',selected:[]}]};
window.portal=createFusionCardPortal({account:'fixture',candidateRoster:saved.candidates,candidateTones:saved.candidateTones,classes:saved.classes,noticeText:'虚构界面验证 · 不调用语音转写或模型',
persist:async value=>localStorage.setItem('fixture',JSON.stringify(value)),
prepareMicrophone:()=>{events.push({type:'prepare'});return mic.prepare().then(()=>{window.micReady=mic.isPrepared();});},
createController:async()=>{events.push({type:'create'});throw Error('Fixture stops before backend creation');},
openController:async()=>{throw Error('No observation controller in layout fixture');}});
window.addEventListener('pagehide',()=>mic.release());`;
const html=(await readFile('frontend/fusion-live.html','utf8')).replace('./fusion-live-portal.js','./touch-fixture.js');
const server=createServer((req,res)=>{const path=new URL(req.url,'http://127.0.0.1').pathname;
 const data=path==='/touch-fixture.js'?{bytes:Buffer.from(fixture),type:'text/javascript'}:path==='/'?{bytes:Buffer.from(html),type:'text/html'}:assets.get(path);
 res.writeHead(data?200:404,{'content-type':data?.type||'text/plain'});res.end(data?.bytes);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const check=(name,value,details)=>{report.checks.push({name,pass:!!value,...(details?{details}:{})});assert.ok(value,name);};
const settled=page=>page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
const start=async(viewport,count=6,reducedMotion='no-preference')=>{
 const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,reducedMotion});const page=await context.newPage();
 page.on('pageerror',e=>report.errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/?count='+count);await settled(page);return{page,context};
};
try{
 for(const viewport of [{width:320,height:568},{width:390,height:844},{width:430,height:932}]){
  const{page,context}=await start(viewport);
  const geometry=await page.evaluate(()=>{const root=document.querySelector('.view[data-view="workbench"]'),go=document.querySelector('.go').getBoundingClientRect(),deck=document.querySelector('.deck').getBoundingClientRect();return{rootHeight:root.clientHeight,scrollHeight:root.scrollHeight,goBottom:go.bottom,goTop:go.top,deckBottom:deck.bottom,screenHeight:innerHeight,scrolling:getComputedStyle(root).overflowY,scale:visualViewport.scale,docHeight:document.documentElement.scrollHeight};});
  check('Fixed workbench and visible GO '+viewport.width,geometry.scrolling==='hidden'&&geometry.goBottom<=viewport.height&&geometry.goTop>=geometry.deckBottom-1&&geometry.docHeight<=viewport.height,geometry);
  await page.mouse.wheel(0,650);check('Workbench stays still on wheel '+viewport.width,await page.evaluate(()=>scrollY===0&&document.querySelector('.view[data-view="workbench"]').scrollTop===0));
  check('Compact class status is not clipped '+viewport.width,await page.locator('.class-card').evaluate(n=>n.querySelector('small').getBoundingClientRect().bottom<=n.getBoundingClientRect().bottom));
  await page.locator('[data-action="create"]').tap();await page.locator('#class-name').fill('输入不放大');
  check('Input is 16px and viewport remains 1 '+viewport.width,await page.locator('#class-name').evaluate(n=>parseFloat(getComputedStyle(n).fontSize)>=16&&visualViewport.scale===1));
  await page.locator('[data-panel-cancel]').tap();
  check('Pointer buttons have no blue outline '+viewport.width,await page.locator('[data-action="create"]').evaluate(n=>getComputedStyle(n).outlineStyle==='none'&&getComputedStyle(n).webkitTapHighlightColor==='rgba(0, 0, 0, 0)'));
  await page.screenshot({path:resolve(output,'workbench-'+viewport.width+'.png')});await context.close();
 }
 const{page,context}=await start({width:390,height:844});
 check('Every object has only one of three saved colors',await page.evaluate(()=>{const tones=Object.values(JSON.parse(localStorage.fixture).candidateTones);return tones.length===6&&tones.every(x=>['green','blue','red'].includes(x))&&new Set(tones).size===3;}));
 check('Exposed corner identifies object, never team',await page.evaluate(()=>[...document.querySelectorAll('.card-corner')].map(x=>x.textContent).join(',')==='1号,红9,红1,蓝7,绿3,5号'));
 const colors=await page.evaluate(()=>localStorage.fixture&&JSON.parse(localStorage.fixture).candidateTones);await page.reload();await settled(page);
 check('Random object colors survive reload',JSON.stringify(colors)===JSON.stringify(await page.evaluate(()=>JSON.parse(localStorage.fixture).candidateTones)));
 const cards=page.locator('.candidate-card');
 await cards.nth(4).tap();await cards.nth(3).tap();
 check('Selecting two cards keeps fixed stacking',await cards.evaluateAll(nodes=>nodes.every((n,i)=>Number(n.style.zIndex)===i)));
 const flip=async(direction)=>{
  await page.locator('[data-action="flip-candidates"]').tap();
  const result=await cards.evaluateAll(nodes=>nodes.map(n=>({z:Number(n.style.zIndex),animations:n.getAnimations().map(a=>({frames:a.effect.getKeyframes(),delay:a.effect.getTiming().delay}))})));
  check(direction+' starts topmost and keeps stable layers',result.every((n,i)=>n.z===i&&n.animations.every(a=>a.delay===(4-i)*85)));
  const faded=result[4].animations.find(a=>a.frames.some(f=>'opacity'in f));
  check(direction+' has continuous empty-slot fade',faded&&Number(faded.frames[0].opacity)===(direction==='out'?1:0)&&Number(faded.frames.at(-1).opacity)===(direction==='out'?0:1)&&faded.frames.length>2);
  await page.waitForFunction(()=>document.querySelector('.deck').dataset.flipping!=='true');
 };
 await flip('out');check('Partial back page has one actual candidate',await page.locator('.candidate-card:visible').count()===1);await page.screenshot({path:resolve(output,'partial-back.png')});
 await flip('in');check('Front page restores five actual candidates',await page.locator('.candidate-card:visible').count()===5);
 check('Compact labels remain exposed in resting fan',await page.evaluate(()=>[...document.querySelectorAll('.candidate-card')].every(n=>{const label=n.querySelector('.face-front .card-corner').getBoundingClientRect();return document.elementFromPoint(label.left+label.width/2,label.top+label.height/2)?.closest('.candidate-card')===n;})));
 await page.locator('.go').tap();await page.waitForFunction(()=>window.micReady===true);
 const events=await page.evaluate(()=>fixtureEvents);
 check('GO prepares microphone during trusted activation before backend wait',events[0]?.type==='prepare'&&events[1]?.type==='gum'&&events[1]?.active&&events[2]?.type==='create',events);
 check('Preparation creates no observation record',await page.evaluate(()=>JSON.parse(localStorage.fixture).classes.every(c=>!c.records?.length)));
 await context.close();
 for(const count of [0,5,10]){
  const x=await start({width:390,height:844},count===0?1:count,'reduce');
  if(count===0){await x.page.locator('[data-action="objects"]').tap();await x.page.locator('[data-remove]').tap();await x.page.locator('[data-panel-cancel]').tap();}
  check('Reduced motion and '+count+' candidates remain usable',await x.page.locator('.candidate-card:visible').count()===Math.min(count,5));
  if(count===10){await x.page.locator('[data-action="flip-candidates"]').tap();await x.page.waitForFunction(()=>document.querySelector('.candidate-range').textContent.includes('6–10'));check('All five back cards render without animation dependency',await x.page.locator('.candidate-card:visible').count()===5);}
  await x.context.close();
 }
 check('No uncaught browser exceptions',report.errors.length===0,report.errors);report.pass=true;
}catch(e){report.failure=e.message;process.exitCode=1;}
finally{await writeFile(resolve(output,'component-report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(r=>server.close(r));console.log(JSON.stringify(report));}
