import type { TgmdAssessment,TgmdAssessmentStudent,TgmdScore } from '../../../contracts/tgmd-contracts.ts';
import { validTgmdMissing } from '../../../contracts/tgmd-contracts.ts';
import { summarizeStudent,summarizeClass,TGMD_SKILLS } from './domain.ts';
import { ageInYears,normInputIssue,standardScore,subtestPercentile,grade,composite,equivalentAge,metric,unavailable,TGMD_ANALYSIS_VERSION,TGMD_NORM_SOURCE,type TgmdMetric,type TgmdSubtest,type TgmdEquivalentAge } from './norms.ts';
export { TGMD_ANALYSIS_VERSION,TGMD_NORM_SOURCE };
export interface TgmdFill {index:number;from:number;value:0|1;reason:'missed-observation'}
/** p129: mirror only a marked missed observation, from an ORIGINAL other trial. */
export function effectiveScores(student:Pick<TgmdAssessmentStudent,'scores'|'attendance'|'missing'>):{scores:TgmdScore[];fills:TgmdFill[];valid:boolean} {
  const valid=student.scores.length===100&&student.scores.every(v=>v===0||v===1||v===null)&&validTgmdMissing(student.missing,student.scores);
  const scores=student.scores.slice(),fills:TgmdFill[]=[];
  if(!valid||student.attendance==='absent')return {scores,fills,valid};
  student.scores.forEach((value,index)=>{
    const from=index^1,other=student.scores[from];
    if(value===null&&student.missing?.[index]==='missed-observation'&&(other===0||other===1)){
      scores[index]=other;fills.push({index,from,value:other,reason:'missed-observation'});
    }
  });return {scores,fills,valid};
}
export interface TgmdSubtestResult {raw:TgmdMetric;standard:TgmdMetric;percentile:TgmdMetric<string>;level:TgmdMetric<string>;ageEquivalent:TgmdEquivalentAge}
export function analyzeStudent(student:TgmdAssessmentStudent,date:string) {
  const original=summarizeStudent(student),processed=effectiveScores(student),summary=summarizeStudent({...student,scores:processed.scores}),age=ageInYears(student.birthDate,date);
  const eligible=processed.valid&&student.attendance!=='absent';
  function subtest(key:TgmdSubtest):TgmdSubtestResult {
    const part=summary[key],reason=!processed.valid?'原始评分或缺项原因无效':student.attendance==='absent'?'缺席，不纳入分析':!part.complete?'子测验未完整，按论文129页不纳入分析':'';
    const raw=reason?unavailable<number>(reason):metric(part.score,'13项记录表；缺失处理见论文129页');
    const standard=raw.value===null?unavailable<number>(reason):standardScore(raw.value,student.sex,age,key);
    const ss=standard.value,issue=normInputIssue(student.sex,age),eq=raw.value===null||issue?{...unavailable<string>(reason||issue),appendixCandidate:null,bodyCandidates:[]}:equivalentAge(raw.value,student.sex,key);
    return {raw,standard,percentile:ss===null?unavailable(standard.reason):subtestPercentile(ss),level:ss===null?unavailable(standard.reason):grade(ss,'standard'),ageEquivalent:eq};
  }
  const locomotor=subtest('locomotor'),ball=subtest('ball'),complete=eligible&&summary.total.complete;
  const sum=locomotor.standard.value!==null&&ball.standard.value!==null?locomotor.standard.value+ball.standard.value:null;
  const combined=composite(sum??NaN);
  return {original,processed,summary,age,complete,eligible,locomotor,ball,
    rawTotal:complete?metric(summary.total.score,'移动原始分＋操控原始分'):unavailable<number>('需要两个完整子测验'),
    standardSum:sum===null?unavailable<number>('需要两个有效子测验标准分'):metric(sum,'两个子测验标准分之和'),
    difference:sum===null?unavailable<number>('需要两个有效子测验标准分'):metric(locomotor.standard.value!-ball.standard.value!,'移动标准分减操控标准分；不作显著性判断'),
    ...combined,version:TGMD_ANALYSIS_VERSION,
    inclusion:!eligible?'不纳入分析':complete?'两个子测验均纳入':locomotor.raw.value!==null?'仅移动子测验纳入':ball.raw.value!==null?'仅操控子测验纳入':'两个子测验均不完整，不纳入分析',
  };
}
export type TgmdStudentAnalysis=ReturnType<typeof analyzeStudent>;
export function scoringComplete(student:TgmdAssessmentStudent):boolean {const result=effectiveScores(student);return student.attendance==='present'&&result.valid&&result.scores.every(score=>score!==null);}
export function scoringStatus(student:TgmdAssessmentStudent):string {
  if(student.attendance!=='present')return student.attendance==='absent'?'缺席':'无法完成';
  const result=effectiveScores(student),filled=student.scores.filter(v=>v===0||v===1).length;
  return scoringComplete(student)?result.fills.length?`已完成（填补${result.fills.length}格）`:'已完成':filled?`已评 ${filled}/100`:'未测';
}
export function progressSummary(assessment:TgmdAssessment){return summarizeClass({...assessment,students:assessment.students.map(student=>({...student,scores:effectiveScores(student).scores}))});}
export interface TgmdStatistic {n:number;mean:number|null;sd:number|null}
export function statistic(values:readonly (number|null)[]):TgmdStatistic {
  const actual=values.filter((v):v is number=>v!==null&&Number.isFinite(v)),n=actual.length;
  const mean=n?actual.reduce((a,b)=>a+b,0)/n:null;
  return {n,mean,sd:n>1?Math.sqrt(actual.reduce((a,b)=>a+(b-mean!)**2,0)/(n-1)):null};
}
export function analyzeClass(assessment:TgmdAssessment) {
  const students=assessment.students.map(s=>({student:s,result:analyzeStudent(s,assessment.date)})),complete=students.filter(s=>s.result.complete);
  const stats={locomotor:statistic(students.map(s=>s.result.locomotor.raw.value)),ball:statistic(students.map(s=>s.result.ball.raw.value)),total:statistic(students.map(s=>s.result.rawTotal.value)),locomotorStandard:statistic(students.map(s=>s.result.locomotor.standard.value)),ballStandard:statistic(students.map(s=>s.result.ball.standard.value)),standardSum:statistic(students.map(s=>s.result.standardSum.value)),dq:statistic(students.map(s=>s.result.dq.value))};
  function distribution(key:'locomotor'|'ball'|'total'){
    const values=students.map(s=>key==='total'?s.result.level.value:s.result[key].level.value).filter((s):s is string=>s!==null),n=values.length;
    return ['发展超前','发展优秀','中等偏上','中等','中等偏下','发展迟缓','发展延迟'].map(label=>({label,n,count:values.filter(v=>v===label).length,percent:n?values.filter(v=>v===label).length/n*100:null}));
  }
  return {students,stats,n:complete.length,skills:TGMD_SKILLS.map((_,i)=>statistic(complete.map(s=>s.result.summary.skills[i]!.score))),grades:{locomotor:distribution('locomotor'),ball:distribution('ball'),total:distribution('total')},filledCells:students.reduce((n,s)=>n+s.result.processed.fills.length,0),filledStudents:students.filter(s=>s.result.processed.fills.length>0).length,excluded:students.filter(s=>s.result.locomotor.raw.value===null&&s.result.ball.raw.value===null).length};
}
export interface TgmdResultRow {label:string;value:string|number|null;status:string;reason:string;source:string}
export function studentResultRows(result:TgmdStudentAnalysis):TgmdResultRow[] {
  const rows:TgmdResultRow[]=[];
  const add=(label:string,m:TgmdMetric<number|string>)=>rows.push({label,value:m.value,status:m.status==='ok'?'可计算':m.status==='pending'?'待确认':'暂不可计算',reason:m.reason,source:m.source});
  for(const [key,title] of [['locomotor','移动'],['ball','操控']] as const){const s=result[key];add(title+'标准分',s.standard);add(title+'百分位',s.percentile);add(title+'发展等级',s.level);add(title+'等效年龄（岁）',s.ageEquivalent);}
  add('标准分合计',result.standardSum);add('发展商数',result.dq);add('总体百分位',result.percentile);add('总体发展等级',result.level);add('标准分差（移动−操控）',result.difference);
  return rows;
}
