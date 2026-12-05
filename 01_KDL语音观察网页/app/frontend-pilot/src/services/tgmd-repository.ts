import type { TgmdCommand, TgmdWorkspace } from '../../../contracts/tgmd-contracts.ts';
import { TGMD_PROTOCOL, validTgmdStudentProfile } from '../../../contracts/tgmd-contracts.ts';
import { registerRepositoryWriter } from './origin-write-fence.ts';
import { validateTgmdWorkspace } from './tgmd-transport.ts';
import { validateCollaborationBackup } from './tgmd-collaboration-repository.ts';

export const TGMD_DATABASE = 'kdl-tgmd-v1';
export const TGMD_DATABASE_VERSION = 1;
export interface TgmdView { page:'home'|'rosters'|'prepare'|'progress'|'score'|'report'; assessmentId:string; studentId:string; order:'student'|'skill' }
export interface TgmdLocalState { accountId:string; workspace:TgmdWorkspace; confirmedRevision:number; view:TgmdView; updatedAt:string; lastSyncedAt?:string }
export interface TgmdPending { id:string; accountId:string; sequence:number; body:TgmdCommand; status:'prepared'|'uncertain'|'conflict'; error?:string }
export interface TgmdConflict { id:string; accountId:string; createdAt:string; state:TgmdLocalState; pending:TgmdPending[] }
export interface TgmdLocalSnapshot { state:TgmdLocalState; pending:TgmdPending[]; conflicts:TgmdConflict[] }
export const emptyTgmdWorkspace = ():TgmdWorkspace => ({protocol:TGMD_PROTOCOL,revision:0,rosters:[],assessments:[]});
const emptyView = ():TgmdView => ({page:'home',assessmentId:'',studentId:'',order:'student'});
const initial = (accountId:string):TgmdLocalState => ({accountId,workspace:emptyTgmdWorkspace(),confirmedRevision:0,view:emptyView(),updatedAt:new Date().toISOString()});
const error = (code:string) => Object.assign(Error(code), {code});
const copy = <T>(value:T):T => JSON.parse(JSON.stringify(value)) as T;

/** All score mutations and their original command envelopes commit together.
 * A transaction's completion, followed by a separate read, is the save ACK. */
