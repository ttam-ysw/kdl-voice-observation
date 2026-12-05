import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectRecord} from '../fusion/record-grammar.mjs';
import {reviewTables,reviewWorkbook} from '../fusion/review-export.mjs';
const subjects=[{id:'a',name:'小明'},{id:'b',name:'小红'},{id:'c',name:'小'}];
test('parallel subjects preserve shared action, longer names take precedence',()=>{
  const r=inspectRecord('小明和小红都完成了传球。',subjects);
  assert.equal(r.kind,'parallel_subjects');assert.equal(r.checks.multipleSubjects,true);
  assert.deepEqual(r.units,[{subjectId:'a',text:'小明完成了传球。'},{subjectId:'b',text:'小红完成了传球。'}]);
});
test('independent clauses retain individual subjects and actions',()=>{
  const r=inspectRecord('小明完成传球，小红主动接应。',subjects);
  assert.equal(r.kind,'independent_clauses');assert.deepEqual(r.units.map(u=>u.text),['小明完成传球','小红主动接应']);
});
for(const text of ['小明把球传给小红。','小明传球，小明继续跑动。','小明传球，他随后跑动。','小明接到球，随后传给小红。','小明和小红互相鼓励。','小明与小红分别传球和射门。'])
  test('no unsupported automatic split: '+text,()=>assert.equal(inspectRecord(text,subjects).units.length,0));
test('missing subject and suspected transcription stay hints',()=>{
  const r=inspectRecord('完成传球�',subjects);assert.equal(r.checks.missingSubject,true);assert.equal(r.checks.suspectedAsrError,true);
});
const child={id:'child',sequence:'001-1',parentId:'parent',parentSequence:1,rawText:'=1+1',subjectNames:['小明'],judgments:[],statusText:'待分析',version:1};
const state={subjects,records:[child],sourceRecords:[{id:'parent',sequence:1,rawText:'原始 & <文>',eventId:'fe-original',split:{kind:'parallel_subjects',version:1,actorId:'teacher',at:1},children:[child]}]};
test('export uses children exactly once, preserves lineage in second sheet',()=>{
  const tables=reviewTables(state);assert.equal(tables[0].rows.length,2);assert.equal(tables[1].rows.length,2);
  assert.equal(tables[0].rows[1][0],'#001-1');assert.equal(tables[1].rows[1][4],'原始 & <文>');
  const bytes=reviewWorkbook(state),text=new TextDecoder().decode(bytes);
  assert.equal(new DataView(bytes.buffer).getUint32(0,true),0x04034b50);
  assert.ok(text.includes('t="inlineStr"'));assert.ok(!text.includes('<f>'));assert.ok(text.includes('原始 &amp; &lt;文&gt;'));
});
test('revoked records and their children are excluded from export',()=>{
  const tables=reviewTables({...state,records:[{...child,revoked:true}],sourceRecords:[{...state.sourceRecords[0],revoked:true}]});
  assert.equal(tables[0].rows.length,1);assert.equal(tables[1].rows.length,1);
});

import {fusionRoute} from '../backend/fusion-gateway.mjs';
test('split gateway only allows PUT on the exact authenticated route',()=>{assert.equal(fusionRoute('/api/fusion/classes/fc-1/records/r-1/split','PUT'),'split');assert.equal(fusionRoute('/api/fusion/classes/fc-1/records/r-1/split','GET'),null);assert.equal(fusionRoute('/api/fusion/classes/fc-1/records/r-1/split/extra','PUT'),null);});
