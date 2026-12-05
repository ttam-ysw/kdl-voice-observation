import { parseOnlineJson } from './online-classroom-api.mjs';
import type { TgmdStorePort } from './tgmd-store.mjs';

export const TGMD_BODY_BYTES=2*1024*1024;

export type TgmdRoute='workspace'|'command'|'reconcile'|'collaboration'|'collaborationCommand'|'collaborationReconcile';
export function tgmdRoute(target:string,method:string):TgmdRoute|null {
  if(method==='GET'&&target==='/api/tgmd/workspace')return 'workspace';
  if(method==='POST'&&target==='/api/tgmd/commands')return 'command';
  if(method==='POST'&&target==='/api/tgmd/commands/reconcile')return 'reconcile';
  if(method==='GET'&&target==='/api/tgmd/collaboration')return 'collaboration';
  if(method==='POST'&&target==='/api/tgmd/collaboration/commands')return 'collaborationCommand';
  if(method==='POST'&&target==='/api/tgmd/collaboration/commands/reconcile')return 'collaborationReconcile';
  return null;
}
export function parseTgmdJson(bytes:Uint8Array):unknown {
  try{return parseOnlineJson(bytes);}catch{throw Object.assign(Error('请求内容不是有效的测评资料。'),{code:'TGMD_INVALID',status:400});}
}
export function dispatchTgmdRequest(store:TgmdStorePort,{target,method,actor,input}:{target:string;method:string;actor:string;input?:unknown}) {
  const route=tgmdRoute(target,method);
  if(route==='workspace')return store.workspace(actor);
  if(route==='command')return store.execute(actor,input);
  if(route==='reconcile')return store.reconcile(actor,input);
  if(route==='collaboration')return store.collaborationWorkspace(actor);
  if(route==='collaborationCommand')return store.executeCollaboration(actor,input);
  if(route==='collaborationReconcile')return store.reconcileCollaboration(actor,input);
  throw Object.assign(Error('测评接口不存在。'),{code:'TGMD_NOT_FOUND',status:404});
}
export function tgmdErrorResponse(error:unknown):{status:number;body:{ok:false;code:string;error:string}}|null {
  if(!error||typeof error!=='object')return null;
  const value=error as {code?:unknown;status?:unknown;message?:unknown};
  if(typeof value.code!=='string'||!/^TGMD_[A-Z_]+$/.test(value.code)||!Number.isInteger(value.status)||Number(value.status)<400||Number(value.status)>599)return null;
  return {status:Number(value.status),body:{ok:false,code:value.code,error:typeof value.message==='string'?value.message:'测评操作未完成，请保留本机资料。'}};
}
