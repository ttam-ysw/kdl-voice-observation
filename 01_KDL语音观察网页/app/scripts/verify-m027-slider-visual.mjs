import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {buildM014Local,localAssets} from './m014-local.mjs';
const manifest=await buildM014Local({teamEntry:true,fusionEntry:true}),{assets}=await localAssets();
const output=resolve('evidence/m027-mobile-live-20260929'), report={scope:'Real review component, synthetic controller only; no backend/model requests',buildSha256:manifest.sha256,checks:[]};
const fixture=`import {openFusionRecordDetail} from './fusion-record-detail.js';const state={subjects:[{id:'blue',name:'蓝01'}],records:[{id:'r1',sequence:1,rawText:'虚构滑块组件验证',version:0,revision:'1',history:[],judgments:[{id:'j1',code:'U031',title:'比赛中坚持不懈',direction:'reverse',subjectId:'blue',providers:['deepseek','jev']}]}]};document.querySelector('#open').onclick=()=>openFusionRecordDetail({controller:{snapshot:()=>state},id:'r1',trigger:document.querySelector('#open'),shell:document.querySelector('#app')});`;
const html=(await readFile('frontend/fusion-live.html','utf8')).replace('./fusion-live-portal.js','./slider-fixture.js').replace('<div id="app" class="fusion-phone-app"></div>','<div id="app" class="fusion-phone-app"><button id="open">复核虚构记录</button></div>');
const server=createServer((req,res)=>{const data=req.url==='/slider-fixture.js'?{bytes:Buffer.from(fixture),type:'text/javascript'}:req.url==='/'?{bytes:Buffer.from(html),type:'text/html'}:assets.get(req.url);res.writeHead(data?200:404,{'content-type':data?.type||'text/plain'});res.end(data?.bytes);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:390,height:844}});const check=(name,value)=>{report.checks.push({name,pass:!!value});assert.ok(value,name);};
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('#open').click();await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 const thumb=page.getByRole('slider'),rail=page.locator('.fusion-direction .rail');const start=await thumb.boundingBox(),r=await rail.boundingBox();
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2);await page.mouse.down();await page.waitForTimeout(200);
 check('Actual slider stays visible during hold',await thumb.evaluate(n=>getComputedStyle(n).visibility==='visible'&&getComputedStyle(n).opacity!=='0'&&!n.classList.contains('press-hidden')));
 check('Generic button visual copy is absent',await page.locator('.press-copy.thumb').count()===0);
 const held=await thumb.boundingBox();check('Visible thumb springs larger',held.width>start.width*1.1);
 await page.mouse.move(r.x+r.width-4,r.y+r.height/2,{steps:18});const end=await thumb.boundingBox();check('Visible thumb follows pointer across rail',end.x-start.x>150);
 check('Visible thumb is green at positive endpoint',await thumb.evaluate(n=>getComputedStyle(n).backgroundColor)==='rgb(36, 134, 65)');
 await page.screenshot({path:resolve(output,'slider-held.png')});await page.mouse.up();await page.waitForTimeout(600);
 check('Thumb settles at positive stop',await thumb.getAttribute('aria-valuenow')==='1');await thumb.press('ArrowLeft');await page.waitForTimeout(600);
 const middle=await thumb.boundingBox();check('Keyboard moves visibly to blue middle',middle.x>start.x+60&&middle.x<end.x-60&&await thumb.evaluate(n=>getComputedStyle(n).backgroundColor)==='rgb(21, 94, 239)');
 await page.screenshot({path:resolve(output,'slider-neutral.png')});await page.locator('.fusion-unable input').check();check('Unable state disables interaction',await thumb.isDisabled());
 await page.getByTestId('detail-close').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));check('Bounded dialog closes and cleans slider',await page.locator('.thumb').count()===0);report.pass=true;
}catch(e){report.failure=e.message;process.exitCode=1;}
finally{await writeFile(resolve(output,'slider-visual-report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(r=>server.close(r));console.log(JSON.stringify(report));}
