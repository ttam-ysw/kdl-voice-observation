import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appRoot, hash } from './files.mjs';
import { localAssets } from './m014-local.mjs';
import { loadM014LanCertificate, createM014IphoneServer } from '../backend/m014-iphone.mjs';
import { config, KEY, TOKEN } from '../tests/m013/helpers.mjs';

const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m014-iphone');await mkdir(out,{recursive:true});
const info=JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8'));
const certificate=await loadM014LanCertificate(info.configPath),assets=await localAssets();
const report={checkedAt:new Date().toISOString(),mode:'Isolated desktop Chrome, mobile viewport and touch, real LAN TLS and IndexedDB; synthetic microphone and in-process ASR fixture',
  checks:[],errors:[],buildSha256:assets.manifest.sha256,limitations:['Not iPhone Safari or physical microphone evidence.','No external ASR call, real account credentials, user browser records, or billing access.','PC-origin LAN connections do not prove phone reachability or firewall/router permission.']};
const check=(name,pass)=>{report.checks.push({name,passed:Boolean(pass)});if(!pass)throw Error(name);};
let calls=0,context,page;
const runtime=await createM014IphoneServer({certificate,...assets,configuration:config(),authorization:{enabled:true,remaining:()=>3-calls,allow:()=>{}},
  dependencies:{transcribe:async()=>{const n=++calls;return{text:`虚构手机连接测试原文 ${n}。`,providerRequestId:`fictional-phone-${n}`,usageDurationSeconds:2,upstreamLatencyMs:10};}}});
