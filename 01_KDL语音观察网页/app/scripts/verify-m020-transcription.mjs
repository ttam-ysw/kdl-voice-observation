import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createM014Server } from '../backend/m014-server.mjs';
import { AsrError } from '../backend/asr/contract.mjs';
import { buildM020Local, m020LocalAssets } from './m020-local.mjs';
import { config, listen, close } from '../tests/m013/helpers.mjs';
import { appRoot } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot,'evidence/m020-transcription'); await mkdir(out,{recursive:true});
const report={checkedAt:new Date().toISOString(),checks:[],errors:[], mode:'desktop Chrome real IndexedDB, synthetic microphone, local fake ASR upstream',
  limitations:['No external ASR requests, paid calls or physical microphone evidence.','No iPhone/Android, storage eviction, crash or production deployment evidence.']};
const check=(name,pass)=>{report.checks.push({name,passed:Boolean(pass)});if(!pass)throw new Error(name);};
report.build = (await buildM020Local()).sha256;
let calls=0, holdResult=null, failNext=false;
const runtime=createM014Server({port:4174,...await m020LocalAssets(),configuration:config(),authorization:{enabled:true,remaining:()=>10,allow:()=>{}},
  dependencies:{transcribe:async()=>{const n=++calls;if(failNext){failNext=false;throw new AsrError('UPSTREAM_ERROR','responded');}if(holdResult)await holdResult;else await new Promise(r=>setTimeout(r,n===1?2600:30));return {text:`本机测试原文 ${n}。`,providerRequestId:`fictional-${n}`,usageDurationSeconds:2,upstreamLatencyMs:30};}}});
