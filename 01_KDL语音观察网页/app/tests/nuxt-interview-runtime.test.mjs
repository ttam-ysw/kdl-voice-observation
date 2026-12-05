import test from 'node:test';
import assert from 'node:assert/strict';
import { createInterviewRuntime } from '../frontend-pilot/src/services/interview-runtime.ts';

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function repository(scope){let closes=0;return{scope,get closes(){return closes;},async get(){assert.equal(closes,0,'unique source connection is still open');return null;},async list(){assert.equal(closes,0);return[];},async saveSession(){},async updateSession(){},async getChunks(){return[];},async appendChunk(){},close(){closes++;}};}
function fixture({gate,failFirst=false,wrongScope=false}={}){
  const stores=[],recorders=[];let opens=0;
  const runtime=createInterviewRuntime({async openRepository(options){opens++;if(gate)await gate.promise;if(failFirst&&opens===1)throw Error('synthetic opening failure');const store=repository(wrongScope?'foreign-scope':options.scope);stores.push(store);return store;},createRecorder(options){
    const state={sessionId:options.sessionId,phase:'idle',session:null,durationMs:0,durableDurationMs:0,error:null,pendingCount:0,savedChunkCount:0,activeSegmentId:null,transcriptionStatus:'not_connected',canRetrySave:false,durationMethod:'capture_clock',disposed:false};
    const recorder={state,store:options.store,retries:0,snapshot:()=>({...state}),async start(){state.phase='recording';return this.snapshot();},async resume(){return this.start();},async pause(){state.phase='paused';return this.snapshot();},async stop(){state.phase='stopped';return this.snapshot();},async recover(){return this.snapshot();},async retrySave(){this.retries++;await options.store.get(options.sessionId);state.pendingCount=0;state.canRetrySave=false;state.phase='paused';return this.snapshot();},async dispose(){state.disposed=true;if(state.phase==='recording')state.phase='interrupted';return this.snapshot();},getSegments:async()=>[],exportPending:()=>[],subscribe:()=>()=>{}};
    recorders.push(recorder);return recorder;
  }});
  return{...runtime,stores,recorders,opens:()=>opens};
}

