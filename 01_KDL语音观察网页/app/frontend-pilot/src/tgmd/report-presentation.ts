import type {TgmdReportData} from './export.ts';
import type {TgmdStudentAnalysis} from './analysis.ts';

export interface TgmdReportNotice {kind:'pending'|'unavailable';label:string;message:string;students:string[]}
/** Presentation only: a missing input is not a disputed norm result. */
export function tgmdReportNotices(data:TgmdReportData):TgmdReportNotice[] {
 const notices:TgmdReportNotice[]=[];
 function add(kind:TgmdReportNotice['kind'],label:string,message:string,student:string){
  const existing=notices.find(row=>row.kind===kind&&row.label===label&&row.message===message);
  if(existing){if(student)existing.students.push(student);}else notices.push({kind,label,message,students:student?[student]:[]});
 }
 function inspect(result:TgmdStudentAnalysis,student=''){
  if(!result.eligible){add('unavailable','本次测评',result.locomotor.raw.reason,student);return;}
  for(const [key,label]of [['locomotor','移动'],['ball','操控']] as const){
   const part=result[key];
   if(part.raw.value===null){add('unavailable',label+'测评','评分未完成',student);continue;}
   if(part.standard.status==='unavailable')add('unavailable','常模换算',part.standard.reason.replace('实际年龄不在满3岁至未满13岁的常模范围内','年龄超出常模范围（3—12岁）').replace('需要完整、有效的出生日期和测评日期','请补全有效的出生日期和测评日期').replace('未填写常模所需性别','请补全性别'),student);
   if(part.standard.status==='pending')add('pending',label+'标准分','常模区间重叠，需核对原表',student);
   if(part.ageEquivalent.status==='pending'){
    const eq=part.ageEquivalent;
    add('pending',label+'等效年龄',`正文${eq.bodyCandidates.length?eq.bodyCandidates.join('、')+'岁':'无对应值'} / 附录${eq.appendixCandidate??'无对应值'}${eq.appendixCandidate?'岁':''}`,student);
   }else if(part.ageEquivalent.status==='unavailable'&&part.standard.status==='ok')add('unavailable',label+'等效年龄',part.ageEquivalent.reason,student);
  }
 }
 if(data.analysis)inspect(data.analysis);
 else for(const {student,result}of data.classAnalysis?.students??[])inspect(result,`${student.number} ${student.name}`);
 // A shared missing demographic should be requested once per student.
 for(const notice of notices)notice.students=[...new Set(notice.students)];
 return notices;
}

export function tgmdReportStatus(data:TgmdReportData):string {
 const result=data.analysis;
 if(!result)return `移动有效 ${data.classAnalysis?.stats.locomotor.n??0} 人 · 操控有效 ${data.classAnalysis?.stats.ball.n??0} 人`;
 const status=result.complete?'测评完成':result.inclusion;
 return status+(result.processed.fills.length?` · 填补 ${result.processed.fills.length} 格`:'');
}

export function tgmdDifferenceLabel(data:TgmdReportData):string|null {
 const difference=data.analysis?.difference.value;
 if(difference===null||difference===undefined)return null;
 return difference===0?'两项标准分相同':`${difference>0?'移动':'操控'}标准分比${difference>0?'操控':'移动'}高 ${Math.abs(difference)} 分`;
}
