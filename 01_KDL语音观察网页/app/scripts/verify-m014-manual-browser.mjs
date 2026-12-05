import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createM014Server } from '../backend/m014-server.mjs';
import { AsrError } from '../backend/asr/contract.mjs';
import { localAssets } from './m014-local.mjs';
import { config, listen, close } from '../tests/m013/helpers.mjs';
import { appRoot } from './files.mjs';

const { chromium }=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m014-local');await mkdir(out,{recursive:true});
const assets=await localAssets(),report={checkedAt:new Date().toISOString(),build:assets.manifest.sha256,checks:[],errors:[],
  limitations:['Only synthetic microphone and deliberately injected local exception fixtures; no physical microphone or external ASR.']};
const check=(name,passed)=>{report.checks.push({name,passed:!!passed});if(!passed)throw new Error(name);};
let calls=0;
const runtime=createM014Server({port:4174,...assets,configuration:config(),authorization:{enabled:true,remaining:()=>3,allow:()=>{}},
  dependencies:{transcribe:async()=>{if(++calls===1)throw new AsrError('UPSTREAM_ERROR','responded');return {text:'重录的首次原文。'};}}});
const port=await listen(runtime.server),origin=`http://127.0.0.1:${port}`;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('blob:')?r.continue():r.abort());
const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>report.errors.push(e.message));
const state=s=>page.waitForFunction(s=>document.querySelector('.audio-observation')?.dataset.state===s,s);
const snapshot=()=>page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const store=await openObservationStore();try{const data=createObservationService(store),[sid]=await data.listSessionIds();return data.read(sid);}finally{store.close();}});
const archived=n=>page.waitForFunction(n=>document.querySelectorAll('[data-transcription-state="archived"]').length===n,n);
async function hold(){await page.getByTestId('record-button').focus();await page.keyboard.down(' ');await state('recording');await page.waitForTimeout(1250);await page.keyboard.up(' ');}
async function fixture(kind){return page.evaluate(async kind=>{
  const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const store=await openObservationStore();
  try{const data=createObservationService(store),[sid]=await data.listSessionIds(),execute=c=>data.execute(sid,{operationId:crypto.randomUUID(),...c});
    const ref=(await execute({type:'beginCapture'})).result;
    if(kind==='missing')await execute({type:'captureUnavailable',...ref,endReason:'start_failed'});
    else{await execute({type:'stageCapturedAudio',...ref,bytes:new Uint8Array(128).fill(9),metadata:{mimeType:'audio/webm',fileExtension:'webm',durationMs:1200,endReason:'released',audioIntegrity:'unplayable'}});await execute({type:'verifyAudio',...ref});}
    return ref;
  }finally{store.close();}
},kind);}
try{
  await page.goto(origin+'/');await page.waitForFunction(()=>document.querySelector('.home-form')&&!document.querySelector('.home-form').inert&&document.querySelector('[data-testid="page-viewport"]').dataset.phase==='empty');
  await page.getByTestId('observer-input').fill('虚构异常测试');await page.getByTestId('target-input').fill('虚构蓝1');await page.getByTestId('start-button').click();await state('not_checked');
  await page.getByTestId('record-button').click();await state('ready');await hold();await page.getByTestId('asr-rerecord-1').waitFor();
  const before=await snapshot(),old=before.session.pendingCaptures[0].attempts[0];
  await page.getByTestId('asr-rerecord-1').click();await page.waitForFunction(()=>document.querySelector('[data-testid="record-button"]').textContent.includes('重新录音'));
  await hold();await archived(1);const after=await snapshot();
  const captures=await page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const store=await openObservationStore();try{const data=createObservationService(store),[sid]=await data.listSessionIds(),saved=await data.readCaptures(sid),d=saved.captures[0];return{attempts:d.attempts.length,oldBytes:(await data.readAttemptAudio(sid,d.draftId,d.attempts[0].attemptId)).bytes.length};}finally{store.close();}});
  check('failed recognition can actually select rerecord and preserve both attempts and old audio',calls===2&&captures.attempts===2&&captures.oldBytes===old.byteLength&&after.records[0].sourceAttemptId!==old.attemptId);
  const missing=await fixture('missing');await page.reload();await page.getByTestId('asr-manual-2').click();await page.getByTestId('transcription-text').fill('没有取得原音的手打。');
  check('missing-audio manual confirm is disabled until acknowledgement',await page.getByTestId('transcription-confirm').isDisabled());
  await page.getByTestId('transcription-cancel').click();await page.getByTestId('transcription-dialog').waitFor({state:'detached'});
  check('cancelling manual leaves the unresolved capture unchanged',(await snapshot()).records.length===1);
  await page.getByTestId('asr-manual-2').click();await page.getByTestId('transcription-text').fill('没有取得原音的手打。');await page.getByTestId('transcription-missing-confirm').check();await page.getByTestId('transcription-confirm').click();await archived(2);
  const missingRecord=(await snapshot()).records[1];check('missing-audio confirmation permanently marks missing evidence without fabricating an asset',missingRecord.audioId===null&&missingRecord.sourceAttemptId===missing.attemptId&&missingRecord.reviewReasons.includes('audio_evidence_missing'));
  const bad=await fixture('unplayable');await page.reload();await page.getByTestId('asr-manual-3').click();await page.getByTestId('transcription-text').fill('有字节但不能播放的手打。');
  check('unplayable-audio manual also requires explicit acknowledgement',await page.getByTestId('transcription-confirm').isDisabled());
  await page.getByTestId('transcription-missing-confirm').check();await page.getByTestId('transcription-confirm').click();await archived(3);
  const unplayable=(await snapshot()).records[2];check('unplayable evidence remains distinct from missing audio and is not sent for recognition',!!unplayable.audioId&&unplayable.sourceAttemptId===bad.attemptId&&unplayable.audioEvidenceStatus==='present_unplayable'&&unplayable.reviewReasons.includes('audio_evidence_missing')&&calls===2);
  const card=page.locator('[data-capture-id]').last();check('unplayable record has an honest source label and no playable control',await card.locator('.transcription-source').textContent()==='手动输入 · 原音不可播放'&&await card.locator('.obs-play-button:visible').count()===0);
  await page.screenshot({path:resolve(out,'manual-unplayable.png')});await page.reload();await archived(3);
  check('confirmed missing and unplayable first text survive actual IndexedDB refresh',(await snapshot()).records.length===3);
  check('no browser exception',report.errors.length===0);
}catch(error){report.errors.push(error.stack);await page.screenshot({path:resolve(out,'manual-browser-failure.png')}).catch(()=>{});}
finally{await browser.close();await close(runtime.server);report.localTestCalls=calls;report.passed=!report.errors.length&&report.checks.every(c=>c.passed);await writeFile(resolve(out,'manual-browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;}