test('interview runtime concurrent same-source opening shares one database connection and closes after the final facade',async()=>{
  const gate=deferred(),r=fixture({gate}),first=r.openCollectionInterviewStore({scope:'local:class-a'}),second=r.openCollectionInterviewStore({scope:'local:class-a'});
  await tick();assert.equal(r.opens(),1);gate.resolve();const[a,b]=await Promise.all([first,second]);
  assert.notEqual(a,b);a.close();a.close();assert.equal(r.stores[0].closes,0);await b.list();b.close();assert.equal(r.stores[0].closes,1);
});
test('interview runtime rejects invalid and mismatched scopes before sharing any retained connection',async()=>{
  const r=fixture();await assert.rejects(r.openCollectionInterviewStore({scope:''}),/INTERVIEW_STORAGE_UNAVAILABLE/);assert.equal(r.opens(),0);
  const wrong=fixture({wrongScope:true});await assert.rejects(wrong.openCollectionInterviewStore({scope:'local:class-a'}),/INTERVIEW_RUNTIME_SCOPE_CONFLICT/);assert.equal(wrong.stores[0].closes,1);
});
test('interview runtime same scope with a different database or factory is refused during opening and after opening',async()=>{
  const gate=deferred(),r=fixture({gate}),factory={},pending=r.openCollectionInterviewStore({scope:'online:class-a:member-a',factory,name:'one'});
  await assert.rejects(r.openCollectionInterviewStore({scope:'online:class-a:member-a',factory:{},name:'one'}),/INTERVIEW_RUNTIME_SOURCE_CONFLICT/);
  await assert.rejects(r.openCollectionInterviewStore({scope:'online:class-a:member-a',factory,name:'other'}),/INTERVIEW_RUNTIME_SOURCE_CONFLICT/);
  gate.resolve();const store=await pending;
  await assert.rejects(r.openCollectionInterviewStore({scope:'online:class-a:member-a',factory,name:'other'}),/INTERVIEW_RUNTIME_SOURCE_CONFLICT/);
  assert.equal(r.opens(),1);store.close();
});
test('interview runtime failed shared opening clears only its own request and allows a later clean open',async()=>{
  const gate=deferred(),r=fixture({gate,failFirst:true}),a=r.openCollectionInterviewStore({scope:'local:class-a'}),b=r.openCollectionInterviewStore({scope:'local:class-a'});
  const failures=Promise.allSettled([a,b]);await tick();gate.resolve();assert.ok((await failures).every(value=>value.status==='rejected'));assert.equal(r.opens(),1);
  const next=await r.openCollectionInterviewStore({scope:'local:class-a'});assert.equal(r.opens(),2);next.close();assert.equal(r.stores[0].closes,1);
});
test('interview runtime active owner cannot be replaced by a second recorder under another facade',async()=>{
  const r=fixture(),a=await r.openCollectionInterviewStore({scope:'local:class-a'}),b=await r.openCollectionInterviewStore({scope:'local:class-a'});
  const recorder=r.createCollectionInterviewRecorder({store:a,sessionId:'interview-a'});await recorder.start();
  assert.throws(()=>r.createCollectionInterviewRecorder({store:b,sessionId:'interview-a'}),/仍在保存/);assert.equal(r.recorders.length,1);
  await recorder.dispose();a.close();b.close();assert.equal(r.stores[0].closes,1);
});
test('interview runtime discarded view retains its exact disposed pending recorder and sole database connection',async()=>{
  const r=fixture(),a=await r.openCollectionInterviewStore({scope:'local:class-a'}),recorder=r.createCollectionInterviewRecorder({store:a,sessionId:'interview-a'});
  recorder.state.pendingCount=2;recorder.state.canRetrySave=true;recorder.state.phase='save_failed';await recorder.dispose();a.close();assert.equal(r.stores[0].closes,0);
  const b=await r.openCollectionInterviewStore({scope:'local:class-a'}),reattached=r.createCollectionInterviewRecorder({store:b,sessionId:'interview-a'});
  assert.equal(reattached,recorder);assert.equal(r.opens(),1);assert.equal(r.recorders.length,1);
  await reattached.retrySave();assert.equal(reattached.retries,1);assert.equal(r.stores[0].closes,0);
  const fresh=r.createCollectionInterviewRecorder({store:b,sessionId:'interview-a'});assert.notEqual(fresh,recorder);assert.equal(r.recorders.length,2);
  await fresh.dispose();b.close();assert.equal(r.stores[0].closes,1);
});
test('interview runtime same interview id in another scope cannot receive a retained private tail',async()=>{
  const r=fixture(),a=await r.openCollectionInterviewStore({scope:'online:class-a:member-a'}),original=r.createCollectionInterviewRecorder({store:a,sessionId:'shared-id'});
  original.state.pendingCount=1;original.state.canRetrySave=true;original.state.phase='save_failed';await original.dispose();a.close();
  const b=await r.openCollectionInterviewStore({scope:'online:class-b:member-b'}),foreign=r.createCollectionInterviewRecorder({store:b,sessionId:'shared-id'});
  assert.notEqual(foreign,original);assert.equal(foreign.snapshot().pendingCount,0);assert.equal(r.stores[0].closes,0);
  await foreign.dispose();b.close();assert.equal(r.stores[1].closes,1);assert.equal(r.stores[0].closes,0);
  await original.retrySave();assert.equal(r.stores[0].closes,1);assert.equal(r.stores[1].closes,1);
});
test('interview runtime rejects a closed or foreign facade even when the scope text matches',async()=>{
  const r=fixture(),a=await r.openCollectionInterviewStore({scope:'local:class-a'}),b=await r.openCollectionInterviewStore({scope:'local:class-a'});
  a.close();assert.throws(()=>r.createCollectionInterviewRecorder({store:a,sessionId:'interview-a'}),/INTERVIEW_RUNTIME_CONNECTION_CLOSED/);
  assert.throws(()=>r.createCollectionInterviewRecorder({store:{...b},sessionId:'interview-a'}),/INTERVIEW_RUNTIME_CONNECTION_CLOSED/);
  assert.equal(r.recorders.length,0);b.close();assert.equal(r.stores[0].closes,1);
});
test('interview runtime a late old dispose cannot collect the replacement active recorder',async()=>{
  const r=fixture(),a=await r.openCollectionInterviewStore({scope:'local:class-a'}),old=r.createCollectionInterviewRecorder({store:a,sessionId:'interview-a'});
  await old.dispose();const next=r.createCollectionInterviewRecorder({store:a,sessionId:'interview-a'});await next.start();a.close();await old.dispose();
  assert.equal(r.stores[0].closes,0);await next.dispose();assert.equal(r.stores[0].closes,1);
});
