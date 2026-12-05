import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {buildM014Local,localAssets} from './m014-local.mjs';
import {forwardFusion} from '../backend/fusion-gateway.mjs';

const output=resolve(process.env.KDL_M028_VERIFY_OUTPUT || 'evidence/m028-simple-guidance-20261004');await mkdir(output,{recursive:true});
const outputDirectory=resolve(output,'build');
const manifest=await buildM014Local({teamEntry:true,fusionEntry:true,outputDirectory});const {assets}=await localAssets({outputDirectory});
const base=await mkdtemp(join(tmpdir(),'kdl-m028-coverage-test-')),key=randomBytes(32);await writeFile(join(base,'gateway.key'),key.toString('hex'));
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const helper=`import time,uvicorn
from app.main import app
from app.fusion import live_worker
from tests.test_fusion_split_all35 import response
live_worker.send_https=lambda request,key:response(request)
@app.post('/fixture/tick')
async def tick():
    if live_worker._settings is None:
        live_worker.configure({'schema':'kdl.fusion.live-authorization.v1','authorized':True,'dataClass':'fictional','approvalRef':'browser-fictional','maxCalls':100,'maxUsd':1,'notBefore':time.time()-600,'expiresAt':time.time()+3600},{'deepseek':'x'*24,'jev':'y'*24})
    return live_worker.tick() or {'status':'idle'}
uvicorn.run(app,host='127.0.0.1',port=${port},log_level='error',access_log=False)
`;
await writeFile(join(base,'fixture.py'),helper);
const analysisRoot=process.env.KDL_FUSION_ANALYSIS_ROOT || 'D:/codexproject/KDL_Postclass_Analysis';
const python=spawn(process.env.KDL_FUSION_TEST_PYTHON || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe',[join(base,'fixture.py')],{
 cwd:analysisRoot,windowsHide:true,stdio:['ignore','ignore','pipe'],env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',
 PYTHONPATH:analysisRoot+';C:/Users/30878/AppData/Local/Temp/kdl-fusion-testdeps-20260928',KDL_DATA_DIR:join(base,'data'),KDL_ENCRYPTION_KEY_FILE:'',KDL_FUSION_GATEWAY_KEY_FILE:join(base,'gateway.key'),KDL_FUSION_LIVE_AUTH_FILE:'',KDL_FUSION_DEEPSEEK_KEY:'',KDL_FUSION_JEV_KEY:''}});
