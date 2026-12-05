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

const output=resolve('evidence/m027-processing-progress-20261003');await mkdir(output,{recursive:true});
const outputDirectory=resolve(output,'build');
const manifest=await buildM014Local({teamEntry:true,fusionEntry:true,outputDirectory});const {assets}=await localAssets({outputDirectory});
const base=await mkdtemp(join(tmpdir(),'kdl-m027-progress-test-')),key=randomBytes(32);await writeFile(join(base,'gateway.key'),key.toString('hex'));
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
 const fixture=await readFile('tests/m027/split-browser-fixture.js'),scenarios=await readFile('tests/m010/scenarios.mjs');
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

 const initial=await page.evaluate(()=>fixture.control.snapshot().progress);
 check('five originals produce seven nonduplicated units',initial.sourceCount===5&&initial.total===7&&initial.derivedCount===4);
 check('disabled route is visible as blocked, not completed',initial.counts.blocked===7&&initial.analyzed===0);
 await page.locator('[data-action="progress"]').click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="processing-dialog"]')?.dataset.morph==='open');
 check('workbench opens processing panel',await page.getByTestId('processing-summary').isVisible());
 check('pending list links all seven records',await page.getByTestId('processing-list').locator('button').count()===7);
 for(let i=0;i<7;i++)await fetch(`http://127.0.0.1:${port}/fixture/tick`,{method:'POST'});
 await page.evaluate(()=>fixture.control.refresh());
 const analyzed=await page.evaluate(()=>fixture.control.snapshot().progress);
 check('all thirty-five answers tracked for each unit',analyzed.analyzed===7&&analyzed.scope.length===35);
 check('unknown subjects remain pending after model results',analyzed.counts.needs_subject===2&&!analyzed.pipelineComplete);
 check('confirmed subjects enter review separately',analyzed.counts.needs_review===5);
 await page.getByTestId('processing-filter-all').click();
 const first=await page.evaluate(()=>fixture.control.snapshot().records[3].id);
 await page.getByTestId('processing-record-'+first).click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 check('record detail replaces the processing panel',await page.getByTestId('processing-dialog').count()===0);
 check('source child opens with its auto-matched subject',await page.locator('.fusion-subject-field select').first().inputValue()!== '');
 await page.getByTestId('review-back').click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="processing-dialog"]')?.dataset.morph==='open');
 check('detail back returns to progress with filter preserved',await page.getByTestId('processing-filter-all').getAttribute('aria-pressed')==='true');
 check('return restores list scroll position',await page.locator('.fusion-processing-body').evaluate(n=>n.scrollTop>0));
 await page.evaluate(async id=>{const r=fixture.control.snapshot().records.find(r=>r.id===id);await fixture.control.review(id,r.revision,Object.fromEntries(r.judgments.map(j=>[j.id,{direction:j.direction,subjectId:j.subjectId}])));},first);
 await page.getByTestId('processing-filter-done').click();
 check('teacher review immediately moves only its record to done',await page.getByTestId('processing-list').locator('button').count()===1&&await page.evaluate(()=>fixture.control.snapshot().progress.counts.reviewed)===1);
 await page.getByTestId('processing-filter-all').click();
 let rejectConfig=true;
 await context.route('**/api/fusion/config',route=>rejectConfig?route.abort():route.continue());
 await page.evaluate(()=>fixture.control.refresh().catch(()=>{}));
 check('network failure retains data and marks synchronization unavailable',await page.evaluate(()=>fixture.control.snapshot().progress.total===7&&fixture.control.snapshot().progress.syncState==='unavailable'));
 check('stale snapshot is labelled in the visible panel',(await page.getByTestId('processing-connection').textContent()).includes('同步暂不可用'));
 rejectConfig=false;await page.evaluate(()=>fixture.control.refresh());
 check('reconnection updates freshness without new source records',await page.evaluate(()=>fixture.control.snapshot().progress.syncState==='current'&&fixture.control.snapshot().sourceRecords.length===5));
 for(const width of [320,390,430]){
   await page.setViewportSize({width,height:width===320?568:width===390?844:932});
   await page.screenshot({path:resolve(output,`progress-${width}.png`)});
   check('progress panel has no horizontal overflow '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.fusion-processing-body').scrollWidth<=document.querySelector('.fusion-processing-body').clientWidth+1));
 }
 const dialog=page.getByTestId('processing-dialog');await page.getByTestId('processing-close').focus();await page.keyboard.press('Tab');
 check('keyboard focus stays inside progress dialog',await dialog.evaluate(n=>n.contains(document.activeElement)));
 await page.getByTestId('processing-close').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="processing-dialog"]'));
 const parent=await page.evaluate(()=>fixture.control.snapshot().sourceRecords[0]);
 await page.evaluate(r=>fixture.control.revoke(r.id,r.version),parent);await page.evaluate(()=>fixture.control.refresh());
 check('revoking split source removes both children from totals',await page.evaluate(()=>fixture.control.snapshot().progress.total===5&&fixture.control.snapshot().progress.sourceCount===4));
 await page.reload();await page.waitForFunction(()=>window.fixtureReady);await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 check('reload reconstructs progress from persisted source and review data',await page.evaluate(()=>fixture.control.snapshot().progress.total===5&&fixture.control.snapshot().progress.sourceCount===4));
 await page.locator('[data-action="progress"]').click();await page.waitForFunction(()=>document.querySelector('[data-testid="processing-dialog"]')?.dataset.morph==='open');
 await page.getByTestId('processing-close').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="processing-dialog"]'));
 check('close restores the workbench',await page.getByTestId('workbench').isVisible());
 await page.setViewportSize({width:320,height:568});
 const entry=await page.locator('[data-action="progress"]').boundingBox();
 check('progress entry remains inside small workbench',entry&&entry.y>=0&&entry.y+entry.height<=568);
 await page.screenshot({path:resolve(output,'workbench-320.png')});
 check('no browser errors',report.errors.length===0);report.pass=true;
}catch(e){report.pass=false;report.failure=e.message;process.exitCode=1;}finally{
 await browser?.close();if(server)await new Promise(r=>server.close(r));python.kill();
 await writeFile(resolve(output,'browser-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:report.pass,checks:report.checks,errors:report.errors,failure:report.failure,buildSha256:manifest.sha256}));
}
