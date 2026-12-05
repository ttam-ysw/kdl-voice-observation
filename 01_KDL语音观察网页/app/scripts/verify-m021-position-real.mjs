import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m021-r8-position-real');await mkdir(out,{recursive:true});
const bundled=await m021LocalAssets(resolve(appRoot,'dist-m021-r8-position-local')),manifest=bundled.manifest;
const runtime=createM014Server({port:0,...bundled,authorization:openM014Authorization(),configuration:asrConfiguration({})});
await new Promise(r=>runtime.server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${runtime.server.address().port}`;
const profile=await mkdtemp(join(tmpdir(),'kdl-m021-synthetic-'));
// A stable download directory resolves the minimal app-free Chrome repro, but
// the full Windows profile still crashes on a download after process restart.
// Exercise native downloads before restart and verify persisted archive bytes
// afterwards. Keep that unverified native-restart case explicit in the report.
const downloadsPath=join(profile,'test-downloads');await mkdir(downloadsPath);
const report={buildSha256:manifest.sha256,environment:'DESKTOP_CHROME',checks:[],errors:[],externalRequests:[],asrUploads:0,
 limitations:['Synthetic Chrome audio input; real MediaRecorder/IndexedDB/downloads, not human microphone or phone evidence. ASR disabled, no paid calls. No power-loss or OS eviction simulation.',
 'Native ZIP download after whole-browser restart remains unverified: installed Windows Chromium exits with 0xC0000005, including an app-free repro. Normal and offline repeat downloads are verified before restart; frozen archive bytes are verified from storage after restart. Phone restart/download acceptance is still required.']};
const check=(name,value)=>{report.checks.push({name,pass:!!value});console.log(`${value?'PASS':'FAIL'} ${name}`);if(!value)throw Error(name);};
let context,page,id;
const by=id=>page.getByTestId(id);
async function launch(){context=await chromium.launchPersistentContext(profile,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,viewport:{width:430,height:932},deviceScaleFactor:1,reducedMotion:'reduce',acceptDownloads:true,downloadsPath,permissions:['microphone'],args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 await context.addInitScript(()=>{
  window.__m021Mic={calls:0,streams:[],encoders:[]}; const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia=async input=>{window.__m021Mic.calls++;if(window.__denyNext){window.__denyNext=false;throw new DOMException('Synthetic permission refusal','NotAllowedError');}const stream=await original(input);window.__m021Mic.streams.push(stream);return stream;};
  window.MediaRecorder=new Proxy(window.MediaRecorder,{construct(Target,args){const encoder=new Target(...args);window.__m021Mic.encoders.push(encoder);return encoder;}});
 });
}
async function open(){const p=await context.newPage();p.setDefaultTimeout(15000);p.on('pageerror',e=>report.errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))report.externalRequests.push(r.url());if(r.url().includes('/api/')&&!r.url().endsWith('/connect'))report.asrUploads++;});await p.goto(origin);await p.waitForFunction(()=>{const phase=document.querySelector('[data-testid="page-viewport"]')?.dataset.phase;return phase&&phase!=='recovering';});return p;}
async function meta(){return page.evaluate(async id=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const s=await openObservationStore();try{const v=await s.read(id),hashes={};for(const[k,r]of v.blobs)hashes[k]=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',r.bytes))).join(',');return{envelope:v.envelope,hashes};}finally{s.close();}},id);}
async function phase(v){await page.waitForFunction(v=>document.querySelector('[data-testid="recorder"]')?.dataset.phase===v,v);}
async function prepare(){if(await by('recorder').getAttribute('data-phase')!=='ready')await by('record-button').click();await phase('ready');}
async function hold(ms,{slide=false,interrupt=false}={}){
 const b=await by('record-button').boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await phase('recording');
 await page.waitForTimeout(ms);
 if(slide)await page.mouse.move(b.x+b.width/2,b.y-70);
 if(interrupt)await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
 await page.mouse.up();await phase('ready');
}
async function pendingCount(n){await page.waitForFunction(n=>document.querySelectorAll('[data-pending-id]').length===n,n);}
async function inputPending(text){const p=page.locator('[data-pending-id]').last();const pid=await p.getAttribute('data-pending-id');await by(`manual-${pid}`).click();await by('record-text-input').fill(text);if(await by('missing-audio-confirm').count())await by('missing-audio-confirm').check();await by('save-record-text').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="record-text-input"]'));return pid;}
async function download(button,name){const next=page.waitForEvent('download');await by(button).click();const item=await next;await item.saveAs(resolve(out,name));return readFile(resolve(out,name));}
async function exportPhase(id,value){await page.waitForFunction(({id,value})=>document.querySelector(`[data-testid="export-card-${id}"]`)?.dataset.phase===value,{id,value});}
try{
 await launch();page=await open();await by('observer-input').fill('虚构观察员');await by('target-input').fill('虚构蓝3');
 await page.evaluate(()=>{window.__denyNext=true;}); await by('start-button').click(); await page.waitForTimeout(150);
 check('Go permission failure stays home and enables retry',await by('home-shell').isVisible()&&await by('start-button').getAttribute('aria-disabled')==='false');
 check('permission failure does not create a classroom',await page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const s=await openObservationStore();try{return(await s.listSessionIds()).length===0;}finally{s.close();}}));
 await by('start-button').click();await page.waitForTimeout(100);
 check('Go self-check stays home without a preparing label',await by('home-shell').isVisible()&&!/正在准备|正在保存课堂/.test(await by('home-shell').innerText()));
 await by('record-button').waitFor(); await phase('ready');
 check('Go enters with warm microphone and no background encoder',await page.evaluate(()=>__m021Mic.calls===2&&__m021Mic.streams.some(s=>s.getAudioTracks().some(t=>t.readyState==='live'))&&__m021Mic.encoders.every(e=>e.state==='inactive')));
 id=await page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const s=await openObservationStore();try{return(await s.listSessionIds())[0];}finally{s.close();}});
 await prepare();const position=await by('record-button').boundingBox();await hold(220);await pendingCount(0);
 check('short press leaves no record, draft or audio',((await meta()).envelope.snapshot.session.activeCapture===null)&&Object.keys((await meta()).hashes).length===0);
 await hold(1000,{slide:true});await pendingCount(0);check('slide out cancels and preserves empty ledger',Object.keys((await meta()).hashes).length===0);
 await hold(1150);await pendingCount(1);
 check('consecutive real captures reuse one prepared input',await page.evaluate(()=>__m021Mic.calls===2&&__m021Mic.streams.some(s=>s.getAudioTracks().some(t=>t.readyState==='live'))&&__m021Mic.encoders.every(e=>e.state==='inactive')));
 check('real MediaRecorder yields preserved WebM bytes',Object.keys((await meta()).hashes).length===1);
 const pending=await page.locator('[data-pending-id]').first().getAttribute('data-pending-id');await by(`play-${pending}`).click();await page.waitForFunction(()=>document.querySelector('.obs-play-track')?.getAttribute('aria-valuenow')!=='0');check('original audio plays with progressing red track',true);
 await inputPending('虚构蓝3完成一次传接球。');await pendingCount(0);
 let before=await meta();check('manual original archived once with retained raw audio',before.envelope.snapshot.records.length===1&&Object.keys(before.hashes).length===2);
 const record=before.envelope.snapshot.records[0];await by(`edit-${record.recordId}`).click();await by('record-text-input').fill('虚构蓝3抬头后完成一次传接球。');await by('save-record-text').click();
 await page.waitForFunction(()=>document.querySelector('.m021-just-edited'));let saved=await meta();check('edit retains first text and bytes, appends one revision',saved.envelope.snapshot.records[0].rawText===record.rawText&&saved.envelope.snapshot.records[0].revisionHistory.length===1&&JSON.stringify(saved.hashes)===JSON.stringify(before.hashes));
 check('saved card is focused and visible',await page.locator('.m021-just-edited').evaluate(el=>{const b=el.getBoundingClientRect();return el===document.activeElement&&b.top>=0&&b.bottom<=innerHeight;}));
 // Actual IndexedDB abort: the dialog must remain, then query before retry.
 const editBefore=await meta();
 await page.evaluate(()=>{window.__put=IDBObjectStore.prototype.put;window.__abortRevision=true;IDBObjectStore.prototype.put=function(value,...args){if(this.name==='sessions'&&window.__abortRevision&&value.snapshot?.records[0]?.revisionHistory.length===2){window.__abortRevision=false;throw new DOMException('Synthetic write abort','QuotaExceededError');}return window.__put.call(this,value,...args);};});
 await by(`edit-${record.recordId}`).click();await by('record-text-input').fill('虚构修订重试后的文字。');await by('save-record-text').click();await page.waitForTimeout(100);
 check('aborted edit stays open and leaves evidence unchanged',await by('record-text-input').isVisible()&&JSON.stringify(await meta())===JSON.stringify(editBefore));
 await by('save-record-text').click();await page.waitForTimeout(100);check('querying absent revision does not write',JSON.stringify(await meta())===JSON.stringify(editBefore));
 await by('save-record-text').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="record-text-input"]'));
 check('retry commits one revision with exact requested text',(await meta()).envelope.snapshot.records[0].revisionHistory.length===2&&(await meta()).envelope.snapshot.records[0].editedText==='虚构修订重试后的文字。');
 await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__put;});
 check('real header exposes restore without the removed undo entry',await by('undo-record').count()===0&&await by('restore-record').count()===1);
 const revokeBefore=await meta();
 await page.evaluate(()=>{window.__put=IDBObjectStore.prototype.put;window.__abortRevoke=true;IDBObjectStore.prototype.put=function(value,...args){if(this.name==='sessions'&&window.__abortRevoke&&value.snapshot?.records[0]?.revoked){window.__abortRevoke=false;throw new DOMException('Synthetic revoke abort','QuotaExceededError');}return window.__put.call(this,value,...args);};});
 await by(`details-${record.recordId}`).click();await by(`revoke-${record.recordId}`).click();
 await page.waitForTimeout(150);
 check('failed trash action retains dialog, visible card, exact ledger and original bytes',await by('m021-dialog').isVisible()&&await page.locator(`[data-record-id="${record.recordId}"]`).isVisible()&&JSON.stringify(await meta())===JSON.stringify(revokeBefore));
 check('failed trash action names its actual retry control',(await by('m021-dialog').innerText()).includes('再次点击撤销'));
 await by(`revoke-${record.recordId}`).click();await page.waitForTimeout(150);
 check('querying an absent revoke does not change the ledger',JSON.stringify(await meta())===JSON.stringify(revokeBefore));
 await by(`revoke-${record.recordId}`).click();await page.waitForFunction(()=>document.querySelector('.obs-empty'));
 await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__put;});
 check('revoked card hidden only after stored change',(await meta()).envelope.snapshot.records[0].revoked&&await page.locator(`[data-record-id="${record.recordId}"]`).isHidden());
 const revoked=await meta();
 check('retry appends exactly one revoke and preserves first text and original audio',revoked.envelope.snapshot.records[0].revisionHistory.length===revokeBefore.envelope.snapshot.records[0].revisionHistory.length+1&&revoked.envelope.snapshot.records[0].rawText===record.rawText&&JSON.stringify(revoked.hashes)===JSON.stringify(revokeBefore.hashes));
 await context.close();context=null;await launch();page=await open();await by('restore-record').waitFor();
 check('whole Chrome reopen retains revoked state, history and exact original audio',JSON.stringify(await meta())===JSON.stringify(revoked)&&await page.locator(`[data-record-id="${record.recordId}"]`).isHidden());
 await by('restore-record').click();await by(`choose-restore-${record.recordId}`).click();await page.waitForFunction(()=>!document.querySelector('[role="dialog"]'));
 check('restore returns original record to visible list',!(await meta()).envelope.snapshot.records[0].revoked&&await page.locator(`[data-record-id="${record.recordId}"]`).isVisible());
 await page.reload();await by('record-button').waitFor();check('reload retains record, revisions and original bytes',JSON.stringify((await meta()).hashes)===JSON.stringify(before.hashes));await prepare();
 const fixed=await by('record-button').boundingBox();check('record button position is stable across readiness and saved records',Math.abs(fixed.y-position.y)<1&&Math.abs(fixed.height-position.height)<1);
 await hold(220,{interrupt:true});await pendingCount(1);const interrupted=await meta();check('system interruption preserves short obtained audio for review',interrupted.envelope.snapshot.session.activeCapture?.phase==='awaiting_user_choice');
 await by('end-observation').click();check('end dialog blocks and lists pending work',await by('confirm-end').isDisabled()&&await page.locator('.m021-end-pending button').count()===1);await by('cancel-end').click();
 const pid=await page.locator('[data-pending-id]').first().getAttribute('data-pending-id');await by(`rerecord-${pid}`).click();await page.waitForTimeout(150);await hold(200);await pendingCount(1);const cancelledRerecord=await meta();
 check('cancelled rerecord keeps earlier attempt and its exact bytes',JSON.stringify(cancelledRerecord.hashes)===JSON.stringify(interrupted.hashes)&&JSON.stringify(cancelledRerecord.envelope.snapshot.session.activeCapture)===JSON.stringify(interrupted.envelope.snapshot.session.activeCapture));
 await inputPending('虚构中断片段已人工核对。');await pendingCount(0);
 await by('end-observation').click();await by('cancel-end').click();check('cancel end keeps observing',(await meta()).envelope.snapshot.session.sessionStatus==='observing');
 await by('end-observation').click();await by('confirm-end').click();await exportPhase('ledger','ready');
 check('confirmed end goes directly to export',(await by('export-page').isVisible())&&(await meta()).envelope.snapshot.session.sessionStatus==='ended');
 check('ending releases the warm microphone',await page.evaluate(()=>__m021Mic.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))));
 const ledger=await download('export-ledger','ledger.zip');await exportPhase('audio','ready');const audio=await download('export-audio','audio.zip');await exportPhase('confirm','ready');
 check('each export card has one blue primary button',await page.locator('.m021-export-card').evaluateAll(cards=>cards.every(c=>c.querySelectorAll('button').length===1)));
 check('downloads alone do not confirm files or enable cleanup',await by('export-cleanup').isDisabled()&&!(await meta()).envelope.exportConfirmation);
 const afterExport=await meta();await by('export-close').click();check('close export reaches ended choices',await by('ended-page').isVisible());await by('continue-export').click();
 await context.setOffline(true);const sameLedger=await download('export-ledger','ledger-repeat.zip'),sameAudio=await download('export-audio','audio-repeat.zip');check('offline repeat exports have exact frozen bytes',ledger.equals(sameLedger)&&audio.equals(sameAudio));await context.setOffline(false);
 await by('export-confirm').click();await exportPhase('cleanup','ready');const confirmed=await meta();await by('export-cleanup').click();await by('cleanup-cancel').click();check('cancel cleanup changes neither evidence nor confirmation',JSON.stringify(await meta())===JSON.stringify(confirmed));
 await page.screenshot({path:resolve(out,'export-mobile.png'),fullPage:true});
 await page.reload();await exportPhase('cleanup','ready');check('page reload retains ended ledger, original bytes and confirmation',JSON.stringify(await meta())===JSON.stringify(confirmed));
 // A failed cleanup rolls back deletes together with its confirmation receipt.
 await page.evaluate(()=>{window.__put=IDBObjectStore.prototype.put;window.__abortCleanup=true;IDBObjectStore.prototype.put=function(value,...args){if(this.name==='sessions'&&window.__abortCleanup&&value.audioCleanup){window.__abortCleanup=false;throw new DOMException('Synthetic cleanup abort','QuotaExceededError');}return window.__put.call(this,value,...args);};});
 await by('export-cleanup').click();await by('cleanup-confirm').click();await exportPhase('cleanup','unknown');
 check('aborted cleanup restores all original bytes and metadata',JSON.stringify(await meta())===JSON.stringify(confirmed));await by('cleanup-cancel').click();await by('export-cleanup').click();await exportPhase('cleanup','ready');
 check('cleanup result query alone never deletes',JSON.stringify(await meta())===JSON.stringify(confirmed));
 await by('export-cleanup').click();await by('cleanup-confirm').click();await exportPhase('cleanup','done');
 const cleaned=await meta();check('confirmed cleanup retains ledger and removes only listed local audio',cleaned.envelope.audioCleanup.objects.every(o=>!cleaned.hashes[o.key])&&JSON.stringify(cleaned.envelope.snapshot)===JSON.stringify(confirmed.envelope.snapshot));
 const retained=await download('export-ledger','ledger-after-cleanup.zip');check('ledger remains identical after audio cleanup',retained.equals(ledger));
 await context.close();context=null;await launch();page=await open();await exportPhase('cleanup','done');
 check('whole Chrome reopen retains ended ledger, cleanup, confirmation and bytes',JSON.stringify(await meta())===JSON.stringify(cleaned));
 const reopenedBytes=await page.evaluate(async id=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createLedgerExportService}=await import('/data/ledger-export.mjs');const s=await openObservationStore();try{const e=await s.readEnvelope(id);const a=await createLedgerExportService(s).archive(id,e.ledgerExport.operationId);return Array.from(a.archiveBytes);}finally{s.close();}},id);
 check('frozen ledger bytes remain readable after whole Chrome reopen',Buffer.from(reopenedBytes).equals(ledger));
 check('reopen shows cleaned audio and prevents its re-download',await by('export-audio').isDisabled());
 await by('export-close').click();await by('new-class').click();await by('observer-input').fill('虚构新观察员');await by('target-input').fill('虚构黄2');await by('start-button').click();await by('record-button').waitFor();
 check('new class starts without altering ended classroom',JSON.stringify(await meta())===JSON.stringify(cleaned));
 const endedId=id;id=await page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const s=await openObservationStore();try{for(const id of await s.listSessionIds())if((await s.readEnvelope(id)).snapshot.session.sessionStatus==='observing')return id;}finally{s.close();}});
 await prepare();await hold(25100);await pendingCount(1);const maximum=await meta();
 check('native 25-second limit creates one review item with original bytes',maximum.envelope.snapshot.session.activeCapture?.attempts.length===1&&maximum.envelope.snapshot.session.activeCapture.attempts[0].endReason==='max_duration_reached'&&maximum.envelope.snapshot.session.activeCapture.attempts[0].durationMs>=25000&&Object.keys(maximum.hashes).length===1);
 await page.screenshot({path:resolve(out,'observation-mobile.png'),fullPage:true});
 await page.setViewportSize({width:932,height:430});await page.waitForTimeout(150);
 check('landscape keeps record button within viewport',await by('record-button').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}));
 await page.screenshot({path:resolve(out,'observation-landscape.png'),fullPage:true});
 await context.close();context=null;await launch();page=await open();await pendingCount(1);
 check('whole Chrome reopen retains original microphone-stream bytes and review state',JSON.stringify(await meta())===JSON.stringify(maximum));
 const restoredPending=await page.locator('[data-pending-id]').first().getAttribute('data-pending-id');await by(`play-${restoredPending}`).click();await page.waitForFunction(()=>document.querySelector('.obs-play-track')?.getAttribute('aria-valuenow')!=='0');
 check('original audio is playable after whole Chrome reopen',true);
 id=endedId;
 check('no external upload or browser errors',report.asrUploads===0&&!report.errors.length&&!report.externalRequests.length);
 report.sessionId=id;report.exportChecksums=afterExport.envelope.ledgerExport?.archive?.checksum;
}catch(e){report.errors.push(e.stack);process.exitCode=1;if(page)await page.screenshot({path:resolve(out,'failure.png'),fullPage:true}).catch(()=>{});}
finally{if(context)await context.close();runtime.server.closeAllConnections();await new Promise(r=>runtime.server.close(r));report.passed=!report.errors.length&&report.checks.every(c=>c.pass);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
