import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createOnlineInterviewSync } from '../frontend-pilot/src/services/interview-sync.ts';
import { createFusionSync } from '../frontend-pilot/src/services/fusion-sync.ts';

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const locks=()=>{const held=new Set();return{held,async request(name,options,run){if(held.has(name))return run(null);held.add(name);try{return await run({name});}finally{held.delete(name);}}};};
const manager=locks();
const fixtureKey='__kdlNuxtSyncFixtures';globalThis[fixtureKey]={locks:manager};
const data=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const modules={};
for(const [kind,file] of [['material','m028-material-sync.test.mjs'],['interview','m028-interview-sync.test.mjs'],['fusion','m027-sync-coordinator.test.mjs']]){
  const sourceFile=new URL(file,import.meta.url);let source=await readFile(sourceFile,'utf8');
  source=source.replace("import test from 'node:test';",`import {test as register} from 'node:test';const test=(name,fn)=>register(${JSON.stringify('TS '+kind+' / ')}+name,fn);`);
  if(kind==='material')source=source.replace("import { createOnlineMaterialSync } from '../frontend/online-material-sync.js';",`import {createOnlineMaterialSync as typed} from '../frontend-pilot/src/services/material-sync.ts';const createOnlineMaterialSync=options=>typed({locks:globalThis.${fixtureKey}.locks,...options});`);
  if(kind==='interview'){
    source=source.replace("import { createOnlineInterviewSync, exportSharedInterview, interviewSyncPending } from '../frontend/online-interviews.js';",`import {createOnlineInterviewSync as typed,interviewSyncPending} from '../frontend-pilot/src/services/interview-sync.ts';import{exportSharedInterview}from'../frontend/online-interviews.js';const createOnlineInterviewSync=options=>typed({locks:globalThis.${fixtureKey}.locks,isCurrent:()=>globalThis.${fixtureKey}.actorCurrent?.()??true,...options});`);
    source=source.replace('assert.ok(creates.length >= 2);','assert.equal(creates.length,1);');
  }
  if(kind==='fusion')source=source.replace("import { createFusionSync } from '../fusion/sync-coordinator.mjs';",`import{createFusionSync as typed}from'../frontend-pilot/src/services/fusion-sync.ts';const createFusionSync=options=>typed({locks:globalThis.${fixtureKey}.locks,...options});`);
  source=source.replace(/from\s*(['"])(\.[^'"]+)\1/g,(_all,_quote,path)=>'from '+JSON.stringify(new URL(path,sourceFile).href));
  source+='\nexport {fixture'+(kind==='material'?',server,syncFor':kind==='fusion'?' as unused':'')+'};';
  if(kind==='fusion')source=source.replace('export {fixture as unused};','export {setup,record};');
  modules[kind]=await import(data(source));
}

test('TS material two live synchronizers serialize delivery and do not repeat committed binary or first-text requests',async()=>{
  const f=await modules.material.fixture(),ref=await f.capture();await f.transcript(ref);const remote=modules.material.server(f.contexts);
  const first=modules.material.syncFor(f,remote),second=modules.material.syncFor(f,remote);
  const result=await Promise.all([first.flush(),second.flush()]);assert.ok(result.every(s=>s.pendingCount===0));
  for(const suffix of ['source','audio','transcript'])assert.equal(remote.calls.filter(c=>c.method==='PUT'&&c.path.endsWith('/'+suffix)).length,1);
});
test('TS material actor change while acquiring CSRF sends no write and reports unknown remaining work',async()=>{
  const f=await modules.material.fixture();await f.capture();const remote=modules.material.server(f.contexts),csrf=deferred();let current=true,reads=0;
  const sync=modules.material.syncFor(f,remote,{isCurrent:()=>current,getCsrfToken:()=>{reads++;return csrf.promise;}});
  const work=sync.flush();while(!reads)await tick();current=false;csrf.resolve('test-csrf');const state=await work;
  assert.equal(remote.calls.filter(c=>c.method!=='GET').length,0);assert.notEqual(state.pendingCount,0);assert.equal(remote.materials.size,0);
});
test('TS material stopped upload never acknowledges its delayed success or schedules later payloads',async()=>{
  const f=await modules.material.fixture(),ref=await f.capture();await f.transcript(ref);const blocked=deferred();let received=false;
  const remote=modules.material.server(f.contexts,async({phase,action})=>{if(phase==='after'&&action==='audio'){received=true;await blocked.promise;}}),sync=modules.material.syncFor(f,remote);
  const work=sync.flush();while(!received)await tick();sync.stop();blocked.resolve();const state=await work;
  assert.equal(state.stopped,true);assert.notEqual(state.pendingCount,0);assert.equal(remote.calls.filter(c=>c.path.endsWith('/transcript')).length,0);
});
test('TS material no cross-tab synchronization authority keeps source pending without HTTP writes',async()=>{
  const f=await modules.material.fixture();await f.capture();const remote=modules.material.server(f.contexts),sync=modules.material.syncFor(f,remote,{locks:null});
  const state=await sync.flush();assert.equal(state.known,false);assert.equal(state.pendingCount,null);assert.equal(remote.calls.length,0);
});
test('TS interview account changes before CSRF resolution preserve exact original pending operation without a POST',async t=>{
  const f=await modules.interview.fixture(t),csrf=deferred();let current=true,asked=false;
  const sync=createOnlineInterviewSync({classId:f.classId,memberId:f.memberId,deviceId:f.deviceId,localSessionId:'local-a',locks:manager,isCurrent:()=>current,getCsrfToken:()=>{asked=true;return csrf.promise;},fetcher:async()=>{assert.fail('stale actor must not send HTTP');}});
  const work=sync.beforeRecord(f.session(),'segment-a',f.store,'capture-a'),failure=assert.rejects(work,{code:'INTERVIEW_SYNC_SCOPE_CHANGED'});
  while(!asked)await tick();const original=f.session().onlineSync.operations.create;current=false;csrf.resolve('other-account-csrf');await failure;
  assert.deepEqual(f.session().onlineSync.operations.create,original);assert.equal(original.done,false);sync.stop();
});
test('TS interview two explicit retries of the same failed provider job dispatch only one new provider attempt',async t=>{
  let paid=0;const f=await modules.interview.fixture(t,{classifier:{available:true,async classify(){paid++;if(paid===1)throw Error('synthetic failure');return{units:[]};}}});
  await f.start();const chunk=await f.chunk();const rules=await import('../fusion/interview-document.mjs');
  await f.setDocument(rules.appendInterviewTurn(f.session().document,await rules.manualInterviewTurn({id:'concurrent-retry',text:'虚构学生主动接应。',chunkIds:[chunk.id]})));
  await f.sync().flush(f.session(),f.store);await f.server.idle();assert.equal(paid,1);
  const first=f.sync(),second=f.resetSync();await Promise.allSettled([first.derive(f.session(),f.store,{turnId:'concurrent-retry',retry:true}),second.derive(f.session(),f.store,{turnId:'concurrent-retry',retry:true})]);
  await f.server.idle();assert.equal(paid,2);assert.equal(f.calls.filter(c=>c.command?.action==='classify').length,1);
});
test('TS interview stale delayed receipt cannot mark an operation done under another actor',async t=>{
  const f=await modules.interview.fixture(t),gate=deferred();let current=true,committed=false;
  f.intercept(async({phase,command})=>{if(phase==='after'&&command?.action==='create'){committed=true;await gate.promise;}});
  const source=globalThis[fixtureKey];source.actorCurrent=()=>current;
  const sync=f.resetSync();
  const work=sync.beforeRecord(f.session(),'segment-a',f.store,'capture-a');while(!committed)await tick();
  current=false;gate.resolve();await assert.rejects(work,{code:'INTERVIEW_SYNC_SCOPE_CHANGED'});assert.equal(f.session().onlineSync.operations.create.done,false);
  delete source.actorCurrent;
});
test('TS fusion simultaneous owners send the same committed source only once',async()=>{
  const f=await modules.fusion.setup('nuxt-sync-parallel');await f.sync.enable(f.binding);await modules.fusion.record(f.h);
  const other=createFusionSync({observation:f.h.service,derived:f.derived,transport:f.transport,locks:manager});
  const results=await Promise.all([f.sync.flush(f.h.sid),other.flush(f.h.sid)]);assert.equal(f.calls.length,1);assert.equal(results.reduce((sum,x)=>sum+x.delivered,0),1);
});
test('TS fusion actor change after remote commit keeps durable receipt pending and preserves event identity',async()=>{
  const f=await modules.fusion.setup('nuxt-sync-actor');await f.sync.enable(f.binding);await modules.fusion.record(f.h);let current=true;const submitted=[];
  const sync=createFusionSync({observation:f.h.service,derived:f.derived,locks:manager,isCurrent:()=>current,transport:{async postRecordEvents({events}){submitted.push(...events);current=false;return{receipts:events.map(e=>({event_id:e.event_id,accepted:true}))};}}});
  await assert.rejects(sync.flush(f.h.sid),{code:'FUSION_SCOPE_CHANGED'});assert.equal((await f.sync.status(f.h.sid)).pending,1);
  await f.sync.flush(f.h.sid);assert.equal(f.calls[0].events[0].event_id,submitted[0].event_id);
});
test('TS material native owner held by another tab prevents all delivery work without claiming zero pending',async()=>{
  const f=await modules.material.fixture();await f.capture();const remote=modules.material.server(f.contexts),gate=deferred();let held=false;
  const claim=manager.request('kdl-sync-v1:'+JSON.stringify(['materials','fictional-class','fictional-observer','online-fictional-session']),{},async()=>{held=true;await gate.promise;});
  while(!held)await tick();const state=await modules.material.syncFor(f,remote).flush();assert.equal(state.known,false);assert.equal(state.pendingCount,null);assert.equal(remote.calls.length,0);gate.resolve();await claim;
});
test('TS interview malformed saved action and foreign operation payload never send HTTP',async t=>{
  const f=await modules.interview.fixture(t);await f.start();const original=f.session();
  await f.store.updateSession(f.interviewId,current=>({...current,onlineSync:{...current.onlineSync,operations:{...current.onlineSync.operations,foreign:{operationId:'same-original-id',action:'deleteProfile',payload:{classId:f.classId,interviewId:f.interviewId},effect:null,done:false}}}}));
  const before=f.calls.length;await assert.rejects(f.sync().flush(f.session(),f.store),{code:'INTERVIEW_SYNC_JOURNAL'});assert.equal(f.calls.length,before);
  await f.store.updateSession(f.interviewId,()=>({...original,onlineSync:{...original.onlineSync,operations:{...original.onlineSync.operations,foreign:{operationId:'same-original-id',action:'classify',payload:{classId:'foreign-class',interviewId:f.interviewId,turnId:'some-turn'},effect:null,done:false}}}}));
  await assert.rejects(f.sync().flush(f.session(),f.store),{code:'INTERVIEW_SYNC_OPERATION'});assert.equal(f.calls.length,before);
});
