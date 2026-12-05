import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageJudgments, evidenceCoverage, coverageKey } from '../fusion/evidence-coverage.mjs';
import { initialGuidance, changeGuidance, guidanceTasks, observationClock, opportunityFor } from '../fusion/observation-guidance.mjs';
import { guidanceCatalog as catalog } from '../fusion/guidance-catalog.mjs';

const subjects = [{id:'s7',name:'7号'},{id:'s12',name:'12号'}], codes = catalog.indicators.map(i => i.id);
const judgment = (change = {}) => ({id:'j1',code:'U028',subjectId:'s7',valid:true,candidate:true,
  accepted:false,evidence:'determinable',use:'usable',direction:'support',external:'not_recorded',basis:'basis1',quote:'7号提醒同伴',...change});
const record = (change = {}) => ({id:'r1',sequence:1,subjectNames:['7号'],children:[],
  processing:{sourceReady:true,state:'needs_review',expectedIndicators:codes},
  coverageJudgments:codes.map(code => judgment({id:'j-'+code,code,candidate:code==='U028',basis:'b-'+code})),...change});
const view = (sourceRecords = [], change = {}) => ({subjects,sourceRecords,supportedIndicators:codes,progress:{syncState:'current',counts:{}},...change});
const cell = (coverage,code='U028',subjectId='s7') => coverage.cells.find(c => c.code === code && c.subjectId === subjectId);
const context = coverage => ({actor:'teacher',role:'teacher',subjects,ended:false,coverage});
function apply(state,command,coverage=evidenceCoverage(view()),now=1000) {return changeGuidance(state,{
  ...(command.type==='opportunity'?{checkedRestrictions:cell(coverage,command.code,command.subjectId)?.restrictedBasis||[]}:{}),
  ...command,expectedRevision:state.revision},context(coverage),now);}
function available(state,code='U028',subjectId='s7',status='AVAILABLE',now=1000) {return apply(state,{type:'opportunity',code,subjectId,status,reason:'已安排小组任务，交流机会可见'},undefined,now);}

