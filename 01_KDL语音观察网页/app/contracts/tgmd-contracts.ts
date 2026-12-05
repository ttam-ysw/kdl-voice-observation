/** Shared JSON-only TGMD contract. Network inputs still require runtime validation. */
export const TGMD_PROTOCOL = 'kdl.tgmd.v1' as const;
export const TGMD_RULE_VERSION = 'tgmd3-cn-record-20261019' as const;
export type TgmdScore = 0 | 1 | null;
export type TgmdMissingReason = 'missed-observation' | 'not-performed';
/** Reasons apply only to blank original cells; effective scores are derived, never stored here. */
export type TgmdMissing = Record<string,TgmdMissingReason>;
export function validTgmdMissing(value:unknown,scores:readonly unknown[]):value is TgmdMissing|undefined {
  return value===undefined || !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.entries(value).every(([key,reason])=>/^(?:[0-9]|[1-9][0-9])$/.test(key)&&scores[Number(key)]===null&&(reason==='missed-observation'||reason==='not-performed'));
}
export type TgmdSex = 'male' | 'female' | 'unknown';
export interface TgmdStudent { id:string; name:string; number:string; sex:TgmdSex; birthDate:string; dominantHand?:string; dominantFoot?:string }
export type TgmdStudentProfile = Pick<TgmdStudent,'sex'|'birthDate'>;
/** A profile correction cannot carry identity, scoring or attendance fields. */
export function validTgmdStudentProfile(value:unknown,assessmentDate?:string):value is TgmdStudentProfile {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const item=value as Record<string,unknown>;
  if(Object.keys(item).length!==2||!Object.hasOwn(item,'sex')||!Object.hasOwn(item,'birthDate')||typeof item.sex!=='string'||!['male','female','unknown'].includes(item.sex)||typeof item.birthDate!=='string')return false;
  const date=item.birthDate;
  return date===''||/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&(!assessmentDate||date<=assessmentDate);
}
export interface TgmdStudentProfilePayload { assessmentId:string; studentId:string; expectedVersion:number; profile:TgmdStudentProfile; syncRoster?:true }
/** Merge only supplied values; a newer, different roster value requires review. */
export function mergeTgmdRosterProfile(current:TgmdStudentProfile,previous:TgmdStudentProfile,next:TgmdStudentProfile):TgmdStudentProfile|null {
  if(next.sex!=='unknown'&&current.sex!=='unknown'&&current.sex!==previous.sex&&current.sex!==next.sex)return null;
  if(next.birthDate&&current.birthDate&&current.birthDate!==previous.birthDate&&current.birthDate!==next.birthDate)return null;
  return {sex:next.sex==='unknown'?current.sex:next.sex,birthDate:next.birthDate||current.birthDate};
}
export interface TgmdRoster { id:string; ownerId:string; version:number; schoolName:string; className:string; students:TgmdStudent[]; archived:boolean; sourceRosterId?:string; sourceRosterVersion?:number }
export interface TgmdCursor { skill:number; trial:0|1 }
export interface TgmdAssessmentStudent extends TgmdStudent { scores:TgmdScore[]; attendance:'present'|'absent'|'unable'; note:string; cursor:TgmdCursor; missing?:TgmdMissing }
export interface TgmdAssessment { id:string; ownerId:string; version:number; name:string; date:string; rosterId:string; rosterVersion:number; students:TgmdAssessmentStudent[]; status:'draft'|'ongoing'|'completed'; archived:boolean; ruleVersion:string; createdAt:string; updatedAt:string; schoolName?:string; className?:string; teacherName?:string; note?:string }
export interface TgmdWorkspace { protocol:typeof TGMD_PROTOCOL; revision:number; rosters:TgmdRoster[]; assessments:TgmdAssessment[] }
/** Apply only changed master-data fields to existing participants, never scores or membership. */
export function applyTgmdRosterChanges(assessment:TgmdAssessment,previous:TgmdRoster|undefined,next:TgmdRoster):{studentIds:string[];issue?:'birthDate'|'number'} {
  if(!previous||assessment.status!=='ongoing'||assessment.ownerId!==next.ownerId||assessment.rosterId!==next.id)return {studentIds:[]};
  const before=new Map(previous.students.map(person=>[person.id,person])),after=new Map(next.students.map(person=>[person.id,person]));
  const updates=new Map<string,Partial<TgmdStudent>>();
  for(const person of assessment.students){
    const old=before.get(person.id),fresh=after.get(person.id);if(!old||!fresh)continue;
    const keys=(['name','number','sex','birthDate'] as const).filter(key=>old[key]!==fresh[key]&&person[key]!==fresh[key]);
    if(keys.length)updates.set(person.id,Object.fromEntries(keys.map(key=>[key,fresh[key]])) as Partial<TgmdStudent>);
  }
  if(!updates.size)return {studentIds:[]};
  const students=assessment.students.map(person=>({...person,...updates.get(person.id)}));
  if(students.some(person=>!validTgmdStudentProfile({sex:person.sex,birthDate:person.birthDate},assessment.date)))return {studentIds:[],issue:'birthDate'};
  if(new Set(students.map(person=>person.number)).size!==students.length)return {studentIds:[],issue:'number'};
  for(const person of assessment.students)Object.assign(person,updates.get(person.id));
  return {studentIds:[...updates.keys()]};
}
export const TGMD_ROSTER_SYNC_MESSAGES={birthDate:'出生日期晚于进行中测评的日期，请核对后再保存。',number:'该编号与进行中测评里的另一位学生重复，请换一个编号。'} as const;
export type TgmdCommand = { operationId:string; expectedRevision:number; command:'saveRoster'; payload:{roster:TgmdRoster;syncOngoing?:true} } | { operationId:string; expectedRevision:number; command:'saveAssessment'; payload:{assessment:TgmdAssessment} } | { operationId:string; expectedRevision:number; command:'saveStudentProfile'; payload:TgmdStudentProfilePayload };
export interface TgmdCommandReceipt { ok:true; protocol:typeof TGMD_PROTOCOL; operationId:string; workspace:TgmdWorkspace }
export interface TgmdError { ok:false; code:string; error:string; operationId?:string }
export type TgmdReconcileRequest = TgmdCommand;
export type TgmdReconcileResponse = {ok:true;protocol:typeof TGMD_PROTOCOL;status:'confirmed';operationId:string;workspace:TgmdWorkspace} | {ok:true;protocol:typeof TGMD_PROTOCOL;status:'unknown';operationId:string};
export type TgmdCommandResponse = TgmdCommandReceipt;
export type TgmdCommandResolution = TgmdReconcileResponse;
