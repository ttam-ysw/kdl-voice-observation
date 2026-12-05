import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {appRoot} from './files.mjs';
import {createM021Server} from './m021-demo.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m021-r8-finger/motion');await mkdir(out,{recursive:true});
const {server,manifest}=await createM021Server(resolve(appRoot,'dist-m021-r8-finger'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},recordVideo:{dir:out,size:{width:390,height:844}}});
const report={sha256:manifest.sha256,checks:[],errors:[],traces:[],effects:[],external:[]};
const check=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});console.log(`${pass?'PASS':'FAIL'} ${name}`);if(!pass)throw Error(name);};
await context.exposeBinding('effect',(_,name)=>report.effects.push(name));
await context.addInitScript(()=>{for(const [host,key]of [[window,'fetch'],[window,'WebSocket'],[window,'MediaRecorder'],[indexedDB,'open']])Object.defineProperty(host,key,{value:()=>{window.effect(key);throw Error('Forbidden Demo effect');}});});
const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
const by=id=>page.getByTestId(id);
async function scene(){await page.goto(origin+'/?scenario=paint');await by('details-r2').waitFor();await page.waitForTimeout(400);}
async function traceStart(id){await page.evaluate(id=>{
 const card=document.querySelector(`[data-record-id="${id}"]`),next=card.nextElementSibling;
 window.__trace={active:true,frames:[]};function tick(){if(!__trace.active)return;const d=document.querySelector('dialog'),r=card.getBoundingClientRect();__trace.frames.push({phase:card.dataset.exitPhase||'',hidden:card.hidden,h:r.height,top:r.top,nextTop:next?.getBoundingClientRect().top,dialog:!!d,dialogLeft:d?.getBoundingClientRect().left,dialogTop:d?.getBoundingClientRect().top});requestAnimationFrame(tick);}requestAnimationFrame(tick);
},id);}
async function traceEnd(){return page.evaluate(()=>{__trace.active=false;return __trace.frames;});}
try{
 await scene();await by('details-r2').click();await page.waitForTimeout(550);await traceStart('r2');await by('revoke-r2').click();
 await page.waitForFunction(()=>document.querySelector('[data-record-id="r2"]')?.dataset.exitPhase==='leaving');
 await page.screenshot({path:resolve(out,'revoke-mid.png')});await page.locator('[data-record-id="r2"]').waitFor({state:'hidden'});
 const revoke=await traceEnd();report.traces.push({kind:'revoke',frames:revoke});
 const waiting=revoke.filter(f=>f.phase==='waiting'),leaving=revoke.filter(f=>f.phase==='leaving');
 check('saved card retains geometry until the details dialog has closed',waiting.length>2&&waiting.every(f=>!f.hidden&&f.h>40));
 check('no position jump between waiting and first exit frame', Math.abs(leaving[0].top-waiting.at(-1).top)<2, {before:waiting.at(-1).top,after:leaving[0].top});
 check('restore button has no background border or shadow',await by('restore-record').evaluate(b=>{const c=getComputedStyle(b.parentElement),s=getComputedStyle(b);return c.backgroundColor==='rgba(0, 0, 0, 0)'&&c.borderTopColor==='rgba(0, 0, 0, 0)'&&c.boxShadow==='none'&&s.backgroundColor==='rgba(0, 0, 0, 0)'&&b.getBoundingClientRect().width>=44;}));
 check('exit starts only after dialog removal',leaving.length>3&&leaving.every(f=>!f.dialog));
 check('card height and neighboring position interpolate instead of jumping',new Set(leaving.map(f=>Math.round(f.h))).size>=4&&leaving.at(-1).h<leaving[0].h);
 check('closing dialog never collapses to the viewport corner',waiting.every(f=>!f.dialog||f.dialogLeft>10&&f.dialogTop>10));
 check('focus moves to restore after withdrawal',await by('restore-record').evaluate(e=>e===document.activeElement));
 await by('restore-record').click();await by('choose-restore-r2').click();await page.locator('[data-record-id="r2"]').waitFor({state:'visible'});
 check('restore returns the same original card',await by('details-r2').count()===1);
 await scene();await by('record-button').click();await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='ready');
 const box=await by('record-button').boundingBox();await page.mouse.move(box.x+box.width*.4,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(1650);check('recording time displays seconds with one decimal', /^\d+\.\d{1}s$/.test(await by('recording-time').innerText()));const startTimeBox=await by('recording-time').boundingBox();check('timer is centered above initial finger',Math.abs(startTimeBox.x+startTimeBox.width/2-(box.x+box.width*.4))<2&&Math.abs(startTimeBox.y+startTimeBox.height-(box.y+box.height/2-32))<2);
 await page.mouse.move(box.x+box.width*.65,box.y+box.height/2-8);const movedTimeBox=await by('recording-time').boundingBox();check('timer follows finger in both axes',Math.abs(movedTimeBox.x+movedTimeBox.width/2-(box.x+box.width*.65))<2&&Math.abs(movedTimeBox.y+movedTimeBox.height-(box.y+box.height/2-40))<2);
 await page.screenshot({path:resolve(out,'finger-time.png')});await page.mouse.move(box.x+box.width*.4,box.y-70);await page.waitForTimeout(80);
 await page.evaluate(()=>{window.__cancel={active:true,frames:[]};const list=document.querySelector('[data-testid="observation-records"]');function tick(){if(!__cancel.active)return;const space=document.querySelector('[data-testid="paint-space"]'),c=document.querySelector('[data-testid="paint-canvas"]');__cancel.frames.push({phase:document.querySelector('[data-testid="recorder"]').dataset.phase,space:space?.getBoundingClientRect().height||0,progress:Number(c.dataset.cancelProgress||0),materials:Number(c.dataset.cancelMaterials||0),scroll:list.scrollTop});requestAnimationFrame(tick);}requestAnimationFrame(tick);});
 await page.mouse.up();await page.waitForTimeout(130);check('cancel success label is absent during return animation', !await by('recorder').innerText().then(t=>t.includes('已取消'))&&await page.locator('.m021-record-label').evaluate(e=>getComputedStyle(e).visibility==='hidden'));await page.screenshot({path:resolve(out,'cancel-mid.png')});
 await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='ready');
 const cancel=await page.evaluate(()=>{__cancel.active=false;return __cancel.frames;});report.traces.push({kind:'cancel',frames:cancel});
 const active=cancel.filter(f=>f.phase==='cancelled');
 check('cancellation preserves all 33 original airborne material contours',active.length>3&&active.every(f=>f.materials===33));
 check('paint and reserved list space return continuously',active.some(f=>f.progress>0&&f.progress<1)&&new Set(active.map(f=>Math.round(f.space))).size>=5);
 check('cancel leaves no pending card or new record',await page.locator('[data-record-id]').count()===3&&await page.locator('.m021-paint-card').count()===0);
 check('timer disappears after releasing cancelled gesture',await by('recording-time').isHidden());check('cancel removes temporary spacing after animation',await by('paint-space').count()===0);
 await page.screenshot({path:resolve(out,'cancel-ready.png')});
 await page.emulateMedia({reducedMotion:'reduce'});await scene();await by('details-r2').click();await by('revoke-r2').click();await page.locator('[data-record-id="r2"]').waitFor({state:'hidden'});
 check('reduced motion skips card collapse and leaves no animation residue',await page.locator('[data-exit-phase]').count()===0&&!await by('m021-dialog').count());
 for(const id of ['r1','r3']){await by(`details-${id}`).click();await by(`revoke-${id}`).click();}
 await by('observation-empty').waitFor();check('withdrawing the final record shows the empty state',await by('restore-record').isEnabled());
 check('no prohibited effect, external request or browser error',!report.effects.length&&!report.external.length&&!report.errors.length);
}catch(e){report.errors.push(e.stack);process.exitCode=1;await page.screenshot({path:resolve(out,'failure.png')}).catch(()=>{});}
finally{await context.close();await browser.close();await new Promise(r=>server.close(r));report.passed=!report.errors.length&&report.checks.every(c=>c.pass);await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,errors:report.errors}));}
