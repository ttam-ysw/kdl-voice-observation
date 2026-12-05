import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { localAssets } from './m014-local.mjs';
import { preparePilot } from './start-m014-pilot.mjs';
import { loadM014LanCertificate, createM014IphoneServer } from '../backend/m014-iphone.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { MIME_TYPES, fail } from '../backend/asr/contract.mjs';
import { config, until } from '../tests/m013/helpers.mjs';
import { validateAudio } from '../backend/asr/audio.mjs';

const { chromium }=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const continuationMode=process.argv.includes('--last-slot-after-offline-check');
const remainingMode=continuationMode||process.argv.includes('--remaining-after-decode-fix');
const out=resolve(appRoot,continuationMode?'evidence/m014-iphone-decode/continuation':remainingMode?'evidence/m014-iphone-decode/recovery':'evidence/m014-iphone-media');await mkdir(out,{recursive:true});
const info=JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8'));
const certificate=await loadM014LanCertificate(info.configPath),assets=await localAssets(),configuration=config();
const directory=await mkdtemp(join(tmpdir(),'m014-media-recovery-fixture-'));
const path=preparePilot({confirmed:true,configuration,directory}),manifestBefore=await readFile(path,'utf8');
const report={checkedAt:new Date().toISOString(),checks:[],errors:[],buildSha256:assets.manifest.sha256,
  environment:'Desktop Chrome touch, real TLS, IndexedDB, MediaRecorder and FFmpeg. Test-only MIME getter uses WebKit spaced syntax; local ASR fixture.',
  limitations:['Not iPhone or physical microphone evidence.','No real account credentials, user records or external ASR calls.',remainingMode?'First two local validations deliberately return AUDIO_INVALID; restored server uses actual FFmpeg.':'The first reservation deliberately uses the old exact MIME whitelist to reproduce rejection.']};
const check=(name,pass)=>{report.checks.push({name,passed:Boolean(pass)});if(!pass)throw Error(name);};
let calls=0,runtime,context,page,origin,legacyDecoder=remainingMode;
const dependencies={validateAudio:async(...args)=>{if(legacyDecoder)fail('AUDIO_INVALID');return validateAudio(...args);},transcribe:async()=>{calls++;return {text:'虚构格式修复后的首次原文。',providerRequestId:'fictional-format',usageDurationSeconds:2,upstreamLatencyMs:10};}};
const profile=await mkdtemp(join(tmpdir(),'m014-media-isolated-browser-'));
const spki=createHash('sha256').update(certificate.leaf.publicKey.export({type:'spki',format:'der'})).digest('base64');
async function launch(){
  context=await chromium.launchPersistentContext(profile,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
    viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block',
    args:[`--ignore-certificate-errors-spki-list=${spki}`,'--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('blob:')?r.continue():r.abort());
  await context.addInitScript(()=>{
    const NativeRecorder=window.MediaRecorder;window.MediaRecorder=class extends NativeRecorder{get mimeType(){return super.mimeType.replace(';codecs=','; codecs=');}};
    window.__players=[];const NativeAudio=window.Audio;window.Audio=function(...args){const a=new NativeAudio(...args);window.__players.push(a);return a;};
  });
  page=await context.newPage();page.setDefaultTimeout(18000);page.on('pageerror',e=>report.errors.push(e.message));
}
const state=s=>page.waitForFunction(s=>document.querySelector('.audio-observation')?.dataset.state===s,s);
const archived=()=>page.waitForFunction(()=>document.querySelectorAll('[data-transcription-state="archived"]').length===1);
async function stored(){return page.evaluate(async()=>{
  const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');
  const store=await openObservationStore();try{const data=createObservationService(store),[sid]=await data.listSessionIds(),saved=await data.readCaptures(sid),d=saved.captures[0];
    const hashes=[];for(const a of d.attempts){const audio=await data.readAttemptAudio(sid,d.draftId,a.attemptId);const digest=await crypto.subtle.digest('SHA-256',audio.bytes);hashes.push(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join(''));}
    return {records:saved.snapshot.records,attempts:d.attempts,hashes};
  }finally{store.close();}
});}
async function hold(){const box=await page.getByTestId('record-button').boundingBox(),touch=await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});await state('recording');
  await page.waitForTimeout(1350);await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await touch.detach();}
