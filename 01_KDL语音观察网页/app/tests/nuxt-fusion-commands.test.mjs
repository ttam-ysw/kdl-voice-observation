import test from 'node:test';
import assert from 'node:assert/strict';
import { createDurableFusionApi } from '../frontend-pilot/src/services/fusion-commands.ts';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
import { FUSION_EVENT_KEYS } from '../fusion/source-event.mjs';
const protocol='kdl.fusion.v1',actorId='teacher-fictional',classId='class-fictional',recordId='record-fictional',eventId='event-fictional',judgmentId='judgment-fictional';
const splitInput={classId,recordId,expectedEventId:eventId,expectedVersion:0,kind:'omitted_subject',units:[],checks:{missingSubject:false,suspectedAsrError:false,multipleSubjects:false},subjectId:'student-fictional'};
const reviewInput={classId,judgmentId,expectedEventId:eventId,expectedReviewVersion:0,decision:'accept',teacherDirection:'support',teacherSubjectId:'student-fictional'};
const expectedSources=[{recordId,eventId,sourceRevision:1}];
function fixture(){
 const journal=createMemoryCommandJournal(),calls=[],record={protocol,class_id:classId,record_id:recordId,event_id:eventId,source_revision:1,history_complete:true,analysis_state:'needs_review',derived_from:null,split:null,children:[],judgments:[{judgment_id:judgmentId,indicator_id:'U001',subject_id:null,review_version:0,review:null}]};
 const f={journal,calls,record,current:true,closed:false,role:'teacher',lose:null,denyReads:false,sourceEvent:eventId};
 const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
 f.fetcher=async(path,init)=>{
  const body=init.body?JSON.parse(init.body):undefined;calls.push({path,method:init.method,body});
  if(init.method==='GET'){
   if(f.denyReads)return json({error:{code:'DENIED'}},403);
   if(path.endsWith('/sources'))return json({protocol,classId,sources:[{recordId,eventId:f.sourceEvent,sourceRevision:1,localSessionId:'local-fictional',historyComplete:true}]});
   if(path.endsWith('/records/'+recordId))return json(record);
   return json({protocol,classId,role:f.role,localSessionId:'local-fictional',contextVersion:'context',ruleHash:'a'.repeat(64),dataClass:'fictional',closed:f.closed,observerCount:1});
  }
  let kind,result;
  if(path.endsWith('/split')){kind='split';record.split={...body,version:1,eventId,actorId,automatic:false,stale:false};delete record.split.protocol;result=record;}
  else if(path.endsWith('/review')){kind='review';const review={teacher_subject_id:body.teacherSubjectId??null,decision:body.decision,teacher_direction:body.teacherDirection,actor_id:actorId,source_event_id:eventId,version:1};record.judgments[0].review=review;record.judgments[0].review_version=1;result={protocol,judgment_id:judgmentId,review,review_version:1};}
  else if(path.endsWith('/close')){kind='close';f.closed=true;result={protocol,classId,closed:true,recordCount:1,analysisPending:0};}
  else return json({protocol,receipts:[]});
  f.onWrite?.(kind,body);if(f.lose===kind){f.lose=null;throw Error('fictional lost committed response');}return json(result);
 };
 f.api=()=>createDurableFusionApi({actorId,role:'admin',csrfToken:()=> 'ephemeral-only',isCurrent:()=>f.current,fetcher:f.fetcher,journal});
 f.writes=()=>calls.filter(call=>call.method!=='GET');f.rows=()=>[...journal.state.rows.values()];return f;
}

test('durable split freezes exact original online JSON and fences stale repeated input across factories',async()=>{
 const f=fixture(),input=structuredClone(splitInput);f.onWrite=()=>{input.checks.missingSubject=true;};
 const result=await f.api().split(input);assert.equal(result.split.version,1);assert.equal(f.writes().length,1);
 assert.deepEqual(f.writes()[0].body,{protocol,...Object.fromEntries(Object.entries(splitInput).filter(([key])=>!['classId','recordId'].includes(key)))});
 assert.equal(Object.hasOwn(f.writes()[0].body,'operationId'),false);assert.deepEqual(f.journal.state.commits.map(row=>row.status),['prepared','attempted','confirmed']);
 await assert.rejects(f.api().split(structuredClone(splitInput)),{code:'FUSION_COMMAND_CONFIRMED'});assert.equal(f.writes().length,1);
 assert(!JSON.stringify(f.rows()).includes('ephemeral-only'));
});

test('lost committed split response recovers by GET with exact source, actor, version and effects without another write',async()=>{
 const f=fixture();f.lose='split';await assert.rejects(f.api().split(splitInput));const id=f.rows()[0].operationId;assert.equal(f.rows()[0].status,'unknown');
 const result=await f.api().split(splitInput);assert.equal(result.split.version,1);assert.equal(f.rows()[0].status,'confirmed');assert.equal(f.rows()[0].operationId,id);assert.equal(f.writes().length,1);
});

