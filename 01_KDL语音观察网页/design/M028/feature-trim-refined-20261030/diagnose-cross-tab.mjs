import {browserDependencies} from '../../../app/tests/m028/online-browser-fixture.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const base=process.env.DEMO_URL||'https://preview.kdl-observe.cn/design/feature-trim-refined-20261030-b2f6/';
const storageKey=process.env.DEMO_STORAGE_KEY||'kdl-design:feature-trim-refined-20261030-b2f6:v1';
const verify=process.env.VERIFY_CROSS_TAB==='1';
const folder=new URL('./evidence/cross-tab-diagnostic-'+new Date().toISOString().replace(/[:.]/g,'-')+'/',import.meta.url);
await mkdir(folder,{recursive:true});
const {chromium,executablePath}=browserDependencies(),browser=await chromium.launch({executablePath,headless:true});
const results=[];
try{for(let run=1;run<=3;run++){
 const context=await browser.newContext({viewport:{width:390,height:844}}),errors=[];
 await context.addInitScript(({key})=>{
  const events=[];window.__crossDiagnostic={events,writes:0,receives:0};
  const project=raw=>{try{const v=JSON.parse(raw||'null');return v?{lessons:v.lessons.map(c=>({id:c.id,title:c.title,status:c.status,members:c.members,assignments:c.assignments,log:c.log,records:c.records})),candidates:JSON.stringify(v.candidates)}:null;}catch{return null;}};
  const dom=()=>{const el=[...document.querySelectorAll('[data-testid=full-capture]')].find(e=>e.getClientRects().length);return{captureDisabled:el?el.disabled:null,finishDisabled:document.querySelector('[data-testid=full-finish]')?.disabled??null,route:[...document.querySelectorAll('.full-screen[data-route]')].find(e=>e.getClientRects().length&&!e.inert)?.getAttribute('data-route')??null};};
  const record=(type,extra)=>{if(events.length<20000)events.push({type,at:Date.now(),perf:performance.now(),...extra,...dom()});};
  const original=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){if(this===localStorage&&k===key){window.__crossDiagnostic.writes++;record('write',{value:project(v),stack:new Error().stack?.split('\n').slice(1,5)});}return original.call(this,k,v);};
  window.addEventListener('storage',event=>{if(event.key===key){window.__crossDiagnostic.receives++;record('receive',{old:project(event.oldValue),value:project(event.newValue),url:event.url});}});
  window.__crossSnapshot=()=>({at:Date.now(),storage:project(localStorage.getItem(key)),...dom(),text:document.body.innerText,counts:{writes:window.__crossDiagnostic.writes,receives:window.__crossDiagnostic.receives}});
 },{key:storageKey});
 const manager=await context.newPage(),observer=await context.newPage();for(const p of [manager,observer]){p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));}
 let page=manager;const id=s=>page.locator('[data-testid="'+s+'"]:not([inert] *):not([aria-hidden="true"] *)').filter({visible:true});
 const btn=s=>page.getByRole('button',{name:s,exact:true});
 const route=name=>page.locator('.full-screen:not([inert]):not([aria-hidden="true"])[data-route="'+name+'"]').waitFor();
 const snapshots=[];const snap=async label=>snapshots.push({label,manager:await manager.evaluate(()=>window.__crossSnapshot()),observer:await observer.evaluate(()=>window.__crossSnapshot())});
 const card=async name=>{const el=id(name);await el.waitFor();const p=await el.evaluate(el=>{const r=el.getBoundingClientRect();for(let y=r.top+10;y<Math.min(innerHeight-1,r.bottom-8);y+=7)for(let x=Math.max(1,r.left+8);x<Math.min(innerWidth-1,r.right-8);x+=7)if(el.contains(document.elementFromPoint(x,y)))return{x,y};throw Error('No card point');});await page.mouse.click(p.x,p.y);await page.waitForTimeout(270);};
 let failure=null;
 try{
  await manager.goto(base+'?role=admin');await btn('在线课堂管理').click();await id('full-create-online').click();await id('class-title').fill('跨页公开课堂（虚构）');await id('save-class').click();await id('save-class').click();await route('hub');
  await observer.goto(base+'?role=observer');page=observer;await page.getByRole('button',{name:/跨页公开课堂/}).click();await route('hub');await id('full-join').click();await id('full-claim').click();await card('choose-s4');await id('save-allocation').click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await snap('claimed-before-start');await id('full-go').click();await route('observe');
  page=manager;await page.locator('.full-list-row').filter({hasText:'沈知夏'}).getByText('周老师',{exact:true}).waitFor();
  await snap('observing-before-close');await id('full-close-class').click();await snap('close-dialog');await id('confirm-close').click();await page.getByRole('dialog').waitFor({state:'hidden'});await btn('观察').click();
  page=observer;await page.getByText('管理员已结束全课，你仍可收尾；完成后将只读。',{exact:true}).waitFor();
  for(const delay of [0,50,250,1000,3000]){if(delay)await page.waitForTimeout(delay);await snap('after-close-'+delay);}
  await observer.screenshot({path:fileURLToPath(new URL('run-'+run+'-observer.png',folder))});await manager.screenshot({path:fileURLToPath(new URL('run-'+run+'-manager.png',folder))});
  if(verify){
   for(const s of snapshots.filter(s=>s.label==='observing-before-close'||s.label.startsWith('after-close-'))){
    const lesson=s.observer.storage?.lessons.find(c=>c.title.includes('跨页公开')),member=lesson?.members.find(m=>m.id==='m1');
    assert.equal(member?.started,true,s.label+' preserves started');assert.equal(member?.state,'observing',s.label+' preserves observing');assert.ok(lesson?.log.some(l=>l.includes('开始/继续观察')),s.label+' preserves start log');assert.equal(s.observer.captureDisabled,false,s.label+' enables capture');
   }
   const closed=snapshots.filter(s=>s.label.startsWith('after-close-'));for(const p of ['manager','observer'])assert.equal(closed.at(-1)[p].counts.writes,closed[0][p].counts.writes,p+' does not echo-write while idle');
   await id('full-capture').click();await id('full-capture').click();await snap('record-after-close');
   const recorded=snapshots.at(-1).observer.storage.lessons.find(c=>c.title.includes('跨页公开'));assert.equal(recorded.records.length,1,'Observer can save record after manager closure');assert.equal(recorded.records[0].author,'m1','Final record keeps observer author');
   await observer.screenshot({path:fileURLToPath(new URL('run-'+run+'-closure-wrapup.png',folder))});
   await id('full-finish').click();await id('confirm-finish').click();await route('hub');await snap('personally-completed');
   const done=snapshots.at(-1).observer.storage.lessons.find(c=>c.title.includes('跨页公开')).members.find(m=>m.id==='m1');assert.equal(done.state,'completed','Final handoff persists');assert.equal(await id('full-go').count(),0,'Completed observer cannot resume');
  }
 }catch(error){failure=String(error);}
 const diagnostics={manager:await manager.evaluate(()=>window.__crossDiagnostic).catch(()=>null),observer:await observer.evaluate(()=>window.__crossDiagnostic).catch(()=>null)};
 const result={run,failure,errors,snapshots,diagnostics};await writeFile(new URL('run-'+run+'.json',folder),JSON.stringify(result,null,2));
 const summary={run,failure,errors,snapshots:snapshots.map(s=>({label:s.label,manager:s.manager.counts,observer:{...s.observer.counts,captureDisabled:s.observer.captureDisabled,lesson:s.observer.storage?.lessons.find(c=>c.title.includes('跨页公开'))}}))};results.push(summary);console.log(JSON.stringify({run,failure,errors,final:summary.snapshots.at(-1)},null,2));await context.close();
}}
finally{await writeFile(new URL('summary.json',folder),JSON.stringify({base,storageKey,verify,results},null,2));await browser.close();console.log('Cross-tab evidence '+fileURLToPath(folder));}
if(verify)assert.ok(results.every(r=>!r.failure&&r.errors.length===0),'All cross-tab verification runs pass');
