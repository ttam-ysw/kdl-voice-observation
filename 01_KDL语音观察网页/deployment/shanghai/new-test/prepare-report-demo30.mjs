// Synthetic data only. This prepares one fixed fixture; it does not contact a server.
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {TGMD_RULE_VERSION, TGMD_SKILLS, actualAge} from '../../../app/frontend-pilot/src/tgmd/domain.ts';
import {ageInYears, standardScore, equivalentAge} from '../../../app/frontend-pilot/src/tgmd/norms.ts';
import {analyzeClass, analyzeStudent, studentResultRows} from '../../../app/frontend-pilot/src/tgmd/analysis.ts';
import {tgmdReportData} from '../../../app/frontend-pilot/src/tgmd/export.ts';
import {tgmdReportNotices} from '../../../app/frontend-pilot/src/tgmd/report-presentation.ts';

const output=fileURLToPath(new URL('../../../app/evidence/tgmd-class-report-demo-20261022/',import.meta.url));
await mkdir(output,{recursive:true});
const fixturePath=resolve(output,'fictional-class.json');
const uid=kind=>'tgmd-'+kind+'-'+randomUUID();
const targets=[[6,7],[8,9],[9,8],[10,10],[12,13],[14,14],[8,12],[13,9],[7,6],[11,11],[9,10],[12,11],[10,13],[15,15],[5,5]];
function rawFor(sex,age,key,target){
  const rows=[];
  for(let raw=0;raw<=(key==='locomotor'?46:54);raw++){
    const ss=standardScore(raw,sex,age,key);
    if(ss.status==='ok'&&equivalentAge(raw,sex,key).status==='ok')rows.push({raw,distance:Math.abs(ss.value-target)});
  }
  return rows.sort((a,b)=>a.distance-b.distance||a.raw-b.raw)[0].raw;
}
function scoresFor(index,locomotor,ball){
  let state=20261022+index*7919;
  const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  const scores=Array(100).fill(0);
  for(const [key,count] of [['locomotor',locomotor],['ball',ball]]){
    const ranks=[];
    for(const skill of TGMD_SKILLS.filter(s=>s.category===key)){
      const difficulty=random()*.55;
      skill.criteria.forEach((_,criterion)=>{
        const weight=difficulty+random();
        for(let trial=0;trial<2;trial++)ranks.push({index:skill.offset+criterion*2+trial,weight:weight+random()*.3});
      });
    }
    for(const row of ranks.sort((a,b)=>a.weight-b.weight).slice(0,count))scores[row.index]=1;
  }
  return scores;
}
let fixture;
try{fixture=JSON.parse(await readFile(fixturePath,'utf8'));}
catch(error){
  if(error.code!=='ENOENT')throw error;
  const date='2026-10-22',createdAt=new Date().toISOString(),ownerId='shanghai-preview-admin';
  const students=Array.from({length:30},(_,i)=>{
    const sex=i%2?'female':'male',month=(i*7)%12+1,year=month>=9?2018:2019;
    const birthDate=`${year}-${String(month).padStart(2,'0')}-${String(i%25+2).padStart(2,'0')}`;
    const age=ageInYears(birthDate,date),target=targets[Math.floor(i/2)];
    return {id:uid('student'),name:'演示学生'+String(i+1).padStart(2,'0'),number:String(i+1).padStart(3,'0'),sex,birthDate,
      scores:scoresFor(i,rawFor(sex,age,'locomotor',target[0]),rawFor(sex,age,'ball',target[1])),attendance:'present',note:'虚构演示数据',cursor:{skill:12,trial:1}};
  });
  const roster={id:uid('roster'),ownerId,version:0,schoolName:'虚构测试学校',className:'TGMD报告演示班（虚构30人）',archived:false,
    students:students.map(({id,name,number,sex,birthDate})=>({id,name,number,sex,birthDate}))};
  const assessment={id:uid('assessment'),ownerId,version:0,name:'完整报告演示 · 虚构30人',date,rosterId:roster.id,rosterVersion:1,students,status:'completed',archived:false,ruleVersion:TGMD_RULE_VERSION,createdAt,updatedAt:createdAt,schoolName:roster.schoolName,className:roster.className,teacherName:'演示教师',note:'虚构演示数据'};
  fixture={schema:'kdl.tgmd.full-report-demo30.v1',fictional:true,roster,assessment};
  await writeFile(fixturePath,JSON.stringify(fixture,null,2)+'\n',{flag:'wx'});
}
assert.equal(fixture.fictional,true);assert.equal(fixture.assessment.students.length,30);
const group=analyzeClass(fixture.assessment),rows=fixture.assessment.students.map(student=>{
  const result=analyzeStudent(student,fixture.assessment.date);
  assert.equal(student.scores.length,100);assert.ok(student.scores.every(v=>v===0||v===1));
  assert.ok(student.sex==='male'||student.sex==='female');assert.ok(result.age>=7&&result.age<=8);
  assert.ok(studentResultRows(result).every(row=>row.status==='可计算'));
  assert.deepEqual(tgmdReportNotices(tgmdReportData(fixture.assessment,student.id)),[]);
  return {number:student.number,sex:student.sex,birthDate:student.birthDate,age:actualAge(student.birthDate,fixture.assessment.date),locomotor:result.locomotor.raw.value,ball:result.ball.raw.value,total:result.rawTotal.value,dq:result.dq.value,level:result.level.value};
});
assert.equal(group.n,30);assert.ok(Object.values(group.stats).every(stat=>stat.n===30));
assert.deepEqual(tgmdReportNotices(tgmdReportData(fixture.assessment)),[]);
const summary={ok:true,fictional:true,students:30,male:rows.filter(r=>r.sex==='male').length,female:rows.filter(r=>r.sex==='female').length,completedScoreCells:3000,assessmentDate:fixture.assessment.date,ageYears:[...new Set(rows.map(r=>ageInYears(r.birthDate,fixture.assessment.date)))].sort(),rawRange:[Math.min(...rows.map(r=>r.total)),Math.max(...rows.map(r=>r.total))],dqRange:[Math.min(...rows.map(r=>r.dq)),Math.max(...rows.map(r=>r.dq))],statistics:group.stats,gradeDistribution:group.grades.total.filter(row=>row.count),notices:[],studentsSummary:rows,fixtureSha256:createHash('sha256').update(await readFile(fixturePath)).digest('hex')};
await writeFile(resolve(output,'prepared-verification.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({...summary,studentsSummary:undefined,statistics:undefined}));
