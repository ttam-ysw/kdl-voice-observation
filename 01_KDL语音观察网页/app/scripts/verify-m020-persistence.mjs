import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { appRoot } from './files.mjs';
import { buildM020Local, m020LocalAssets } from './m020-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot,'evidence/m020-cleanup-real'); await mkdir(out,{recursive:true});
const manifest=await buildM020Local(), bundled=await m020LocalAssets();
bundled.assets.set('/fixture.mjs',{bytes:await readFile(resolve(appRoot,'tests/helpers/m017-browser-fixture.mjs')),type:'text/javascript'});
const runtime=createM014Server({port:0,...bundled,authorization:openM014Authorization(),configuration:asrConfiguration({})});
await new Promise(r=>runtime.server.listen(0,'127.0.0.1',r)); const origin=`http://127.0.0.1:${runtime.server.address().port}`;
const profile=await mkdtemp(join(tmpdir(),'kdl-m020-synthetic-'));
const report={environment:'DESKTOP_BROWSER',simulated:false,buildSha256:manifest.sha256,checks:[],errors:[],externalRequests:[],limitations:['Synthetic classroom data only in isolated Chrome profile. No user classroom, hardware, ASR, deployment, eviction or power-loss evidence. Cleanup has no seven-day waiting condition.']};
const check=(name,pass)=>{report.checks.push({name,pass:!!pass});if(!pass)throw new Error(name);};
let context,page;
async function launch(){context=await chromium.launchPersistentContext(profile,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,viewport:{width:1000,height:900},reducedMotion:'reduce',acceptDownloads:true});}
async function open(){const p=await context.newPage(); p.setDefaultTimeout(15000);p.on('pageerror',e=>report.errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))report.externalRequests.push(r.url());});await p.goto(origin);await p.waitForFunction(()=>{const p=document.querySelector('[data-testid="page-viewport"]')?.dataset.phase;return p&&p!=='recovering';});return p;}
const by=(p,id)=>p.getByTestId(id);
async function phase(p,v){await p.waitForFunction(v=>document.querySelector('[data-testid="cleanup-card"]')?.dataset.state===v,v);}
async function meta(p,id){return p.evaluate(async id=>{const {openObservationStore}=await import('/data/indexeddb-store.mjs');const s=await openObservationStore();try{const v=await s.read(id),hashes={};for(const[k,r]of v.blobs)hashes[k]=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',r.bytes))).join(',');return{envelope:v.envelope,hashes};}finally{s.close();}},id);}
async function download(p,id,name){const pending=p.waitForEvent('download');await by(p,id).click();const d=await pending;await d.saveAs(resolve(out,name));return readFile(resolve(out,name));}
async function readyCleanup(p){await phase(p,'ready');await by(p,'cleanup-preview').click();await phase(p,'confirming');}
try{
 await launch();page=await open();
 await by(page,'observer-input').fill('虚构观察员');await by(page,'target-input').fill('虚构蓝3');await by(page,'start-button').click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="page-viewport"]').dataset.phase==='observing');
 const id=await page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const{seedClass}=await import('/fixture.mjs');const s=await openObservationStore();try{const id=(await s.listSessionIds())[0];await seedClass(createObservationService(s,{schemaVersion:'1.4'}),id,'1.4',false);await seedClass(createObservationService(s,{schemaVersion:'1.4'}),'other-class','1.4');return id;}finally{s.close();}});
 const otherBefore=await meta(page,'other-class');
 await page.reload();await phase(page,'locked');await by(page,'export-continue').click();
 check('without export blocked',await by(page,'cleanup-preview').isDisabled());
 const ledgerBytes=await download(page,'export-ledger','ledger-before.zip');await page.waitForFunction(()=>document.querySelector('[data-testid="export-audio-card"]').dataset.state==='ready');
 await download(page,'export-audio','audio-before.zip');
 await page.waitForFunction(()=>document.querySelector('[data-testid="confirmation-card"]').dataset.state==='ready');
 check('both downloads alone never permit cleanup',await by(page,'cleanup-preview').isDisabled());await by(page,'confirm-files').click();await phase(page,'ready');
 const before=await meta(page,id);await readyCleanup(page);await by(page,'cleanup-cancel').click();await phase(page,'ready');check('cancel leaves entire envelope and bytes intact',JSON.stringify(await meta(page,id))===JSON.stringify(before));
 // Abort after actual byte delete requests have been queued, before sessions.put.
 await page.evaluate(()=>{window.__originalPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(v,...args){if(this.name==='sessions'&&v.audioCleanup&&window.__abortCleanup){window.__abortCleanup=false;throw new DOMException('Injected transactional failure','QuotaExceededError');}return window.__originalPut.call(this,v,...args);};window.__abortCleanup=true;});
 await readyCleanup(page);await by(page,'cleanup-confirm').click();await phase(page,'unknown');
 check('aborted transaction restores all bytes and no event',JSON.stringify(await meta(page,id))===JSON.stringify(before));await by(page,'cleanup-query').click();await phase(page,'ready');check('read-only unknown query never deletes',JSON.stringify(await meta(page,id))===JSON.stringify(before));
 await page.evaluate(()=>IDBObjectStore.prototype.put=window.__originalPut);
 const second=await open();await phase(second,'ready');await by(second,'export-continue').click();
 await Promise.all([readyCleanup(page),readyCleanup(second)]);await Promise.all([by(page,'cleanup-confirm').click(),by(second,'cleanup-confirm').click()]);
 for(const p of [page,second])await p.waitForFunction(()=>['deleted','conflict'].includes(document.querySelector('[data-testid="cleanup-card"]').dataset.state));
 const phases=await Promise.all([by(page,'cleanup-card').getAttribute('data-state'),by(second,'cleanup-card').getAttribute('data-state')]);check('two real tabs one success one conflict',phases.includes('deleted')&&phases.includes('conflict'));
 const after=await meta(page,id),m=after.envelope.audioCleanup;
 check('exact deleted list includes audio temp and original ZIP',m.objects.some(o=>o.key.startsWith('audio/'))&&m.objects.some(o=>o.key.startsWith('temp/'))&&m.objects.some(o=>o.key===before.envelope.audioExport.archive.key));
 check('every planned key removed, every retained byte unchanged',m.objects.every(o=>!after.hashes[o.key])&&Object.entries(before.hashes).every(([k,h])=>m.objects.some(o=>o.key===k)||after.hashes[k]===h));
 check('metadata source and confirmation unchanged, one deletion receipt',JSON.stringify(after.envelope.snapshot)===JSON.stringify(before.envelope.snapshot)&&JSON.stringify(after.envelope.exportConfirmation)===JSON.stringify(before.envelope.exportConfirmation)&&JSON.stringify(after.envelope.ledgerExport)===JSON.stringify(before.envelope.ledgerExport)&&JSON.stringify(after.envelope.audioExport)===JSON.stringify(before.envelope.audioExport)&&after.envelope.receipts.length===before.envelope.receipts.length+1);
 check('other classroom envelope and bytes unchanged',JSON.stringify(await meta(page,'other-class'))===JSON.stringify(otherBefore));
 await page.reload();await phase(page,'deleted');await by(page,'export-continue').click();check('deleted original ZIP UI disabled',await by(page,'export-audio').isHidden());
 await context.setOffline(true);const repeated=await download(page,'export-ledger','ledger-after-offline.zip');check('retained ledger exact bytes offline',repeated.equals(ledgerBytes));await context.setOffline(false);
 const dataChecks=await page.evaluate(async id=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const{createAudioExportService}=await import('/data/audio-export.mjs');const s=await openObservationStore();try{const data=createObservationService(s),snapshot=await data.read(id);let audioCode,zipCode;try{await data.readAudio(id,snapshot.audioAssets[0].audioId);}catch(e){audioCode=e.code;}try{await createAudioExportService(s).prepare(id,'a');}catch(e){zipCode=e.code;}return{records:snapshot.records.length,audioCode,zipCode,captures:(await data.readCaptures(id)).captures.length};}finally{s.close();}},id);
 check('history reads, playback/repack explicitly rejected',dataChecks.records===before.envelope.snapshot.records.length&&dataChecks.captures>0&&dataChecks.audioCode==='AUDIO_DELETED_AFTER_EXPORT'&&dataChecks.zipCode==='AUDIO_DELETED_AFTER_EXPORT');
 await by(page,'cleanup-card').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'deleted.png')});
 // Test unknown outcomes and definite failures through the shared UI in isolated 1.3 databases.
 for(const mode of ['saved-unknown','unsaved-unknown','definite-failure']){
 await page.evaluate(async mode=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const{seedClass}=await import('/fixture.mjs');const{createLedgerExportService}=await import('/data/ledger-export.mjs');const{createAudioExportService}=await import('/data/audio-export.mjs');const{createExportConfirmationService}=await import('/data/export-confirmation.mjs');const{createAudioCleanupService}=await import('/data/audio-cleanup.mjs');const{createM019ExportPage}=await import('/m019-export-page.js');
 const s=await openObservationStore({name:'m019-fault-'+crypto.randomUUID()}),id='synthetic13';await seedClass(createObservationService(s),id,'1.3');const l=createLedgerExportService(s),a=createAudioExportService(s),c=createExportConfirmationService(s);await l.prepare(id,'l');await l.markHandedOff(id,'l');await a.prepare(id,'a');await a.markHandedOff(id,'a');await c.confirm(id,'c',await c.inspect(id));
 let fault=true;const wrapper={...s,async commitAudioCleanup(...args){if(fault){fault=false;if(mode==='saved-unknown')await s.commitAudioCleanup(...args);throw Object.assign(new Error(mode),{code:mode==='definite-failure'?'QUOTA_EXCEEDED':'STORAGE_WRITE_FAILED'});}return s.commitAudioCleanup(...args);}};
 const view=createM019ExportPage({session:{id,observer:'虚构观察员',target:'虚构13',recordCount:3,activeRecordCount:2,pendingCount:0},cleanup:createAudioCleanupService(wrapper),confirmations:c,ledgerExports:l,audioExports:a});document.querySelector('[data-testid="page-viewport"]').replaceChildren(view.element);window.__faultStore=s;},mode);
 await phase(page,'ready');await by(page,'export-continue').click();await readyCleanup(page);await by(page,'cleanup-confirm').click();await phase(page,mode==='definite-failure'?'failed':'unknown');check(mode+': correct failure UI',true);
 if(mode!=='definite-failure'){await by(page,'cleanup-query').click();await phase(page,mode==='saved-unknown'?'deleted':'ready');}
 if(mode!=='saved-unknown'){check(mode+': query did not delete',await page.evaluate(async()=>!(await window.__faultStore.readEnvelope('synthetic13')).audioCleanup));await by(page,'cleanup-preview').click();await phase(page,'confirming');await by(page,'cleanup-confirm').click();await phase(page,'deleted');}
 check(mode+': one actual deletion receipt',await page.evaluate(async()=>{const v=await window.__faultStore.readEnvelope('synthetic13');return v.receipts.filter(r=>r.operationId.startsWith('m019-')).length===1;}));await page.evaluate(()=>window.__faultStore.close());
 }
 await context.close();context=null;await launch();page=await open();await phase(page,'deleted');const reopened=await meta(page,id);
 check('whole Chrome reopen preserves deletion and retained bytes',JSON.stringify(reopened)===JSON.stringify(after));check('other classroom survives whole Chrome reopen',JSON.stringify(await meta(page,'other-class'))===JSON.stringify(otherBefore));
 check('no external requests or browser errors',!report.errors.length&&!report.externalRequests.length);
}catch(e){report.errors.push(e.stack);process.exitCode=1;}finally{if(context)await context.close();await new Promise(r=>runtime.server.close(r));report.passed=!report.errors.length&&report.checks.every(c=>c.pass);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