export async function openTgmdRepository({name=TGMD_DATABASE,factory=globalThis.indexedDB}:
  {name?:string;factory?:IDBFactory}={}) {
  const guard=await registerRepositoryWriter(name);
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    let blocked=false;const req=factory.open(name,TGMD_DATABASE_VERSION);
    req.onupgradeneeded=()=>{
      const value=req.result;
      value.createObjectStore('workspace',{keyPath:'accountId'});
      value.createObjectStore('outbox',{keyPath:'id'}).createIndex('accountId','accountId');
      value.createObjectStore('conflicts',{keyPath:'id'}).createIndex('accountId','accountId');
    };
    req.onerror=()=>reject(error('TGMD_STORAGE_UNAVAILABLE'));
    req.onblocked=()=>{blocked=true;reject(error('TGMD_STORAGE_BLOCKED'));};
    req.onsuccess=()=>{if(blocked){req.result.close();return;}req.result.onversionchange=()=>guard.close(req.result);resolve(req.result);};
  }).catch(cause=>{guard.close();throw cause;});
  function transaction<T>(mode:IDBTransactionMode,work:(tx:IDBTransaction,done:(value:T)=>void)=>void):Promise<T>{
    return new Promise((resolve,reject)=>{
      let tx:IDBTransaction,result:T;
      try{tx=guard.transaction(db,['workspace','outbox','conflicts'],mode,mode==='readwrite'?{durability:'strict'}:undefined);work(tx,value=>{result=value;});}
      catch(cause){reject(cause);return;}
      tx.oncomplete=()=>resolve(copy(result));tx.onabort=()=>reject(error('TGMD_STORAGE_ABORTED'));tx.onerror=()=>{};
    });
  }
  const read=(accountId:string)=>transaction<TgmdLocalSnapshot>('readonly',(tx,done)=>{
    const state=tx.objectStore('workspace').get(accountId),pending=tx.objectStore('outbox').index('accountId').getAll(accountId),conflicts=tx.objectStore('conflicts').index('accountId').getAll(accountId);
    let remaining=3;const finish=()=>{if(--remaining===0)done({state:state.result??initial(accountId),pending:(pending.result as TgmdPending[]).sort((a,b)=>a.sequence-b.sequence),conflicts:conflicts.result as TgmdConflict[]});};
    state.onsuccess=pending.onsuccess=conflicts.onsuccess=finish;
  });
  async function mutate(accountId:string,work:(snapshot:TgmdLocalSnapshot,tx:IDBTransaction)=>void){
    await transaction<boolean>('readwrite',(tx,done)=>{
      const state=tx.objectStore('workspace').get(accountId),pending=tx.objectStore('outbox').index('accountId').getAll(accountId),conflicts=tx.objectStore('conflicts').index('accountId').getAll(accountId);
      let remaining=3;const finish=()=>{if(--remaining!==0)return;try{work({state:state.result??initial(accountId),pending:(pending.result as TgmdPending[]).sort((a,b)=>a.sequence-b.sequence),conflicts:conflicts.result as TgmdConflict[]},tx);done(true);}catch{tx.abort();}};
      state.onsuccess=pending.onsuccess=conflicts.onsuccess=finish;
    });
    return read(accountId);
  }
  return {read,close:()=>guard.close(db),
    async save(accountId:string,expectedRevision:number,workspace:TgmdWorkspace,body:TgmdCommand,replaceId?:string){
      return mutate(accountId,(snapshot,tx)=>{
        if(snapshot.state.workspace.revision!==expectedRevision||snapshot.pending.some(row=>row.status==='conflict'))throw error('TGMD_LOCAL_CONFLICT');
        if(replaceId){
          if(body.command==='saveStudentProfile')throw error('TGMD_LOCAL_CONFLICT');
          const tail=snapshot.pending.at(-1);if(!tail||tail.id!==replaceId||tail.status!=='prepared'||tail.body.command!==body.command||tail.body.operationId!==body.operationId||tail.body.expectedRevision!==body.expectedRevision||workspace.revision!==expectedRevision)throw error('TGMD_LOCAL_CONFLICT');
          const previous=tail.body.command==='saveRoster'?tail.body.payload.roster:tail.body.payload.assessment,next=body.command==='saveRoster'?body.payload.roster:body.payload.assessment;
          if(previous.id!==next.id||previous.version!==next.version)throw error('TGMD_LOCAL_CONFLICT');
          tx.objectStore('outbox').put({...tail,body:copy(body)});tx.objectStore('workspace').put({...snapshot.state,workspace:copy(workspace),updatedAt:new Date().toISOString()});return;
        }
        if(body.expectedRevision!==expectedRevision||workspace.revision!==expectedRevision+1)throw error('TGMD_LOCAL_CONFLICT');
        const id=accountId+':'+body.operationId;
        tx.objectStore('outbox').add({id,accountId,sequence:workspace.revision,body:copy(body),status:'prepared'} satisfies TgmdPending);
        tx.objectStore('workspace').put({...snapshot.state,workspace:copy(workspace),updatedAt:new Date().toISOString()});
      });
    },
    async setView(accountId:string,view:TgmdView){return mutate(accountId,(snapshot,tx)=>tx.objectStore('workspace').put({...snapshot.state,view:copy(view)}));},
    async mark(accountId:string,id:string,status:TgmdPending['status'],message?:string){return mutate(accountId,(snapshot,tx)=>{
      const row=snapshot.pending.find(item=>item.id===id);if(!row)throw error('TGMD_PENDING_CHANGED');tx.objectStore('outbox').put({...row,status,...(message?{error:message}:{})});
    });},
    async acknowledge(accountId:string,id:string,workspace:TgmdWorkspace){return mutate(accountId,(snapshot,tx)=>{
      const head=snapshot.pending[0];if(!head||head.id!==id||workspace.revision!==head.body.expectedRevision+1)throw error('TGMD_RECEIPT_MISMATCH');
      tx.objectStore('outbox').delete(id);
      tx.objectStore('workspace').put({...snapshot.state,confirmedRevision:workspace.revision,workspace:snapshot.pending.length===1?copy(workspace):snapshot.state.workspace,updatedAt:new Date().toISOString(),lastSyncedAt:new Date().toISOString()});
    });},
    async receive(accountId:string,workspace:TgmdWorkspace){return mutate(accountId,(snapshot,tx)=>{
      if(snapshot.pending.length)return;
      if(workspace.revision<snapshot.state.confirmedRevision)throw error('TGMD_STALE_RESPONSE');
      tx.objectStore('workspace').put({...snapshot.state,workspace:copy(workspace),confirmedRevision:workspace.revision,updatedAt:new Date().toISOString(),lastSyncedAt:new Date().toISOString()});
    });},
    async preserveConflict(accountId:string,workspace:TgmdWorkspace){return mutate(accountId,(snapshot,tx)=>{
      if(!snapshot.pending.length||!snapshot.pending.some(row=>row.status==='conflict'))throw error('TGMD_NO_CONFLICT');
      tx.objectStore('conflicts').add({id:'tgmd-conflict-'+crypto.randomUUID(),accountId,createdAt:new Date().toISOString(),state:copy(snapshot.state),pending:copy(snapshot.pending)} satisfies TgmdConflict);
      for(const row of snapshot.pending)tx.objectStore('outbox').delete(row.id);
      tx.objectStore('workspace').put({...snapshot.state,workspace:copy(workspace),confirmedRevision:workspace.revision,view:emptyView(),updatedAt:new Date().toISOString()});
    });},
  };
}
export type TgmdRepository=Awaited<ReturnType<typeof openTgmdRepository>>;