test('a larger split version, foreign actor, changed effect or changed source never proves the unknown write succeeded',async()=>{
 for(const corrupt of [split=>split.version=2,split=>split.actorId='another-teacher',split=>split.subjectId='other-student',split=>split.eventId='another-event']){
  const f=fixture();f.lose='split';await assert.rejects(f.api().split(splitInput));corrupt(f.record.split);await assert.rejects(f.api().split(splitInput),{code:'FUSION_COMMAND_UNKNOWN'});assert.equal(f.rows()[0].status,'unknown');assert.equal(f.writes().length,1);
 }
});

test('review reconciliation checks the original judgment, source and all saved teacher choices',async()=>{
 const f=fixture();f.lose='review';await assert.rejects(f.api().review(reviewInput));const original=f.rows()[0].operationId;
 const result=await f.api().review(reviewInput);assert.equal(result.review.source_event_id,eventId);assert.equal(f.rows()[0].operationId,original);assert.equal(f.rows()[0].status,'confirmed');assert.equal(f.writes().length,1);
 assert.deepEqual(f.writes()[0].body,{protocol,expectedEventId:eventId,expectedReviewVersion:0,decision:'accept',teacherDirection:'support',teacherSubjectId:'student-fictional'});
 for(const corrupt of [review=>review.version=2,review=>review.actor_id='another-teacher',review=>review.teacher_direction='reverse']){
  const g=fixture();g.lose='review';await assert.rejects(g.api().review(reviewInput));corrupt(g.record.judgments[0].review);await assert.rejects(g.api().review(reviewInput),{code:'FUSION_COMMAND_UNKNOWN'});assert.equal(g.writes().length,1);
 }
});

test('unknown close only settles when the class is closed with exactly the original source snapshot',async()=>{
 const f=fixture();f.lose='close';await assert.rejects(f.api().close({classId,expectedSources}));
 const saved=await f.api().close({classId,expectedSources});assert.equal(saved.closed,true);assert.equal(saved.recordCount,1);assert.equal(Object.hasOwn(saved,'analysisPending'),false);assert.equal(f.writes().length,1);assert.equal(f.rows()[0].status,'confirmed');
 const changed=fixture();changed.lose='close';await assert.rejects(changed.api().close({classId,expectedSources}));changed.sourceEvent='changed-event';await assert.rejects(changed.api().close({classId,expectedSources}),{code:'FUSION_COMMAND_UNKNOWN'});assert.equal(changed.rows()[0].status,'unknown');assert.equal(changed.writes().length,1);
});

test('journal prepare/attempt failures prevent writes; lost local confirmation recovers without resending',async()=>{
 for(const phase of ['prepare','attempted']){const f=fixture();if(phase==='prepare')f.journal.state.failPrepare=true;else f.journal.state.failCommit=status=>status===phase;await assert.rejects(f.api().split(splitInput));assert.equal(f.writes().length,0);}
 const f=fixture();f.journal.state.failCommit=status=>status==='confirmed';await assert.rejects(f.api().split(splitInput));assert.equal(f.writes().length,1);f.journal.state.failCommit=null;await f.api().split(splitInput);assert.equal(f.writes().length,1);assert.equal(f.rows()[0].status,'confirmed');
});

test('permission loss during proof reads preserves an unknown sent command and never retries it',async()=>{
 const f=fixture();f.onWrite=()=>{f.denyReads=true;};await assert.rejects(f.api().split(splitInput));assert.equal(f.rows()[0].status,'unknown');assert.equal(f.writes().length,1);
 await assert.rejects(f.api().split(splitInput));assert.equal(f.rows()[0].status,'unknown');assert.equal(f.writes().length,1);
 const noOwner=fixture();noOwner.role='observer';await assert.rejects(noOwner.api().split(splitInput),{status:403});assert.equal(noOwner.writes().length,0);assert.equal(noOwner.rows().length,0);
});

test('two durable factories share one in-flight owner, and source-event delivery keeps only the existing outbox',async()=>{
 const f=fixture();const result=await Promise.allSettled([f.api().split(splitInput),f.api().split(splitInput)]);assert.equal(result.filter(row=>row.status==='fulfilled').length,1);assert.equal(f.writes().length,1);
 const event=Object.fromEntries(FUSION_EVENT_KEYS.map(key=>[key,'fixture']));Object.assign(event,{protocol,class_id:classId,data_class:'fictional'});
 await f.api().postRecordEvents({classId,events:[event]});assert.equal(f.rows().length,1);assert.equal(f.writes().length,2);
});

test('an explicit unattempted saved command can continue with the original identity after storage recovers',async()=>{
 const f=fixture();f.journal.state.failCommit=status=>status==='attempted';await assert.rejects(f.api().split(splitInput));const id=f.rows()[0].operationId;assert.equal(f.rows()[0].status,'prepared');f.journal.state.failCommit=null;
 await f.api().split(splitInput);assert.equal(f.rows()[0].operationId,id);assert.equal(f.rows()[0].status,'confirmed');assert.equal(f.writes().length,1);
});

test('automatic preparation preserves the Python no-op for a current manual plan without taking another command slot',async()=>{
 const f=fixture();f.record.split={kind:'omitted_subject',units:[],checks:splitInput.checks,automatic:false,subjectId:'student-fictional',version:3,eventId,actorId,stale:false};
 const saved=await f.api().split({...splitInput,automatic:true});assert.equal(saved.split.version,3);assert.equal(f.writes().length,0);assert.equal(f.rows().length,0);
});