try{
  runtime=await createM014IphoneServer({certificate,...assets,configuration,authorization:openM014Authorization(path),dependencies});origin=runtime.origin;
  if(!remainingMode){const originalReserve=runtime.inner.manager.reserve;runtime.inner.manager.reserve=input=>{if(!Object.hasOwn(MIME_TYPES,input.mimeType))fail('UNSUPPORTED_MEDIA');return originalReserve(input);};}
  await launch();await page.goto(runtime.pairingUrl);await page.waitForFunction(()=>document.querySelector('.home-form')&&!document.querySelector('.home-form').inert&&document.querySelector('[data-testid="page-viewport"]')?.dataset.phase==='empty');
  await page.getByTestId('observer-input').fill('虚构格式补测');await page.getByTestId('target-input').fill('虚构蓝一');await page.getByTestId('start-button').tap();await state('not_checked');
  await page.getByTestId('record-button').tap();await state('ready');await hold();
  if(remainingMode){await page.getByTestId('asr-retry-1').waitFor();await page.getByTestId('asr-retry-1').tap();await until(async()=>(await readdir(join(directory,'dispatch'))).length===2);await page.getByTestId('asr-retry-1').waitFor();}
  else await page.waitForFunction(()=>document.querySelector('[data-transcription-state="offline"]')&&document.body.textContent.includes('UNSUPPORTED_MEDIA'));
  const before=await stored();check(remainingMode?'two failed local checks consume two slots but no upstream call':'old exact whitelist reproduces UNSUPPORTED_MEDIA before any upload and preserves original spaced MIME',calls===0&&(await readdir(join(directory,'dispatch'))).length===(remainingMode?2:0)&&before.attempts[0].mimeType==='audio/webm; codecs=opus');
  const port=runtime.server.address().port;await runtime.stop();runtime=null;
  const authorization=openM014Authorization(path,continuationMode?{continueLastSlot:true,now:()=>Date.now()+3600001}:remainingMode?{resumeRemaining:true}:{resumeUnused:true});legacyDecoder=false;
  if(continuationMode)check('expired original window gets only one short continuation with both prior slots retained',authorization.remaining()===1&&Math.abs(Date.parse(authorization.expiresAt)-(Date.now()+3600001+900000))<100&&JSON.parse(await readFile(join(directory,'continued-last-slot.json'),'utf8')).retainedDispatches===2);
  runtime=await createM014IphoneServer({certificate,...assets,configuration,authorization,dependencies,port});
  await page.goto(runtime.pairingUrl);await page.getByTestId('asr-rerecord-1').waitFor();
  check('restart reconnects original classroom without automatically resending old recording',calls===0&&(await stored()).hashes[0]===before.hashes[0]);
  await page.getByTestId('record-button').tap();await state('ready');
  await page.getByTestId('asr-rerecord-1').tap();await page.waitForFunction(()=>document.querySelector('[data-testid="record-button"]')?.textContent.includes('重新录音'));
  await hold();await archived();const after=await stored();
  check('explicit rerecord uses spaced MIME through HTTPS, decoder and one local ASR result',calls===1&&after.records[0].rawText==='虚构格式修复后的首次原文。'&&after.attempts[1].mimeType==='audio/webm; codecs=opus');
  check('old original bytes and attempt remain unchanged while the new recording gets its own source',after.attempts.length===2&&after.hashes[0]===before.hashes[0]&&JSON.stringify(after.attempts[0])===JSON.stringify(before.attempts[0])&&after.records[0].sourceAttemptId===after.attempts[1].attemptId);
  check('recovery keeps original authorization file and expiry without refunding consumed slots',await readFile(path,'utf8')===manifestBefore&&authorization.remaining()===(remainingMode?0:2)&&(await readdir(join(directory,'dispatch'))).length===(remainingMode?3:1));
  await page.locator('.obs-play-button:visible').first().tap();await page.waitForFunction(()=>window.__players.at(-1)?.currentTime>.1);check('repaired original audio plays with the accepted progress bar',await page.locator('.obs-play-track:visible').count()>0);
  await page.screenshot({path:resolve(out,'repaired-rerecord-playing.png')});
  await page.reload();await archived();check('refresh keeps first text and both recordings without another upload',calls===1&&JSON.stringify(await stored())===JSON.stringify(after));
  await context.close();context=null;await launch();await page.goto(origin+'/');await archived();
  check('full browser reopen restores the repaired record and preserved first attempt',calls===1&&JSON.stringify(await stored())===JSON.stringify(after));
  check('no browser exceptions',report.errors.length===0);
}catch(error){report.errors.push(error.message.replace(/#pair=[A-Za-z0-9_-]+/g,'#pair=[redacted]'));if(page)await page.screenshot({path:resolve(out,'failure.png')}).catch(()=>{});}
finally{if(context)await context.close();if(runtime)await runtime.stop();report.localFixtureCalls=calls;report.passed=!report.errors.length&&report.checks.every(c=>c.passed);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;}