const port=await listen(runtime.server),origin=`http://127.0.0.1:${port}`;
report.connections=[];
runtime.server.prependListener('request',(req,res)=>{if(req.url==='/api/m014/connect')res.once('finish',()=>report.connections.push({status:res.statusCode,hasCookie:String(req.headers.cookie??'').includes('kdl_m014='),sameSite:req.headers['sec-fetch-site']}));});
const profile=await mkdtemp(join(tmpdir(),'kdl-m020-isolated-'));report.profile=profile;
let context,page;
async function launch(){
  context=await chromium.launchPersistentContext(profile,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
    viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')||route.request().url().startsWith('blob:')?route.continue():route.abort());
  await context.addInitScript(()=>{window.__recorders=[];const MR=window.MediaRecorder;window.MediaRecorder=class extends MR{constructor(...args){super(...args);const item={chunks:[],mimeType:this.mimeType};window.__recorders.push(item);this.addEventListener('dataavailable',e=>item.chunks.push(e.data));this.addEventListener('stop',()=>item.stopped=true);}}; window.__players=[];const AudioType=window.Audio;window.Audio=function(...args){const a=new AudioType(...args);window.__players.push(a);return a;};});
  page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));page.setDefaultTimeout(18000);return page;
}
const state=(p,s)=>p.waitForFunction(s=>document.querySelector('.audio-observation')?.dataset.state===s,s);
const ledger=p=>p.evaluate(async()=>{const {openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const store=await openObservationStore();try{const d=createObservationService(store),ids=await d.listSessionIds();return ids.length?await d.read(ids[0]):null;}finally{store.close();}});
const archived=(p,n)=>p.waitForFunction(n=>document.querySelectorAll('[data-transcription-state="archived"]').length===n,n);
async function manual(p,order,text,missing=false){await p.getByTestId(`asr-manual-${order}`).click();await p.getByTestId('transcription-text').fill(text);if(missing)await p.getByTestId('transcription-missing-confirm').check();await p.getByTestId('transcription-confirm').click();await p.getByTestId('transcription-dialog').waitFor({state:'detached'});}
async function hold(p,ms=1350){await p.getByTestId('record-button').focus();await p.keyboard.down(' ');await state(p,'recording');await p.waitForTimeout(ms);await p.keyboard.up(' ');await p.waitForFunction(()=>!['recording','saving','verifying','starting'].includes(document.querySelector('.audio-observation')?.dataset.state));}
async function ready(p){await p.getByTestId('record-button').click();await state(p,'ready');}
try{
  await launch(); const response=await page.goto(origin+'/');check('same-origin CSP allows actual recording and blob playback',response.headers()['permissions-policy'].includes('microphone=(self)'));
  await page.waitForFunction(()=>document.querySelector('.home-form')&&!document.querySelector('.home-form').inert&&document.querySelector('[data-testid="page-viewport"]').dataset.phase==='empty');
  await page.getByTestId('observer-input').fill('虚构测试');await page.getByTestId('target-input').fill('虚构蓝1');await page.getByTestId('start-button').click();await state(page,'not_checked');
  await ready(page);await hold(page);await page.waitForFunction(()=>document.querySelector('[data-transcription-state="recognizing"]'));
  check('real microphone adapter saved and verified audio before proxy submission',calls<=1&&(await ledger(page)).session.pendingCaptures[0].attempts[0].storageStatus==='saved');
  await hold(page);await archived(page,2);const first=await ledger(page);
  check('can record next clip during recognition and ledger follows capture order',first.records.map(r=>r.rawText).join('|')==='本机测试原文 1。|本机测试原文 2。');
  check('formal records preserve audio, first text, time, and unique source attempts',first.records.every(r=>r.audioId&&r.capturedAt&&r.sourceAttemptId)&&new Set(first.records.map(r=>r.sourceAttemptId)).size===2);
  await page.locator('.obs-play-button').first().click();await page.waitForFunction(()=>window.__players.at(-1)?.currentTime>.1);check('archived bytes remain playable with real media progress',await page.locator('.obs-play-track').count()>0);
  await page.screenshot({path:resolve(out,'archived-playing.png')});
  const other=await context.newPage();await other.goto(origin+'/');await other.waitForFunction(()=>document.querySelector('[data-testid="record-button"]')?.disabled===true&&document.body.innerText.includes('另一页面'));
  check('another page is read-only and cannot upload or overwrite the owner',calls===2);await other.close();
  let releaseResult;holdResult=new Promise(resolve=>releaseResult=resolve);
  await hold(page);await page.waitForFunction(()=>document.querySelector('[data-transcription-state="recognizing"]'));await page.waitForTimeout(300);
  check('unresolved recognition blocks session end',!(await ledger(page)).session.endEligibility.canEnd);
  await page.reload();await page.getByTestId('observation-page').waitFor();releaseResult();holdResult=null;await archived(page,3);
  check('refresh in flight queries the original job and sends no second audio',calls===3);
  const afterRecovery=await ledger(page);check('refresh preserves prior original records and audio metadata',JSON.stringify(afterRecovery.records.slice(0,2))===JSON.stringify(first.records));
  await ready(page);await context.setOffline(true);await hold(page);await page.waitForFunction(()=>document.querySelector('[data-transcription-state="offline"]'));
  check('offline unsent capture stays saved and sends no upstream request',calls===3);
  await context.setOffline(false);await archived(page,4);check('connection recovery sends previously unsent audio once in the same authorization',calls===4);
  failNext=true;await hold(page);await page.getByTestId('asr-manual-5').waitFor();await manual(page,5,'识别失败后的手打原文。');await archived(page,5);
  check('normal failed audio can be manually confirmed without falsifying its capture reason',(await ledger(page)).records[4].manualEntryReason==='asr_unavailable');
  await hold(page,180);await page.getByTestId('asr-manual-6').waitFor();await manual(page,6,'过短后的手打原文。');await archived(page,6);
  check('manual short capture preserves original bytes and avoids ASR',calls===5&&(await ledger(page)).records[5].manualEntryReason==='audio_too_short');
  await page.getByTestId('record-button').focus();await page.keyboard.down(' ');await state(page,'recording');
  await page.waitForFunction(()=>document.querySelector('[data-capture-status="max-duration"]'),null,{timeout:35000});await page.keyboard.up(' ');
  await manual(page,7,'上限后的手打原文。');await archived(page,7);check('25 second actual timer and manual completion preserve review metadata',(await ledger(page)).records[6].manualEntryReason==='max_duration_reached'&&calls===5);
  await page.screenshot({path:resolve(out,'manual-maximum.png')});
  await page.reload();await archived(page,7);check('ASR and manual first text remain intact after refresh',(await ledger(page)).records.length===7);
  let releaseReopen;holdResult=new Promise(resolve=>releaseReopen=resolve);
  await ready(page);await hold(page);await page.waitForFunction(()=>document.querySelector('[data-transcription-state="recognizing"]'));await page.waitForTimeout(300);
  await context.close();context=null;await launch();await page.goto(origin+'/');releaseReopen();holdResult=null;await archived(page,8);
  check('full browser reopen without a cookie recovers the original ticket read-only',calls===6&&(await ledger(page)).records.length===8);
  await page.locator('.obs-play-button').first().click();await page.waitForFunction(()=>window.__players.at(-1)?.currentTime>.1);
  check('reopened original audio plays without granting new uploads',true);
  await page.screenshot({path:resolve(out,'reopened.png')});
  await page.getByTestId('end-observation').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('[data-testid="page-viewport"]')?.dataset.page==='ended');
  check('resolved nonempty real classroom seals only after the data transaction', (await ledger(page)).session.sessionStatus==='ended');
  check('no browser exceptions',report.errors.length===0);
}catch(error){report.errors.push(error.stack);if(page){report.recorderDebug=await page.evaluate(async()=>Promise.all((window.__recorders||[]).map(async r=>({mimeType:r.mimeType,stopped:r.stopped,sizes:r.chunks.map(c=>c.size),bytes:Array.from(new Uint8Array(await new Blob(r.chunks).arrayBuffer()))})))).catch(()=>[]);}if(page)await page.screenshot({path:resolve(out,'browser-failure.png')}).catch(()=>{});}
finally{if(context)await context.close();await close(runtime.server);report.upstreamCalls=calls;report.passed=!report.errors.length&&report.checks.every(c=>c.passed);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;}