/** Validate private backup bytes without opening a live database or replaying commands. */
export async function validateTgmdBackup(rows:{workspace:{key:unknown;value:unknown}[];outbox:{key:unknown;value:unknown}[];conflicts:{key:unknown;value:unknown}[]}):Promise<void>{
  // The collaboration namespace shares the managed database and backup barrier,
  // while retaining its per-student command/projection validation separately.
  const collaborative=(row:{value:unknown})=>!!row.value&&typeof row.value==='object'&&'accountId' in row.value&&typeof row.value.accountId==='string'&&row.value.accountId.endsWith(':collaboration');
  const shared={workspace:rows.workspace.filter(collaborative),outbox:rows.outbox.filter(collaborative),conflicts:rows.conflicts.filter(collaborative)};
  if(shared.workspace.length||shared.outbox.length||shared.conflicts.length)await validateCollaborationBackup(shared);
  rows={workspace:rows.workspace.filter(row=>!collaborative(row)),outbox:rows.outbox.filter(row=>!collaborative(row)),conflicts:rows.conflicts.filter(row=>!collaborative(row))};
  const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
  const fail=()=>{throw error('TGMD_BACKUP_INVALID');};
  const accounts=new Map<string,TgmdLocalState>();
  function state(value:unknown):TgmdLocalState{
    if(!object(value)||typeof value.accountId!=='string'||!value.accountId||!Number.isSafeInteger(value.confirmedRevision)||!object(value.view)||!['home','rosters','prepare','progress','score','report'].includes(String(value.view.page))||typeof value.view.assessmentId!=='string'||typeof value.view.studentId!=='string'||!['student','skill'].includes(String(value.view.order))||typeof value.updatedAt!=='string')return fail();
    const workspace=validateTgmdWorkspace(value.workspace,value.accountId);
    if(Number(value.confirmedRevision)<0||Number(value.confirmedRevision)>workspace.revision)return fail();return value as unknown as TgmdLocalState;
  }
  function pending(value:unknown,accountId:string):TgmdPending{
    if(!object(value)||value.accountId!==accountId||typeof value.id!=='string'||!Number.isSafeInteger(value.sequence)||!['prepared','uncertain','conflict'].includes(String(value.status))||!object(value.body))return fail();
    const body=value.body;if(typeof body.operationId!=='string'||!body.operationId||value.id!==accountId+':'+body.operationId||!Number.isSafeInteger(body.expectedRevision)||Number(body.expectedRevision)<0||value.sequence!==Number(body.expectedRevision)+1||!['saveRoster','saveAssessment','saveStudentProfile'].includes(String(body.command))||!object(body.payload))return fail();
    if(body.command==='saveRoster'&&Object.hasOwn(body.payload,'syncOngoing')&&body.payload.syncOngoing!==true)return fail();
    if(body.command==='saveStudentProfile'){
      const p=body.payload;
      if(Object.keys(p).length!==(Object.hasOwn(p,'syncRoster')?5:4)||(Object.hasOwn(p,'syncRoster')&&p.syncRoster!==true)||typeof p.assessmentId!=='string'||!p.assessmentId||typeof p.studentId!=='string'||!p.studentId||!Number.isSafeInteger(p.expectedVersion)||Number(p.expectedVersion)<1||!validTgmdStudentProfile(p.profile))return fail();
      return value as unknown as TgmdPending;
    }
    const entity=body.command==='saveRoster'?body.payload.roster:body.payload.assessment;
    if(!object(entity)||entity.ownerId!==accountId||!Number.isSafeInteger(entity.version)||Number(entity.version)<0)return fail();
    const draft=copy(entity);draft.version=Number(draft.version)+1;
    validateTgmdWorkspace({protocol:TGMD_PROTOCOL,revision:value.sequence,rosters:body.command==='saveRoster'?[draft]:[],assessments:body.command==='saveAssessment'?[draft]:[]},accountId);
    return value as unknown as TgmdPending;
  }
  for(const row of rows.workspace){const value=state(row.value);if(row.key!==value.accountId||accounts.has(value.accountId))fail();accounts.set(value.accountId,value);}
  const groups=new Map<string,TgmdPending[]>(),seen=new Set<unknown>();
  for(const row of rows.outbox){if(!object(row.value)||typeof row.value.accountId!=='string'||!accounts.has(row.value.accountId))fail();const value=pending(row.value,(row.value as Record<string,unknown>).accountId as string);if(row.key!==value.id||seen.has(row.key))fail();seen.add(row.key);const list=groups.get(value.accountId)??[];list.push(value);groups.set(value.accountId,list);}
  for(const [id,value]of accounts){const list=(groups.get(id)??[]).sort((a,b)=>a.sequence-b.sequence);if(list.length!==value.workspace.revision-value.confirmedRevision||list.some((entry,index)=>entry.sequence!==value.confirmedRevision+index+1))fail();}
  seen.clear();
  for(const row of rows.conflicts){if(!object(row.value)||typeof row.value.id!=='string'||row.key!==row.value.id||seen.has(row.key)||typeof row.value.createdAt!=='string'||!Array.isArray(row.value.pending))fail();seen.add(row.key);const value=row.value as Record<string,unknown>,original=state(value.state);if(value.accountId!==original.accountId)fail();const list=(value.pending as unknown[]).map(item=>pending(item,original.accountId)).sort((a,b)=>a.sequence-b.sequence);if(!list.length||list.length!==original.workspace.revision-original.confirmedRevision||list.some((entry,index)=>entry.sequence!==original.confirmedRevision+index+1))fail();}
}
