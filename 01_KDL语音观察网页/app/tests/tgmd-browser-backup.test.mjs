import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { browserVueBundle } from './fixtures/browser-vue-bundle.mjs';

const fixture='/tests/fixtures/tgmd-browser-backup.mjs',output='evidence/tgmd-browser-backup-20261019';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

test('real Chromium TGMD v4 backup, legacy v2/v3 compatibility and ten-database isolated recovery',{timeout:120000},async t=>{
  const {sources,fingerprints}=await browserVueBundle(fixture),requests=[],external=[],errors=[],checks=[];
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://fictional.invalid').pathname;requests.push({method:req.method,path});
    if(req.method!=='GET'){res.writeHead(405);res.end();return;}
    if(path==='/'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><meta name="viewport" content="width=device-width"><title>TGMD fictional browser backup verification</title>');return;}
    if(path==='/favicon.ico'){res.writeHead(204);res.end();return;}
    if(!sources.has(path)){errors.push('UNREGISTERED_SOURCE:'+path);res.writeHead(404);res.end();return;}
    res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(sources.get(path));
  });
  await new Promise((done,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',done);});
  t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  const require=createRequire(import.meta.url),moduleRoot=process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const {chromium}=require(resolve(moduleRoot,'playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const origin='http://127.0.0.1:'+server.address().port,context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});t.after(()=>context.close());
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin&&route.request().method()==='GET')return route.continue();external.push({origin:url.origin,method:route.request().method()});return route.abort();});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
  const call=(method,...args)=>page.evaluate(async({fixture,method,args})=>(await import(fixture))[method](...args),{fixture,method,args});
  const check=(name,value)=>{checks.push({name,passed:!!value});assert.ok(value,name);};
  const runId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+process.pid;
  t.after(async()=>{
    for(const [path,fingerprint]of Object.entries(fingerprints))assert.equal(hash(await readFile(resolve('.'+path))),fingerprint,path+' changed during backup verification');
    await mkdir(output,{recursive:true});await writeFile(output+'/checks-'+runId+'.json',JSON.stringify({schema:'kdl.tgmd-browser-backup-checks.v1',checks,fingerprints,requests,external,errors,
      passed:checks.length>0&&checks.every(row=>row.passed)&&external.length===0&&errors.length===0,scope:'fictional-isolated-browser-only',productionSelected:false,providerCalls:0},null,2));
  });
  const seeded=await call('seed');
  await t.test('a real managed TGMD repository joins the original browser writer lifecycle and ten-database v4 catalog',()=>{
    check('all original nine databases and TGMD are present',seeded.databases.length===10&&seeded.missing.length===0&&seeded.databases.includes('kdl-tgmd-v1'));
    check('consistent v3 envelope carries the explicit v4 storage extension',seeded.format==='kdl.private-browser-backup.v3'&&seeded.storageFormat==='kdl.private-browser-backup.v4');
    check('native writer lease is released before a real cohort proof is established',seeded.closedNativeWriters===0&&seeded.proofScope==='owned-managed-cohort');
    check('TGMD pending command contributes to unresolved command count',seeded.plan.unresolvedCommands===1&&seeded.plan.firstTextReceipts===1);
    check('first-text fixture did not submit a provider request',seeded.previousPaid.reserve===0&&seeded.previousPaid.upload===0);
  });
  const corrupt=await call('rejectCorruptScoring'),wrongCommand=await call('rejectCorruptOutbox');
  t.diagnostic(JSON.stringify({corrupt,wrongCommand}));
  await t.test('rehashed invalid TGMD scores and mismatched original operation identities fail before any recovery write',()=>{
    check('illegal score remains invalid even after both transport checksums are recomputed',corrupt.code==='TGMD_INVALID_RESPONSE'&&corrupt.noDatabaseCreated&&corrupt.unchanged);
    check('outbox identity mismatch cannot be restored as an actionable original command',wrongCommand.code==='TGMD_BACKUP_INVALID'&&wrongCommand.noDatabaseCreated&&wrongCommand.unchanged);
  });
  const old=await call('compatibility');
  await t.test('retained v2 exports and v3 envelopes still verify and restore with the original nine-database catalog',()=>{
    check('old v2 remains a nine-database export',old.format==='kdl.private-browser-backup.v2'&&old.v2Databases===9&&old.v2Missing.length===0);
    check('old consistent v3 wrapping v2 verifies without synthesizing TGMD',old.v3StorageFormat==='kdl.private-browser-backup.v2'&&old.oldPlan.databases.length===9&&old.oldPlan.missing.length===0);
    check('old recovery retains its nine targets and cannot select live identities',old.oldManifest.status==='VERIFIED'&&Object.keys(old.oldManifest.mapping).length===9&&old.oldManifest.runtimeStarted===false&&old.unchanged);
  });
  const recovered=await call('restore');
  await t.test('explicit isolated recovery returns all TGMD scores, cursor and original prepared command without touching originals',()=>{
    const {manifest,restored,expected}=recovered;
    check('ten new targets are independently verified',manifest.status==='VERIFIED'&&manifest.completedDatabases.length===10&&Object.keys(manifest.mapping).length===10&&Object.values(manifest.mapping).every(name=>name.startsWith('kdl-isolated-recovery-')&&!seeded.databases.includes(name)));
    assert.deepEqual(restored,expected);checks.push({name:'isolated workspace, outbox and conflict rows equal exact original values',passed:true});
    check('zero, one and missing remain distinct',restored.state.workspace.assessments[0].students[0].scores[0]===1&&restored.state.workspace.assessments[0].students[0].scores[1]===0&&restored.state.workspace.assessments[0].students[0].scores[2]===null);
    check('missing-observation reason survives in both workspace and the original pending request',restored.state.workspace.assessments[0].students[0].missing?.['2']==='missed-observation'&&restored.pending[0].body.payload.assessment.students[0].missing?.['2']==='missed-observation');
    check('scoring position and traversal order survive',restored.state.view.page==='score'&&restored.state.view.order==='skill'&&restored.state.workspace.assessments[0].students[0].cursor.skill===4&&restored.state.workspace.assessments[0].students[0].cursor.trial===1);
    check('prepared command keeps exact original identity and expected revision',restored.pending[0].status==='prepared'&&restored.pending[0].body.operationId==='fictional-backup-unsubmitted-score'&&restored.pending[0].body.expectedRevision===1);
    check('same operation returns the same verified namespace',recovered.repeated.namespaceId===manifest.namespaceId&&recovered.repeated.updatedAt===manifest.updatedAt);
    check('source databases and local metadata stay exact',recovered.unchanged);
    check('restored data stays quarantined',manifest.originalsModified===false&&manifest.metadataActivated===false&&manifest.runtimeStarted===false&&manifest.productionSelected===false&&manifest.plan.networkDispatchAllowed===false);
  });
  const final=await call('status');
  await t.test('backup inspection and recovery issue no transport or microphone action',()=>{
    check('all ten original database names remain present',final.originalNames.length===10&&final.unchanged);
    check('no network, microphone, external request or API dispatch',final.fetches===0&&final.microphones===0&&external.length===0&&!requests.some(row=>row.path.startsWith('/api/')||row.method!=='GET'));
    assert.deepEqual(errors,[]);
  });
});
