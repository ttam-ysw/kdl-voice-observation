import {browserDependencies} from '../../../app/tests/m028/online-browser-fixture.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const base=process.env.DEMO_URL||'http://127.0.0.1:4320/design/feature-trim-refined-20261030-b2f6/';
const folder=new URL('./evidence/visual-classroom-creation-'+new Date().toISOString().replace(/[:.]/g,'-')+'/',import.meta.url);
await mkdir(folder,{recursive:true});
const {chromium,executablePath}=browserDependencies();
const browser=await chromium.launch({executablePath,headless:true});
const errors=[],requests=[],screens=[],checks=[];
try{
 const context=await browser.newContext({viewport:{width:320,height:568}});
 const page=await context.newPage();page.setDefaultTimeout(10000);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))requests.push(r.url());});
 const id=name=>page.locator('[data-testid="'+name+'"]:visible:not([inert] *)');
 const region=()=>page.locator('.full-dialog-scroll:visible');
 const settle=()=>page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'||a.effect?.getComputedTiming().iterations===Infinity));
 const check=(name,value)=>{assert.ok(value,name);checks.push({name,passed:true});};
 const shot=async name=>{await settle();const path=fileURLToPath(new URL(name+'.png',folder));await page.screenshot({path});screens.push({name,path,viewport:page.viewportSize()});};
 await page.goto(base+'?role=admin');
 await page.getByRole('button',{name:'在线课堂管理',exact:true}).click();
 await id('full-create-online').click();
 await id('class-title').fill('步骤置顶演示');
 await region().evaluate(el=>el.scrollTop=el.scrollHeight);
 check('Step one scrolled before advancing',await region().evaluate(el=>el.scrollTop)>0);
 await id('save-class').click();await id('full-create-previous').waitFor();await settle();
 const step2Scroll=await region().evaluate(el=>el.scrollTop);
 check('Second step starts at top',step2Scroll===0);
 await shot('online-create-step2-top-final');
 await region().evaluate(el=>el.scrollTop=el.scrollHeight);
 check('Step two scrolled before returning',await region().evaluate(el=>el.scrollTop)>0);
 await id('full-create-previous').click();await id('class-title').waitFor();await settle();
 const step1Scroll=await region().evaluate(el=>el.scrollTop);
 check('First step returns to top',step1Scroll===0);
 check('Name draft preserved across both steps',await id('class-title').inputValue()==='步骤置顶演示');
 await shot('online-create-step1-top-final');
 check('No page errors',errors.length===0);check('No outside requests',requests.length===0);
 await writeFile(new URL('checks.json',folder),JSON.stringify({base,checks,step1Scroll,step2Scroll,errors,requests,screens},null,2));
 console.log(JSON.stringify({evidence:fileURLToPath(folder),checks:checks.length,step1Scroll,step2Scroll},null,2));
}catch(error){await writeFile(new URL('failure.txt',folder),String(error));throw error;}
finally{await browser.close();}