let stderr='';python.stderr.on('data',c=>stderr+=c.toString());
const report={scope:'Fictional real IndexedDB, signed Node gateway, FastAPI and encrypted SQLite; offline provider responses, no cloud calls or microphone',buildSha256:manifest.sha256,checks:[],errors:[]};
let server,browser;
const check=(name,value)=>{report.checks.push({name,pass:!!value});assert.ok(value,name);};
try{
 for(let i=0;i<80;i++){if(python.exitCode!==null)throw Error('Fixture backend exited: '+stderr.slice(-1800));try{if((await fetch(`http://127.0.0.1:${port}/`)).ok)break;}catch{}if(i===79)throw Error('Fixture backend unavailable');await new Promise(r=>setTimeout(r,100));}
 const html=(await readFile('frontend/fusion-live.html','utf8')).replace('./fusion-live-portal.js','./split-fixture.js');
 const fixture=await readFile('tests/m028/simple-guidance-browser-fixture.js'),scenarios=await readFile('tests/m010/scenarios.mjs');
 server=createServer(async(req,res)=>{
  try{if(req.url.startsWith('/api/fusion/')){const chunks=[];for await(const c of req)chunks.push(c);const result=await forwardFusion({host:'127.0.0.1',port,key},{member:'fixture',target:req.url,method:req.method,body:Buffer.concat(chunks)});res.writeHead(result.status,{'content-type':'application/json'});res.end(result.bytes);return;}
  const data=req.url==='/'?{bytes:Buffer.from(html),type:'text/html'}:req.url==='/split-fixture.js'?{bytes:fixture,type:'text/javascript'}:req.url==='/tests/m010/scenarios.mjs'?{bytes:scenarios,type:'text/javascript'}:assets.get(req.url);
  res.writeHead(data?200:404,{'content-type':data?.type || 'text/plain','cache-control':'no-store'});res.end(data?.bytes);
 }catch{res.writeHead(500);res.end('fixture request failed');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>report.errors.push(e.message));
 await page.goto(origin);await page.waitForFunction(()=>window.fixtureReady);await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');

 const ready=()=>page.waitForFunction(()=>document.querySelector('[data-testid="coverage-dialog"]')?.dataset.morph==='open');
 const open=async()=>{await page.locator('[data-action="coverage"]').click();await ready();};
 const close=async()=>{await page.getByTestId('coverage-close').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="coverage-dialog"]'));};
 const back=async()=>{await page.getByTestId('coverage-back').click();};
 const state=()=>page.evaluate(()=>fixture.control.snapshot());
 const currentCell=(s,code='U009')=>s.coverage.cells.find(c=>c.code===code&&c.subjectId===s.subjects[0].id);
 await open();
 check('coverage opens from current workbench',await page.getByTestId('coverage-dialog').isVisible());
 check('35 real indicator cards are present',await page.locator('[data-testid^="coverage-cell-"]').count()===35);
 check('pending analyses never display definite no-record label',(await page.getByTestId('coverage-cell-U009').textContent()).includes('尚待确认'));
 for(let i=0;i<7;i++)await fetch(`http://127.0.0.1:${port}/fixture/tick`,{method:'POST'});
 await page.evaluate(()=>fixture.control.refresh());
 let s=await state(),c=currentCell(s);
 check('model nominations are related rather than confirmed',c.relatedCount>0&&c.confirmedCount===0&&c.candidateCount>0);
 await page.getByTestId('coverage-cell-U009').click();
 check('cell view has an explicit return button',await page.getByTestId('coverage-back').isVisible());
 check('source list uses split child traceability',await page.locator('[data-testid^="coverage-source-"]').count()>0);
 const source=c.evidence[0],originalId=source.originId;
 await page.locator('.fusion-coverage-body').evaluate(n=>{n.scrollTop=80;});
 await page.getByTestId('coverage-source-'+source.id).scrollIntoViewIfNeeded();
 const sourceScroll=await page.locator('.fusion-coverage-body').evaluate(n=>n.scrollTop);
 await page.getByTestId('coverage-source-'+source.id).click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 check('source opens real review editor',await page.getByTestId('confirm-record').isVisible());
 await page.getByTestId('detail-close').click();await ready();
 check('review back returns to same indicator detail',(await page.locator('.fusion-coverage-body h3').textContent()).includes('U009'));
 check('source return preserves scroll position',Math.abs(await page.locator('.fusion-coverage-body').evaluate(n=>n.scrollTop)-sourceScroll)<3);
 await page.getByTestId('coverage-source-'+source.id).click();await page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 await page.getByTestId('confirm-record').click();await ready();
 check('teacher review updates coverage',currentCell(await state()).confirmedCount===1);
 await page.getByText('本课证据充分判定',{exact:true}).click();
 await page.getByTestId('confirm-sufficient').click();
 check('sufficient requires a written reason',(await page.getByTestId('coverage-error').textContent()).includes('原因'));
 await page.getByTestId('sufficiency-reason').fill('已核对本课的传球情境及实际结果。');
 await page.getByTestId('confirm-sufficient').click();
 await page.waitForFunction(()=>fixture.control.snapshot().coverage.cells.some(c=>c.state==='SUFFICIENT_EVIDENCE'));
 check('sufficient stores exact basis versions and teacher reason',currentCell(await state()).sufficiency.basis.length===1);
 await close();await page.reload();await page.waitForFunction(()=>window.fixtureReady);await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 check('real IndexedDB restores sufficient decision after reload',currentCell(await state()).state==='SUFFICIENT_EVIDENCE');
 check('workbench entry is named observation review',(await page.locator('[data-action="coverage"]').textContent())==='观察回顾');
 await page.locator('[data-action="continue"]').click();await page.getByTestId('observation-cue').waitFor();
 check('phase initially unknown and recording is still available',await page.getByTestId('guidance-phase').inputValue()===''&&await page.getByTestId('record-button').isVisible());
 const cueText=()=>page.getByTestId('guidance-current').textContent();
 const rawBefore=await page.evaluate(async()=>JSON.stringify(await fixture.read()));
 await page.getByTestId('guidance-phase').selectOption('P3');
 await page.waitForFunction(()=>fixture.control.snapshot().guidanceState.phase==='P3');
 check('phase saves on selection with no save or accept button',await page.getByTestId('guidance-phase-save').count()===0&&await page.getByTestId('observation-guidance').count()===0);
 check('unresolved attribution avoids claiming a record gap',(await state()).guidance.tasks.length===0);
 // Remove only the two deliberately ambiguous fictional sources.
 await page.evaluate(async()=>{for(const r of fixture.control.snapshot().sourceRecords.filter(r=>!r.children.length&&!r.subjectNames.length))await fixture.control.revoke(r.id,r.version);await fixture.control.refresh();});
 await page.getByTestId('guidance-current').waitFor();
 check('single conditional cue requires no opportunity form',await page.getByTestId('guidance-current').count()===1&&Object.keys((await state()).guidanceState.opportunities).length===0);
 check('plain behavior wording without codes or rounds',!(/U\d{3}|第\d+轮|去记录|完成任务/.test(await page.getByTestId('observation-cue').textContent())));
 check('subject uses the roster number',(await page.getByTestId('guidance-subject-name').textContent()).includes('号'));
 const currentBefore=await cueText();await page.evaluate(()=>fixture.control.refresh());
 check('polling does not shuffle an eligible visible cue',await cueText()===currentBefore);
 for(const width of [320,390,430]){
   const height=width===320?568:width===390?844:932;await page.setViewportSize({width,height});
   await page.screenshot({path:resolve(output,`simple-cue-${width}.png`)});
   check('cue and original record button fit '+width,await page.evaluate(()=>{
     const r=document.querySelector('[data-testid="record-button"]').getBoundingClientRect();
     const c=document.querySelector('[data-testid="observation-cue"]').getBoundingClientRect();
     return document.documentElement.scrollWidth<=innerWidth&&c.top>=0&&c.bottom<=r.top&&r.bottom<=innerHeight;
   }));
   check('cue actions keep 44px touch targets '+width,await page.getByTestId('observation-cue').evaluate(n=>[...n.querySelectorAll('button,select')].filter(b=>b.getClientRects().length).every(b=>b.getBoundingClientRect().height>=44)));
 }
 await page.setViewportSize({width:390,height:844});
 const ledgerBefore=await page.evaluate(async()=>JSON.stringify(await fixture.read()));
 await page.getByTestId('guidance-skip').click();
 await page.waitForFunction(()=>Object.keys(fixture.control.snapshot().guidanceState.cooldowns).length>0);
 check('skip advances cue without changing observation facts',await cueText()!==currentBefore&&ledgerBefore===await page.evaluate(async()=>JSON.stringify(await fixture.read())));
 check('skip does not fabricate no opportunity',Object.keys((await state()).guidanceState.opportunities).length===0);
 const skipped=Object.keys((await state()).guidanceState.cooldowns)[0];
 await page.reload();await page.waitForFunction(()=>window.fixtureReady);await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 check('phase and cooldown survive actual IndexedDB reload',(await state()).guidanceState.phase==='P3'&&(await state()).guidanceState.cooldowns[skipped]>0);
 await page.locator('[data-action="continue"]').click();await page.getByTestId('guidance-current').waitFor();
 const menuReady=()=>page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 const menuClosed=()=>page.waitForFunction(()=>!document.querySelector('[data-testid="fusion-dialog"]'));
 await page.getByTestId('guidance-more').click();await menuReady();await page.getByTestId('guidance-dismiss').click();await menuClosed();
 check('one tap stage dismissal is separate from opportunity facts',Object.values((await state()).guidanceState.dismissed).includes((await state()).guidanceState.epoch)&&Object.keys((await state()).guidanceState.opportunities).length===0);
 await page.getByTestId('guidance-more').click();await menuReady();await page.getByTestId('guidance-restore').click();await menuClosed();
 check('stage dismissal is reversible without rewriting evidence',Object.keys((await state()).guidanceState.dismissed).length===0);
 await page.getByTestId('guidance-more').click();await menuReady();await page.getByTestId('guidance-pause').click();await menuClosed();
 check('pause collapses the cue and offers one tap resume',await page.getByTestId('guidance-current').isHidden()&&await page.getByTestId('guidance-resume').isVisible());
 await page.reload();await page.waitForFunction(()=>window.fixtureReady);await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 check('pause persists across reload',(await state()).guidanceState.paused===true);
 await page.locator('[data-action="continue"]').click();await page.getByTestId('guidance-resume').click();await page.getByTestId('guidance-current').waitFor();
 check('resume needs no task acknowledgement',!(await state()).guidanceState.paused);
 // A failed local save is visible and restores the phase selector; it cannot strand capture locked.
 await page.evaluate(()=>{const real=fixture.control.updateGuidance;fixture.control.updateGuidance=async()=>{fixture.control.updateGuidance=real;throw Error('虚构保存失败');};});
 await page.getByTestId('guidance-phase').selectOption('P2');
 await page.locator('.observation-cue-error').waitFor();
 check('failed phase save preserves current phase and shows feedback',await page.getByTestId('guidance-phase').inputValue()==='P3'&&(await page.locator('.observation-cue-error').textContent()).includes('失败'));
 await page.getByTestId('guidance-phase').selectOption('P2');await page.waitForFunction(()=>fixture.control.snapshot().guidanceState.phase==='P2');
 check('subsequent phase change succeeds and clears error',await page.locator('.observation-cue-error').isHidden());
 await page.getByTestId('guidance-phase').selectOption('P3');await page.waitForFunction(()=>fixture.control.snapshot().guidanceState.phase==='P3');
 // Simulated capture uses the production recorder, without hardware or audio upload.
 await page.evaluate(()=>Object.assign(fixture.control.observation.capture,{
   prepare:async()=>{},begin:async()=>({}),cancel:async()=>{},finish:()=>new Promise(resolve=>{window.fixtureFinish=resolve;})
 }));
 await page.getByTestId('record-button').click();await page.waitForFunction(()=>document.querySelector('[data-testid="record-button"]').textContent.includes('按住'));
 const stableCue=await cueText();await page.getByTestId('record-button').focus();await page.keyboard.down(' ');
 await page.waitForFunction(()=>document.querySelector('[data-testid="record-button"]').getAttribute('aria-pressed')==='true');
 await page.evaluate(()=>fixture.control.updateGuidance({type:'pause',paused:true,expectedRevision:fixture.control.snapshot().guidanceState.revision}));
 check('recording freezes cue content and disables guidance actions',await cueText()===stableCue&&await page.getByTestId('guidance-skip').isDisabled()&&await page.getByTestId('guidance-phase').isDisabled());
 await page.waitForTimeout(1100);await page.keyboard.up(' ');await page.waitForFunction(()=>typeof window.fixtureFinish==='function');
 check('saving remains quiet and does not open task panels',await cueText()===stableCue&&await page.getByTestId('guidance-more').isDisabled()&&await page.getByTestId('coverage-dialog').count()===0);
 await page.evaluate(()=>window.fixtureFinish());await page.waitForFunction(()=>!document.querySelector('[data-testid="guidance-phase"]').disabled);
 check('normal capture controls restore after saving',await page.getByTestId('guidance-more').isEnabled());
 check('a concurrent pause takes effect only after recording finishes',await page.getByTestId('guidance-current').isHidden()&&await page.getByTestId('guidance-resume').isVisible());
 await page.getByTestId('guidance-resume').click();await page.getByTestId('guidance-current').waitFor();
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.getByTestId('guidance-more').click();await menuReady();
 await page.keyboard.press('Escape');await menuClosed();
 check('normal motion menu returns focus to its trigger',await page.getByTestId('guidance-more').evaluate(n=>document.activeElement===n));
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.getByTestId('back-workbench').click();await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 await open();check('review has no old stages/tasks tab',await page.getByTestId('coverage-tab-stages').count()===0);
 await page.getByText('本课关注 · 全部指标',{exact:true}).click();await page.getByTestId('guidance-focus-U028').check();await page.getByTestId('guidance-focus-save').click();
 await page.waitForFunction(()=>fixture.control.snapshot().guidanceState.focus.length===1);
 check('optional focus remains available from review',(await state()).guidanceState.focus[0]==='U028');
 const persistence=await page.evaluate(async()=>{
   const{openGuidanceStore}=await import('./fusion/guidance-store.mjs');const other=await openGuidanceStore('different-account');
   const empty=await other.read(fixture.binding.localSessionId);other.close();const old=fixture.control.snapshot().guidanceState.revision;
   await fixture.control.updateGuidance({type:'focus',codes:['U028'],expectedRevision:old});
   let conflict=false;try{await fixture.control.updateGuidance({type:'focus',codes:[],expectedRevision:old});}catch{conflict=true;}
   return{empty:empty.revision===0,conflict,kept:fixture.control.snapshot().guidanceState.focus[0]==='U028'};
 });check('account isolation and concurrency protect settings',persistence.empty&&persistence.conflict&&persistence.kept);
 await close();
 await page.evaluate(async id=>{const r=fixture.control.snapshot().sourceRecords.find(r=>r.id===id);await fixture.control.edit(r.id,'7号完成传球，12号进行接应。',r.version);await fixture.control.refresh();},originalId);
 check('source revision invalidates stored sufficiency',currentCell(await state()).staleSufficiency===true&&currentCell(await state()).state!=='SUFFICIENT_EVIDENCE');
 await open();await page.getByTestId('coverage-cell-U009').click();check('invalidated sufficient basis is explained on screen',await page.getByTestId('coverage-stale').isVisible());
 await page.screenshot({path:resolve(output,'stale-evidence-430.png')});
 await back();
 for(const width of [320,390,430]){
   await page.setViewportSize({width,height:width===320?568:width===390?844:932});await page.screenshot({path:resolve(output,`coverage-${width}.png`)});
   check('coverage panel fits viewport '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.fusion-coverage-body').scrollWidth<=document.querySelector('.fusion-coverage-body').clientWidth+1));
 }
 await page.getByTestId('coverage-close').focus();await page.keyboard.press('Tab');
 check('keyboard focus stays inside coverage dialog',await page.getByTestId('coverage-dialog').evaluate(n=>n.contains(document.activeElement)));
 let offline=true;await context.route('**/api/fusion/config',route=>offline?route.abort():route.continue());
 await page.evaluate(()=>fixture.control.refresh().catch(()=>{}));
 check('offline retains coverage and suppresses reminders',(await state()).coverage.syncCurrent===false&&(await state()).guidance.tasks.length===0);
 check('offline state is visible in panel',(await page.locator('.fusion-coverage-body').textContent()).includes('同步尚未完成'));
 offline=false;await page.evaluate(()=>fixture.control.refresh());
 check('reconnection restores coverage without modifying source', (await state()).coverage.syncCurrent===true);
 await close();await page.setViewportSize({width:320,height:568});
 const bounds=await page.locator('[data-action="coverage"]').boundingBox();
 check('both workbench entries fit 320px screen',bounds&&bounds.y+ bounds.height<=568&&await page.locator('[data-action="progress"]').isVisible());
 const progressBounds=await page.locator('[data-action="progress"]').boundingBox();
 check('workbench entries share one row',Math.abs(progressBounds.y-bounds.y)<2);
 await page.screenshot({path:resolve(output,'workbench-320.png')});
 if(process.env.KDL_M028_ANNOTATION_CHECKS==='1')await (await import('../tests/m028/ui-annotation-checks.mjs')).verifyUiAnnotations({page,context,origin,output,check});
 if(process.env.KDL_M028_LAYOUT_CHECKS==='1')await (await import('../tests/m028/observation-layout-checks.mjs')).verifyObservationLayout({page,context,origin,output,check});
 check('no browser errors',report.errors.length===0);report.pass=true;
}catch(e){report.pass=false;report.failure=e.message;process.exitCode=1;}finally{
 await browser?.close();if(server)await new Promise(r=>server.close(r));python.kill();
 await writeFile(resolve(output,'browser-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:report.pass,checks:report.checks,errors:report.errors,failure:report.failure,buildSha256:manifest.sha256}));
}
