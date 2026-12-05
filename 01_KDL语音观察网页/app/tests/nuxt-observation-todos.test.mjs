import assert from 'node:assert/strict';
import test from 'node:test';
import { createObservationTodoModel } from '../frontend-pilot/src/services/observation-todos.ts';
import { classroomProcessingProgress } from '../fusion/processing-progress.mjs';

const subject = {id:'fictional-a', name:'虚构甲'};
const local = () => ({classId:'local-demo', role:'teacher', ended:false, records:[], sourceRecords:[],
  subjects:[subject], guidanceAvailable:true, guidanceState:{revision:0, phase:'P2', epoch:1},
  coverage:{syncCurrent:true, cells:[]}, guidance:{tasks:[],candidates:[]}});
const task = {id:'task',key:'student-task',subjectId:subject.id,subjectName:subject.name,action:'留意下一次练习',codes:['I1']};
const cell = (subjectId, code, confirmedCount) => ({subjectId, code, confirmedCount, uncertain:false, needsReview:false});
const withSource = {id:'r1', sequence:1, revoked:false};

test('only a saved local source clears the first-record reminder; revoking the last source restores it', () => {
  const model = createObservationTodoModel(), state = local();
  const first = model.local(state)[0];
  state.sourceRecords = [{...withSource, remote:true},{...withSource,isDerived:true}];
  assert.deepEqual(model.local(state), [first]);
  state.sourceRecords = [withSource];
  assert.deepEqual(model.local(state), [{...first,done:true}]);
  state.sourceRecords = [{...withSource,revoked:true}];
  assert.deepEqual(model.local(state), [first]);
  state.ended = true;
  assert.deepEqual(model.local(state), []);
});

test('local activity requires confirmed evidence for its student and a matching indicator', () => {
  const model = createObservationTodoModel(), state = local();
  state.sourceRecords = [withSource];
  state.guidance = {tasks:[task], candidates:[task]};
  state.coverage.cells = [cell(subject.id,'I1',0)];
  const first = model.local(state)[0];
  assert.equal(first.done,false);
  state.guidance = {tasks:[],candidates:[]};
  state.coverage.cells = [{...cell(subject.id,'I1',0), needsReview:true}, cell('fictional-b','I1',1), cell(subject.id,'I2',1)];
  assert.deepEqual(model.local(state),[first]);
  state.coverage = {syncCurrent:false, cells:[cell(subject.id,'I1',1)]};
  assert.deepEqual(model.local(state),[first]);
  state.coverage.syncCurrent = true;
  assert.deepEqual(model.local(state),[{...first,done:true}]);
  state.coverage.cells = [cell(subject.id,'I1',0)];
  state.guidance = {tasks:[task],candidates:[task]};
  assert.deepEqual(model.local(state),[first]);
  state.guidanceState = {...state.guidanceState,revision:1,paused:true};
  assert.deepEqual(model.local(state),[]);
});

test('skipping and changing stage do not celebrate an incomplete activity', () => {
  const model = createObservationTodoModel(), state = local();
  state.sourceRecords = [withSource];
  state.guidance = {tasks:[task], candidates:[task]};
  model.local(state);
  state.guidance = {tasks:[],candidates:[]};
  state.guidanceState.revision++;
  state.coverage.cells = [cell(subject.id,'I1',1)];
  assert.deepEqual(model.local(state),[]);
});

test('real review projection completes only after all saved subjects and judgments match', () => {
  const model = createObservationTodoModel(), state = local();
  const record = {...withSource,canReview:true,subjectNames:[],processing:{sourceReady:true,state:'needs_review',expectedIndicators:['I1'],returnedIndicators:['I1']},
    judgments:[{id:'j',subjectId:null,accepted:false}]};
  state.records = state.sourceRecords = [record];
  function project(syncState = 'current') {
    state.progress = classroomProcessingProgress({sourceRecords:state.sourceRecords,subjects:state.subjects,syncState});
    return model.local(state);
  }
  const row = project()[0];
  assert.equal(row.recordId,record.id);
  assert.equal(row.action,'review');
  record.subjectNames = [subject.name];
  record.judgments[0].subjectId = subject.id;
  assert.deepEqual(project(),[row]);
  record.judgments[0].accepted = true;
  assert.deepEqual(project('pending'),[row]);
  assert.deepEqual(project(),[{...row,done:true}]);
  record.judgments[0].accepted = false;
  assert.equal(project()[0].done,false);
  record.revoked = true;
  assert.equal(project().some(item=>item.action==='review'),false);
});

test('online reminders use the assigned student and net plan coverage, survive uncertainty, and reset when evidence is withdrawn', () => {
  const model = createObservationTodoModel();
  const classroom = {id:'online-demo',status:'open',members:[{memberId:'u',stage:'P2',observation:{state:'observing'}}],
    students:[subject], assignments:[{memberId:'u',studentId:subject.id}], indicatorIds:['I1','I2']};
  const view = {classId:classroom.id,memberId:'u',state:{current:{subjectIds:[subject.id]}},
    context:{phase:'P2',scope:{subjectIds:[subject.id]},status:'gaps',coverage:[{subjectId:subject.id,involved:0,planned:2,pending:0}]}};
  const display = {busy:false,error:'',pending:false,denied:false,value:view};
  const run = () => model.online(display,classroom,'u');
  const first = run()[0];
  view.context.coverage.push({subjectId:'fictional-b',involved:1,planned:2,pending:0});
  assert.deepEqual(run(),[first]);
  view.context.coverage[0].involved = 1;
  view.context.status = 'pending';
  assert.deepEqual(run(),[first]);
  view.context.status = 'gaps';
  display.error = '读取未完成';
  assert.deepEqual(run(),[first]);
  display.error = '';
  const next = run();
  assert.deepEqual(next[0],{...first,done:true});
  assert.equal(next[1].done,false);
  view.context.coverage[0].involved = 0;
  assert.deepEqual(run(),[first]);
  classroom.assignments = [];
  assert.deepEqual(run(),[]);
  display.denied = true;
  assert.deepEqual(run(),[]);
});
