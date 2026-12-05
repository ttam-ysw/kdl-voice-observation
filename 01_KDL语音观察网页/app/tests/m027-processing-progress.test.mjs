import test from 'node:test';
import assert from 'node:assert/strict';
import { classroomProcessingProgress } from '../fusion/processing-progress.mjs';

const subjects = [{id:'s7',name:'7号'},{id:'s12',name:'12号'}];
const indicators = Array.from({length:35},(_,i)=>'U'+String(i+1).padStart(3,'0'));
const row = (id, changes={}) => ({ id, sequence:id, rawText:'7号主动提醒同伴接球。', subjectNames:['7号'],
  judgments:[{id:'j-'+id,subjectId:'s7',accepted:false}], children:[],
  processing:{sourceReady:true,state:'needs_review',expectedIndicators:indicators,returnedIndicators:indicators}, ...changes });
const progress = (sourceRecords, changes={}) => classroomProcessingProgress({sourceRecords,subjects,modelRoute:'enabled',syncState:'current',...changes});

test('mixed record stages produce exclusive counts and preserve actionable sources',()=>{
  const sourceRecords = [row('review'),row('done',{judgments:[{subjectId:'s7',accepted:true}]}),
    row('none',{judgments:[]}),row('sync',{processing:null}),
    row('queue',{processing:{sourceReady:true,state:'awaiting_model_route'}}),
    row('running',{processing:{sourceReady:true,state:'analyzing'}}),
    row('failed',{processing:{sourceReady:true,state:'analysis_failed'}}),row('subject',{subjectNames:[]})];
  const p=progress(sourceRecords,{pendingCaptures:[{id:'audio',sequence:9,reason:'等待转写'}]});
  assert.equal(p.total,9);assert.equal(p.analyzed,4);assert.equal(p.needsAttention,7);
  assert.deepEqual(Object.values(p.counts),[1,1,1,1,1,1,1,1,1]);
  assert.equal(p.rows.at(-1).canOpen,false);assert.equal(p.pipelineComplete,false);
});
test('split parent and duplicated children count only current leaf units',()=>{
  const a=row('1-1',{parentId:'parent'}),b=row('1-2',{parentId:'parent'});
  const p=progress([row('parent',{children:[a,b,a]}),row('revoked',{revoked:true,children:[row('old')]} )]);
  assert.equal(p.sourceCount,1);assert.equal(p.total,2);assert.equal(p.derivedCount,2);
  assert.deepEqual(p.rows.map(r=>r.id),['1-1','1-2']);
});
test('cancelled split returns to one original unit; stale child does not remain counted',()=>{
  const p=progress([row('parent')]);assert.equal(p.total,1);assert.equal(p.derivedCount,0);
});
test('partial indicator response never reports analysis complete',()=>{
  const r=row('partial');r.processing.returnedIndicators=indicators.slice(0,34);
  const p=progress([r]);assert.equal(p.analyzed,0);assert.equal(p.counts.blocked,1);assert.equal(p.pipelineComplete,false);
});
test('old single-indicator classroom stays scoped to its original rule',()=>{
  const r=row('trial');r.processing.expectedIndicators=['U031'];r.processing.returnedIndicators=['U031'];
  const p=progress([r]);assert.equal(p.analyzed,1);assert.deepEqual(p.scope,['U031']);
});
test('unknown or absent indicator scope is not treated as completed',()=>{
  for(const scope of [[],undefined]) {const r=row('scope');r.processing.expectedIndicators=scope;
    assert.equal(progress([r]).counts.blocked,1);}
});
test('revision awaiting sync cannot inherit old reviewed completion',()=>{
  const r=row('revised',{judgments:[{subjectId:'s7',accepted:true}],processing:null});
  const p=progress([r]);assert.equal(p.counts.awaiting_sync,1);assert.equal(p.reviewComplete,false);
});
test('complete local results remain provisional after network failure',()=>{
  const p=progress([row('ready',{judgments:[{subjectId:'s7',accepted:true}]})],{syncState:'unavailable',lastSyncedAt:'2026-10-03T00:00:00Z'});
  assert.equal(p.analyzed,1);assert.equal(p.pipelineComplete,false);assert.equal(p.reviewComplete,false);
});
test('one assigned judgment cannot hide another missing or out-of-roster subject',()=>{
  for(const subjectId of [null,'s99']) {const r=row('mixed',{judgments:[{subjectId:'s7',accepted:true},{subjectId,accepted:true}]});
    const p=progress([r]);assert.equal(p.counts.needs_subject,1);assert.equal(p.reviewComplete,false);}
});
test('no candidates is separate from teacher review; negative evidence can be reviewed',()=>{
  const p=progress([row('none',{judgments:[]}),row('negative',{judgments:[{subjectId:'s7',accepted:true,direction:'reverse'}]})]);
  assert.equal(p.counts.no_candidates,1);assert.equal(p.counts.reviewed,1);assert.equal(p.reviewComplete,true);
  assert.equal('coverage' in p,false);
});
test('disabled, expired and exhausted model routes remain actionable',()=>{
  for(const modelRoute of ['disabled','expired','budget_exhausted','credentials_required']) {
    const p=progress([row('queue',{processing:{sourceReady:true,state:'awaiting_model_route'}})],{modelRoute});
    assert.equal(p.counts.blocked,1);assert.equal(p.counts.queued,0);}
});
test('projection never mutates source records or teacher choices',()=>{
  const records=[row('immutable')],before=JSON.stringify(records);progress(records);assert.equal(JSON.stringify(records),before);
});
