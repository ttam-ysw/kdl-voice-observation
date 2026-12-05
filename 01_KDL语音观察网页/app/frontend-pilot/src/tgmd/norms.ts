import type { TgmdSex } from '../../../contracts/tgmd-contracts.ts';
import { SUBTEST_TABLES,SUBTEST_PERCENTILES,DQ_ROWS,GRADE_ROWS,AGE_ROWS,AGE_CONFLICTS } from './norm-data.ts';

export const TGMD_ANALYSIS_VERSION='li2021-cn-20261022-user-overrides-v1';
export const TGMD_NORM_SOURCE='李兴盈（2021）中国3—12岁儿童研究常模；附录4表1—6（199—204页）、正文142页等级表';
export type TgmdSubtest='locomotor'|'ball';
export interface TgmdMetric<T=number> {value:T|null;status:'ok'|'pending'|'unavailable';reason:string;source:string}
export const metric=<T>(value:T,source:string,reason=''):TgmdMetric<T>=>({value,status:'ok',source,reason});
export const unavailable=<T>(reason:string,source=''):TgmdMetric<T>=>({value:null,status:'unavailable',reason,source});
export function matchesRange(raw:number,range:string):boolean {
  if(range==='-')return false;
  if(range.startsWith('<'))return raw<Number(range.slice(1));
  if(range.startsWith('>'))return raw>Number(range.slice(1));
  const [low,high]=range.split('-').map(Number);return low!==undefined&&raw>=low&&raw<=(high??low);
}
/** Integer birthday groups, never rounded up (dissertation p125). */
export function ageInYears(birth:string,date:string):number|null {
  const valid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  if(!valid(birth)||!valid(date)||birth>date)return null;
  return Number(date.slice(0,4))-Number(birth.slice(0,4))-(date.slice(5)<birth.slice(5)?1:0);
}
export function normInputIssue(sex:TgmdSex,age:number|null):string {
  if(sex!=='male'&&sex!=='female')return '未填写常模所需性别';
  if(age===null)return '需要完整、有效的出生日期和测评日期';
  if(!Number.isInteger(age)||age<3||age>12)return '实际年龄不在满3岁至未满13岁的常模范围内';
  return '';
}
export function standardScore(raw:number,sex:TgmdSex,age:number|null,subtest:TgmdSubtest):TgmdMetric {
  const issue=normInputIssue(sex,age);if(issue)return unavailable(issue);
  const table=SUBTEST_TABLES.find(t=>t.sex===sex&&t.subtest===subtest)!;
  const source=`附录4表${table.page-198}，${table.page}页`,max=subtest==='locomotor'?46:54;
  if(!Number.isInteger(raw)||raw<0||raw>max)return unavailable('原始分不在有效整数范围内',source);
  const hits:number[]=[];let note='';
  table.rows.forEach((row,index)=>{
    let cell=row.split(' ')[age!-3]!;
    // Explicit user decisions on 2026-10-22. Original table retained in norm-data.ts.
    if(sex==='male'&&subtest==='ball'&&age===3&&index===19)cell='40-54';
    if(sex==='female'&&subtest==='ball'&&age===11&&index===1)cell='18';
    if(matchesRange(raw,cell))hits.push(index+1);
  });
  if(sex==='male'&&subtest==='ball'&&age===3&&raw===39)note='原表39分重叠；按用户指定40—54为标准分20，39归标准分19（非作者勘误）';
  if(sex==='female'&&subtest==='ball'&&age===11&&raw===17)note='原表17分重叠；按用户指定标准分2仅对应18，17归标准分1（非作者勘误）';
  return hits.length===1?metric(hits[0]!,source,note):{value:null,status:'pending',reason:'原表区间不能唯一匹配，待确认',source};
}
export function subtestPercentile(ss:number):TgmdMetric<string> {const p=SUBTEST_PERCENTILES[ss-1];return p!==undefined&&Number.isInteger(ss)?metric(p,'附录4表2—5，200—203页'):unavailable('缺少有效子测验标准分');}
export function grade(value:number,kind:'standard'|'dq'):TgmdMetric<string> {
  if(!Number.isInteger(value)||(kind==='standard'&&(value<1||value>20)))return unavailable('缺少有效整数分数');
  const row=GRADE_ROWS.find(r=>matchesRange(value,r[kind==='standard'?0:1]));return row?metric(row[2],'正文表6-3-9，142页'):unavailable('未匹配等级');
}
export function composite(sum:number):{dq:TgmdMetric;percentile:TgmdMetric<string>;level:TgmdMetric<string>} {
  const row=DQ_ROWS.find(r=>r[0]===sum),source='附录4表6，204页';
  return row?{dq:metric(row[2],source),percentile:metric(row[1],source),level:grade(row[2],'dq')}:{dq:unavailable('需要两个有效子测验标准分'),percentile:unavailable('需要两个有效子测验标准分'),level:unavailable('需要两个有效子测验标准分')};
}
export interface TgmdEquivalentAge extends TgmdMetric<string> {appendixCandidate:string|null;bodyCandidates:readonly string[]}
export function equivalentAge(raw:number,sex:TgmdSex,subtest:TgmdSubtest):TgmdEquivalentAge {
  const source='正文132页与附录4表1（199页）交叉核验';
  if((sex!=='male'&&sex!=='female')||!Number.isInteger(raw)||raw<0||raw>(subtest==='locomotor'?46:54))return {...unavailable<string>('缺少有效原始分或性别',source),appendixCandidate:null,bodyCandidates:[]};
  const column=(subtest==='locomotor'?1:3)+(sex==='female'?1:0),row=AGE_ROWS.find(r=>matchesRange(raw,r[column]!));
  const candidate=row?.[0]??null,conflict=AGE_CONFLICTS[`${sex}_${subtest}`].find(r=>r.raw===raw);
  if(conflict)return {value:null,status:'pending',reason:`正文与附录冲突：附录${candidate}岁；正文${conflict.bodyAges.length?conflict.bodyAges.join('、')+'岁':'无对应区间'}，待确认`,source,appendixCandidate:candidate,bodyCandidates:conflict.bodyAges};
  return {...(candidate===null?unavailable<string>('没有匹配区间',source):metric(candidate,source)),appendixCandidate:candidate,bodyCandidates:candidate===null?[]:[candidate]};
}
