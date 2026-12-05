import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createTeamServer} from '../backend/m025-server.mjs';
import {openMembers,changeMember} from '../backend/m025-members.mjs';
import {rehearsalCertificate} from './m023-certificate.mjs';
import {config} from '../tests/m013/helpers.mjs';
const live=process.argv.includes('--live'),stamp=Date.now(),prefix='DIAG'+stamp;
const out=resolve('evidence/m025/transport-'+stamp);await mkdir(out,{recursive:true});
const report={startedAt:new Date().toISOString(),live,cloudCalls:0,rounds:[],requests:[]};
const ssh=['-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+resolve('../deployment/shanghai/known_hosts'),'root@YOUR_SHANGHAI_SERVER_IP','python3 -'];
function remote(py){const r=spawnSync('ssh.exe',ssh,{input:py,encoding:'utf8',timeout:30000,windowsHide:true});if(r.status!==0)throw Error('REMOTE_DIAG_FAILED');return JSON.parse(r.stdout);}
let runtime,credentials=[],browser;
try{
  if(live)credentials=remote(`import subprocess,json
p='${prefix}'
for i in range(20):subprocess.run(['python3','/opt/kdl-observe/bin/m025-members.py','create',p+str(i)],check=True,capture_output=True)
import pathlib
e=json.loads(pathlib.Path('/etc/kdl-observe/team-entries.json').read_text())
print(json.dumps([{'id':p+str(i),'token':e[p+str(i)].split('#member=')[1]} for i in range(20)]))`);
  else{
    const dir=await mkdtemp(join(tmpdir(),'m025-transport-'));
    credentials=Array.from({length:20},(_,i)=>changeMember(dir,'create',prefix+i));
    runtime=await createTeamServer({certificate:await rehearsalCertificate(),assets:new Map(),manifest:{sha256:'diagnostic'},configuration:{...config(),ready:true,code:null},
      authorization:{enabled:true,expiresAt:new Date(Date.now()+3600000).toISOString(),sessionCreatedAfter:Date.now()-1000,remaining:()=>Infinity,allow(){throw Error('NO_CLOUD');}},members:openMembers(dir),decodeConcurrency:2});
    let requests=0;runtime.server.on('request',()=>requests++);report.serverRequestCount=()=>requests;
  }
  const origin=live?'https://kdl-observe.cn':runtime.origin;
  const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--host-resolver-rules=MAP kdl-observe.cn YOUR_SHANGHAI_SERVER_IP','--disable-background-networking','--disable-background-timer-throttling']});
  for(const routing of ['all','static-only']){
    const contexts=[],pages=[];
    for(let batch=0;batch<20;batch+=4)await Promise.all(Array.from({length:4},async(_,offset)=>{
      const i=batch+offset,context=await browser.newContext({ignoreHTTPSErrors:!live});contexts[i]=context;
      await context.addCookies([{name:'kdl_team',value:credentials[i].token,url:origin,httpOnly:true,secure:true,sameSite:'Strict'}]);
      const page=await context.newPage();pages[i]=page;
      await page.route(routing==='all'?'**/*':'**/local-transcription.html',async route=>{
        if(new URL(route.request().url()).pathname==='/local-transcription.html')await route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><title>Fictional transport diagnostic</title><body>Transport diagnostic</body>'});else await route.continue();
      });
      const log=(req,error)=>{if(new URL(req.url()).pathname==='/api/m014/connect')report.requests.push({routing,i,error,timing:req.timing()});};
      page.on('requestfailed',req=>log(req,req.failure()?.errorText));page.on('requestfinished',req=>log(req,null));
      await page.goto(origin+'/local-transcription.html');
    }));
    for(let round=0;round<4;round++){
      const zero=Date.now(),results=await Promise.all(pages.map((page,i)=>page.evaluate(async input=>{
        const a=new AbortController(),timer=setTimeout(()=>a.abort(),10000),start=performance.now();
        try{const r=await fetch('/api/m014/connect',{method:'POST',credentials:'same-origin',cache:'no-store',signal:a.signal,headers:{'content-type':'application/json','x-kdl-request':'1'},body:JSON.stringify(input)});const v=await r.json();return{status:r.status,ready:v.ready===true,error:v.error?.code,ms:performance.now()-start};}
        catch(e){return{error:e.name,ms:performance.now()-start};}finally{clearTimeout(timer);}
      },{sessionId:'diag-'+randomUUID(),createdAt:new Date().toISOString()})));
      const row={routing,round,elapsed:Date.now()-zero,success:results.filter(x=>x.ready).length,results};report.rounds.push(row);console.log(JSON.stringify({routing,round,success:row.success,elapsed:row.elapsed}));
      await new Promise(r=>setTimeout(r,750));
    }
    await Promise.all(contexts.map(c=>c.close()));
  }
}catch{report.error='DIAGNOSTIC_FAILED';process.exitCode=1;}
finally{
  await browser?.close();if(runtime){report.serverRequestCount=report.serverRequestCount();await runtime.stop();}
  if(live&&credentials.length)report.cleanup=remote(`import subprocess,json
for i in range(20):subprocess.run(['python3','/opt/kdl-observe/bin/m025-members.py','revoke','${prefix}'+str(i)],check=True,capture_output=True)
print(json.dumps({'revoked':20,'productionRestarted':False}))`);
  await writeFile(join(out,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output:out,error:report.error,cloudCalls:0}));
}
