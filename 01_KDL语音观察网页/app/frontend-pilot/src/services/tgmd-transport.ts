import { validTgmdMissing, TGMD_PROTOCOL, type TgmdWorkspace, type TgmdCommandReceipt, type TgmdReconcileResponse, type TgmdCommand } from '../../../contracts/tgmd-contracts.ts';
import { createHttpTransport } from './http-transport.ts';

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export class TgmdRequestError extends Error {
  readonly code:string;
  readonly status:number;
  readonly uncertain:boolean;
  constructor(message:string,code:string,status=0,uncertain=false){super(message);this.name='TgmdRequestError';this.code=code;this.status=status;this.uncertain=uncertain;}
}
const invalid=()=>new TgmdRequestError('服务回执无法核对，本机数据和原请求已保留。','TGMD_INVALID_RESPONSE',0,true);
/** JSON is still untrusted at the type boundary; do not admit another account's snapshot. */
export function validateTgmdWorkspace(value:unknown,accountId:string):TgmdWorkspace {
  if(!object(value)||value.protocol!==TGMD_PROTOCOL||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||!Array.isArray(value.rosters)||!Array.isArray(value.assessments))throw invalid();
  const ids=new Set<string>();
  const student=(row:unknown,assessment=false)=>{
    if(!object(row)||typeof row.id!=='string'||typeof row.name!=='string'||typeof row.number!=='string'||!['male','female','unknown'].includes(String(row.sex))||typeof row.birthDate!=='string')throw invalid();
    if(assessment&&(!Array.isArray(row.scores)||row.scores.length!==100||row.scores.some(score=>score!==null&&score!==0&&score!==1)||!validTgmdMissing(row.missing,row.scores)||!object(row.cursor)||!Number.isInteger(row.cursor.skill)||Number(row.cursor.skill)<0||Number(row.cursor.skill)>12||![0,1].includes(Number(row.cursor.trial))||!['present','absent','unable'].includes(String(row.attendance))||typeof row.note!=='string'))throw invalid();
  };
  for(const row of [...value.rosters,...value.assessments]){
    if(!object(row)||typeof row.id!=='string'||ids.has(row.id)||row.ownerId!==accountId||!Number.isSafeInteger(row.version)||Number(row.version)<1||!Array.isArray(row.students)||typeof row.archived!=='boolean')throw invalid();
    ids.add(row.id);const members=new Set<string>();
    for(const person of row.students){student(person,'scores' in (object(person)?person:{}));const id=(person as Record<string,unknown>).id as string;if(members.has(id))throw invalid();members.add(id);}
  }
  for(const row of value.rosters)if(!object(row)||typeof row.schoolName!=='string'||typeof row.className!=='string')throw invalid();
  for(const row of value.assessments){if(!object(row)||typeof row.name!=='string'||typeof row.date!=='string'||typeof row.rosterId!=='string'||typeof row.ruleVersion!=='string'||!['draft','ongoing','completed'].includes(String(row.status))||typeof row.createdAt!=='string'||typeof row.updatedAt!=='string')throw invalid();for(const person of row.students as unknown[])student(person,true);}
  return value as unknown as TgmdWorkspace;
}
export function createTgmdTransport(accountId:string,current:()=>boolean,fetcher:typeof fetch=globalThis.fetch.bind(globalThis)) {
  const transport=createHttpTransport({fetcher});let csrf='';
  const request=async(path:string,body?:unknown)=>{
    const response=await transport.request({path,...(body===undefined?{}:{method:'POST',json:body,csrfToken:()=>csrf}),isCurrent:current});
    const value=response.value;
    if(!response.ok){const code=object(value)&&typeof value.code==='string'?value.code:'HTTP_'+response.status;const text=object(value)&&typeof value.error==='string'?value.error:object(value)&&object(value.error)&&typeof value.error.message==='string'?value.error.message:'同步尚未完成，本机评分已保留。';throw new TgmdRequestError(text,code,response.status,response.status>=500);}
    return value;
  };
  return {
    async authenticate(){const value=await request('/api/online/session');if(!object(value)||!object(value.member)||value.member.id!==accountId||typeof value.csrfToken!=='string'||!value.csrfToken)throw new TgmdRequestError('登录账号已变化，请返回工作台重新进入。','TGMD_ACCOUNT_CHANGED',401);csrf=value.csrfToken;},
    async workspace(){return validateTgmdWorkspace(await request('/api/tgmd/workspace'),accountId);},
    async command(body:unknown){const value=await request('/api/tgmd/commands',body);if(!object(value)||value.ok!==true||value.protocol!==TGMD_PROTOCOL||!object(body)||value.operationId!==body.operationId)throw invalid();validateTgmdWorkspace(value.workspace,accountId);return value as unknown as TgmdCommandReceipt;},
    async reconcile(body:TgmdCommand){const value=await request('/api/tgmd/commands/reconcile',body);if(!object(value)||value.ok!==true||value.protocol!==TGMD_PROTOCOL||value.operationId!==body.operationId||!['confirmed','unknown'].includes(String(value.status)))throw invalid();if(value.status==='confirmed')validateTgmdWorkspace(value.workspace,accountId);return value as unknown as TgmdReconcileResponse;},
  };
}