const profile=await mkdtemp(join(tmpdir(),'kdl-m014-phone-browser-'));
const spki=createHash('sha256').update(certificate.leaf.publicKey.export({type:'spki',format:'der'})).digest('base64');
let fragmentRequests=0,externalRequests=0,credentialLeaks=0;
function request(path){return new Promise((done,reject)=>{
  const url=new URL(runtime.origin+path),req=httpsRequest({hostname:url.hostname,port:url.port,path,ca:certificate.ca,rejectUnauthorized:true,servername:'',agent:false},res=>{
    const authorized=res.socket.authorized,chunks=[];res.on('data',b=>chunks.push(b));res.on('error',reject);res.on('end',()=>done({status:res.statusCode,authorized,bytes:Buffer.concat(chunks),headers:res.headers}));
  });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('TLS fixture request timed out')));req.end();
});}
const safeError=error=>String(error.message??error).replaceAll(runtime.pairingUrl,'[temporary pairing URL]').replaceAll(runtime.origin,'[local HTTPS origin]');
async function launch(){
  context=await chromium.launchPersistentContext(profile,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
    viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block',
    args:[`--ignore-certificate-errors-spki-list=${spki}`,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  await context.route('**/*',route=>{
    const req=route.request(),url=req.url();if(url.includes('#pair='))fragmentRequests++;
    if(Object.values(req.headers()).some(v=>v.includes(KEY)||v.includes(TOKEN)))credentialLeaks++;
    if(url.startsWith(runtime.origin+'/')||url.startsWith('blob:'))return route.continue();externalRequests++;return route.abort();
  });
  await context.addInitScript(()=>{
    window.__micCalls=0;const capture=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=(...args)=>{window.__micCalls++;return capture(...args);};
    window.__players=[];const NativeAudio=window.Audio;window.Audio=function(...args){const audio=new NativeAudio(...args);window.__players.push(audio);return audio;};
  });
  page=await context.newPage();page.setDefaultTimeout(18000);page.on('pageerror',e=>report.errors.push(safeError(e)));
}
const state=s=>page.waitForFunction(s=>document.querySelector('.audio-observation')?.dataset.state===s,s);
const archived=n=>page.waitForFunction(n=>document.querySelectorAll('[data-transcription-state="archived"]').length===n,n);
const ledger=()=>page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const store=await openObservationStore();try{const data=createObservationService(store),ids=await data.listSessionIds();return ids.length?await data.read(ids[0]):null;}finally{store.close();}});
async function hold(){
  const box=await page.getByTestId('record-button').boundingBox(),touch=await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
  await state('recording');await page.waitForTimeout(1350);await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await touch.detach();
}
try{
  let matches=0;for(const[name,sha]of Object.entries(assets.manifest.files)){
    const result=await request('/'+name);if(result.status!==200||!result.authorized||hash(result.bytes)!==sha)throw Error('TLS served asset mismatch: '+name);
    if(result.bytes.includes(KEY)||result.bytes.includes(TOKEN))credentialLeaks++;matches++;
  }
  check('all 55 unchanged product assets served over verified TLS chain and IP SAN',matches===55);report.matchedAssets=matches;
  await launch();await page.goto(runtime.pairingUrl);await page.waitForURL(runtime.origin+'/local-transcription.html');
  await page.waitForFunction(()=>document.querySelector('.home-form')&&!document.querySelector('.home-form').inert&&document.querySelector('[data-testid="page-viewport"]')?.dataset.phase==='empty');
  check('pairing automatically clears fragment and opens a secure recording context',await page.evaluate(()=>!location.hash&&isSecureContext&&!!window.MediaRecorder&&!!navigator.locks&&window.__micCalls===0));
  check('390px touch viewport fits without horizontal overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByTestId('observer-input').fill('虚构手机测试');await page.getByTestId('target-input').fill('虚构蓝一');await page.getByTestId('start-button').tap();await state('not_checked');
  await page.getByTestId('record-button').tap();await state('ready');await hold();await archived(1);
  const first=await ledger();check('touch hold and release saves real synthetic audio and first text through the TLS gateway',calls===1&&first.records[0].rawText==='虚构手机连接测试原文 1。'&&!!first.records[0].audioId);
  const cookies=await context.cookies(runtime.origin);check('phone and gateway credentials are Secure HttpOnly cookies, invisible to scripts',cookies.filter(c=>c.name.startsWith('kdl_')).length===2&&cookies.filter(c=>c.name.startsWith('kdl_')).every(c=>c.secure&&c.httpOnly&&c.sameSite==='Strict')&&await page.evaluate(()=>!document.cookie.includes('kdl_')));
  await page.locator('.obs-play-button').first().tap();await page.waitForFunction(()=>window.__players.at(-1)?.currentTime>.1);check('saved original plays with the existing progress bar over HTTPS',await page.locator('.obs-play-track').count()===1);
  await page.screenshot({path:resolve(out,'https-record-playing.png')});
  await page.reload();await archived(1);check('refresh restores unchanged first text and audio metadata without another upload',calls===1&&JSON.stringify((await ledger()).records)===JSON.stringify(first.records));
  await page.getByTestId('record-button').tap();await state('ready');await hold();await archived(2);
  const beforeReopen=await ledger();await context.close();context=null;await launch();await page.goto(runtime.origin+'/');await archived(2);
  check('full browser close and reopen restores both records without another upload',calls===2&&JSON.stringify((await ledger()).records)===JSON.stringify(beforeReopen.records));
  await page.locator('.obs-play-button').first().tap();await page.waitForFunction(()=>window.__players.at(-1)?.currentTime>.1);check('reopened original audio remains playable',true);
  await page.goto(runtime.pairingUrl);await page.waitForURL(runtime.origin+'/local-transcription.html');await archived(2);check('revisiting the full pairing link also clears its fragment with an existing cookie',!new URL(page.url()).hash&&calls===2);
  check('no external browser request, credential leak, fragment request or page error',externalRequests===0&&credentialLeaks===0&&fragmentRequests===0&&report.errors.length===0);
}catch(error){report.errors.push(safeError(error));if(page)await page.screenshot({path:resolve(out,'https-browser-failure.png')}).catch(()=>{});}
finally{
  if(context)await context.close();await runtime.stop();report.localFixtureCalls=calls;report.externalRequests=externalRequests;
  report.passed=report.errors.length===0&&report.checks.every(c=>c.passed);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
}
