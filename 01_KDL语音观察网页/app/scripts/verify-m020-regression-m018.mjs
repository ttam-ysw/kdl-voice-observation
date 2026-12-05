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
const out = resolve(appRoot,'evidence/m020-regression/m018-real'); await mkdir(out,{recursive:true});
const manifest=await buildM020Local(), bundled=await m020LocalAssets();
bundled.assets.set('/fixture.mjs',{bytes:await readFile(resolve(appRoot,'tests/helpers/m017-browser-fixture.mjs')),type:'text/javascript'});
const runtime=createM014Server({port:0,...bundled,authorization:openM014Authorization(),configuration:asrConfiguration({})});
await new Promise(r=>runtime.server.listen(0,'127.0.0.1',r)); const origin=`http://127.0.0.1:${runtime.server.address().port}`;
const profile=await mkdtemp(join(tmpdir(),'kdl-m018-synthetic-'));
const report={environment:'DESKTOP_BROWSER',simulated:false,buildSha256:manifest.sha256,checks:[],errors:[],externalRequests:[],limitations:['Synthetic text/WAV only; no hardware, ASR, deployment or actual seven-day wait. Test clock is injected into service.']};
const check=(name,pass)=>{report.checks.push({name,pass:!!pass});if(!pass)throw new Error(name);};
let context,page;
async function launch(){context=await chromium.launchPersistentContext(profile,{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,viewport:{width:1000,height:900},reducedMotion:'reduce',acceptDownloads:true});}
async function open(){const p=await context.newPage(); p.setDefaultTimeout(15000);p.on('pageerror',e=>report.errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('blob:'))report.externalRequests.push(r.url());});await p.goto(origin);await p.waitForFunction(()=>{const p=document.querySelector('[data-testid="page-viewport"]')?.dataset.phase;return p&&p!=='recovering';});return p;}
const by=(p,id)=>p.getByTestId(id);
async function phase(p,v){await p.waitForFunction(v=>document.querySelector('[data-testid="confirmation-card"]')?.dataset.state===v,v);}
async function meta(p,id){return p.evaluate(async id=>{const {openObservationStore}=await import('/data/indexeddb-store.mjs');const s=await openObservationStore();try{const v=await s.read(id),hashes={};for(const[k,r]of v.blobs)hashes[k]=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',r.bytes))).join(',');return{envelope:v.envelope,hashes};}finally{s.close();}},id);}
async function download(p,id,name){const pending=p.waitForEvent('download');await by(p,id).click();const d=await pending;await d.saveAs(resolve(out,name));return readFile(resolve(out,name));}
try{
 await launch();page=await open();
 await by(page,'observer-input').fill('虚构观察员');await by(page,'target-input').fill('虚构蓝3');await by(page,'start-button').click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="page-viewport"]').dataset.phase==='observing');
 const id=await page.evaluate(async()=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const{seedClass}=await import('/fixture.mjs');const s=await openObservationStore();try{const id=(await s.listSessionIds())[0];await seedClass(createObservationService(s,{schemaVersion:'1.4'}),id,'1.4',false);return id;}finally{s.close();}});
 await page.reload();await phase(page,'blocked');await by(page,'export-continue').click();
 check('button blocked before both downloads',await by(page,'confirm-files').isDisabled());
 const ledgerBytes=await download(page,'export-ledger','ledger.zip');
 await page.waitForFunction(()=>document.querySelector('[data-testid="export-audio-card"]').dataset.state==='ready');
 check('one download does not confirm',!(await meta(page,id)).envelope.exportConfirmation);
 const audioBytes=await download(page,'export-audio','audio.zip');await phase(page,'ready');
 const before=await meta(page,id);check('both browser downloads do not confirm',!before.envelope.exportConfirmation);
 const second=await open();await phase(second,'ready');await by(second,'export-continue').click();
 await Promise.all([by(page,'confirm-files').click(),by(second,'confirm-files').click()]);
 await Promise.all([page.waitForFunction(()=>['confirmed','conflict'].includes(document.querySelector('[data-testid="confirmation-card"]').dataset.state)),second.waitForFunction(()=>['confirmed','conflict'].includes(document.querySelector('[data-testid="confirmation-card"]').dataset.state))]);
 const phases=await Promise.all([by(page,'confirmation-card').getAttribute('data-state'),by(second,'confirmation-card').getAttribute('data-state')]);
 check('two real tabs one confirmed one conflict',phases.includes('confirmed')&&phases.includes('conflict'));
 const saved=await meta(page,id),m=saved.envelope.exportConfirmation;
 check('one atomic receipt and batch history',saved.envelope.receipts.length===before.envelope.receipts.length+1&&m.history.length===1&&m.history[0].userConfirmedAt===m.confirmedAt);
 check('exact seven days',Date.parse(m.cleanupReminderAt)-Date.parse(m.confirmedAt)===604800000);
 check('snapshot frozen metadata and all bytes unchanged',JSON.stringify(before.hashes)===JSON.stringify(saved.hashes)&&JSON.stringify(before.envelope.snapshot)===JSON.stringify(saved.envelope.snapshot)&&JSON.stringify(before.envelope.ledgerExport)===JSON.stringify(saved.envelope.ledgerExport)&&JSON.stringify(before.envelope.audioExport)===JSON.stringify(saved.envelope.audioExport));
 await page.reload();await phase(page,'confirmed');await by(page,'export-continue').click();await context.setOffline(true);
 const repeated=await download(page,'export-audio','audio-offline.zip');check('offline download byte identical',repeated.equals(audioBytes));
 const offline=await meta(page,id);check('offline recovery preserves first confirmation',JSON.stringify(offline.envelope.exportConfirmation)===JSON.stringify(m));await context.setOffline(false);
 await by(page,'confirmation-card').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'confirmed.png')});
 const boundaries=await page.evaluate(async({id,at})=>{const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createExportConfirmationService}=await import('/data/export-confirmation.mjs');const s=await openObservationStore();try{const f=createExportConfirmationService(s,{now:()=>at});return{before:await f.inspect(id,{openedAt:Date.parse(at)-1}),due:await f.inspect(id),after:await f.inspect(id,{openedAt:Date.parse(at)+1})};}finally{s.close();}},{id,at:m.cleanupReminderAt});
 check('real IDB injected-clock before/equal/after boundary',boundaries.before.reminderStatus==='not_due'&&boundaries.due.reminderStatus==='due'&&boundaries.after.reminderStatus==='due');
 // Test fixture connections are isolated from user's browser and default database.
 const extra=await page.evaluate(async()=>{
  const{openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const{createLedgerExportService}=await import('/data/ledger-export.mjs');const{createAudioExportService}=await import('/data/audio-export.mjs');const{createExportConfirmationService}=await import('/data/export-confirmation.mjs');const{seedClass}=await import('/fixture.mjs');
  const s=await openObservationStore({name:'m018-synthetic13-'+crypto.randomUUID()});try{
   await seedClass(createObservationService(s), 'synthetic13','1.3');const l=createLedgerExportService(s),a=createAudioExportService(s);await l.prepare('synthetic13','l');await l.markHandedOff('synthetic13','l');await a.prepare('synthetic13','a');await a.markHandedOff('synthetic13','a');
   let thrown=false;const wrapper={...s,async commit(...args){const ok=await s.commit(...args);if(ok&&!thrown){thrown=true;throw Object.assign(new Error('unknown'),{code:'STORAGE_WRITE_FAILED'});}return ok;}};
   const f=createExportConfirmationService(wrapper),ready=await f.inspect('synthetic13');try{await f.confirm('synthetic13','explicit',ready);}catch{}
   const before=await s.readEnvelope('synthetic13'),recovered=await f.inspect('synthetic13');await f.confirm('synthetic13','explicit',ready);const after=await s.readEnvelope('synthetic13');
   return{confirmed:recovered.phase==='confirmed',same:JSON.stringify(before)===JSON.stringify(after)};
  }finally{s.close();}
 });check('1.3 real IDB unknown saved outcome recovered idempotently',extra.confirmed&&extra.same);
 for(const mode of ['saved-unknown','unsaved-unknown','definite-failure']) {
 const setup=await page.evaluate(async mode=>{
 const {openObservationStore}=await import('/data/indexeddb-store.mjs');const{createObservationService}=await import('/data/observation-service.mjs');const{seedClass}=await import('/fixture.mjs');const{createExportConfirmationService}=await import('/data/export-confirmation.mjs');const{createLedgerExportService}=await import('/data/ledger-export.mjs');const{createAudioExportService}=await import('/data/audio-export.mjs');const{createM018ExportPage}=await import('/m018-export-page.js');
 const name='m018-ui-fault-'+crypto.randomUUID(),id='synthetic-fault',s=await openObservationStore({name});await seedClass(createObservationService(s),id,'1.3');const l=createLedgerExportService(s),a=createAudioExportService(s);await l.prepare(id,'ledger');await l.markHandedOff(id,'ledger');await a.prepare(id,'audio');await a.markHandedOff(id,'audio');
 let fault=true;const wrapper={...s,async commit(...args){if(fault){fault=false;if(mode==='saved-unknown')await s.commit(...args);throw Object.assign(new Error(mode),{code:mode==='definite-failure'?'QUOTA_EXCEEDED':'STORAGE_WRITE_FAILED'});}return s.commit(...args);}};
 const view=createM018ExportPage({session:{id,observer:'虚构',target:'测试',recordCount:3,activeRecordCount:2,pendingCount:0},confirmations:createExportConfirmationService(wrapper),ledgerExports:l,audioExports:a});document.querySelector('[data-testid="page-viewport"]').replaceChildren(view.element);window.__m018FaultStore=s;return{id,name};
 },mode);await phase(page,'ready');await by(page,'export-continue').click();await by(page,'confirm-files').click();await phase(page,mode==='definite-failure'?'failed':'unknown');
 check(mode+': real component distinguishes save result',true);
 if(mode!=='definite-failure'){await by(page,'query-confirmation').click();await phase(page,mode==='saved-unknown'?'confirmed':'ready');}
 if(mode!=='saved-unknown'){
 const absent=await page.evaluate(async()=>!(await window.__m018FaultStore.readEnvelope('synthetic-fault')).exportConfirmation);check(mode+': query/failure never confirms',absent);await by(page,'confirm-files').click();await phase(page,'confirmed');
 }
 const count=await page.evaluate(async()=>{const v=await window.__m018FaultStore.readEnvelope('synthetic-fault');return v.receipts.filter(r=>r.operationId.startsWith('m018-confirm-')).length;});check(mode+': exactly one confirmation receipt',count===1);
 await page.evaluate(()=>window.__m018FaultStore.close());
 }
 await page.evaluate(async ({id,at})=>{
 const {openObservationStore}=await import('/data/indexeddb-store.mjs');const{createExportConfirmationService}=await import('/data/export-confirmation.mjs');const{createLedgerExportService}=await import('/data/ledger-export.mjs');const{createAudioExportService}=await import('/data/audio-export.mjs');const{createM018ExportPage}=await import('/m018-export-page.js');
 const store=await openObservationStore(); const view=createM018ExportPage({session:{id,observer:'虚构',target:'虚构蓝3',recordCount:4,activeRecordCount:3,pendingCount:0},confirmations:createExportConfirmationService(store),ledgerExports:createLedgerExportService(store),audioExports:createAudioExportService(store),openedAt:Date.parse(at)});document.querySelector('[data-testid="page-viewport"]').replaceChildren(view.element);
 },{id,at:m.cleanupReminderAt});await phase(page,'confirmed');check('due reminder visible on next classroom open without panel',await by(page,'retention-reminder').isVisible());await page.screenshot({path:resolve(out,'due.png')});
 await context.close();context=null;await launch();page=await open();await phase(page,'confirmed');
 const reopened=await meta(page,id);check('entire Chrome close/reopen preserves confirmation and all bytes',JSON.stringify(reopened.envelope.exportConfirmation)===JSON.stringify(m)&&JSON.stringify(reopened.hashes)===JSON.stringify(saved.hashes));
 check('confirmation method explicit',m.confirmationMethod==='user_confirmed_files_openable');check('actual ZIPs nonempty',ledgerBytes.length>0&&audioBytes.length>0);
 check('no external requests or browser errors',!report.errors.length&&!report.externalRequests.length);
}catch(e){report.errors.push(e.stack);process.exitCode=1;}finally{if(context)await context.close();await new Promise(r=>runtime.server.close(r));report.passed=!report.errors.length&&report.checks.every(c=>c.pass);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
