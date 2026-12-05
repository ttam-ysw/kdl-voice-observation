import { object } from './contracts.ts';
import type { LocalController, LocalRecord } from './local-contracts.ts';
export interface ModelAnswer {label:string;different:boolean;answers:{provider:string;text:string}[]}
export interface LocalJudgment {id:string;code:string;title:string;direction:string;subjectId:string|null;reason:string;differenceText?:string;modelAnswers:ModelAnswer[];providers:string[];accepted:boolean}
export interface LocalDiagnostic {id:string;code:string;title:string;reason:string;hasDifferences:boolean;accepted:boolean;teacherDirection?:string;answers:ModelAnswer[]}
export interface RecordChecks {missingSubject:boolean;suspectedAsrError:boolean;multipleSubjects:boolean}
export interface SplitUnit {subjectId:string;text:string}
export interface RecordPlan {kind:string;checks:RecordChecks;units:SplitUnit[];version?:number;stale?:boolean;automatic?:boolean;note?:string}
export interface ReviewRecord extends LocalRecord {revision:string;eventId?:string;canReview:boolean;scopeNote:string;parentSequence?:number|string;children:ReviewRecord[];judgments:LocalJudgment[];modelDiagnostics:LocalDiagnostic[];grammar:RecordPlan|null;split:RecordPlan|null}
const str = (value:unknown) => typeof value === 'string'?value:'';
const arrays = (value:unknown):unknown[] => Array.isArray(value)?value:[];
function answers(value:unknown):ModelAnswer[]{return arrays(value).filter(object).map(r=>({label:str(r.label),different:r.different===true,answers:arrays(r.answers).filter(object).map(a=>({provider:str(a.provider),text:str(a.text)}))}));}
function plan(value:unknown):RecordPlan|null {
  if(!object(value))return null;const checks=object(value.checks)?value.checks:{};
  return {kind:str(value.kind)||'independent_clauses',checks:{missingSubject:checks.missingSubject===true,suspectedAsrError:checks.suspectedAsrError===true,multipleSubjects:checks.multipleSubjects===true},
    units:arrays(value.units).filter(object).map(u=>({subjectId:str(u.subjectId),text:str(u.text)})),...(typeof value.version==='number'?{version:value.version}:{}),stale:value.stale===true,automatic:value.automatic!==false,note:str(value.note)};
}
export function reviewRecord(value:LocalRecord):ReviewRecord {
  return {...value,revision:str(value.revision),eventId:typeof value.eventId==='string'?value.eventId:undefined,canReview:value.canReview===true,scopeNote:str(value.scopeNote),
    parentSequence:typeof value.parentSequence==='string'||typeof value.parentSequence==='number'?value.parentSequence:undefined,
    children:arrays(value.children).filter(object).map(c=>reviewRecord(c as unknown as LocalRecord)),
    judgments:arrays(value.judgments).filter(object).map(j=>({id:str(j.id),code:str(j.code),title:str(j.title),direction:str(j.direction)||'not_evaluable',subjectId:typeof j.subjectId==='string'?j.subjectId:null,reason:str(j.reason),differenceText:str(j.differenceText),modelAnswers:answers(j.modelAnswers),providers:arrays(j.providers).filter((p):p is string=>typeof p==='string'),accepted:j.accepted===true})),
    modelDiagnostics:arrays(value.modelDiagnostics).filter(object).map(j=>({id:str(j.id),code:str(j.code),title:str(j.title),reason:str(j.reason),hasDifferences:j.hasDifferences===true,accepted:j.accepted===true,teacherDirection:str(j.teacherDirection),answers:answers(j.answers)})),grammar:plan(value.grammar),split:plan(value.split)};
}
export interface ReviewController extends LocalController {split?(id:string,version:number,body:{expectedEventId:string;expectedVersion:number;kind:string;units:SplitUnit[];checks:RecordChecks}):Promise<unknown>;review?(id:string,revision:string,choices:Record<string,{direction:string;subjectId:string|null}>):Promise<unknown>}
export function checkedSplit(units:SplitUnit[],subjects:{id:string}[]):SplitUnit[] {
  if(units.length===1||units.length>10)throw Error('拆分至少需要两条、至多十条；不拆分时请移除所有条目。');
  if(units.some(u=>!subjects.some(s=>s.id===u.subjectId)||!u.text.trim()||u.text.length>1000))throw Error('请为每条拆分记录填写有效对象和内容。');
  if(units.length&&new Set(units.map(u=>u.subjectId)).size<2)throw Error('这里用于多个观察对象的拆分，请核对各条对象。');
  return units.map(u=>({subjectId:u.subjectId,text:u.text.trim()}));
}
