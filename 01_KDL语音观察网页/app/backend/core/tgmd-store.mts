import { validTgmdMissing, validTgmdStudentProfile, mergeTgmdRosterProfile, applyTgmdRosterChanges, TGMD_ROSTER_SYNC_MESSAGES } from '../../contracts/tgmd-contracts.ts';
import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { Member, Roster } from '../../contracts/collection-contracts.ts';
import { TGMD_PROTOCOL, TGMD_RULE_VERSION } from '../../contracts/tgmd-contracts.ts';
import type { TgmdRoster, TgmdAssessment, TgmdStudent, TgmdStudentProfile, TgmdAssessmentStudent, TgmdWorkspace, TgmdCommandReceipt, TgmdReconcileResponse } from '../../contracts/tgmd-contracts.ts';
import { createTgmdCollaborationStore } from './tgmd-collaboration-store.mjs';
import type { TgmdCollaborationPort } from './tgmd-collaboration-store.mjs';
import type { TgmdTeacher } from '../../contracts/tgmd-collaboration-contracts.ts';

export type TgmdErrorCode = 'TGMD_INVALID' | 'TGMD_FORBIDDEN' | 'TGMD_NOT_FOUND' | 'TGMD_CONFLICT' | 'TGMD_CAPACITY' | 'TGMD_UNAVAILABLE' | 'TGMD_ROSTER_CONFLICT' | 'TGMD_ROSTER_STUDENT_MISSING' | 'TGMD_ROSTER_BIRTH_DATE' | 'TGMD_ROSTER_NUMBER';
const messages: Record<TgmdErrorCode,string> = {
  TGMD_INVALID:'测评资料格式不正确，请检查名单、日期和评分。', TGMD_FORBIDDEN:'当前账号不能操作这份测评资料。',
  TGMD_NOT_FOUND:'测评或名单不存在，或当前账号不可查看。', TGMD_CONFLICT:'测评资料已更新，请保留本机修改并核对最新版本。',
  TGMD_CAPACITY:'测评资料达到当前容量限制，请先导出资料并联系管理员扩展容量。', TGMD_UNAVAILABLE:'测评保存资料无法读取，请保留本机记录并联系管理员。',
  TGMD_ROSTER_CONFLICT:'班级名单中的资料已更新，请先核对班级名单中的性别和出生日期。',
  TGMD_ROSTER_STUDENT_MISSING:'班级名单中已找不到这位学生，请联系班级老师核对。',
  TGMD_ROSTER_BIRTH_DATE:TGMD_ROSTER_SYNC_MESSAGES.birthDate,
  TGMD_ROSTER_NUMBER:TGMD_ROSTER_SYNC_MESSAGES.number,
};
export class TgmdStoreError extends Error {
  readonly status:number;
  constructor(readonly code:TgmdErrorCode) {
    super(messages[code]); this.status=code==='TGMD_FORBIDDEN'?403:code==='TGMD_NOT_FOUND'?404:code==='TGMD_UNAVAILABLE'?503:['TGMD_CONFLICT','TGMD_CAPACITY','TGMD_ROSTER_CONFLICT','TGMD_ROSTER_STUDENT_MISSING'].includes(code)?409:400;
  }
}
function requireValue(value:unknown,code:TgmdErrorCode='TGMD_INVALID'):asserts value { if(!value)throw new TgmdStoreError(code); }
const clone=<T,>(value:T):T=>structuredClone(value);
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const fields=(value:unknown,allowed:readonly string[],required:readonly string[]=allowed):value is Record<string,unknown>=>record(value)&&Object.keys(value).every(key=>allowed.includes(key))&&required.every(key=>Object.hasOwn(value,key));
const id=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const text=(value:unknown,max=120,empty=false):value is string=>typeof value==='string'&&(empty||value.trim().length>0)&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
const integer=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const timestamp=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item:unknown)=>record(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const signatureOf=(value:unknown)=>'sha256:'+createHash('sha256').update(canonical(value)).digest('hex');
const storagePrefix='kdl.tgmd.deflate.v1:';
const maximumStoredJsonBytes=32*1024*1024;
/** Stored compression is versioned; JSON-only fixtures/old snapshots remain readable. */
export function decodeTgmdStoredJson(value:string):unknown {
  try {
    const json=value.startsWith(storagePrefix)?inflateRawSync(Buffer.from(value.slice(storagePrefix.length),'base64'),{maxOutputLength:maximumStoredJsonBytes}).toString('utf8'):value;
    requireValue(Buffer.byteLength(json)<=maximumStoredJsonBytes,'TGMD_UNAVAILABLE'); return JSON.parse(json) as unknown;
  } catch(error) {if(error instanceof TgmdStoreError)throw error;throw new TgmdStoreError('TGMD_UNAVAILABLE');}
}
function encodeStored(value:unknown):string {
  const bytes=Buffer.from(JSON.stringify(value));requireValue(bytes.length<=maximumStoredJsonBytes,'TGMD_CAPACITY');
  return storagePrefix+deflateRawSync(bytes,{level:3}).toString('base64');
}
const ownId=(value:string,kind:'student'|'roster'|'assessment')=>value.startsWith('tgmd-'+kind+'-')&&value.length>kind.length+6;
const sameStudent=(a:TgmdStudent,b:TgmdStudent)=>canonical(a)===canonical(b);
const studentKeys=['id','name','number','sex','birthDate','dominantHand','dominantFoot'] as const;
function student(value:unknown,assessmentDate?:string):TgmdStudent {
  requireValue(fields(value,studentKeys,['id','name','number','sex','birthDate'])&&id(value.id)&&text(value.name,80)&&text(value.number,24)
    &&typeof value.sex==='string'&&['male','female','unknown'].includes(value.sex)&&(value.birthDate===''||date(value.birthDate))
    &&(!assessmentDate||!value.birthDate||String(value.birthDate)<=assessmentDate)
    &&(value.dominantHand===undefined||text(value.dominantHand,24,true))&&(value.dominantFoot===undefined||text(value.dominantFoot,24,true)));
  return {id:value.id,name:value.name.trim(),number:value.number.trim(),sex:value.sex as TgmdStudent['sex'],birthDate:value.birthDate as string,
    ...(value.dominantHand===undefined?{}:{dominantHand:value.dominantHand as string}),...(value.dominantFoot===undefined?{}:{dominantFoot:value.dominantFoot as string})};
}
function uniqueStudents(students:TgmdStudent[]):void {
  requireValue(new Set(students.map(item=>item.id)).size===students.length&&new Set(students.map(item=>item.number)).size===students.length);
}
function commandEnvelope(input:unknown):Record<string,unknown> {
  requireValue(fields(input,['operationId','expectedRevision','command','payload'])&&id(input.operationId)&&integer(input.expectedRevision)&&typeof input.command==='string'&&['saveRoster','saveAssessment','saveStudentProfile'].includes(input.command)&&record(input.payload));
  return input;
}
export interface TgmdStorePort extends TgmdCollaborationPort {
  workspace(actor:string):TgmdWorkspace;
  execute(actor:string,input:unknown):TgmdCommandReceipt;
  reconcile(actor:string,input:unknown):TgmdReconcileResponse;
}
export interface TgmdContext { actor:Member; rosters:Roster[]; directory:TgmdTeacher[] }
export interface TgmdStoreOptions {
  /** The classroom owner supplies its existing connection and transaction. */
  database:DatabaseSync;
  context(actor:string):TgmdContext;
  transact<T>(actor:string,operation:(context:TgmdContext)=>T):T;
  now:()=>number;
}
interface WorkspaceRow { revision:number; data:string }
interface ReceiptRow { signature:string; response:string }
interface StoredReceipt { schema:'kdl.tgmd.receipt.v1';operationId:string;revision:number;rosters:Array<[string,number]>;assessments:Array<[string,number]> }
interface IdentityRow { owner_id:string; source_roster_id:string|null }

/** This port never opens/closes SQLite or starts a second transaction/worker. */
export function createTgmdStore({database,context,transact,now}:TgmdStoreOptions):TgmdStorePort {
  function schemaReady():boolean {
    const value=database.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name IN ('tgmd_workspaces','tgmd_receipts','tgmd_history','tgmd_student_identities')").get() as {n:number};
    requireValue(value.n===0||value.n===4,'TGMD_UNAVAILABLE'); return value.n===4;
  }
  function ensureSchema():void {
    database.exec(`CREATE TABLE IF NOT EXISTS tgmd_workspaces(owner_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tgmd_receipts(owner_id TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,response TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(owner_id,operation_id));
    CREATE TABLE IF NOT EXISTS tgmd_history(owner_id TEXT NOT NULL,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,version INTEGER NOT NULL,operation_id TEXT NOT NULL,at TEXT NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(owner_id,entity_type,entity_id,version));
    CREATE TABLE IF NOT EXISTS tgmd_student_identities(owner_id TEXT NOT NULL,student_id TEXT NOT NULL,source_roster_id TEXT,PRIMARY KEY(owner_id,student_id));
    CREATE INDEX IF NOT EXISTS tgmd_history_entity ON tgmd_history(entity_type,entity_id);
    CREATE INDEX IF NOT EXISTS tgmd_identity_student ON tgmd_student_identities(student_id);`);
  }
  const queries={
    load:'SELECT revision,data FROM tgmd_workspaces WHERE owner_id=?',
    save:'INSERT INTO tgmd_workspaces(owner_id,revision,data) VALUES (?,?,?) ON CONFLICT(owner_id) DO UPDATE SET revision=excluded.revision,data=excluded.data',
    receipt:'SELECT signature,response FROM tgmd_receipts WHERE owner_id=? AND operation_id=?',
    putReceipt:'INSERT INTO tgmd_receipts(owner_id,operation_id,signature,response,at) VALUES (?,?,?,?,?)',
    history:'INSERT INTO tgmd_history(owner_id,entity_type,entity_id,version,operation_id,at,snapshot) VALUES (?,?,?,?,?,?,?)',
    historyRead:'SELECT snapshot FROM tgmd_history WHERE owner_id=? AND entity_type=? AND entity_id=? AND version=?',
    entityOwner:'SELECT owner_id FROM tgmd_history WHERE entity_type=? AND entity_id=? LIMIT 1',
    identity:'SELECT owner_id,source_roster_id FROM tgmd_student_identities WHERE student_id=?',
    putIdentity:'INSERT OR IGNORE INTO tgmd_student_identities(owner_id,student_id,source_roster_id) VALUES (?,?,?)',
  } as const;
  const statement=(name:keyof typeof queries)=>database.prepare(queries[name]);
  function restoreReceipt(actor:string,serialized:string):TgmdCommandReceipt {
    const stored=decodeTgmdStoredJson(serialized) as StoredReceipt|TgmdCommandReceipt;
    if(!('schema' in stored))return stored;
    requireValue(stored.schema==='kdl.tgmd.receipt.v1'&&Array.isArray(stored.rosters)&&Array.isArray(stored.assessments),'TGMD_UNAVAILABLE');
    const restore=<T,>(kind:'roster'|'assessment',refs:Array<[string,number]>):T[]=>refs.map(([entityId,version])=>{
      const row=statement('historyRead').get(actor,kind,entityId,version) as {snapshot:string}|undefined;
      requireValue(row,'TGMD_UNAVAILABLE');return decodeTgmdStoredJson(row.snapshot) as T;
    });
    return {ok:true,protocol:TGMD_PROTOCOL,operationId:stored.operationId,workspace:{protocol:TGMD_PROTOCOL,revision:stored.revision,
      rosters:restore<TgmdRoster>('roster',stored.rosters),assessments:restore<TgmdAssessment>('assessment',stored.assessments)}};
  }
  function read(actor:string):TgmdWorkspace {
    const row=schemaReady()?statement('load').get(actor) as unknown as WorkspaceRow|undefined:undefined;
    if(!row)return {protocol:TGMD_PROTOCOL,revision:0,rosters:[],assessments:[]};
    try {
      const value=decodeTgmdStoredJson(row.data);
      requireValue(record(value)&&value.protocol===TGMD_PROTOCOL&&value.revision===row.revision&&Array.isArray(value.rosters)&&Array.isArray(value.assessments),'TGMD_UNAVAILABLE');
      return value as unknown as TgmdWorkspace;
    } catch(error) { if(error instanceof TgmdStoreError)throw error; throw new TgmdStoreError('TGMD_UNAVAILABLE'); }
  }
  function rosterSave(raw:unknown,workspace:TgmdWorkspace,c:TgmdContext):TgmdRoster {
    requireValue(fields(raw,['id','ownerId','version','schoolName','className','students','archived','sourceRosterId','sourceRosterVersion'],['id','ownerId','version','schoolName','className','students','archived'])
      &&id(raw.id)&&ownId(raw.id,'roster')&&raw.ownerId===c.actor.id&&integer(raw.version)&&text(raw.schoolName,120,true)&&text(raw.className)
      &&typeof raw.archived==='boolean'&&Array.isArray(raw.students)&&raw.students.length>0&&raw.students.length<=500
      &&(raw.sourceRosterId===undefined||id(raw.sourceRosterId))&&(raw.sourceRosterVersion===undefined||integer(raw.sourceRosterVersion)&&raw.sourceRosterVersion>0));
    const existing=workspace.rosters.find(item=>item.id===raw.id);
    requireValue(raw.version===(existing?.version??0),'TGMD_CONFLICT');
    requireValue(existing||workspace.rosters.length<200,'TGMD_CAPACITY');
    requireValue(!workspace.rosters.some(item=>item.id!==raw.id&&!item.archived&&!raw.archived&&item.schoolName===String(raw.schoolName).trim()&&item.className===String(raw.className).trim()),'TGMD_CONFLICT');
    requireValue(!existing||(existing.sourceRosterId===raw.sourceRosterId&&existing.sourceRosterVersion===raw.sourceRosterVersion),'TGMD_CONFLICT');
    const students=raw.students.map(item=>student(item)); uniqueStudents(students);
    let source:Roster|undefined;
    if(raw.sourceRosterId&&!existing) {
      requireValue(c.actor.role==='admin','TGMD_FORBIDDEN');
      source=c.rosters.find(item=>item.id===raw.sourceRosterId); requireValue(source,'TGMD_NOT_FOUND');
      requireValue(source.version===raw.sourceRosterVersion&&source.schoolName===String(raw.schoolName).trim()&&source.className===String(raw.className).trim(),'TGMD_CONFLICT');
    }
    if(!raw.sourceRosterId)requireValue(raw.sourceRosterVersion===undefined);
    for(const item of students) {
      const previous=existing?.students.find(candidate=>candidate.id===item.id);
      if(source)requireValue(source.students.some(candidate=>candidate.id===item.id&&candidate.name===item.name&&candidate.number===item.number),'TGMD_FORBIDDEN');
      else if(!previous)requireValue(ownId(item.id,'student'),'TGMD_FORBIDDEN');
      const known=statement('identity').all(item.id) as unknown as IdentityRow[];
      if(ownId(item.id,'student'))requireValue(known.every(candidate=>candidate.owner_id===c.actor.id),'TGMD_CONFLICT');
      else requireValue(!!source||!!previous,'TGMD_FORBIDDEN');
      statement('putIdentity').run(c.actor.id,item.id,(raw.sourceRosterId as string|undefined)??null);
    }
    return {id:raw.id,ownerId:c.actor.id,version:Number(raw.version)+1,schoolName:String(raw.schoolName).trim(),className:String(raw.className).trim(),students,archived:raw.archived,
      ...(raw.sourceRosterId===undefined?{}:{sourceRosterId:raw.sourceRosterId as string,sourceRosterVersion:raw.sourceRosterVersion as number})};
  }
  function assessmentSave(raw:unknown,workspace:TgmdWorkspace,c:TgmdContext,at:string):TgmdAssessment {
    requireValue(fields(raw,['id','ownerId','version','name','date','rosterId','rosterVersion','students','status','archived','ruleVersion','createdAt','updatedAt','schoolName','className','teacherName','note'],['id','ownerId','version','name','date','rosterId','rosterVersion','students','status','archived','ruleVersion','createdAt','updatedAt'])
      &&id(raw.id)&&ownId(raw.id,'assessment')&&raw.ownerId===c.actor.id&&integer(raw.version)&&text(raw.name)&&date(raw.date)&&id(raw.rosterId)&&integer(raw.rosterVersion)&&raw.rosterVersion>0
      &&Array.isArray(raw.students)&&raw.students.length>0&&raw.students.length<=500&&typeof raw.status==='string'&&['draft','ongoing','completed'].includes(raw.status)&&typeof raw.archived==='boolean'
      &&raw.ruleVersion===TGMD_RULE_VERSION&&timestamp(raw.createdAt)&&timestamp(raw.updatedAt)
      &&(raw.schoolName===undefined||text(raw.schoolName,120,true))&&(raw.className===undefined||text(raw.className))&&(raw.teacherName===undefined||text(raw.teacherName,80))
      &&(raw.note===undefined||text(raw.note,4000,true)));
    const sharedSchema=database.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='tgmd_collab_assessments'").get();
    if(sharedSchema)requireValue(!database.prepare('SELECT id FROM tgmd_collab_assessments WHERE id=?').get(raw.id as string),'TGMD_CONFLICT');
    const existing=workspace.assessments.find(item=>item.id===raw.id);
    requireValue(raw.version===(existing?.version??0),'TGMD_CONFLICT');
    requireValue(existing||workspace.assessments.length<2000,'TGMD_CAPACITY');
    const source=statement('historyRead').get(c.actor.id,'roster',raw.rosterId,raw.rosterVersion) as {snapshot:string}|undefined;
    requireValue(source,'TGMD_NOT_FOUND'); const roster=decodeTgmdStoredJson(source.snapshot) as TgmdRoster;
    requireValue(!roster.archived||!!existing,'TGMD_CONFLICT');
    const students:TgmdAssessmentStudent[]=raw.students.map(value=>{
      requireValue(fields(value,[...studentKeys,'scores','attendance','note','cursor','missing'],[...studentKeys.filter(key=>!['dominantHand','dominantFoot'].includes(key)),'scores','attendance','note','cursor'])
        &&Array.isArray(value.scores)&&value.scores.length===100&&value.scores.every(score=>score===null||score===0||score===1)
        &&validTgmdMissing(value.missing,value.scores)
        &&typeof value.attendance==='string'&&['present','absent','unable'].includes(value.attendance)&&text(value.note,4000,true)
        &&fields(value.cursor,['skill','trial'])&&integer(value.cursor.skill)&&value.cursor.skill<13&&[0,1].includes(Number(value.cursor.trial))&&typeof value.cursor.trial==='number');
      const core=student(Object.fromEntries(studentKeys.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]])),raw.date as string);
      const old=existing?.students.find(item=>item.id===core.id);
      const known=old&&existing?.status!=='draft'?Object.fromEntries(studentKeys.filter(key=>Object.hasOwn(old,key)).map(key=>[key,old[key]])) as unknown as TgmdStudent:roster.students.find(item=>item.id===core.id);
      requireValue(known&&sameStudent(core,known),'TGMD_FORBIDDEN');
      const missing=Object.fromEntries(Object.entries((value.missing??old?.missing??{}) as Record<string,'missed-observation'|'not-performed'>).filter(([key])=>(value.scores as unknown[])[Number(key)]===null));
      return {...core,...(Object.keys(missing).length?{missing}:{}),scores:clone(value.scores) as TgmdAssessmentStudent['scores'],attendance:value.attendance as TgmdAssessmentStudent['attendance'],note:value.note,cursor:clone(value.cursor) as unknown as TgmdAssessmentStudent['cursor']};
    }); uniqueStudents(students);
    if(existing&&existing.status!=='draft')requireValue(raw.status!=='draft'&&raw.rosterId===existing.rosterId&&raw.rosterVersion===existing.rosterVersion&&raw.date===existing.date&&existing.students.every(item=>students.some(candidate=>candidate.id===item.id)),'TGMD_CONFLICT');
    const hasScores=students.some(item=>item.scores.some(score=>score!==null)); requireValue(raw.status!=='draft'||!hasScores);
    return {id:raw.id,ownerId:c.actor.id,version:Number(raw.version)+1,name:raw.name.trim(),date:raw.date,rosterId:raw.rosterId,rosterVersion:raw.rosterVersion,students,
      status:raw.status as TgmdAssessment['status'],archived:raw.archived,ruleVersion:TGMD_RULE_VERSION,createdAt:existing?.createdAt??at,updatedAt:at,
      schoolName:existing&&existing.status!=='draft'?existing.schoolName??roster.schoolName:roster.schoolName,
      className:existing&&existing.status!=='draft'?existing.className??roster.className:roster.className,
      teacherName:existing?.teacherName??c.actor.displayName,...(raw.note===undefined?{}:{note:raw.note})};
  }
  function syncRosterProfile(workspace:TgmdWorkspace,a:TgmdAssessment,previous:TgmdStudentProfile,studentId:string,profile:TgmdStudentProfile,operationId:string,at:string):boolean {
    const roster=workspace.rosters.find(row=>row.id===a.rosterId&&row.ownerId===a.ownerId),person=roster?.students.find(row=>row.id===studentId);
    requireValue(roster&&person,'TGMD_ROSTER_STUDENT_MISSING');
    const merged=mergeTgmdRosterProfile(person,previous,profile);requireValue(merged,'TGMD_ROSTER_CONFLICT');
    if(merged.sex===person.sex&&merged.birthDate===person.birthDate)return false;
    Object.assign(person,merged);roster.version++;
    statement('history').run(a.ownerId,'roster',roster.id,roster.version,operationId,at,encodeStored(roster));
    return true;
  }
  function profileSave(payload:unknown,workspace:TgmdWorkspace,at:string,operationId:string):TgmdAssessment {
    requireValue(fields(payload,['assessmentId','studentId','expectedVersion','profile','syncRoster'],['assessmentId','studentId','expectedVersion','profile'])&&(!Object.hasOwn(payload,'syncRoster')||payload.syncRoster===true)&&id(payload.assessmentId)&&id(payload.studentId)&&integer(payload.expectedVersion)&&validTgmdStudentProfile(payload.profile));
    const existing=workspace.assessments.find(item=>item.id===payload.assessmentId);
    requireValue(existing,'TGMD_NOT_FOUND');
    requireValue(existing.version===payload.expectedVersion&&existing.status!=='draft','TGMD_CONFLICT');
    requireValue(validTgmdStudentProfile(payload.profile,existing.date));
    const next=clone(existing),person=next.students.find(item=>item.id===payload.studentId);
    requireValue(person,'TGMD_NOT_FOUND');
    if(payload.syncRoster)syncRosterProfile(workspace,existing,person,person.id,payload.profile,operationId,at);
    Object.assign(person,clone(payload.profile));next.version++;next.updatedAt=at;
    return next;
  }
  const {syncRosterStudents,...collaboration}=createTgmdCollaborationStore({database,context,transact,now,personalWorkspace:read,
    syncRosterProfile(a,previous,studentId,profile,operationId,at){
      // Called only after collaboration permissions/version checks, inside its transaction.
      const workspace=read(a.ownerId);
      if(syncRosterProfile(workspace,a,previous,studentId,profile,operationId,at)){
        workspace.revision++;statement('save').run(a.ownerId,workspace.revision,encodeStored(workspace));
      }
    }});
  return {
    ...collaboration,
    workspace(actor) { context(actor); return clone(read(actor)); },
    execute(actor,request) {
      const input=commandEnvelope(request);
      const signature=signatureOf(input);
      return transact(actor,c=>{
        if(!schemaReady())ensureSchema();
        const old=statement('receipt').get(actor,input.operationId as string) as unknown as ReceiptRow|undefined;
        if(old) { requireValue(old.signature===signature,'TGMD_CONFLICT'); return restoreReceipt(actor,old.response); }
        const workspace=read(actor); requireValue(workspace.revision===input.expectedRevision,'TGMD_CONFLICT');
        const at=new Date(now()).toISOString();
        const command=input.command as 'saveRoster'|'saveAssessment'|'saveStudentProfile';
        requireValue(record(input.payload));
        const syncOngoing=command==='saveRoster'&&Object.hasOwn(input.payload,'syncOngoing');
        if(command!=='saveStudentProfile')requireValue(fields(input.payload,[command==='saveRoster'?'roster':'assessment',...(syncOngoing?['syncOngoing']:[])]));
        if(syncOngoing)requireValue(input.payload.syncOngoing===true);
        const entity=command==='saveStudentProfile'?profileSave(input.payload,workspace,at,input.operationId as string):command==='saveRoster'?rosterSave((input.payload as Record<string,unknown>).roster,workspace,c):assessmentSave((input.payload as Record<string,unknown>).assessment,workspace,c,at);
        if(syncOngoing){
          const roster=entity as TgmdRoster,previous=workspace.rosters.find(row=>row.id===roster.id);
          for(const assessment of workspace.assessments){
            const result=applyTgmdRosterChanges(assessment,previous,roster);
            if(result.issue)throw new TgmdStoreError(result.issue==='birthDate'?'TGMD_ROSTER_BIRTH_DATE':'TGMD_ROSTER_NUMBER');
            if(result.studentIds.length){assessment.version++;assessment.updatedAt=at;statement('history').run(actor,'assessment',assessment.id,assessment.version,input.operationId as string,at,encodeStored(assessment));}
          }
          syncRosterStudents(previous,roster,input.operationId as string,at);
        }
        const kind=command==='saveRoster'?'roster':'assessment';
        const owner=statement('entityOwner').get(kind,entity.id) as {owner_id:string}|undefined;
        requireValue(!owner||owner.owner_id===actor,'TGMD_CONFLICT');
        if(kind==='roster') {const index=workspace.rosters.findIndex(item=>item.id===entity.id); if(index<0)workspace.rosters.push(entity as TgmdRoster);else workspace.rosters[index]=entity as TgmdRoster;}
        else {const index=workspace.assessments.findIndex(item=>item.id===entity.id);if(index<0)workspace.assessments.push(entity as TgmdAssessment);else workspace.assessments[index]=entity as TgmdAssessment;}
        workspace.revision++;
        const response:TgmdCommandReceipt={ok:true,protocol:TGMD_PROTOCOL,operationId:input.operationId as string,workspace};
        // Reference immutable entity versions instead of copying the full
        // growing workspace into every keypress receipt.
        const storedReceipt:StoredReceipt={schema:'kdl.tgmd.receipt.v1',operationId:response.operationId,revision:workspace.revision,
          rosters:workspace.rosters.map(item=>[item.id,item.version]),assessments:workspace.assessments.map(item=>[item.id,item.version])};
        statement('history').run(actor,kind,entity.id,entity.version,input.operationId as string,at,encodeStored(entity));
        statement('save').run(actor,workspace.revision,encodeStored(workspace));
        statement('putReceipt').run(actor,input.operationId as string,signature,encodeStored(storedReceipt),at);
        return clone(response);
      });
    },
    reconcile(actor,request) {
      const input=commandEnvelope(request); context(actor);
      const operationId=input.operationId as string;
      const found=schemaReady()?statement('receipt').get(actor,operationId) as unknown as ReceiptRow|undefined:undefined;
      if(found)requireValue(found.signature===signatureOf(input),'TGMD_CONFLICT');
      return found?{ok:true,protocol:TGMD_PROTOCOL,status:'confirmed',operationId,workspace:restoreReceipt(actor,found.response).workspace}
        :{ok:true,protocol:TGMD_PROTOCOL,status:'unknown',operationId};
    },
  };
}
