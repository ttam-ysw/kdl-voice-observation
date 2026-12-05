import { TGMD_COLLABORATION_PROTOCOL, type TgmdCollaborationCommand, type TgmdCollaborationWorkspace, type TgmdCollaborationReceipt, type TgmdCollaborationReconcile } from '../../../contracts/tgmd-collaboration-contracts.ts';
import { TGMD_PROTOCOL } from '../../../contracts/tgmd-contracts.ts';
import { createHttpTransport } from './http-transport.ts';
import { TgmdRequestError, validateTgmdWorkspace } from './tgmd-transport.ts';

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const text=(value:unknown):value is string=>typeof value==='string'&&value.length>0;
const integer=(value:unknown)=>Number.isSafeInteger(value)&&Number(value)>=0;
const invalid=()=>new TgmdRequestError('协作回执无法核对，本机评分和原请求已保留。','TGMD_COLLABORATION_INVALID_RESPONSE',0,true);
/** Do not equate the assessment organizer with the authenticated scoring teacher. */
export function validateCollaborationWorkspace(value:unknown,memberId:string):TgmdCollaborationWorkspace {
  if(!object(value)||value.protocol!==TGMD_COLLABORATION_PROTOCOL||value.memberId!==memberId||!integer(value.revision)||!Array.isArray(value.assessments)||!Array.isArray(value.invitations)||!Array.isArray(value.directory))throw invalid();
  const ids=new Set<string>();
  for(const assessment of value.assessments){
    if(!object(assessment)||!text(assessment.id)||ids.has(assessment.id)||!text(assessment.ownerId)||!Array.isArray(assessment.members)||!object(assessment.assignments)||!object(assessment.studentVersions)||!object(assessment.studentAuthors)||!Array.isArray(assessment.handoffs))throw invalid();
    ids.add(assessment.id);
    validateTgmdWorkspace({protocol:TGMD_PROTOCOL,revision:0,rosters:[],assessments:[assessment]},assessment.ownerId);
    const members=new Set<string>();
    for(const member of assessment.members){if(!object(member)||!text(member.id)||members.has(member.id)||typeof member.displayName!=='string'||!['organizer','scorer'].includes(String(member.role))||typeof member.joinedAt!=='string')throw invalid();members.add(member.id);}
    if(!members.has(memberId)||!members.has(assessment.ownerId))throw invalid();
    const students=new Set((assessment.students as {id:string}[]).map(student=>student.id));
    if(assessment.rosterProfileVersions!==undefined&&(!object(assessment.rosterProfileVersions)||Object.entries(assessment.rosterProfileVersions).some(([id,version])=>!students.has(id)||!integer(version))))throw invalid();
    for(const [id,assignment] of Object.entries(assessment.assignments)){if(!students.has(id)||!object(assignment)||typeof assignment.memberId!=='string'||assignment.memberId!==''&&!members.has(assignment.memberId)||!integer(assignment.epoch))throw invalid();}
    for(const id of students){if(!object(assessment.assignments[id])||!integer(assessment.studentVersions[id])||!Array.isArray(assessment.studentAuthors[id])||(assessment.studentAuthors[id] as unknown[]).some(author=>typeof author!=='string'||!members.has(author)))throw invalid();}
    if(Object.keys(assessment.studentVersions).some(id=>!students.has(id))||Object.keys(assessment.studentAuthors).some(id=>!students.has(id)))throw invalid();
    const handoffs=new Set<string>();
    for(const handoff of assessment.handoffs){if(!object(handoff)||!text(handoff.id)||handoffs.has(handoff.id)||typeof handoff.studentId!=='string'||!students.has(handoff.studentId)||typeof handoff.fromMemberId!=='string'||!members.has(handoff.fromMemberId)||typeof handoff.toMemberId!=='string'||!members.has(handoff.toMemberId)||!['pending','accepted','declined','cancelled'].includes(String(handoff.status))||typeof handoff.createdAt!=='string'||handoff.respondedAt!==undefined&&typeof handoff.respondedAt!=='string')throw invalid();handoffs.add(handoff.id);}
  }
  const invitations=new Set<string>();
  for(const invite of value.invitations){if(!object(invite)||!text(invite.id)||invitations.has(invite.id)||!text(invite.assessmentId)||typeof invite.assessmentName!=='string'||!text(invite.fromMemberId)||typeof invite.fromName!=='string'||!text(invite.toMemberId)||invite.fromMemberId!==memberId&&invite.toMemberId!==memberId||!['pending','accepted','declined','cancelled'].includes(String(invite.status))||typeof invite.createdAt!=='string'||invite.respondedAt!==undefined&&typeof invite.respondedAt!=='string')throw invalid();invitations.add(invite.id);}
  const teachers=new Set<string>();
  for(const teacher of value.directory){if(!object(teacher)||!text(teacher.id)||teachers.has(teacher.id)||typeof teacher.displayName!=='string')throw invalid();teachers.add(teacher.id);}
  return value as unknown as TgmdCollaborationWorkspace;
}

export function createTgmdCollaborationTransport(memberId:string,current:()=>boolean,fetcher:typeof fetch=globalThis.fetch.bind(globalThis)){
  const http=createHttpTransport({fetcher});let csrf='';
  async function request(path:string,body?:unknown){
    const response=await http.request({path,...(body===undefined?{}:{method:'POST',json:body,csrfToken:()=>csrf}),isCurrent:current});
    if(!response.ok){const value=response.value,code=object(value)&&typeof value.code==='string'?value.code:'HTTP_'+response.status,message=object(value)&&typeof value.error==='string'?value.error:'协作同步未完成，本机评分已保留。';throw new TgmdRequestError(message,code,response.status,response.status>=500);}
    return response.value;
  }
  return {
    async authenticate(){const value=await request('/api/online/session');if(!object(value)||!object(value.member)||value.member.id!==memberId||!text(value.csrfToken))throw new TgmdRequestError('登录账号已变化，请重新进入工作台。','TGMD_ACCOUNT_CHANGED',401);csrf=value.csrfToken;},
    async workspace(){return validateCollaborationWorkspace(await request('/api/tgmd/collaboration'),memberId);},
    async command(body:TgmdCollaborationCommand){const value=await request('/api/tgmd/collaboration/commands',body);if(!object(value)||value.ok!==true||value.protocol!==TGMD_COLLABORATION_PROTOCOL||value.operationId!==body.operationId)throw invalid();validateCollaborationWorkspace(value.workspace,memberId);return value as unknown as TgmdCollaborationReceipt;},
    async reconcile(body:TgmdCollaborationCommand){const value=await request('/api/tgmd/collaboration/commands/reconcile',body);if(!object(value)||value.ok!==true||value.protocol!==TGMD_COLLABORATION_PROTOCOL||value.operationId!==body.operationId||!['confirmed','unknown'].includes(String(value.status)))throw invalid();if(value.status==='confirmed')validateCollaborationWorkspace(value.workspace,memberId);return value as unknown as TgmdCollaborationReconcile;},
  };
}