test('catalog has 35 actual indicator IDs and task references, not guessed sequential codes',()=>{
  assert.equal(codes.length,35);assert.equal(new Set(codes).size,35);assert.ok(codes.includes('U038'));assert.ok(!codes.includes('U032'));
  for(const t of catalog.tasks)for(const code of t.relatedIndicatorIds)assert.ok(codes.includes(code));
});
test('source quotation and reviewed event identity are checked using Unicode code points',()=>{
  const s={protocol:'kdl.fusion.v1',event_id:'e1',class_id:'c1',record_id:'r1',source_revision:1,
    text_sha256:'sha',context_version:'v1',rule_hash:'rules',effective_text:'7号😀提醒',revoked:false};
  const j={...s,judgment_id:'j1',indicator_id:'U028',subject_id:'s7',answers:{q1:true},
    source_ref:{start:2,end:5,quote:'😀提醒',offset_unit:'unicode_code_points'},evaluation_use:'usable',evidence_status:'determinable',direction:'support',review_flags:[]};
  const result={source:s,history_complete:true,judgments:[j]};assert.equal(coverageJudgments(result)[0].valid,true);
  j.source_ref.end=6;assert.equal(coverageJudgments(result)[0].valid,false);
  j.source_ref.end=5;j.review={decision:'accept',source_event_id:'old',teacher_subject_id:'s12',version:1};
  assert.equal(coverageJudgments(result)[0].accepted,false);assert.equal(coverageJudgments(result)[0].subjectId,'s7');
  j.event_id='old';assert.equal(coverageJudgments(result)[0].valid,false);
});
test('four coverage states preserve context and never equate nomination with confirmation',()=>{
  const r=record(),v=view([r]);let c=evidenceCoverage(v);assert.equal(cell(c).state,'RELATED_ONLY');assert.equal(cell(c).candidateCount,1);
  const j=r.coverageJudgments.find(j=>j.code==='U028');j.accepted=true;
  c=evidenceCoverage(v);assert.equal(cell(c).state,'HAS_EVALUABLE_EVIDENCE');
  let state=apply(initialGuidance(),{type:'sufficient',subjectId:'s7',code:'U028',basis:cell(c).basis,reason:'本课多次情境已核对'},c);
  assert.equal(cell(evidenceCoverage(v,state)).state,'SUFFICIENT_EVIDENCE');
  j.use='context_only';j.direction='not_evaluable';
  c=evidenceCoverage(v,state);assert.equal(cell(c).state,'RELATED_ONLY');assert.equal(cell(c).contextCount,1);assert.equal(cell(c).staleSufficiency,true);
  assert.equal(cell(c,'U031').state,'NO_RELATED_RECORD');
});
test('split judgments count independently but original recording counts once',()=>{
  const one=record({id:'child1'}),two=record({id:'child2'});
  one.coverageJudgments.find(j=>j.code==='U028').accepted=true;two.coverageJudgments.find(j=>j.code==='U028').accepted=true;
  const c=evidenceCoverage(view([record({children:[one,two,one]})]));
  assert.equal(cell(c).relatedCount,1);assert.equal(cell(c).confirmedCount,2);
});
test('positive negative and neutral reviewed evidence qualify, not_evaluable does not',()=>{
  for(const direction of ['support','reverse','neutral','not_evaluable']) {
    const r=record();Object.assign(r.coverageJudgments.find(j=>j.code==='U028'),{accepted:true,direction});
    assert.equal(cell(evidenceCoverage(view([r]))).confirmedCount,direction==='not_evaluable'?0:1);
  }
});
test('pending audio, incomplete source, unknown attribution and old rule scope never claim absence',()=>{
  const cases=[view([],{progress:{syncState:'current',counts:{awaiting_text:1}}}),view([record({processing:null})]),
    view([record({subjectNames:[],coverageJudgments:[judgment({subjectId:null})]})]),view([],{supportedIndicators:['U031']}),
    view([],{progress:{syncState:'unavailable',counts:{}}})];
  for(const v of cases) {const c=cell(evidenceCoverage(v),'U030');assert.equal(c.label,'尚待确认是否涉及');}
});
test('invalid source, rejected association and revoked parent cannot contribute coverage',()=>{
  for(const change of [{valid:false},{rejected:true}]) {const r=record();Object.assign(r.coverageJudgments.find(j=>j.code==='U028'),change);
    assert.equal(cell(evidenceCoverage(view([r]))).relatedCount,0);}
  const r=record({revoked:true,children:[record()]});assert.equal(cell(evidenceCoverage(view([r]))).relatedCount,0);
});
test('a changed basis or removed source rolls sufficient down while other evidence remains',()=>{
  const r=record();r.coverageJudgments.find(j=>j.code==='U028').accepted=true;const v=view([r]);let c=evidenceCoverage(v);
  const state=apply(initialGuidance(),{type:'sufficient',subjectId:'s7',code:'U028',basis:cell(c).basis,reason:'已核对'},c);
  r.coverageJudgments.find(j=>j.code==='U028').basis='new-source-review';
  c=evidenceCoverage(v,state);assert.equal(cell(c).staleSufficiency,true);assert.equal(cell(c).state,'HAS_EVALUABLE_EVIDENCE');
  r.revoked=true;assert.equal(cell(evidenceCoverage(v,state)).state,'NO_RELATED_RECORD');
});
test('sufficiency rejects stale views, observer role, empty reasons and context-only evidence',()=>{
  const r=record();r.coverageJudgments.find(j=>j.code==='U028').accepted=true;const coverage=evidenceCoverage(view([r]));
  const s=initialGuidance(),cmd={type:'sufficient',subjectId:'s7',code:'U028',basis:cell(coverage).basis,reason:'已核对',expectedRevision:0};
  assert.throws(()=>changeGuidance(s,{...cmd,basis:['stale']},context(coverage)));
  assert.throws(()=>changeGuidance(s,cmd,{...context(coverage),role:'observer'}));
  assert.throws(()=>changeGuidance(s,{...cmd,reason:''},context(coverage)));
  assert.throws(()=>changeGuidance(s,cmd,context(evidenceCoverage(view()))));
});
test('unknown opportunity yields one conditional cue without inventing an opportunity or coverage',()=>{
  const c=evidenceCoverage(view()),s=apply(initialGuidance(),{type:'phase',phase:'P3'});
  const next=guidanceTasks(c,s,{now:2000});assert.equal(next.tasks.length,1);
  assert.equal(next.tasks[0].conditional,true);assert.match(next.tasks[0].action,/下一次/);
  assert.equal(opportunityFor(s,'s7',next.tasks[0].codes[0]).status,'UNKNOWN');
  assert.deepEqual(evidenceCoverage(view(),s).counts,c.counts);
  assert.equal(guidanceTasks(c,initialGuidance()).tasks.length,0);
});

