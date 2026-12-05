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

const output=resolve('evidence/ui-atlas-20261005');await mkdir(output,{recursive:true});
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
  const data=req.url==='/m021-mock.js'?{bytes:await readFile('frontend/m021-mock.js'),type:'text/javascript'}:req.url==='/'?{bytes:Buffer.from(html),type:'text/html'}:req.url==='/split-fixture.js'?{bytes:fixture,type:'text/javascript'}:req.url==='/tests/m010/scenarios.mjs'?{bytes:scenarios,type:'text/javascript'}:assets.get(req.url);
  res.writeHead(data?200:404,{'content-type':data?.type || 'text/plain','cache-control':'no-store'});res.end(data?.bytes);
 }catch{res.writeHead(500);res.end('fixture request failed');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>report.errors.push(e.message));
 await page.goto(origin);await page.waitForFunction(()=>window.fixtureReady);await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');

 const {captureAtlas}=await import("../tests/m028/capture-ui-atlas.mjs");
 await captureAtlas({page,context,origin,output,tick:async()=>{for(let i=0;i<8;i++)await fetch(`http://127.0.0.1:${port}/fixture/tick`,{method:"POST"});await page.evaluate(()=>fixture.control.refresh());}});
 report.pass=report.errors.length===0;
}catch(e){report.pass=false;report.failure=e.stack;process.exitCode=1;}finally{
 await browser?.close();if(server)await new Promise(r=>server.close(r));python.kill();
 await writeFile(resolve(output,"capture-report.json"),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:report.pass,errors:report.errors,failure:report.failure,buildSha256:manifest.sha256}));}
