import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineGuidanceView, validateOnlineGuidance } from '../frontend-pilot/src/services/online-guidance-view.ts';
import { createGuidanceCommands } from '../frontend-pilot/src/services/guidance-commands.ts';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
const copy=value=>structuredClone(value),deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const nextTurn=()=>new Promise(resolve=>setTimeout(resolve,0));
function fixture() {
  let member={id:'actor',role:'observer',displayName:'虚构观察员'},classroom={id:'class-a',members:[{memberId:'actor',stage:'P2',observation:{state:'observing'}}],assignments:[{studentId:'student-a',memberId:'actor'}],indicatorIds:['T01']};
  let active=true,recording=false,visible=true,pending=false,next=null,notices=0;
  const calls=[],packet=(question='虚构基础提示')=>({schema:'kdl.guidance.v1',classId:'class-a',memberId:'actor',state:{status:'completed',current:{question,condition:'若真实发生再记录',source_refs:[]}},context:{phase:'P2',scope:{subjectIds:['student-a']},coverage:[{subjectId:'student-a',involved:1,planned:2,pending:1}]},job:null});
  const commands={hasPending:()=>pending,request:async(action,control)=>{calls.push({action,control});return next ? next.promise : packet();}};
  const model=createOnlineGuidanceView({commands,getClassroom:()=>classroom,getMember:()=>member,isCurrent:()=>active,isBusy:()=>recording,isVisible:()=>visible,notify(){notices++;}});
  return{model,calls,packet,commands,get notices(){return notices;},set active(v){active=v;},set recording(v){recording=v;},set visible(v){visible=v;},set pending(v){pending=v;},set next(v){next=v;},set member(v){member=v;},set classroom(v){classroom=v;},get classroom(){return classroom;}};
}
test('guidance view is inert, accepts one current suggestion and never announces the initial hint',async()=>{
  const f=fixture();assert.equal(f.calls.length,0);await f.model.read();assert.equal(f.calls[0].action,null);assert.equal(f.model.snapshot().value.state.current.question,'虚构基础提示');assert.equal(f.notices,0);f.model.destroy();
});
test('concurrent background refreshes coalesce to one read without a second paid action',async()=>{
  const f=fixture(),gate=deferred();f.next=gate;const first=f.model.refresh();await f.model.refresh();await f.model.refresh();assert.equal(f.calls.length,1);assert.equal(f.calls[0].action,'refresh');f.next=null;gate.resolve(f.packet());await first;await nextTurn();assert.deepEqual(f.calls.map(row=>row.action),['refresh',null]);f.model.destroy();
});
test('recording freezes the visible hint and suppresses sound until the next explicit render',async()=>{
  const f=fixture();await f.model.read();f.recording=true;const gate=deferred();f.next=gate;const second=f.model.read();gate.resolve(f.packet('新的提醒'));await second;
  assert.equal(f.model.snapshot().value.state.current.question,'虚构基础提示');assert.equal(f.notices,0);f.recording=false;f.model.render();assert.equal(f.model.snapshot().value.state.current.question,'新的提醒');f.model.destroy();
});
test('a new hint may notify once, while hidden views cannot notify',async()=>{
  const f=fixture();await f.model.read();const gate=deferred();f.next=gate;const second=f.model.read();gate.resolve(f.packet('新提示'));await second;assert.equal(f.notices,1);
  const hidden=deferred();f.next=hidden;f.visible=false;const third=f.model.read();hidden.resolve(f.packet('后台提示'));await third;assert.equal(f.notices,1);f.model.destroy();
});
test('late account, role, assignment or stage results never project into the replacement screen',async()=>{
  for(const change of [f=>{f.member={id:'other',role:'observer',displayName:'另一人'};},f=>{f.member={id:'actor',role:'admin',displayName:'原人改权限'};},f=>{f.classroom={...f.classroom,assignments:[]};},f=>{f.classroom={...f.classroom,members:[{memberId:'actor',stage:'P3',observation:{state:'observing'}}]};}]){
    const f=fixture(),gate=deferred();f.next=gate;const work=f.model.refresh();change(f);gate.resolve(f.packet('不得显示'));await work;assert.equal(f.model.snapshot().value,null);assert.equal(f.notices,0);f.model.destroy();
  }
});
test('pending or unknown task forces a read and never accepts another generation',async()=>{
  const f=fixture();f.pending=true;await f.model.request('next');assert.equal(f.calls[0].action,null);assert.match(f.model.snapshot().error,/上次提交/);
  f.pending=false;const gate=deferred();f.next=gate;const work=f.model.read();const value=f.packet();value.state.status='outcome_unknown';gate.resolve(value);await work;f.next=null;await f.model.refresh();assert.equal(f.calls.at(-1).action,null);f.model.destroy();
});
test('explicit permission denial clears existing evidence and failed retry is not submitted without retryAllowed',async()=>{
  const f=fixture();await f.model.read();const gate=deferred();f.next=gate;const work=f.model.read();gate.reject(Object.assign(Error('permission gone'),{status:403}));await work;assert.equal(f.model.snapshot().value,null);assert.equal(f.model.snapshot().denied,true);
  const count=f.calls.length;await f.model.request('retry');assert.equal(f.calls.length,count);f.model.destroy();
});
test('destroy aborts the in-flight request, stops notifications and ignores a late successful result',async()=>{
  const f=fixture(),gate=deferred();f.next=gate;const work=f.model.refresh();f.model.destroy();assert.equal(f.calls[0].control.signal.aborted,true);gate.resolve(f.packet());await work;assert.equal(f.model.snapshot().value,null);assert.equal(f.notices,0);
});
test('runtime guidance projection rejects foreign sources and malformed quotes instead of displaying them',()=>{
  const f=fixture();assert.throws(()=>validateOnlineGuidance({...f.packet(),memberId:'other'},'class-a','actor'),{code:'GUIDANCE_INVALID_RESPONSE'});
  const value=f.packet();value.state.current.source_refs=[{quote:'不得伪造',record_id:'r',raw_revision:1,start:5,end:2}];assert.throws(()=>validateOnlineGuidance(value,'class-a','actor'),{code:'GUIDANCE_INVALID_RESPONSE'});f.model.destroy();
});
test('Vue reminder model uses the existing durable owner: lost paid response only reads after reconstruction',async()=>{
  const journal=createMemoryCommandJournal(),calls=[];let job=null,drop=true;
  const member={id:'actor',role:'observer',displayName:'虚构观察员'},classroom={id:'class-a',members:[{memberId:'actor',stage:'P2',observation:{state:'observing'}}],assignments:[{studentId:'student-a',memberId:'actor'}],indicatorIds:['T01']};
  const packet=()=>({schema:'kdl.guidance.v1',classId:'class-a',memberId:'actor',state:{status:job?.status??'system'},context:{binding:'scope-a',phase:'P2',scope:{subjectIds:['student-a']}},job:copy(job)});
  const fetcher=async(path,init)=>{calls.push({path,method:init.method,body:init.body});if(init.method==='GET')return Response.json(packet());job={id:'only-paid-job',binding:'scope-a',status:'completed'};if(drop)throw Error('fictional response lost');return Response.json(packet());};
  const create=()=>createOnlineGuidanceView({commands:createGuidanceCommands({classId:'class-a',getMember:()=>member,getCsrfToken:()=> 'memory-only-token',fetcher,journal}),getClassroom:()=>classroom,getMember:()=>member,isCurrent:()=>true,isBusy:()=>false});
  const first=create();await first.refresh();first.destroy();assert.equal(calls.filter(row=>row.method==='POST').length,1);const original=[...journal.state.rows.values()][0];assert.equal(original.status,'unknown');
  drop=false;const second=create();await second.refresh();assert.equal(calls.filter(row=>row.method==='POST').length,1);assert.equal(journal.state.rows.get(original.id).operationId,original.operationId);assert.equal(journal.state.rows.get(original.id).status,'confirmed');second.destroy();
});