test('phase changes expire transient opportunity and stage-only dismissal, but retain history',()=>{
  const c=evidenceCoverage(view());let s=apply(initialGuidance(),{type:'phase',phase:'P3'});s=available(s);
  const t=guidanceTasks(c,s).tasks[0];s=apply(s,{type:'dismiss',subjectId:t.subjectId,taskId:t.id},c);
  assert.ok(!guidanceTasks(c,s).candidates.some(v=>v.key===t.key));
  assert.equal(opportunityFor(s,'s7','U028').status,'AVAILABLE');
  s=apply(s,{type:'phase',phase:'P2'});assert.equal(opportunityFor(s,'s7','U028').status,'UNKNOWN');
  assert.ok(guidanceTasks(c,s).candidates.some(v=>v.key===t.key));assert.equal(s.history.length,4);
});

test('cue scope follows focus and indicator phase; communication does not imply condition changes',()=>{
  const c=evidenceCoverage(view());let s=apply(initialGuidance(),{type:'phase',phase:'P3'});
  s=apply(s,{type:'focus',codes:['U028','U017']});
  const next=guidanceTasks(c,s,{now:2000});assert.deepEqual(next.tasks[0].codes,['U028']);
  assert.ok(next.candidates.every(t=>!t.codes.includes('U030')&&!t.codes.includes('U017')));
  assert.match(next.tasks[0].action,/说了什么/);
});

test('skip rotates objects without altering opportunities or evidence and survives reload',()=>{
  const c=evidenceCoverage(view());let s=apply(initialGuidance(),{type:'phase',phase:'P3'});
  const t=guidanceTasks(c,s,{now:2000}).tasks[0],raw=JSON.stringify(c),opps=JSON.stringify(s.opportunities);
  s=apply(s,{type:'skip',taskId:t.id,subjectId:t.subjectId},c,2000);
  const next=guidanceTasks(c,structuredClone(s),{now:2001});assert.equal(next.tasks.length,1);
  assert.notEqual(next.tasks[0].subjectId,t.subjectId);assert.ok(!next.candidates.some(v=>v.key===t.key));
  assert.equal(JSON.stringify(s.opportunities),opps);assert.equal(JSON.stringify(c),raw);
});

test('less observed objects are preferred and a compound original is counted once',()=>{
  const r=record({children:[record({id:'a'}),record({id:'b'})]}),c=evidenceCoverage(view([r]));
  assert.equal(c.observationCounts.s7,1);assert.equal(c.observationCounts.s12,0);
  const s=apply(initialGuidance(),{type:'phase',phase:'P3'});
  assert.equal(guidanceTasks(c,s).tasks[0].subjectId,'s12');
});

test('related pending and confirmed evidence suppress only the relevant suggestions',()=>{
  let s=apply(initialGuidance(),{type:'phase',phase:'P3'});s=apply(s,{type:'focus',codes:['U028']});
  for(const accepted of [false,true]){
    const r=record();r.coverageJudgments.find(j=>j.code==='U028').accepted=accepted;
    const tasks=guidanceTasks(evidenceCoverage(view([r])),s).candidates;
    assert.ok(!tasks.some(t=>t.subjectId==='s7'));assert.ok(tasks.some(t=>t.subjectId==='s12'));
  }
  const pending=record({processing:{sourceReady:true,state:'queued',expectedIndicators:codes},coverageJudgments:[]});
  assert.ok(!guidanceTasks(evidenceCoverage(view([pending])),s).candidates.some(t=>t.subjectId==='s7'));
});

test('recording, ended class, pause and stale sync suppress suggestions',()=>{
  const s=apply(initialGuidance(),{type:'phase',phase:'P3'}),c=evidenceCoverage(view());
  for(const options of [{recording:true},{ended:true}])assert.equal(guidanceTasks(c,s,options).tasks.length,0);
  assert.equal(guidanceTasks(c,{...s,paused:true}).tasks.length,0);
  assert.equal(guidanceTasks({...c,syncCurrent:false},s).tasks.length,0);
});

