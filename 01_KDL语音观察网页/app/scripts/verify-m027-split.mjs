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

const output=resolve('evidence/m027-auto-preparation-20261003');await mkdir(output,{recursive:true});
const outputDirectory=resolve(output,'build');
const manifest=await buildM014Local({teamEntry:true,fusionEntry:true,outputDirectory});const {assets}=await localAssets({outputDirectory});
const base=await mkdtemp(join(tmpdir(),'kdl-m027-split-test-')),key=randomBytes(32);await writeFile(join(base,'gateway.key'),key.toString('hex'));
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
 const before=await page.evaluate(()=>fixture.read());
 const parent=await page.evaluate(()=>fixture.control.snapshot().sourceRecords[0].id);
 await page.evaluate(id=>fixture.open(id),parent);await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 check('record checks collapsed by default',!(await page.getByTestId('record-checks').evaluate(n=>n.open)));
 await page.getByTestId('record-checks').locator('summary').click();
 check('parallel grammar suggestion has two subjects',await page.locator('.fusion-split-unit textarea').count()===2);
 check('parallel grammar label',await page.getByTestId('split-kind').inputValue()==='parallel_subjects');
 await page.screenshot({path:resolve(output,'parallel-390.png')});
 await page.getByTestId('detail-close').click();await page.waitForFunction(()=>!document.querySelector('.fusion-bounded-review'));
 check('two records split without a save click',await page.evaluate(()=>fixture.control.snapshot().records.length===7 && fixture.control.snapshot().sourceRecords.length===5));
 check('explicit actor is assigned before model results',await page.evaluate(()=>fixture.control.snapshot().sourceRecords[3].subjectNames.join(',')==='7'));
 check('unknown 17 is never matched to 7',await page.evaluate(()=>fixture.control.snapshot().sourceRecords[4].subjectNames.length===0));
 check('classrooms are oldest left and newest right',JSON.stringify(await page.locator('.class-card strong').allTextContents())===JSON.stringify(['旧课堂','中间课堂','虚构课堂 · 语']));
 check('parent source and raw audio ledger remain byte-equivalent',JSON.stringify(before)===JSON.stringify(await page.evaluate(()=>fixture.read())));
 await page.reload();await page.waitForFunction(()=>window.fixtureReady);check('split survives page reload with fresh controller',await page.evaluate(()=>fixture.control.snapshot().records.filter(r=>r.isDerived).length===4));
 await fetch(`http://127.0.0.1:${port}/fixture/tick`,{method:'POST'});
 for(let i=0;i<8;i++){await fetch(`http://127.0.0.1:${port}/fixture/tick`,{method:'POST'});}
 await page.evaluate(()=>fixture.control.refresh());
 const child=await page.evaluate(()=>fixture.control.snapshot().records.find(r=>r.isDerived).id);
 check('multiple indicator candidates on one derived record',await page.evaluate(id=>fixture.control.snapshot().records.find(r=>r.id===id).judgments.length>=2,child));
 await page.evaluate(id=>fixture.open(id),child);await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 check('derived detail identifies original record',await page.getByTestId('open-parent-record').count()===1);
 check('full scope notice', (await page.getByTestId('analysis-scope').innerText()).includes('35'));
 await page.screenshot({path:resolve(output,'child-390.png')});
 await page.getByTestId('review-back').click();await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open' && !!document.querySelector('[data-testid^=review-child-]'));
 check('child back returns to parent review',await page.getByTestId('record-checks').count()===1);
 await page.getByTestId('review-child-'+child).click();await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open' && !!document.querySelector('[data-testid=confirm-record]'));
 check('child object already selected',await page.locator('.fusion-subject-field select').evaluateAll(nodes=>nodes.every(n=>!!n.value)));
 await page.getByTestId('confirm-record').click();await page.waitForFunction(()=>!document.querySelector('.fusion-bounded-review'));
 check('teacher review persisted to API',await page.evaluate(id=>fixture.control.snapshot().records.find(r=>r.id===id).judgments.every(j=>j.accepted),child));
 check('single actor candidates preselected from record attribution',await page.evaluate(()=>fixture.control.snapshot().sourceRecords[3].judgments.every(j=>j.subjectId===fixture.subjects[0].id)));
 const tables=await page.evaluate(()=>fixture.tables());check('export appendix has two mappings',tables[1].rows.length===5);check('parent does not duplicate children in export',!tables[0].rows.slice(1).some(r=>r[0]==='#001'));
 await writeFile(resolve(output,'fictional-review.xlsx'),Buffer.from(await page.evaluate(()=>fixture.workbook())));
 await page.evaluate(async id=>{const r=fixture.control.snapshot().sourceRecords.find(r=>r.id===id);await fixture.control.edit(id,'7号完成传球，12号接应。',r.version);await fixture.control.refresh();},parent);
 check('source edit replaces old split automatically',await page.evaluate(()=>fixture.control.snapshot().sourceRecords[0].children.length===2 && !fixture.control.snapshot().sourceRecords[0].split.stale && fixture.control.snapshot().sourceRecords[0].split.version===2));
 await page.evaluate(id=>fixture.open(id),parent);await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 await page.getByTestId('record-checks').locator('summary').click();
 check('updated grammar is independent clauses',await page.getByTestId('split-kind').inputValue()==='independent_clauses');
 await page.getByTestId('cancel-split').click();await page.waitForFunction(()=>!document.querySelector('.fusion-bounded-review'));
 check('cancel split restores original record count',await page.evaluate(()=>fixture.control.snapshot().records.length===6));
 const missing=await page.evaluate(()=>fixture.control.snapshot().sourceRecords[2].id);
 await page.evaluate(id=>fixture.open(id),missing);await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 check('warnings also start collapsed',!(await page.getByTestId('record-checks').evaluate(n=>n.open)));
 await page.getByTestId('record-checks').locator('summary').click();
 check('missing subject and transcription warnings visible',await page.getByTestId('check-missingSubject').isChecked() && await page.getByTestId('check-suspectedAsrError').isChecked());
 for(const width of [320,430]){await page.setViewportSize({width,height:width===320?568:932});await page.screenshot({path:resolve(output,`checks-${width}.png`)});check('no horizontal overflow '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
 await page.getByTestId('detail-close').click();await page.waitForFunction(()=>!document.querySelector('.fusion-bounded-review'));
 await page.reload();await page.waitForFunction(()=>window.fixtureReady);check('cancellation survives reload',await page.evaluate(()=>fixture.control.snapshot().records.length===6));
 check('no browser errors',report.errors.length===0);report.pass=true;
}catch(e){report.pass=false;report.failure=e.message;process.exitCode=1;}finally{
 await browser?.close();if(server)await new Promise(r=>server.close(r));python.kill();
 await writeFile(resolve(output,'browser-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
