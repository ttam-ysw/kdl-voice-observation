import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {resolve,join} from 'node:path';
import {createFitnessServer} from '../server/server.mjs';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/four-projects');await mkdir(out,{recursive:true});
const stateDir=await mkdtemp(join(out,'state-')),token='x'.repeat(43),jobs=new Map();let words='四分二十秒',uploads=0;
await writeFile(join(stateDir,'roster.json'),JSON.stringify({people:[{id:'F001',number:'1',name:'虚构甲',gender:'男',grade:'七年级',school:'虚构学校'}]}));
const proxyAsr=async(req,bytes)=>{const path=req.url.slice('/fitness/asr'.length);let value;if(path==='/api/m014/connect')value={ready:true,instanceId:'fixture',pageNonce:'fixture'};else if(path==='/api/v1/asr/jobs'){const job={...JSON.parse(bytes),ticket:randomUUID(),state:'reserved'};jobs.set(job.ticket,job);value={job};}else{const job=jobs.get(path.split('/')[5]);if(req.method==='PUT'){uploads++;job.state='succeeded';job.result={text:words};}value={job};}return {status:200,bytes:Buffer.from(JSON.stringify({ok:true,...value}))};};
const server=await createFitnessServer({root,stateDir,token,proxyAsr});let browser;
const report={checks:[],uploads:0};try{
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const page=await browser.newPage({viewport:{width:390,height:844},permissions:['microphone']});
 await page.goto(`http://127.0.0.1:${server.port}/fitness/#key=${token}`);await page.locator('#workspace').waitFor({state:'visible'});
 for(const [project,text,expected]of [['run1000','四分二十秒',{minutes:'4',seconds:'20'}],['jump','二百三十五厘米',{centimeters:'235'}],['sprint50','50米八点二五秒',{'duration-seconds':'8.25'}],['shuttle50x4','50乘4折返跑五十二点三六秒',{'duration-seconds':'52.36'}]]){
  words=text;await page.locator(({run1000:'#run-tab',jump:'#jump-tab',sprint50:'#sprint-tab',shuttle50x4:'#shuttle-tab'})[project]).click();if(await page.locator('#mode-voice').count())await page.locator('#mode-voice').click();
  await page.waitForFunction(()=>document.querySelector('#record')&&!document.querySelector('#record').disabled&&document.querySelector('#mic-status').textContent.includes('已就绪'));
  await page.locator('#record').scrollIntoViewIfNeeded();const b=await page.locator('#record').boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.waitForTimeout(1500);await page.mouse.up();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('成绩已自动保存')&&document.querySelector('#record').getAttribute('aria-busy')==='false');assert(!(await page.locator('#review').isVisible()));
  const actual={};for(const field of Object.keys(expected))actual[field]=await page.locator('#'+field).inputValue();
  report.checks.push({project,expected,actual,pass:JSON.stringify(actual)===JSON.stringify(expected),singleRecording:true,confirmationClicks:0});
 }
 await page.locator('#sprint-tab').click();await page.locator('#mode-manual').click();await page.locator('#duration-seconds').fill('8.75');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('8.75 秒')&&!document.querySelector('#save').disabled);assert((await readFile(join(stateDir,'results.json'),'utf8')).includes('8.75'));
 await page.locator('#shuttle-tab').click();await page.locator('#mode-manual').click();await page.locator('#duration-seconds').fill('53.21');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('53.21 秒')&&!document.querySelector('#save').disabled);
 for(const [tab,whole,fraction,expected]of [['#sprint-tab',8,26,'8.26 秒'],['#shuttle-tab',52,45,'52.45 秒']]){await page.locator(tab).click();await page.locator('#mode-wheel').click();const wheels=page.getByRole('spinbutton');await wheels.nth(0).press('Home');await wheels.nth(1).press('Home');for(let i=0;i<Math.floor(whole/10);i++)await wheels.nth(0).press('PageDown');for(let i=0;i<whole%10;i++)await wheels.nth(0).press('ArrowDown');for(let i=0;i<Math.floor(fraction/10);i++)await wheels.nth(1).press('PageDown');for(let i=0;i<fraction%10;i++)await wheels.nth(1).press('ArrowDown');await page.locator('#wheel-save').click();await page.waitForFunction(text=>document.querySelector('#current').textContent.includes(text)&&!document.querySelector('#sync').disabled,expected);}
 await page.reload();await page.locator('#workspace').waitFor({state:'visible'});await page.locator('#sprint-tab').click();assert((await page.locator('#current').textContent()).includes('8.26 秒'));await page.locator('#shuttle-tab').click();assert((await page.locator('#current').textContent()).includes('52.45 秒'));
 await page.locator('[data-target=results]').click();assert.equal(await page.locator('#roster .result').count(),4);await page.waitForTimeout(300);await page.screenshot({path:join(out,'results.png')});await page.locator('[data-target=entry]').click();await page.locator('#mode-wheel').click();await page.waitForTimeout(300);await page.screenshot({path:join(out,'shuttle.png')});
 await page.locator('[data-target=exports]').click();const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);await download.saveAs(join(out,'four-projects.xlsx'));
 report.manualAndWheelAndReload=true;report.fourResultCells=true;
 report.uploads=uploads;report.savedEvents=JSON.parse(await readFile(join(stateDir,'results.json'),'utf8')).events.length;
 report.passed=report.checks.every(c=>c.pass)&&uploads===4&&report.savedEvents===8;
 await writeFile(join(out,process.argv.includes('--before')?'before.json':'after.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!process.argv.includes('--before'))assert(report.passed);
}finally{await browser?.close();await server.close();}
