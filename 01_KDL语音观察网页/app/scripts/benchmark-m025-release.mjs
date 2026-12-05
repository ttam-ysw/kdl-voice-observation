import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const label=process.argv[2];if(!/^[24][ab]$/.test(label))throw Error('CASE_REQUIRED');
const root=resolve('evidence/m025/burst-'+label);await mkdir(root,{recursive:true});
const ssh=['-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15',
  '-o','UserKnownHostsFile='+resolve('../deployment/shanghai/known_hosts'),'root@YOUR_SHANGHAI_SERVER_IP'];
function remote(command){const result=spawnSync('ssh.exe',[...ssh,command],{encoding:'utf8',windowsHide:true,timeout:60000});if(result.status!==0)throw Error('REMOTE_FAILED');return JSON.parse(result.stdout);}
const entries=remote('python3 /root/m025-benchmark-control.py entries');
const mode=remote('python3 /root/m025-benchmark-control.py mode '+label[0]);
const bytes=await readFile(process.env.KDL_M025_BURST_FIXTURE),base64=bytes.toString('base64');
const recorderSource=await readFile('dist-m025-team/recording/media-recorder.mjs','utf8');
const manifest=JSON.parse(await readFile('dist-m025-team/build-manifest.json','utf8')),staticAssets=new Map();
for(const [name,hash] of Object.entries(manifest.files)){const body=await readFile(resolve('dist-m025-team',name));if(createHash('sha256').update(body).digest('hex')!==hash)throw Error('ASSET_HASH_MISMATCH');staticAssets.set('/'+name,body);}
const report={label,mode,startedAt:new Date().toISOString(),clients:20,audioSeconds:10,fixtureSha256:createHash('sha256').update(bytes).digest('hex'),
  limitations:['20 desktop browser contexts with fixed getUserMedia/MediaRecorder fixture; real UI stop, client decode, IndexedDB, upload, Shanghai decode and Doubao calls. Not 20 physical phones.'],errors:[]};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:[
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--host-resolver-rules=MAP kdl-observe.cn YOUR_SHANGHAI_SERVER_IP',
  '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-background-networking']});