test('cooldown pauses and returns only after ten active minutes',()=>{
  const c=evidenceCoverage(view([], {subjects:[subjects[0]]}));
  let s=apply(initialGuidance(),{type:'phase',phase:'P3'});s=apply(s,{type:'focus',codes:['U028']});
  const t=guidanceTasks(c,s,{now:1000}).tasks[0];s=apply(s,{type:'skip',taskId:t.id,subjectId:t.subjectId},c,1000);
  assert.equal(guidanceTasks(c,s,{now:5000}).tasks.length,0);
  s=apply(s,{type:'pause',paused:true},c,5000);const clock=observationClock(s,5000);
  assert.equal(observationClock(structuredClone(s),900000),clock);
  s=apply(s,{type:'pause',paused:false},c,900000);
  assert.equal(guidanceTasks(c,s,{now:900001}).tasks.length,0);
  assert.equal(guidanceTasks(c,s,{now:1600000}).tasks.length,1);
});

test('limiting context blocks conditional and stale AVAILABLE cues until explicitly rechecked',()=>{
  let s=apply(initialGuidance(),{type:'phase',phase:'P3'});s=apply(s,{type:'focus',codes:['U031']});
  const r=record();Object.assign(r.coverageJudgments.find(j=>j.code==='U031'),{
    candidate:true,accepted:true,use:'context_only',direction:'not_evaluable',external:'limits_attribution'});
  const c=evidenceCoverage(view([r],{subjects:[subjects[0]]}));assert.equal(cell(c,'U031').state,'RELATED_ONLY');
  assert.equal(guidanceTasks(c,s,{now:2000}).tasks.length,0);
  s=available(s,'U031');assert.equal(guidanceTasks(c,s,{now:2000}).tasks.length,0);
  s=apply(s,{type:'opportunity',subjectId:'s7',code:'U031',status:'AVAILABLE',reason:'当前正常参与条件已核对'},c);
  assert.equal(guidanceTasks(c,s,{now:2000}).tasks.length,1);
});

test('no-opportunity settings and class exclusion keep suppressing cues',()=>{
  const c=evidenceCoverage(view([], {subjects:[subjects[0]]}));
  let s=apply(initialGuidance(),{type:'phase',phase:'P3'});s=apply(s,{type:'focus',codes:['U028']});
  for(const status of ['NO_OPPORTUNITY_YET','FUTURE_PHASE','NOT_APPLICABLE','MISSED_OPPORTUNITY']){
    s=available(s,'U028','s7',status);assert.equal(guidanceTasks(c,s).tasks.length,0);
  }
});

test('restoring excluded suggestions changes only this stage and never changes source facts',()=>{
  const c=evidenceCoverage(view());let s=apply(initialGuidance(),{type:'phase',phase:'P3'});
  const t=guidanceTasks(c,s).tasks[0];s=apply(s,{type:'dismiss',subjectId:t.subjectId,taskId:t.id},c);
  s.dismissed.oldStage=s.epoch-1;const raw=JSON.stringify(c);
  s=apply(s,{type:'restoreSuggestions'},c);
  assert.ok(guidanceTasks(c,s).candidates.some(v=>v.key===t.key));assert.equal(s.dismissed.oldStage,s.epoch-1);
  assert.equal(JSON.stringify(c),raw);assert.deepEqual(s.sufficiency,{});assert.deepEqual(s.opportunities,{});
});

test('commands enforce revision, roster and reasons without mutating input or source',()=>{
  const s=initialGuidance(),before=JSON.stringify(s),c=evidenceCoverage(view());
  assert.throws(()=>changeGuidance(s,{type:'phase',phase:'P3',expectedRevision:9},context(c)));
  const started=apply(s,{type:'phase',phase:'P3'});
  assert.throws(()=>available(started,'U028','unknown'));assert.throws(()=>apply(started,{type:'opportunity',subjectId:'s7',code:'U028',status:'AVAILABLE',reason:''}));
  assert.equal(JSON.stringify(s),before);const r=view([record()]),raw=JSON.stringify(r);evidenceCoverage(r,started);assert.equal(JSON.stringify(r),raw);
});
test('a late limiting record cannot be silently acknowledged by an already-open opportunity form',()=>{
  let s=apply(initialGuidance(),{type:'phase',phase:'P3'});const r=record();
  Object.assign(r.coverageJudgments.find(j=>j.code==='U028'),{external:'limits_attribution',use:'context_only',accepted:true});
  const current=evidenceCoverage(view([r]));
  assert.throws(()=>apply(s,{type:'opportunity',subjectId:'s7',code:'U028',status:'AVAILABLE',reason:'此前填写的依据',checkedRestrictions:[]},current),/记录已更新/);
});
