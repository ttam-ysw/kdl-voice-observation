import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer as httpServer} from 'node:http';
import {createRequire} from 'node:module';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const appRoot=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url);
const {chromium}=require(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
const protocol='kdl.tgmd.v1',copy=value=>JSON.parse(JSON.stringify(value));
const empty=()=>({protocol,revision:0,rosters:[],assessments:[]});
test('TGMD real IndexedDB: atomic saves, immutable recovery, coalescing, account and editor fencing',{timeout:120000},async t=>{
  const bundle=await build({entryPoints:[resolve(appRoot,'tests/fixtures/tgmd-browser-store-entry.ts')],bundle:true,format:'esm',platform:'browser',write:false,define:{'process.env.NODE_ENV':'"test"',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'}});
  const db=new Map(),receipts=new Map(),requests=[];let account='tgmd-test-offline',mode='offline',heldResponse;
  const holdNextResponse=path=>{let ready,release;const started=new Promise(done=>{ready=done;}),waiting=new Promise(done=>{release=done;});heldResponse={path,ready,waiting};return {started,release};};
  const deferResponse=(path,send)=>{if(heldResponse?.path!==path)return false;const held=heldResponse;heldResponse=undefined;held.ready();void held.waiting.then(send);return true;};
  const server=httpServer(async(req,res)=>{
    const path=new URL(req.url,'http://local.invalid').pathname;
    const send=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
    if(path==='/'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>TGMD isolated recovery checks</title>');return;}
    if(path==='/entry.js'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(bundle.outputFiles[0].text);return;}
    if(!path.startsWith('/api/')){res.writeHead(404);res.end();return;}
    if(mode==='offline'){req.socket.destroy();return;}
    if(path==='/api/online/session'){send({protocol:'kdl.online.v1',csrfToken:'fictional-tgmd-csrf',member:{id:account,displayName:'虚构评分员',role:'observer'}});return;}
    const workspace=db.get(account)??empty();db.set(account,workspace);
    if(path==='/api/tgmd/workspace'){const captured=copy(workspace);if(!deferResponse(path,()=>send(captured)))send(captured);return;}
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);requests.push({account,path,body:copy(body)});
    const key=account+':'+body.operationId,previous=receipts.get(key);
    if(path==='/api/tgmd/commands/reconcile'){
      if(previous&&JSON.stringify(previous.body)!==JSON.stringify(body)){send({ok:false,code:'TGMD_SIGNATURE',error:'原请求不匹配'},409);return;}
      const captured={ok:true,protocol,operationId:body.operationId,status:previous?'confirmed':'unknown',...(previous?{workspace:copy(previous.workspace)}:{})};if(!deferResponse(path,()=>send(captured)))send(captured);return;
    }
    if(previous){if(JSON.stringify(previous.body)!==JSON.stringify(body)){send({ok:false,code:'TGMD_SIGNATURE',error:'原请求不匹配'},409);return;}send({ok:true,protocol,operationId:body.operationId,workspace:previous.workspace});return;}
    if(mode==='forbidden'){send({ok:false,code:'TGMD_FORBIDDEN',error:'名单来源不匹配，未保存此请求'},403);mode='normal';return;}
    if(mode==='missing'){res.writeHead(200,{'content-type':'application/json'});res.end('{"incomplete":');mode='normal';return;}
    if(body.expectedRevision!==workspace.revision){send({ok:false,code:'TGMD_CONFLICT',error:'服务器已更新'},409);return;}
    const field=body.command==='saveRoster'?'rosters':'assessments',entity=copy(body.command==='saveRoster'?body.payload.roster:body.payload.assessment),index=workspace[field].findIndex(row=>row.id===entity.id);
    if(entity.version!==(index<0?0:workspace[field][index].version)){send({ok:false,code:'TGMD_CONFLICT',error:'记录版本已变化'},409);return;}
    entity.version++;if(body.command==='saveAssessment'){entity.createdAt=index<0?'2026-10-19T01:00:00.000Z':workspace[field][index].createdAt;entity.updatedAt='2026-10-19T02:00:00.000Z';entity.teacherName='虚构评分员';}
    if(index<0)workspace[field].push(entity);else workspace[field][index]=entity;workspace.revision++;
    receipts.set(key,{body:copy(body),workspace:copy(workspace)});
    if(mode==='lost'){res.writeHead(200,{'content-type':'application/json'});res.end('{"incomplete":');mode='normal';return;}
    send({ok:true,protocol,operationId:body.operationId,workspace});
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>{server.closeAllConnections();return new Promise(done=>server.close(done));});
  const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const context=await browser.newContext({serviceWorkers:'block'});t.after(()=>context.close());const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  async function setup(target,id){await target.goto(origin);await target.evaluate(async id=>{const {createPinia,setActivePinia,useTgmdStore}=await import('/entry.js');setActivePinia(createPinia());window.tgmd=useTgmdStore();await window.tgmd.open(id);},id);await target.waitForFunction(()=>!window.tgmd.syncing);}
  const read=()=>page.evaluate(()=>JSON.parse(JSON.stringify({workspace:tgmd.workspace,pending:tgmd.pending,syncLabel:tgmd.syncLabel,error:tgmd.error,readonly:tgmd.readonly,conflicts:tgmd.conflicts})));
  await setup(page,account);
  await page.evaluate(async()=>{window.roster={id:'tgmd-roster-fixture',ownerId:'tgmd-test-offline',version:0,schoolName:'虚构学校',className:'示例一班',students:[{id:'tgmd-student-fixture',name:'虚构学生',number:'001',sex:'unknown',birthDate:''}],archived:false};await tgmd.saveRoster(roster);await tgmd.saveRoster({...roster,className:'示例一班（修订）'});});
  await page.waitForFunction(()=>!tgmd.syncing);let state=await read();assert.equal(state.pending.length,2);assert.equal(state.workspace.revision,2);assert.equal(state.workspace.rosters[0].version,2);assert.equal(state.pending[0].body.expectedRevision,0);assert.equal(state.pending[0].body.payload.roster.version,0);assert.equal(state.pending[1].body.payload.roster.className,'示例一班（修订）');assert.equal(state.pending[1].body.expectedRevision,1);assert.equal(state.pending[1].body.payload.roster.version,1);const first=copy(state.pending[0]);
  await t.test('roster edits retain ordered operations so derived assessment versions match each server commit',()=>{});
  mode='lost';await page.evaluate(()=>tgmd.refresh({resume:true}));state=await read();assert.equal(state.pending[0].status,'uncertain');assert.deepEqual(state.pending[0].body,first.body);assert.equal(db.get(account).revision,1);
  await page.reload();await setup(page,account);state=await read();assert.equal(state.pending.length,0);assert.equal(state.workspace.revision,2);assert.equal(requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===first.body.operationId).length,1);
  await t.test('lost response reload reconciles exact original envelope once without duplicate write',()=>{});
  mode='missing';await page.evaluate(async()=>{await tgmd.saveRoster({...tgmd.workspace.rosters[0],className:'第二次修订'});});await page.waitForFunction(()=>!tgmd.syncing);state=await read();const unknown=copy(state.pending[0]);assert.equal(unknown.status,'uncertain');
  await page.evaluate(()=>tgmd.refresh());state=await read();assert.equal(state.pending.length,1);assert.deepEqual(state.pending[0].body,unknown.body);let writes=requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===unknown.body.operationId);assert.equal(writes.length,1);
  await page.evaluate(()=>tgmd.refresh({resume:true}));state=await read();assert.equal(state.pending.length,0);writes=requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===unknown.body.operationId);assert.equal(writes.length,2);assert.deepEqual(writes[0].body,writes[1].body);
  await t.test('unknown result only reconciles until teacher explicitly continues exact original data save',()=>{});
  const second=await context.newPage();await setup(second,account);assert.equal(await second.evaluate(()=>tgmd.readonly),true);assert.equal(await second.evaluate(async()=>{try{await tgmd.saveRoster({...tgmd.workspace.rosters[0],className:'禁止另一页覆盖'});return false;}catch{return true;}}),true);await second.close();
  await t.test('a second real tab is read-only while native editor lease is held',()=>{});
  mode='offline';await page.evaluate(async()=>{const {newAssessmentStudent}=await import('/entry.js');const r=tgmd.workspace.rosters[0],now='2026-10-19T00:00:00.000Z';await tgmd.saveAssessment({id:'tgmd-assessment-fixture',ownerId:r.ownerId,version:0,name:'虚构暂停恢复测评',date:'2026-10-19',rosterId:r.id,rosterVersion:r.version,students:r.students.map(newAssessmentStudent),status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:now,updatedAt:now});for(let n=0;n<100;n++){const row=JSON.parse(JSON.stringify(tgmd.workspace.assessments[0]));row.students[0].scores[n]=n%2;row.students[0].cursor={skill:12,trial:1};await tgmd.saveAssessment(row);}await tgmd.setView({page:'score',assessmentId:'tgmd-assessment-fixture',studentId:'tgmd-student-fixture',order:'skill'});});await page.waitForFunction(()=>!tgmd.syncing);state=await read();assert.equal(state.pending.length,1);assert.equal(state.workspace.assessments[0].students[0].scores.length,100);assert.equal(JSON.stringify(state.pending).length<12000,true);
  await page.reload();await setup(page,account);assert.deepEqual(await page.evaluate(()=>JSON.parse(JSON.stringify(tgmd.view))),{page:'score',assessmentId:'tgmd-assessment-fixture',studentId:'tgmd-student-fixture',order:'skill'});assert.equal((await read()).workspace.assessments[0].students[0].scores.filter(value=>value===1).length,50);
  await t.test('100 offline scores coalesce to bounded journal and reload restores score cursor and traversal',()=>{});
  const before=await read();const failure=await page.evaluate(async()=>{const original=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(names,mode,...rest){const tx=original.call(this,names,mode,...rest);if(this.name==='kdl-tgmd-v1'&&mode==='readwrite')queueMicrotask(()=>tx.abort());return tx;};try{await tgmd.saveAssessment({...JSON.parse(JSON.stringify(tgmd.workspace.assessments[0])),name:'不得显示已保存'});return false;}catch{return true;}finally{IDBDatabase.prototype.transaction=original;}});assert.equal(failure,true);assert.deepEqual((await read()).workspace,before.workspace);assert.deepEqual((await read()).pending,before.pending);
  await t.test('transaction abort never publishes an uncommitted score or save confirmation',()=>{});
  mode='normal';await page.evaluate(()=>tgmd.refresh({resume:true}));assert.equal((await read()).pending.length,0);assert.equal((await read()).workspace.assessments[0].createdAt,'2026-10-19T01:00:00.000Z');
  await t.test('a score saved during the preceding sync final workspace read is drained without a second user action',async()=>{
    const held=holdNextResponse('/api/tgmd/workspace');
    await page.evaluate(()=>{window.originalTailSync=tgmd.refresh();});await held.started;
    try{
      await page.evaluate(()=>{const assessment=JSON.parse(JSON.stringify(tgmd.workspace.assessments[0]));assessment.students[0].attendance='absent';return tgmd.saveAssessment(assessment);});
      const prepared=(await read()).pending[0];assert.equal(prepared.status,'prepared');assert.equal(prepared.body.payload.assessment.students[0].attendance,'absent');
      held.release();await page.evaluate(()=>window.originalTailSync);await page.waitForFunction(()=>!tgmd.syncing);
      assert.equal((await read()).pending.length,0,'the save wake must survive an already-active final GET');
      assert.equal(db.get(account).assessments[0].students[0].attendance,'absent');
      const sent=requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===prepared.body.operationId);assert.equal(sent.length,1);assert.deepEqual(sent[0].body,prepared.body);
    }finally{held.release();}
  });
  await t.test('a new prepared save wakes a busy unknown reconciliation without inheriting automatic replay permission or looping',async()=>{
    mode='missing';await page.evaluate(()=>tgmd.saveRoster({...tgmd.workspace.rosters[0],className:'未知回执保持原号'}));await page.waitForFunction(()=>!tgmd.syncing);
    const unknown=(await read()).pending[0];assert.equal(unknown.status,'uncertain');
    const held=holdNextResponse('/api/tgmd/commands/reconcile');await page.evaluate(()=>{window.originalUnknownSync=tgmd.refresh();});await held.started;
    const reconcilesBefore=requests.filter(row=>row.path==='/api/tgmd/commands/reconcile'&&row.body.operationId===unknown.body.operationId).length;
    try{
      await page.evaluate(()=>{const assessment=JSON.parse(JSON.stringify(tgmd.workspace.assessments[0]));assessment.students[0].attendance='present';return tgmd.saveAssessment(assessment);});
      const prepared=(await read()).pending.at(-1);assert.equal(prepared.status,'prepared');assert.notEqual(prepared.body.operationId,unknown.body.operationId);
      held.release();await page.evaluate(()=>window.originalUnknownSync);await page.waitForFunction(()=>!tgmd.syncing);
      const pending=(await read()).pending;assert.equal(pending.length,2);assert.deepEqual(pending[0].body,unknown.body);assert.deepEqual(pending[1].body,prepared.body);
      assert.equal(requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===unknown.body.operationId).length,1,'unknown is not posted again by the wake');
      assert.equal(requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===prepared.body.operationId).length,0,'new prepared work cannot bypass the unresolved head');
      assert.equal(requests.filter(row=>row.path==='/api/tgmd/commands/reconcile'&&row.body.operationId===unknown.body.operationId).length,reconcilesBefore+1,'one save wake causes one additional read-only pass, never an internal retry loop');
      const explicitGate=holdNextResponse('/api/tgmd/commands/reconcile');await page.evaluate(()=>{window.readOnlyUnknownSync=tgmd.refresh();});await explicitGate.started;
      try{await page.evaluate(()=>{window.explicitUnknownSync=tgmd.refresh({resume:true});});explicitGate.release();await page.evaluate(()=>Promise.all([window.readOnlyUnknownSync,window.explicitUnknownSync]));}finally{explicitGate.release();}
      assert.equal((await read()).pending.length,0,'explicit resume arriving during a read-only pass is consumed by the following pass');
      const retried=requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===unknown.body.operationId);assert.equal(retried.length,2);assert.deepEqual(retried[0].body,retried[1].body);
      assert.equal(requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===prepared.body.operationId).length,1);
    }finally{held.release();}
  });
  account='tgmd-test-other';await page.evaluate(()=>tgmd.open('tgmd-test-other'));await page.waitForFunction(()=>!tgmd.syncing);state=await read();assert.deepEqual(state.workspace.rosters,[]);assert.deepEqual(state.workspace.assessments,[]);assert.deepEqual(state.pending,[]);
  await t.test('account switch cannot expose another account workspace or enqueue its commands',()=>{});
  account='tgmd-test-offline';await page.evaluate(()=>tgmd.open('tgmd-test-offline'));await page.waitForFunction(()=>!tgmd.syncing);
  const beforeDenied=await read();mode='forbidden';await page.evaluate(()=>tgmd.saveRoster({...tgmd.workspace.rosters[0],className:'确定拒绝的来源修订'}));await page.waitForFunction(()=>!tgmd.syncing);state=await read();
  const rejected=copy(state.pending[0]);assert.equal(rejected.status,'conflict');assert.equal(state.syncLabel.includes('版本冲突'),true);assert.equal(state.pending[0].error,'名单来源不匹配，未保存此请求');
  const sent=requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===rejected.body.operationId);assert.equal(sent.length,1);assert.deepEqual(sent[0].body,rejected.body);
  await page.evaluate(()=>tgmd.refresh());assert.equal(requests.filter(row=>row.path==='/api/tgmd/commands'&&row.body.operationId===rejected.body.operationId).length,1);assert.equal((await read()).pending[0].status,'conflict');
  await page.evaluate(()=>tgmd.useServerVersion());state=await read();assert.equal(state.pending.length,0);assert.equal(state.conflicts.length,1);assert.deepEqual(state.conflicts[0].pending[0].body,rejected.body);assert.equal(state.conflicts[0].state.workspace.rosters[0].className,'确定拒绝的来源修订');assert.deepEqual(state.workspace,beforeDenied.workspace);
  await page.evaluate(()=>tgmd.saveRoster({...tgmd.workspace.rosters[0],className:'显式核对后继续编辑'}));await page.waitForFunction(()=>!tgmd.syncing);state=await read();assert.equal(state.pending.length,0);assert.equal(state.workspace.rosters[0].className,'显式核对后继续编辑');assert.deepEqual(state.conflicts[0].pending[0].body,rejected.body);
  await t.test('deterministic domain 403 preserves the original conflict archive and never loops as unknown or auto-replays',()=>{});
  await page.evaluate(()=>tgmd.close());
  assert.equal(errors.length,0,errors.join('\n'));
});