let pages=[];
let stage='prepare';
try{
  for(let batch=0;batch<20;batch+=4)await Promise.all(Array.from({length:Math.min(4,20-batch)},async(_,offset)=>{
    const index=batch+offset;
    stage='prepare-'+index;console.log(stage);
    const context=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone'],reducedMotion:'no-preference'});
    const page=await context.newPage();page.setDefaultTimeout(45000);pages[index]=page;
    page.on('pageerror',()=>report.errors.push('PAGE_ERROR_'+index));
    const requestKind=request=>new URL(request.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,'ID');
    page.on('requestfailed',request=>{report.networkFailures??=[];report.networkFailures.push({index,kind:requestKind(request),method:request.method(),reason:request.failure()?.errorText,timing:request.timing()});});
    page.on('requestfinished',request=>{if(new URL(request.url()).pathname.startsWith('/api/')){report.networkTimings??=[];report.networkTimings.push({index,kind:requestKind(request),method:request.method(),timing:request.timing()});}});
    await page.route('**/*',async route=>{
      const path=new URL(route.request().url()).pathname,body=staticAssets.get(path);
      if(body&&route.request().method()==='GET')await route.fulfill({status:200,body,contentType:path.endsWith('.html')?'text/html; charset=utf-8':path.endsWith('.css')?'text/css':path.endsWith('.png')?'image/png':path.endsWith('.json')?'application/json':'text/javascript'});
      else await route.continue();
    });
    await page.addInitScript(({base64})=>{
      window.__benchmarkFixture={base64,durationMs:10000};
      const makeStream=()=>{
        const track=new EventTarget();Object.assign(track,{readyState:'live',enabled:true,muted:false,label:'Fictional fixture',kind:'audio',getSettings:()=>({deviceId:'default'}),stop(){this.readyState='ended';}});
        return {getTracks:()=>[track],getAudioTracks:()=>[track],clone:makeStream};
      };
      navigator.mediaDevices.getUserMedia=async()=>makeStream();
      window.MediaRecorder=class extends EventTarget{
        static isTypeSupported(){return true;}
        constructor(){super();this.state='inactive';this.mimeType='audio/webm;codecs=opus';}
        start(){this.state='recording';setTimeout(()=>this.dispatchEvent(new Event('start')),0);}
        stop(){this.state='inactive';setTimeout(()=>{const event=new Event('dataavailable');event.data=new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:this.mimeType});this.dispatchEvent(event);this.dispatchEvent(new Event('stop'));},0);}
      };
    },{base64});
    await page.route('**/recording/media-recorder.mjs',async route=>{
      let body=recorderSource;
      if(!body.includes('const bytes = new Uint8Array(await blob.arrayBuffer());'))throw Error('FIXTURE_HOOK_MISSING');
      body=body.replace('const bytes = new Uint8Array(await blob.arrayBuffer());',"const bytes = Uint8Array.from(atob(window.__benchmarkFixture.base64), c => c.charCodeAt(0));")
        .replaceAll('durationMs: duration()', 'durationMs: window.__benchmarkFixture.durationMs');
      await route.fulfill({status:200,contentType:'text/javascript',body});
    });
    await page.goto(entries[index],{waitUntil:'domcontentloaded'});
    stage='form-'+index;
    await page.getByTestId('observer-input').fill('虚构并发'+index);
    await page.getByTestId('target-input').fill('虚构红1蓝2');
    await page.getByTestId('start-button').click();
    stage='ready-'+index;
    console.log(stage);
    await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready'&&document.querySelector('[data-testid="page-viewport"]')?.dataset.transition!=='running');
  }));
  stage='instrument';console.log(stage);
  await Promise.all(pages.map(page=>page.evaluate(()=>{
    const b=window.__bench={frames:[],longTasks:[],releaseAt:null,resultAt:null,readyAt:null,armed:false};
    const stamp=()=>performance.timeOrigin+performance.now();let previous=performance.now();
    const frame=now=>{b.frames.push({at:performance.timeOrigin+now,ms:now-previous});previous=now;if(!b.stop)requestAnimationFrame(frame);};requestAnimationFrame(frame);
    new PerformanceObserver(list=>{for(const e of list.getEntries())b.longTasks.push({at:performance.timeOrigin+e.startTime,ms:e.duration});}).observe({type:'longtask',buffered:false});
    window.addEventListener('pointerup',()=>{if(b.armed&&!b.releaseAt)b.releaseAt=stamp();},true);
    new MutationObserver(()=>{
      if(b.releaseAt&&!b.readyAt&&document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready')b.readyAt=stamp();
      if(b.releaseAt&&!b.resultAt&&document.querySelector('[data-record-id]:not([data-pending-id])'))requestAnimationFrame(()=>{b.resultAt??=stamp();});
    }).observe(document.querySelector('#app'),{childList:true,subtree:true,attributes:true});
  })));
  await new Promise(r=>setTimeout(r,2000));
  const positions=await Promise.all(pages.map(page=>page.getByTestId('record-button').boundingBox()));
  await Promise.all(pages.map((page,i)=>page.mouse.move(positions[i].x+positions[i].width/2,positions[i].y+positions[i].height/2)));
  await Promise.all(pages.map(page=>page.mouse.down()));
  stage='recording';console.log(stage);
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='recording')));
  await new Promise(r=>setTimeout(r,1200));
  await Promise.all(pages.map(page=>page.evaluate(()=>{window.__bench.armed=true;})));
  report.quotaBefore=remote('python3 /opt/kdl-observe/bin/status.py');
  await Promise.all(pages.map(page=>page.mouse.up()));
  stage='results';console.log(stage);
  if(label.endsWith('b')){
    const page=pages[0];
    try{
    await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready');
    await page.evaluate(()=>{window.__action={at:null,paint:null};window.addEventListener('pointerdown',()=>{if(!window.__action.at)window.__action.at=performance.now();},{capture:true});});
    const box=await page.getByTestId('record-button').boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
    await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='recording',null,{timeout:5000});
    report.interaction=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve({startToPaintMs:Math.round(performance.now()-window.__action.at),beforeFirstResult:!window.__bench.resultAt}))));
    await page.mouse.move(5,5);await page.mouse.up();
    await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready',null,{timeout:5000});
    }catch{report.interaction={error:'INTERACTION_CHECK_FAILED'};await page.mouse.move(5,5);await page.mouse.up();}
  }
  const settled=await Promise.allSettled(pages.map(page=>page.waitForFunction(()=>window.__bench.resultAt!==null,null,{timeout:150000})));
  report.completed=settled.filter(r=>r.status==='fulfilled').length;
  report.clientsData=await Promise.all(pages.map(page=>page.evaluate(()=>{window.__bench.stop=true;return window.__bench;})));
  report.pageStates=await Promise.all(pages.map(page=>page.evaluate(()=>document.body.innerText.slice(-1800))));
  const releases=report.clientsData.map(b=>b.releaseAt).filter(Boolean),zero=Math.min(...releases);
  const results=report.clientsData.map(b=>b.resultAt).filter(Boolean).sort((a,b)=>a-b);
  report.releaseSkewMs=Math.round(Math.max(...releases)-zero);report.firstResultMs=Math.round(results[0]-zero);report.lastResultMs=Math.round(results.at(-1)-zero);
  report.metrics=remote('python3 /root/m025-benchmark-control.py metrics');
  report.quotaAfter=remote('python3 /opt/kdl-observe/bin/status.py');
  const percentile=(values,p)=>{values.sort((a,b)=>a-b);return Math.round(values[Math.max(0,Math.ceil(values.length*p)-1)]??0);};
  report.ui=report.clientsData.map(b=>{
    const before=b.frames.filter(f=>f.at<zero).map(f=>f.ms),during=b.frames.filter(f=>f.at>=zero&&f.at<=results.at(-1)).map(f=>f.ms);
    return {baselineFrameP95:percentile(before,.95),duringFrameP95:percentile(during,.95),maxFrameMs:Math.round(Math.max(...during)),
      longTasks:b.longTasks.filter(t=>t.at>=zero).length,maxLongTaskMs:Math.round(Math.max(0,...b.longTasks.filter(t=>t.at>=zero).map(t=>t.ms))),
      recorderReadyMs:b.readyAt?Math.round(b.readyAt-b.releaseAt):null};
  });
  const admitted=report.metrics.filter(e=>e.event==='admitted').map(e=>e.at);
  report.maxRequestsPerRollingSecond=Math.max(0,...admitted.map(t=>admitted.filter(x=>x>=t&&x<t+1000).length));
  await pages[0].screenshot({path:resolve(root,'first-client.png')});
  if(report.completed!==20)report.errors.push('INCOMPLETE_RESULTS');
}catch(error){report.failedStage=stage;report.errors.push(error.name==='TimeoutError'?'BROWSER_TIMEOUT':/^[A-Z0-9_]+$/.test(error.message)?error.message:'BENCHMARK_FAILED');console.log({stage});if(pages.length){report.lastPageState=await pages.at(-1).evaluate(()=>({recorder:document.querySelector('[data-testid="recorder"]')?.dataset.phase,text:document.body.innerText.slice(-1500)}));await pages.at(-1).screenshot({path:resolve(root,'failure.png')});}}
finally{await browser.close();await writeFile(resolve(root,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({label,completed:report.completed,firstResultMs:report.firstResultMs,lastResultMs:report.lastResultMs,releaseSkewMs:report.releaseSkewMs,maxRequestsPerRollingSecond:report.maxRequestsPerRollingSecond,errors:report.errors}));if(report.errors.length)process.exitCode=1;}
