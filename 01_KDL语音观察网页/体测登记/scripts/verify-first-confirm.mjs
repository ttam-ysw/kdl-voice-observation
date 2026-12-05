import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {resolve,join} from 'node:path';
import {createFitnessServer} from '../server/server.mjs';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/first-confirm');await mkdir(out,{recursive:true});
const stateDir=await mkdtemp(join(out,'state-')),token='x'.repeat(43),jobs=new Map();let words='四分二十秒',uploads=0;
await writeFile(join(stateDir,'roster.json'),JSON.stringify({people:[{id:'F001',number:'1',name:'虚构甲',gender:'男',grade:'七年级',school:'虚构学校'}]}));
const proxyAsr=async(req,bytes)=>{const path=req.url.slice('/fitness/asr'.length);let value;if(path==='/api/m014/connect')value={ready:true,instanceId:'fixture',pageNonce:'fixture'};else if(path==='/api/v1/asr/jobs'){const job={...JSON.parse(bytes),ticket:randomUUID(),state:'reserved'};jobs.set(job.ticket,job);value={job};}else{const job=jobs.get(path.split('/')[5]);if(req.method==='PUT'){uploads++;job.state='succeeded';job.result={text:words};}value={job};}return {status:200,bytes:Buffer.from(JSON.stringify({ok:true,...value}))};};
const server=await createFitnessServer({root,stateDir,token,proxyAsr});let browser;
const report={checks:[],uploads:0};try{
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 const page=await browser.newPage({viewport:{width:390,height:844},permissions:['microphone']});
 await page.goto(`http://127.0.0.1:${server.port}/fitness/#key=${token}`);await page.locator('#workspace').waitFor({state:'visible'});
 for(const [project,text,expected]of [['run1000','四分二十秒',{minutes:'4',seconds:'20'}],['jump','二百三十五厘米',{centimeters:'235'}]]){
  words=text;await page.locator(project==='run1000'?'#run-tab':'#jump-tab').click();if(await page.locator('#mode-voice').count())await page.locator('#mode-voice').click();
  await page.waitForFunction(()=>document.querySelector('#record')&&!document.querySelector('#record').disabled&&document.querySelector('#mic-status').textContent.includes('已就绪'));
  await page.locator('#record').scrollIntoViewIfNeeded();const b=await page.locator('#record').boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.waitForTimeout(1500);await page.mouse.up();await page.locator('#review[open]').waitFor();await page.locator('#confirm').click();await page.locator('#review').waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#current').textContent.includes('已同步'));
  const actual={};for(const field of Object.keys(expected))actual[field]=await page.locator('#'+field).inputValue();
  report.checks.push({project,expected,actual,pass:JSON.stringify(actual)===JSON.stringify(expected),singleRecording:true,singleConfirmation:true});
 }
 report.uploads=uploads;report.savedEvents=JSON.parse(await readFile(join(stateDir,'results.json'),'utf8')).events.length;
 report.passed=report.checks.every(c=>c.pass)&&uploads===2&&report.savedEvents===2;
 await writeFile(join(out,process.argv.includes('--before')?'before.json':'after.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!process.argv.includes('--before'))assert(report.passed);
}finally{await browser?.close();await server.close();}
