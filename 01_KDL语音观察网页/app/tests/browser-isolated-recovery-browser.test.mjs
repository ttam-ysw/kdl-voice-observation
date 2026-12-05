import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { browserVueBundle } from './fixtures/browser-vue-bundle.mjs';
const fixture='/tests/fixtures/browser-isolated-recovery.mjs',output='evidence/nuxt-takeover-closure-6f-20261018',runId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+process.pid;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function setup(t,label){
  const {sources,fingerprints,styles}=await browserVueBundle(fixture);
  const checks=[],external=[],errors=[],requests=[];
  const server=createServer((req,res)=>{const path=new URL(req.url,'http://fictional.invalid').pathname;requests.push({path,method:req.method});if(req.method!=='GET'){errors.push('WRITE_REQUEST:'+path);res.writeHead(405);res.end();return;}
    if(path==='/'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><meta name="viewport" content="width=device-width"><style>html,body,#mount{height:100%;width:100%;margin:0;font-family:system-ui,sans-serif}.online-button{border:1px solid #dce4ea;border-radius:12px;background:white;padding:10px;font:inherit}'+styles+'</style><div id="mount"></div>');return;}
    if(!sources.has(path)){errors.push('UNREGISTERED_SOURCE:'+path);res.writeHead(404);res.end();return;}res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(sources.get(path));});
  await new Promise((done,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',done);});t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  const require=createRequire(import.meta.url),moduleRoot=process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';const {chromium}=require(resolve(moduleRoot,'playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const origin='http://127.0.0.1:'+server.address().port,context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});t.after(()=>context.close());
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin&&route.request().method()==='GET')return route.continue();external.push({origin:url.origin,method:route.request().method()});return route.abort();});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
  t.after(async()=>{for(const [path,fingerprint]of Object.entries(fingerprints))assert.equal(hash(await readFile(resolve('.'+path))),fingerprint,path+' changed during check');await mkdir(output,{recursive:true});await writeFile(output+'/browser-'+label+'-'+runId+'.json',JSON.stringify({schema:'kdl.browser-recovery-checks.v1',label,fingerprints,checks,requests,external,errors,passed:checks.length>0&&external.length===0&&errors.length===0,scope:'isolated-browser-namespace-only',productionSelected:false},null,2));});
  return{page,context,call:(method,...args)=>page.evaluate(async({fixture,method,args})=>(await import(fixture))[method](...args),{fixture,method,args}),check(name,value){assert.ok(value,name);checks.push({name,passed:true});},async screenshot(name){await mkdir(output,{recursive:true});await page.screenshot({path:output+'/'+name+'-'+runId+'.png',fullPage:true});},finish(){assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(requests.filter(row=>row.path.startsWith('/api/')).length,0);}};
}

test('real Chrome v3 recovery preflights corruption before any isolated write and retains all nine originals', {timeout:120000},async t=>{
  const f=await setup(t,'preflight'),seeded=await f.call('seed');f.check('source is a real consistent nine-database snapshot with first-text receipt and unresolved operations',seeded.plan.databases.length===9&&seeded.plan.firstTextReceipts===1&&seeded.plan.unresolvedTasks===1&&seeded.plan.unresolvedCommands===1);
  await mkdir(output,{recursive:true});const sourceFile='fictional-built-recovery-v3-'+runId+'.json';await writeFile(output+'/'+sourceFile,seeded.source,{flag:'wx'});
  await writeFile(output+'/built-fixture-source-'+runId+'.json',JSON.stringify({schema:'kdl.fictional-browser-recovery-fixture.v1',sourceFile,fileSha256:hash(Buffer.from(seeded.source)),sourceBackupSha256:JSON.parse(seeded.source).sha256,fictionalOnly:true,generatedBy:'tests/fixtures/browser-isolated-recovery.mjs'},null,2),{flag:'wx'});
  const corrupt=await f.call('rejectCorruption');f.check('corrupt source is rejected before a registry or target is created',!!corrupt.code&&corrupt.unchanged);
  const mismatch=await f.call('rejectHash');f.check('an external file fingerprint mismatch is rejected before registry creation',mismatch.code==='BROWSER_RECOVERY_FILE_HASH_MISMATCH'&&!mismatch.registryExists);
  const duplicate=await f.call('rejectRehashedDuplicateKey');f.check('even a rehashed archive with duplicate primary keys is rejected before any target is created',duplicate.code==='BROWSER_RECOVERY_KEY_INVALID'&&duplicate.unchanged);
  const state=await f.call('status');f.check('inspection leaves original nine databases and all localStorage bytes intact',state.unchanged);f.check('inspection performs no request or microphone action',state.fetches===0&&state.microphones===0);f.finish();
});

test('real Chrome explicit maintenance recovery creates and rechecks an isolated nine-database copy without activating original identities', {timeout:120000},async t=>{
  const f=await setup(t,'restore-readback'),seeded=await f.call('seed');await f.call('mount');await f.page.getByTestId('maintenance-task-recovery').click();await f.page.getByTestId('recovery-file').setInputFiles({name:'fictional-original-v3.json',mimeType:'application/json',buffer:Buffer.from(seeded.source)});
  await f.page.getByTestId('recovery-restore').waitFor({state:'visible'});await f.page.getByTestId('recovery-restore').click();await f.page.waitForFunction(()=>document.querySelector('[data-testid="recovery-summary"]')?.textContent.includes('完成读回核对'));
  const [manifest]=await f.call('manifests');f.check('explicit restore verifies all actual target schemas keys values and source audio',manifest.status==='VERIFIED'&&Object.keys(manifest.mapping).length===9&&manifest.completedDatabases.length===9&&Object.values(manifest.mapping).every(name=>name.startsWith('kdl-isolated-recovery-')&&!seeded.names.includes(name)));
  const unknown=await f.call('readUnknown',manifest);f.check('original unknown ticket attempt generation and future fields remain unchanged',unknown.task.state==='unknown'&&unknown.task.ticket==='fictional-original-ticket'&&unknown.task.attemptId==='fictional-original-attempt'&&unknown.task.generation===7&&unknown.task.futureField.retained);
  f.check('original command operation and unknown status remain quarantined',unknown.command.status==='unknown'&&!!unknown.command.operationId&&unknown.command.slotKey!==undefined);
  f.check('device and capture metadata are archived only and cannot initialize an effective runtime',unknown.metadata.some(row=>row.key==='kdl-online-device-id')&&manifest.metadataActivated===false&&manifest.runtimeStarted===false&&manifest.productionSelected===false);
  const repeated=await f.call('restore',manifest.operationId);f.check('same operation and same file return the original namespace without rewriting targets',repeated.namespaceId===manifest.namespaceId&&repeated.updatedAt===manifest.updatedAt);
  f.check('same operation and different file bytes are rejected', (await f.call('sameOperationConflict',manifest.operationId)).code==='BROWSER_RECOVERY_OPERATION_CONFLICT');
  await f.page.getByTestId('recovery-verify').click();await f.page.waitForFunction(()=>!document.querySelector('[data-testid="recovery-verify"]').disabled);
  for(const [width,height]of [[320,480],[390,844],[430,844]]){await f.page.setViewportSize({width,height});const fit=await f.page.evaluate(()=>{const a=document.querySelector('[data-testid="recovery-restore"]').getBoundingClientRect(),b=document.querySelector('[data-testid="recovery-verify"]').getBoundingClientRect();return document.documentElement.scrollHeight<=innerHeight&&document.documentElement.scrollWidth<=innerWidth&&a.top>=0&&a.bottom<=innerHeight&&b.bottom<=innerHeight;});f.check('recovery task keeps fixed actions and locally reachable content at '+width+'x'+height,fit);await f.screenshot('recovery-'+width);}
  const runtimeState=await f.call('exportState');await f.page.reload();await f.call('reopenUi',runtimeState);await f.page.getByTestId('maintenance-task-recovery').click();await f.page.getByTestId('recovery-history').waitFor();
  f.check('refresh discovers the original rehearsal while source-free actions remain disabled',await f.page.getByTestId('recovery-history-item').count()===1&&await f.page.getByTestId('recovery-restore').isDisabled()&&await f.page.getByTestId('recovery-verify').isDisabled());
  await f.page.getByTestId('recovery-file').setInputFiles({name:'fictional-original-v3.json',mimeType:'application/json',buffer:Buffer.from(seeded.source)});await f.page.waitForFunction(()=>document.querySelector('[data-testid="recovery-summary"]')?.textContent.includes('需重新读回核对'));
  f.check('selecting the original file preserves its original operation and does not silently create another copy',await f.page.getByTestId('recovery-restore').isDisabled()&&(await f.call('manifests')).length===1);
  await f.context.setOffline(true);await f.page.getByTestId('recovery-verify').click();await f.page.waitForFunction(()=>document.querySelector('[data-testid="recovery-summary"]')?.textContent.includes('完成读回核对'));await f.context.setOffline(false);
  f.check('explicit reopened readback works offline and keeps its original namespace',(await f.call('manifests'))[0].namespaceId===manifest.namespaceId);
  const tampered=await f.call('tamperTarget',manifest);f.check('reopening and rereading detects a changed isolated target',tampered.code==='BROWSER_RECOVERY_READBACK_MISMATCH');
  await f.page.getByTestId('recovery-verify').click();await f.page.getByTestId('recovery-error').waitFor();f.check('a failed recheck clears the earlier success presentation',!(await f.page.getByTestId('recovery-summary').textContent()).includes('完成读回核对'));
  let repeatedCode;try{await f.call('restore',manifest.operationId);}catch(error){repeatedCode=error.message;}f.check('same-operation replay rereads targets rather than returning a stale verified claim',repeatedCode?.includes('BROWSER_RECOVERY_READBACK_MISMATCH'));
  f.check('an added prototype mapping key is rejected instead of exposing original database names',(await f.call('rejectManifestPrototypeKey',manifest)).code==='BROWSER_RECOVERY_MANIFEST_INVALID');
  const state=await f.call('status');f.check('all original databases and localStorage remain byte-equivalent throughout the rehearsal',state.unchanged);f.check('no transport query submit replay or microphone starts',state.fetches===0&&state.microphones===0);f.finish();
});

test('real Chrome isolated restore rejects namespace collision and preserves partial copies on quota failure without automatic retry', {timeout:120000},async t=>{
  const f=await setup(t,'collision-and-failure');await f.call('seed');const collision=await f.call('collision');f.check('existing isolated target is rejected before any recovery manifest is created',collision.code==='BROWSER_RECOVERY_TARGET_EXISTS'&&collision.manifest===null);
  const failed=await f.call('quotaFailure');f.check('later database failure is explicit and earlier successful copied data remain retained',failed.code==='BROWSER_RECOVERY_TARGET_ABORTED'&&failed.retained.status==='FAILED'&&failed.retained.completedDatabases.length===1);
  f.check('same failed operation reports its original namespace without creating or deleting further data',failed.repeated.status==='FAILED'&&failed.repeated.namespaceId===failed.retained.namespaceId&&failed.unchangedOnRetry);
  const state=await f.call('status');f.check('failed recovery never changes original data or effective local metadata',state.unchanged);f.check('collision failure and repeated inspection never dispatch work',state.fetches===0&&state.microphones===0);f.finish();
});

test('real Chrome missing source databases stay missing and a partial archive is never presented as a full-system recovery', {timeout:120000},async t=>{
  const f=await setup(t,'missing-catalog'),seeded=await f.call('seed',false),manifest=await f.call('restore');f.check('a missing catalog is reported instead of synthesizing empty original databases',seeded.plan.missing.length===9&&manifest.plan.missing.length===9&&Object.keys(manifest.mapping).length===0);
  f.check('verification applies only to archived isolated content and grants no live or whole-system authority',manifest.status==='VERIFIED'&&manifest.plan.sourceIsLiveProof===false&&manifest.plan.wholeSystemConsistency===false&&manifest.plan.networkDispatchAllowed===false);
  const state=await f.call('status');f.check('missing-database rehearsal does not create any of the original nine database names',state.names.every(name=>!name.startsWith('kdl-observation-data-')&&!name.startsWith('kdl-m014-tasks-'))&&state.unchanged);f.finish();
});
