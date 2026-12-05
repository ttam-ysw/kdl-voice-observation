import test from 'node:test';
import assert from 'node:assert/strict';
import {tgmdTables,tgmdScoringTeachers} from '../frontend-pilot/src/tgmd/export.ts';
import {newAssessmentStudent} from '../frontend-pilot/src/tgmd/domain.ts';

function fixture(){
 const students=['a','b'].map((id,index)=>newAssessmentStudent({id,name:'虚构学生'+id,number:'00'+(index+1),sex:'unknown',birthDate:''}));
 students[0].scores[0]=1;students[0].scores[1]=0;
 return {id:'fictional-assessment',ownerId:'organizer',version:8,name:'虚构协作',date:'2026-10-20',rosterId:'fictional-roster',rosterVersion:1,students,status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:'2026-10-20T00:00:00Z',updatedAt:'2026-10-20T00:00:00Z',teacherName:'只组织未评分',members:[{id:'organizer',displayName:'只组织未评分',role:'organizer',joinedAt:''},{id:'teacher-a',displayName:'评分老师甲',role:'scorer',joinedAt:''},{id:'teacher-b',displayName:'评分老师乙',role:'scorer',joinedAt:''}],assignments:{a:{memberId:'teacher-b',epoch:3},b:{memberId:'teacher-a',epoch:1}},studentVersions:{a:2,b:0},studentAuthors:{a:['teacher-a','teacher-b'],b:[]},handoffs:[]};
}
test('shared reports retain actual contributing teachers after handoff, rather than crediting only the organizer',()=>{
 const assessment=fixture(),before=JSON.stringify(assessment);
 assert.equal(tgmdScoringTeachers(assessment,'a'),'评分老师甲、评分老师乙');
 assert.equal(tgmdScoringTeachers(assessment,'b'),'尚无已确认评分');
 assert.equal(tgmdScoringTeachers(assessment),'评分老师甲、评分老师乙');
 const tables=tgmdTables(assessment),sources=tables.find(row=>row.name==='协作分工与来源');
 assert.equal(tables.length,9);assert.deepEqual(sources.rows[1].slice(4),['评分老师乙',3,2,'评分老师甲、评分老师乙',8]);
 assert.deepEqual(tables[1].rows[1].slice(5,8),[1,0,null]);
 assert.equal(JSON.stringify(assessment),before);
});
test('personal reports keep the first original sheets and teacher label with new analysis sheets',()=>{
 const assessment=fixture();for(const key of ['members','assignments','studentVersions','studentAuthors','handoffs'])delete assessment[key];
 assert.deepEqual(tgmdTables(assessment).slice(0,2).map(s=>s.name),['测评汇总','逐项评分']);assert.equal(tgmdTables(assessment).length,8);assert.equal(tgmdScoringTeachers(assessment,'a'),'只组织未评分');
});
