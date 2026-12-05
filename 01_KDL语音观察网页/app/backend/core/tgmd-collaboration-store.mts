import { createHash, randomUUID } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { TGMD_RULE_VERSION, validTgmdMissing, validTgmdStudentProfile, applyTgmdRosterChanges } from '../../contracts/tgmd-contracts.ts';
import type { TgmdWorkspace, TgmdAssessment, TgmdStudentProfile, TgmdRoster } from '../../contracts/tgmd-contracts.ts';
import { TGMD_COLLABORATION_PROTOCOL } from '../../contracts/tgmd-collaboration-contracts.ts';
import type { TgmdCollaborationAssessment, TgmdCollaborationCommand, TgmdCollaborationWorkspace, TgmdCollaborationReceipt, TgmdCollaborationReconcile, TgmdInvitation } from '../../contracts/tgmd-collaboration-contracts.ts';
import { TgmdStoreError, decodeTgmdStoredJson } from './tgmd-store.mjs';
import type { TgmdContext, TgmdStoreOptions, TgmdErrorCode } from './tgmd-store.mjs';

const clone=<T,>(value:T):T=>structuredClone(value);
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const fields=(value:unknown,allowed:readonly string[]):value is Record<string,unknown>=>record(value)&&Object.keys(value).length===allowed.length&&Object.keys(value).every(key=>allowed.includes(key));
const id=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const integer=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
const text=(value:unknown,max=120,empty=false):value is string=>typeof value==='string'&&(empty||value.trim().length>0)&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
function requireValue(value:unknown,code:TgmdErrorCode='TGMD_INVALID'):asserts value {if(!value)throw new TgmdStoreError(code);}
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item:unknown)=>record(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const signature=(value:unknown)=>'sha256:'+createHash('sha256').update(canonical(value)).digest('hex');
const encode=(value:unknown):string=>{
  const bytes=Buffer.from(JSON.stringify(value));requireValue(bytes.length<=32*1024*1024,'TGMD_CAPACITY');
  return 'kdl.tgmd.deflate.v1:'+deflateRawSync(bytes,{level:3}).toString('base64');
};
const keys={
  createAssessment:['assessmentId','rosterId','studentIds','name','date'],invite:['assessmentId','toMemberId'],
  respondInvitation:['invitationId','action'],claimStudent:['assessmentId','studentId','expectedAssignmentEpoch'],
  assignStudent:['assessmentId','studentId','toMemberId','expectedAssignmentEpoch'],
  saveStudent:['assessmentId','studentId','expectedVersion','assignmentEpoch','student'],
  saveStudentProfile:['assessmentId','studentId','expectedVersion','assignmentEpoch','profile'],
  sendHandoff:['assessmentId','studentId','toMemberId','expectedVersion','assignmentEpoch'],
  respondHandoff:['assessmentId','handoffId','action'],setStatus:['assessmentId','status','expectedVersion'],
} as const;
function envelope(value:unknown):TgmdCollaborationCommand {
  requireValue(fields(value,['operationId','command','payload'])&&id(value.operationId)&&typeof value.command==='string'&&Object.hasOwn(keys,value.command));
  const command=value.command as keyof typeof keys;
  const sync=command==='saveStudentProfile'&&record(value.payload)&&Object.hasOwn(value.payload,'syncRoster');
  const rosterVersion=command==='saveStudentProfile'&&record(value.payload)&&Object.hasOwn(value.payload,'expectedRosterProfileVersion');
  requireValue(fields(value.payload,[...keys[command],...(sync?['syncRoster']:[]),...(rosterVersion?['expectedRosterProfileVersion']:[])]));
  if(sync)requireValue(value.payload.syncRoster===true);
  if(rosterVersion)requireValue(integer(value.payload.expectedRosterProfileVersion));
  const p=value.payload;
  for(const key of ['assessmentId','rosterId','studentId','toMemberId','invitationId','handoffId'])if(Object.hasOwn(p,key))requireValue(id(p[key]));
  for(const key of ['expectedAssignmentEpoch','expectedVersion','assignmentEpoch'])if(Object.hasOwn(p,key))requireValue(integer(p[key]));
  if(command==='createAssessment')requireValue(String(p.assessmentId).startsWith('tgmd-assessment-')&&text(p.name)&&date(p.date)
    &&Array.isArray(p.studentIds)&&p.studentIds.length>0&&p.studentIds.length<=500&&p.studentIds.every(id)&&new Set(p.studentIds).size===p.studentIds.length);
  if(command==='respondInvitation')requireValue(p.action==='accept'||p.action==='decline');
  if(command==='respondHandoff')requireValue(p.action==='accept'||p.action==='decline'||p.action==='cancel');
  if(command==='setStatus')requireValue(p.status==='ongoing'||p.status==='completed');
  if(command==='saveStudentProfile')requireValue(validTgmdStudentProfile(p.profile));
  if(command==='saveStudent')requireValue(fields(p.student,['scores','attendance','note','cursor',...(record(p.student)&&Object.hasOwn(p.student,'missing')?['missing']:[])])
    &&Array.isArray(p.student.scores)&&p.student.scores.length===100&&p.student.scores.every(score=>score===0||score===1||score===null)
    &&validTgmdMissing(p.student.missing,p.student.scores)
    &&typeof p.student.attendance==='string'&&['present','absent','unable'].includes(p.student.attendance)&&text(p.student.note,4000,true)
    &&fields(p.student.cursor,['skill','trial'])&&integer(p.student.cursor.skill)&&p.student.cursor.skill<13&&(p.student.cursor.trial===0||p.student.cursor.trial===1));
  return value as unknown as TgmdCollaborationCommand;
}
interface AssessmentRow {data:string}
interface InvitationRow {data:string}
interface ReceiptRow {signature:string;assessment_id:string}
export interface TgmdCollaborationPort {
  collaborationWorkspace(actor:string):TgmdCollaborationWorkspace;
  executeCollaboration(actor:string,input:unknown):TgmdCollaborationReceipt;
  reconcileCollaboration(actor:string,input:unknown):TgmdCollaborationReconcile;
}

/** Shares the original classroom connection, transaction fence and backup boundary. */
export function createTgmdCollaborationStore({database,context,transact,now,personalWorkspace,syncRosterProfile}:TgmdStoreOptions&{personalWorkspace(actor:string):TgmdWorkspace;syncRosterProfile(a:TgmdAssessment,previous:TgmdStudentProfile,studentId:string,profile:TgmdStudentProfile,operationId:string,at:string):void}):TgmdCollaborationPort&{syncRosterStudents(previous:TgmdRoster|undefined,next:TgmdRoster,operationId:string,at:string):void} {
  function snapshot<T>(operation:()=>T):T {
    if(database.isTransaction)return operation();
    database.exec('BEGIN');
    try {const value=operation();database.exec('COMMIT');return value;}
    catch(error) {database.exec('ROLLBACK');throw error;}
  }
  function ready():boolean {
    const row=database.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name IN ('tgmd_collab_meta','tgmd_collab_assessments','tgmd_collab_invitations','tgmd_collab_receipts','tgmd_collab_history')").get() as {n:number};
    requireValue(row.n===0||row.n===5,'TGMD_UNAVAILABLE');return row.n===5;
  }
  function ensure():void {
    database.exec(`CREATE TABLE IF NOT EXISTS tgmd_collab_meta(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO tgmd_collab_meta(id,revision) VALUES(1,0);
      CREATE TABLE IF NOT EXISTS tgmd_collab_assessments(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tgmd_collab_invitations(id TEXT PRIMARY KEY,assessment_id TEXT NOT NULL,to_member_id TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tgmd_collab_receipts(actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,assessment_id TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(actor_id,operation_id));
      CREATE TABLE IF NOT EXISTS tgmd_collab_history(assessment_id TEXT NOT NULL,version INTEGER NOT NULL,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,at TEXT NOT NULL,command TEXT NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(assessment_id,version));
      CREATE INDEX IF NOT EXISTS tgmd_collab_invitation_target ON tgmd_collab_invitations(to_member_id);`);
  }
  function assessment(assessmentId:string):TgmdCollaborationAssessment {
    const row=database.prepare('SELECT data FROM tgmd_collab_assessments WHERE id=?').get(assessmentId) as AssessmentRow|undefined;
    requireValue(row,'TGMD_NOT_FOUND');const value=decodeTgmdStoredJson(row.data);
    requireValue(record(value)&&value.id===assessmentId&&Array.isArray(value.members)&&Array.isArray(value.students),'TGMD_UNAVAILABLE');
    return value as unknown as TgmdCollaborationAssessment;
  }
  function joined(a:TgmdCollaborationAssessment,actor:string):void {requireValue(a.members.some(member=>member.id===actor),'TGMD_FORBIDDEN');}
  function organizer(a:TgmdCollaborationAssessment,actor:string):void {requireValue(a.ownerId===actor&&a.members.some(member=>member.id===actor&&member.role==='organizer'),'TGMD_FORBIDDEN');}
  function active(c:TgmdContext,memberId:string):void {requireValue(c.directory.some(member=>member.id===memberId),'TGMD_FORBIDDEN');}
  function ongoing(a:TgmdCollaborationAssessment):void {requireValue(a.status==='ongoing','TGMD_CONFLICT');}
  function pending(a:TgmdCollaborationAssessment,studentId:string):boolean {return a.handoffs.some(item=>item.studentId===studentId&&item.status==='pending');}
  function revision():number {return (database.prepare('SELECT revision FROM tgmd_collab_meta WHERE id=1').get() as {revision:number}).revision;}
  function read(actor:string,c:TgmdContext):TgmdCollaborationWorkspace {
    const workspace:TgmdCollaborationWorkspace={protocol:TGMD_COLLABORATION_PROTOCOL,revision:0,memberId:actor,assessments:[],invitations:[],directory:clone(c.directory)};
    if(!ready())return workspace;
    workspace.revision=revision();
    const rows=database.prepare('SELECT data FROM tgmd_collab_assessments ORDER BY rowid').all() as unknown as AssessmentRow[];
    workspace.assessments=rows.map(row=>decodeTgmdStoredJson(row.data) as TgmdCollaborationAssessment).filter(a=>a.members.some(member=>member.id===actor));
    const organized=new Set(workspace.assessments.filter(a=>a.ownerId===actor).map(a=>a.id));
    workspace.invitations=(database.prepare('SELECT data FROM tgmd_collab_invitations ORDER BY rowid').all() as unknown as InvitationRow[])
      .map(row=>decodeTgmdStoredJson(row.data) as TgmdInvitation).filter(item=>item.toMemberId===actor||organized.has(item.assessmentId));
    return clone(workspace);
  }
  function invitation(invitationId:string):TgmdInvitation {
    const row=database.prepare('SELECT data FROM tgmd_collab_invitations WHERE id=?').get(invitationId) as InvitationRow|undefined;
    requireValue(row,'TGMD_NOT_FOUND');return decodeTgmdStoredJson(row.data) as TgmdInvitation;
  }
  function putInvitation(value:TgmdInvitation):void {
    database.prepare('INSERT INTO tgmd_collab_invitations(id,assessment_id,to_member_id,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .run(value.id,value.assessmentId,value.toMemberId,encode(value));
  }
  // A receipt proves the old command committed; it never grants former scoring
  // ownership. Both replay and reconciliation return today's authorized state.
  function confirm(actor:string,input:TgmdCollaborationCommand,found:ReceiptRow,c:TgmdContext):TgmdCollaborationWorkspace {
    requireValue(found.signature===signature(input),'TGMD_CONFLICT');
    const a=assessment(found.assessment_id);
    if(input.command==='respondInvitation')requireValue(invitation(input.payload.invitationId).toMemberId===actor,'TGMD_FORBIDDEN');
    else joined(a,actor);
    return read(actor,c);
  }
  function apply(actor:string,input:TgmdCollaborationCommand,c:TgmdContext,at:string):TgmdCollaborationAssessment {
    if(input.command==='createAssessment') {
      const p=input.payload;
      requireValue(!database.prepare('SELECT id FROM tgmd_collab_assessments WHERE id=?').get(p.assessmentId),'TGMD_CONFLICT');
      const personal=personalWorkspace(actor),roster=personal.rosters.find(item=>item.id===p.rosterId&&!item.archived);
      requireValue(roster,'TGMD_NOT_FOUND');requireValue(!personal.assessments.some(item=>item.id===p.assessmentId),'TGMD_CONFLICT');
      requireValue(!database.prepare("SELECT entity_id FROM tgmd_history WHERE entity_type='assessment' AND entity_id=? LIMIT 1").get(p.assessmentId),'TGMD_CONFLICT');
      const count=database.prepare('SELECT count(*) AS n FROM tgmd_collab_assessments').get() as {n:number};requireValue(count.n<2000,'TGMD_CAPACITY');
      const selected=roster.students.filter(item=>p.studentIds.includes(item.id));requireValue(selected.length===p.studentIds.length,'TGMD_FORBIDDEN');
      requireValue(selected.every(item=>!item.birthDate||item.birthDate<=p.date));
      return {id:p.assessmentId,ownerId:actor,version:0,name:p.name.trim(),date:p.date,rosterId:roster.id,rosterVersion:roster.version,
        students:selected.map(item=>({...clone(item),scores:Array<null>(100).fill(null),attendance:'present',note:'',cursor:{skill:0,trial:0}})),
        status:'ongoing',archived:false,ruleVersion:TGMD_RULE_VERSION,createdAt:at,updatedAt:at,schoolName:roster.schoolName,className:roster.className,teacherName:c.actor.displayName,
        members:[{id:actor,displayName:c.actor.displayName,role:'organizer',joinedAt:at}],assignments:Object.fromEntries(selected.map(item=>[item.id,{memberId:'',epoch:0}])),
        studentVersions:Object.fromEntries(selected.map(item=>[item.id,0])),studentAuthors:Object.fromEntries(selected.map(item=>[item.id,[]])),handoffs:[]};
    }
    if(input.command==='respondInvitation') {
      const p=input.payload,inv=invitation(p.invitationId);requireValue(inv.toMemberId===actor,'TGMD_FORBIDDEN');requireValue(inv.status==='pending','TGMD_CONFLICT');
      const a=assessment(inv.assessmentId);
      if(p.action==='accept') {
        ongoing(a);active(c,a.ownerId);
        requireValue(!a.members.some(member=>member.id===actor),'TGMD_CONFLICT');requireValue(a.members.length<1000,'TGMD_CAPACITY');
        a.members.push({id:actor,displayName:c.actor.displayName,role:'scorer',joinedAt:at});
      }
      inv.status=p.action==='accept'?'accepted':'declined';inv.respondedAt=at;putInvitation(inv);return a;
    }
    const a=assessment(input.payload.assessmentId);joined(a,actor);
    if(input.command==='setStatus') {
      const p=input.payload;organizer(a,actor);requireValue(a.version===p.expectedVersion&&!a.handoffs.some(item=>item.status==='pending'),'TGMD_CONFLICT');
      requireValue(a.status!==p.status,'TGMD_CONFLICT');a.status=p.status;
      for(const assignment of Object.values(a.assignments))assignment.epoch++;
      if(p.status==='completed') {
        const invitations=database.prepare('SELECT data FROM tgmd_collab_invitations WHERE assessment_id=?').all(a.id) as unknown as InvitationRow[];
        for(const row of invitations) {
          const inv=decodeTgmdStoredJson(row.data) as TgmdInvitation;
          if(inv.status==='pending')putInvitation({...inv,status:'cancelled',respondedAt:at});
        }
      }
      return a;
    }
    if(input.command==='saveStudentProfile') {
      const p=input.payload,person=a.students.find(item=>item.id===p.studentId),assignment=a.assignments[p.studentId];
      requireValue(person&&assignment,'TGMD_NOT_FOUND');
      if(a.ownerId===actor)organizer(a,actor);else requireValue(assignment.memberId===actor,'TGMD_FORBIDDEN');
      requireValue(!pending(a,p.studentId)&&assignment.epoch===p.assignmentEpoch&&a.studentVersions[p.studentId]===p.expectedVersion,'TGMD_CONFLICT');
      requireValue((p.expectedRosterProfileVersion??0)===(a.rosterProfileVersions?.[p.studentId]??0),'TGMD_CONFLICT');
      requireValue(validTgmdStudentProfile(p.profile,a.date));
      if(p.syncRoster)syncRosterProfile(a,person,person.id,p.profile,input.operationId,at);
      Object.assign(person,clone(p.profile));a.studentVersions[p.studentId]=p.expectedVersion+1;
      return a;
    }
    ongoing(a);
    if(input.command==='invite') {
      const p=input.payload;organizer(a,actor);active(c,p.toMemberId);requireValue(!a.members.some(member=>member.id===p.toMemberId),'TGMD_CONFLICT');
      const invites=(database.prepare('SELECT data FROM tgmd_collab_invitations WHERE assessment_id=? AND to_member_id=?').all(a.id,p.toMemberId) as unknown as InvitationRow[]).map(row=>decodeTgmdStoredJson(row.data) as TgmdInvitation);
      requireValue(!invites.some(item=>item.status==='pending'),'TGMD_CONFLICT');requireValue(invites.length<100,'TGMD_CAPACITY');
      putInvitation({id:'tgmd-invitation-'+randomUUID(),assessmentId:a.id,assessmentName:a.name,fromMemberId:actor,fromName:c.actor.displayName,toMemberId:p.toMemberId,status:'pending',createdAt:at});return a;
    }
    if(input.command==='respondHandoff') {
      const p=input.payload,h=a.handoffs.find(item=>item.id===p.handoffId);requireValue(h,'TGMD_NOT_FOUND');requireValue(h.status==='pending','TGMD_CONFLICT');
      requireValue(p.action==='cancel'?h.fromMemberId===actor:h.toMemberId===actor,'TGMD_FORBIDDEN');
      const assignment=a.assignments[h.studentId];requireValue(assignment?.memberId===h.fromMemberId,'TGMD_CONFLICT');
      if(p.action==='accept')assignment.memberId=actor;
      assignment.epoch++;h.status=p.action==='accept'?'accepted':p.action==='decline'?'declined':'cancelled';h.respondedAt=at;return a;
    }
    const p=input.payload,student=a.students.find(item=>item.id===p.studentId);requireValue(student,'TGMD_NOT_FOUND');
    const assignment=a.assignments[p.studentId];requireValue(assignment,'TGMD_UNAVAILABLE');
    requireValue(!pending(a,p.studentId),'TGMD_CONFLICT');
    if(input.command==='claimStudent'||input.command==='assignStudent') {
      const q=input.payload;requireValue(!assignment.memberId&&assignment.epoch===q.expectedAssignmentEpoch,'TGMD_CONFLICT');
      const target=input.command==='claimStudent'?actor:input.payload.toMemberId;
      if(input.command==='assignStudent')organizer(a,actor);
      active(c,target);requireValue(a.members.some(member=>member.id===target),'TGMD_FORBIDDEN');assignment.memberId=target;assignment.epoch++;return a;
    }
    if(input.command==='saveStudent'||input.command==='sendHandoff') {
      const q=input.payload;requireValue(assignment.memberId===actor,'TGMD_FORBIDDEN');
      requireValue(assignment.epoch===q.assignmentEpoch&&a.studentVersions[q.studentId]===q.expectedVersion,'TGMD_CONFLICT');
      if(input.command==='saveStudent') {
        const changedScores=input.payload.student.scores.some((value,index)=>value!==student.scores[index])||canonical(input.payload.student.missing??student.missing??{})!==canonical(student.missing??{});
        const missing=Object.fromEntries(Object.entries(input.payload.student.missing??student.missing??{}).filter(([key])=>input.payload.student.scores[Number(key)]===null));
        Object.assign(student,clone(input.payload.student));if(Object.keys(missing).length)student.missing=missing;else delete student.missing;a.studentVersions[q.studentId]=q.expectedVersion+1;
        const authors=a.studentAuthors[q.studentId]??=[];if(changedScores&&!authors.includes(actor))authors.push(actor);
      } else {
        const target=input.payload.toMemberId;requireValue(target!==actor,'TGMD_INVALID');active(c,target);requireValue(a.members.some(member=>member.id===target),'TGMD_FORBIDDEN');
        requireValue(a.handoffs.length<20000,'TGMD_CAPACITY');assignment.epoch++;
        a.handoffs.push({id:'tgmd-handoff-'+randomUUID(),studentId:q.studentId,fromMemberId:actor,toMemberId:target,status:'pending',createdAt:at});
      }
      return a;
    }
    throw new TgmdStoreError('TGMD_INVALID');
  }
  return {
    syncRosterStudents(previous,next,operationId,at){
      requireValue(database.isTransaction,'TGMD_UNAVAILABLE');
      if(!previous||!ready())return;
      let changed=false;
      const rows=database.prepare('SELECT data FROM tgmd_collab_assessments ORDER BY rowid').all() as unknown as AssessmentRow[];
      for(const row of rows){
        const a=decodeTgmdStoredJson(row.data) as TgmdCollaborationAssessment,result=applyTgmdRosterChanges(a,previous,next);
        if(result.issue)throw new TgmdStoreError(result.issue==='birthDate'?'TGMD_ROSTER_BIRTH_DATE':'TGMD_ROSTER_NUMBER');
        if(!result.studentIds.length)continue;
        // Score commands carry no profile fields. Keep their version/assignment
        // valid while independently fencing a profile editor opened before this correction.
        const versions=a.rosterProfileVersions??={};for(const id of result.studentIds)versions[id]=(versions[id]??0)+1;
        a.version++;a.updatedAt=at;changed=true;
        database.prepare('UPDATE tgmd_collab_assessments SET data=? WHERE id=?').run(encode(a),a.id);
        database.prepare('INSERT INTO tgmd_collab_history(assessment_id,version,actor_id,operation_id,at,command,snapshot) VALUES(?,?,?,?,?,?,?)').run(a.id,a.version,next.ownerId,operationId,at,'syncRosterStudents',encode(a));
      }
      if(changed)database.prepare('UPDATE tgmd_collab_meta SET revision=revision+1 WHERE id=1').run();
    },
    collaborationWorkspace(actor) {return snapshot(()=>{const c=context(actor);return read(actor,c);});},
    executeCollaboration(actor,request) {
      const input=envelope(request);
      return transact(actor,c=>{
        if(!ready())ensure();
        const found=database.prepare('SELECT signature,assessment_id FROM tgmd_collab_receipts WHERE actor_id=? AND operation_id=?').get(actor,input.operationId) as ReceiptRow|undefined;
        if(found)return {ok:true,protocol:TGMD_COLLABORATION_PROTOCOL,operationId:input.operationId,workspace:confirm(actor,input,found,c)};
        const at=new Date(now()).toISOString(),a=apply(actor,input,c,at);a.version++;a.updatedAt=at;
        database.prepare('INSERT INTO tgmd_collab_assessments(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(a.id,encode(a));
        database.prepare('INSERT INTO tgmd_collab_history(assessment_id,version,actor_id,operation_id,at,command,snapshot) VALUES(?,?,?,?,?,?,?)').run(a.id,a.version,actor,input.operationId,at,input.command,encode(a));
        database.prepare('INSERT INTO tgmd_collab_receipts(actor_id,operation_id,signature,assessment_id,at) VALUES(?,?,?,?,?)').run(actor,input.operationId,signature(input),a.id,at);
        database.prepare('UPDATE tgmd_collab_meta SET revision=revision+1 WHERE id=1').run();
        return {ok:true,protocol:TGMD_COLLABORATION_PROTOCOL,operationId:input.operationId,workspace:read(actor,c)};
      });
    },
    reconcileCollaboration(actor,request) {
      const input=envelope(request);
      return snapshot(()=>{
        const c=context(actor),found=ready()?database.prepare('SELECT signature,assessment_id FROM tgmd_collab_receipts WHERE actor_id=? AND operation_id=?').get(actor,input.operationId) as ReceiptRow|undefined:undefined;
        return found?{ok:true,protocol:TGMD_COLLABORATION_PROTOCOL,operationId:input.operationId,status:'confirmed',workspace:confirm(actor,input,found,c)}
          :{ok:true,protocol:TGMD_COLLABORATION_PROTOCOL,operationId:input.operationId,status:'unknown'};
      });
    },
  };
}
