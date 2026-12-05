import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {appRoot} from './files.mjs';
import {createM021Server} from './m021-demo.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m021-r8/hold-rules');await mkdir(out,{recursive:true});
const {server,manifest}=await createM021Server(resolve(appRoot,'dist-m021-r8'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2});
const report={sha256:manifest.sha256,checks:[],errors:[],effects:[],external:[],simulated:true,clock:'Controlled capture and presentation clock; no real microphone'};
await context.exposeBinding('effect',(_,name)=>report.effects.push(name));
await context.addInitScript(()=>{
  for(const [host,key] of [[window,'fetch'],[window,'WebSocket'],[window,'MediaRecorder'],[window,'Audio'],[indexedDB,'open']])Object.defineProperty(host,key,{value:()=>{window.effect(key);throw Error('Forbidden Demo effect');}});
  if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.effect('microphone');return Promise.reject(Error('Forbidden'));};
});
const page=await context.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
const by=id=>page.getByTestId(id),check=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});if(!pass)throw Error(name);};
const ready=()=>page.waitForFunction(()=>window.holdRig?.workspace.recorder.getState().phase==='ready');
async function setup(scenario='paint'){
  await page.goto(origin+'/?scenario=home');await by('scenario').waitFor({state:'attached'});
  await page.evaluate(async scenario=>{
    const [{createM021Mock},{createM021Workspace}]=await Promise.all([import('./m021-mock.js'),import('./m021-workspace.js')]);
    const raf=window.requestAnimationFrame.bind(window),base=performance.now();window.holdTime=base;
    Object.defineProperty(performance,'now',{configurable:true,value:()=>window.holdTime});window.requestAnimationFrame=fn=>raf(()=>fn(window.holdTime));
    window.advanceHold=async ms=>{window.holdTime=base+ms;await new Promise(raf);await new Promise(raf);};
    const controller=createM021Mock({scenario,paintFlow:true}),events=[];
    for(const key of ['begin','finish','cancel']){const fn=controller.capture[key];controller.capture[key]=(...args)=>{events.push({key,args,at:window.holdTime-base});return fn(...args);};}
    const workspace=createM021Workspace({controller,paint:true,onNewClass:()=>{}}),viewport=document.querySelector('[data-testid="page-viewport"]');
    viewport.replaceChildren(workspace.element);viewport.dataset.page='observation';workspace.recorder.setPrepared();
    window.holdRig={workspace,controller,events};
    window.pointerHold=(type,where='inside')=>{const b=workspace.recorder.button,r=b.getBoundingClientRect();b.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,isPrimary:true,pointerId:1,clientX:r.left+r.width*.38,clientY:where==='outside'?r.top-48:r.top+r.height*.5}));};
  },scenario);
  await ready();await page.waitForTimeout(40);
}
const pointer=(type,where)=>page.evaluate(([t,w])=>window.pointerHold(t,w),[type,where]);
const advance=async ms=>{await page.evaluate(ms=>window.advanceHold(ms),ms);await page.waitForTimeout(90);};
const state=()=>page.evaluate(()=>({recorder:window.holdRig.workspace.recorder.getState(),data:window.holdRig.controller.snapshot(),events:window.holdRig.events}));
const air=()=>by('paint-canvas').evaluate(e=>{const ratio=e.width/e.clientWidth,top=(e.clientHeight-e.parentElement.clientHeight)*ratio,d=e.getContext('2d').getImageData(0,0,e.width,Math.floor(top)).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>180&&Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>55)n++;return n;});
const shot=name=>page.screenshot({path:resolve(out,name+'.png')});
try{
  for(const ms of [799,800,801]){
    await setup();await pointer('pointerdown');await advance(ms);const before=await state();
    check(`${ms}ms captures immediately from pointer down`,before.events[0].key==='begin'&&before.events[0].at===0&&before.recorder.phase==='recording');
    check(`${ms}ms visual threshold matches capture threshold`,await by('paint-canvas').getAttribute('data-splash-started')===String(ms>=800));
    if(ms===799)check('799ms has no airborne paint',await air()===0);
    await pointer('pointerup');await ready();const after=await state();
    if(ms<800)check('799ms cancels without record pending item or recognition',after.data.records.length===3&&after.data.pending.length===0&&after.data.demoFacts.calls===0&&after.events.filter(e=>e.key==='cancel').length===1&&!after.events.some(e=>e.key==='finish'));
    else{
      const event=after.events.find(e=>e.key==='finish');
      check(`${ms}ms saves the full captured duration including its first 800ms`,event.args[1]===ms&&event.args[2]==='save'&&after.data.pending[0].durationMs===ms&&after.data.demoFacts.calls===1);
      check(`${ms}ms hands off original reservoir geometry with no fallback`,await by('paint-card-p4').locator('canvas').getAttribute('data-material-source')==='splash'&&await by('paint-card-p4').locator('canvas').getAttribute('data-material-count')==='33');
    }
  }
  await setup();await pointer('pointerdown');await advance(500);
  const compressed=await page.locator('.m021-record-surface').boundingBox();await pointer('pointerup');
  check('short release starts recoil with no splash',await by('paint-canvas').getAttribute('data-motion')==='rebound'&&await air()===0);
  await advance(670);await shot('01-short-rebound');
  check('gathered paint and pressed face expand back on short release',(await page.locator('.m021-record-surface').boundingBox()).width>compressed.width&&await air()===0);
  await ready();check('short release fully restores ready state',(await state()).data.pending.length===0&&await by('paint-canvas').getAttribute('data-motion')==='ready');

  await setup();await pointer('pointerdown');await page.waitForTimeout(280);await advance(1500);await pointer('pointermove','outside');await advance(2100);await shot('02-outside-hint');
  let s=await state();check('leaving the fixed boundary only warns and continues capture',s.recorder.phase==='recording'&&s.recorder.cancelArmed&&s.data.demoFacts.active.length===1&&!s.events.some(e=>e.key==='cancel'||e.key==='finish')&&await air()>0);
  check('outside warning offers release to cancel and move back to continue',(await by('record-button').innerText()).includes('松手取消')&&(await by('record-button').innerText()).includes('移回继续录音'));
  await pointer('pointermove');await advance(2400);check('moving back restores seconds and keeps the same attempt',!(await state()).recorder.cancelArmed&&/^\d+秒$/.test((await by('record-button').innerText()).trim()));
  await pointer('pointerup');await ready();s=await state();check('release after moving back saves once',s.events.filter(e=>e.key==='finish').length===1&&!s.events.some(e=>e.key==='cancel')&&s.data.demoFacts.calls===1);

  await setup();await pointer('pointerdown');await advance(1500);await pointer('pointermove','outside');await pointer('pointerup','outside');
  check('outside release retains airborne paint for continuous return',await air()>0&&await by('paint-canvas').getAttribute('data-motion')==='cancel-refill'&&await by('paint-canvas').getAttribute('data-cancel-materials')==='33');
  await advance(1690);await shot('03-cancel-recharge');await ready();await pointer('pointerup','outside');s=await state();
  check('cancel leaves prior records intact and cannot submit on a late release',s.data.records.length===3&&s.data.pending.length===0&&s.data.demoFacts.calls===0&&s.events.filter(e=>e.key==='cancel').length===1&&!s.events.some(e=>e.key==='finish'));

  for(const outside of [false,true]){
    await setup();await pointer('pointerdown');await advance(1500);const ids=await by('paint-canvas').getAttribute('data-material-ids');
    if(outside)await pointer('pointermove','outside');
    await advance(24999);check(`24999ms remains active ${outside?'outside':'inside'}`,(await state()).recorder.phase==='recording');
    await advance(25000);s=await state();const f=s.events.find(e=>e.key==='finish');
    check(`25000ms auto-stops for review ${outside?'outside':'inside'}`,f?.args[1]===25000&&f.args[2]==='review'&&f.args[3]==='max-duration'&&s.data.demoFacts.active.length===0&&!s.events.some(e=>e.key==='cancel'));
    await by('paint-card-p4').waitFor();check('limit gathers the same source pigment',await by('paint-card-p4').locator('canvas').getAttribute('data-material-ids')===ids);
    await advance(25400);await ready();await advance(26100);await by('manual-p4').waitFor();await shot(`04-limit-review-${outside?'outside':'inside'}`);
    s=await state();check('limit keeps original audio in an abnormal pending card with no automatic ASR',s.data.records.length===3&&s.data.pending.length===1&&s.data.pending[0].hasAudio&&s.data.pending[0].durationMs===25000&&s.data.demoFacts.calls===0&&await by('play-p4').isVisible()&&await by('manual-p4').isEnabled()&&!await by('edit-p4').count());
    check('abnormal card retains the same material and stops mixing',await page.locator('.m021-card-review canvas').getAttribute('data-material-ids')===ids);
    await pointer('pointerup',outside?'outside':'inside');check('release after auto-stop does not create a second entry',(await state()).events.filter(e=>e.key==='finish').length===1);
    await by('end-observation').click();check('abnormal item blocks ending the observation',await by('confirm-end').isDisabled()&&(await by('end-reason').innerText()).includes('待处理'));
  }
  await setup('cancel-fail');await pointer('pointerdown');await advance(1500);await pointer('pointerup','outside');
  await page.waitForFunction(()=>window.holdRig.workspace.recorder.getState().phase==='cancel-error');
  check('failed cancellation remains blocked and never sends ASR',(await state()).data.demoFacts.calls===0&&!(await state()).events.some(e=>e.key==='finish'));
  await by('record-button').click();await ready();check('explicit cleanup retry returns to usable ready state',(await state()).events.filter(e=>e.key==='cancel').length===2);
  check('no browser errors real device storage or network effects',!report.errors.length&&!report.effects.length&&!report.external.length);report.passed=true;
}finally{await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});}
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,sha256:manifest.sha256}));
