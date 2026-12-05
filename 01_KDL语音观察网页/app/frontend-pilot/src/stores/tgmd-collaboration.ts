import { validTgmdMissing } from '../../../contracts/tgmd-contracts.ts';
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { TgmdAssessmentStudent } from '../../../contracts/tgmd-contracts.ts';
import type { TgmdCollaborationCommand, TgmdCollaborationPayloads, TgmdCollaborationWorkspace } from '../../../contracts/tgmd-collaboration-contracts.ts';
import { openTgmdCollaborationRepository, emptyCollaborationWorkspace, projectCollaboration, type CollaborationSnapshot, type TgmdCollaborationRepository } from '../services/tgmd-collaboration-repository.ts';
import { createTgmdCollaborationTransport } from '../services/tgmd-collaboration-transport.ts';
import { TgmdRequestError } from '../services/tgmd-transport.ts';
import { originWriteFence, registerOriginWriter } from '../services/origin-write-fence.ts';

const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const message=(cause:unknown)=>cause instanceof Error?cause.message:'协作保存尚未完成，请保留本机副本。';
type StudentPatch=Pick<TgmdAssessmentStudent,'scores'|'attendance'|'note'|'cursor'|'missing'>;
export const useTgmdCollaborationStore=defineStore('tgmd-collaboration',()=>{
  const snapshot=ref<CollaborationSnapshot|null>(null),accountId=ref(''),loading=ref(false),saving=ref(false),syncing=ref(false),readonly=ref(false),error=ref(''),notice=ref(''),unsavedInput=ref(false),requestedAssessmentId=ref('');
  const workspace=computed(()=>snapshot.value?.state.workspace??emptyCollaborationWorkspace(accountId.value));
  const confirmedWorkspace=computed(()=>snapshot.value?.state.confirmedWorkspace??emptyCollaborationWorkspace(accountId.value));
  const pending=computed(()=>snapshot.value?.pending??[]),conflicts=computed(()=>snapshot.value?.conflicts??[]);
  const blocked=computed(()=>pending.value.some(row=>row.status==='conflict'));
  const writable=computed(()=>!!snapshot.value&&!loading.value&&!readonly.value&&!blocked.value);
  const pendingMessageCount=computed(()=>workspace.value.invitations.filter(row=>row.toMemberId===accountId.value&&row.status==='pending').length+workspace.value.assessments.reduce((sum,row)=>sum+row.handoffs.filter(item=>item.toMemberId===accountId.value&&item.status==='pending').length,0));
  const syncLabel=computed(()=>saving.value?'正在保存到本机':unsavedInput.value?'有输入尚未保存，请重试保存':blocked.value?'版本需核对，本机副本已保留':pending.value.length?`已保存到本机，${pending.value.length}项待同步`:snapshot.value?.state.lastSyncedAt?'已同步':snapshot.value?'已读取本机，待核对服务器':'尚未读取');
  let repository:TgmdCollaborationRepository|undefined,transport:ReturnType<typeof createTgmdCollaborationTransport>|undefined;
  let epoch=0,lifecycle=0,lifecycleQueue:Promise<unknown>=Promise.resolve(),localQueue:Promise<unknown>=Promise.resolve(),syncWork:Promise<void>|undefined,openWork:Promise<void>|undefined,openingId='',syncRequested=false,resumeRequested=false;
  let releaseEditor:(()=>void)|undefined,editorDone:Promise<unknown>|undefined,poll:ReturnType<typeof setInterval>|undefined;
  let onlineListener:(()=>void)|undefined,offlineListener:(()=>void)|undefined,visibleListener:(()=>void)|undefined;
  const enqueue=<T>(work:()=>Promise<T>):Promise<T>=>{const value=localQueue.catch(()=>{}).then(work);localQueue=value;return value;};
  const current=(started:number,id:string)=>started===epoch&&accountId.value===id;
  const publish=(value:CollaborationSnapshot,started:number,id:string)=>{if(current(started,id))snapshot.value=value;};
  function assertEditor(){if(!writable.value)throw Error(readonly.value?'另一个页面正在编辑协作测评，本页可查看和导出。':blocked.value?'请先核对版本；本机评分与原请求已保留。':'协作测评尚未准备好保存。');originWriteFence().assertAdmission();}
  function assertCurrent(started:number,id:string){if(!current(started,id))throw Error('登录账号已变化，本次操作没有继续发送。');}
  async function open(id:string){
    if(openingId===id&&openWork)return openWork;if(accountId.value===id&&snapshot.value)return;
    const ticket=++lifecycle;epoch++;
    const work=async()=>{await cleanup();if(ticket!==lifecycle)return;const started=++epoch;accountId.value=id;loading.value=true;readonly.value=false;error.value='';notice.value='';
      try{
        if(!id||id.includes(':'))throw Error('请先登录工作台。');let acquired=false;
        if(globalThis.navigator?.locks)await new Promise<void>((resolve,reject)=>{editorDone=navigator.locks.request('kdl:tgmd:collaboration:editor:'+id,{mode:'exclusive',ifAvailable:true},lock=>{acquired=!!lock;resolve();return lock?new Promise<void>(done=>{releaseEditor=done;}):undefined;});void editorDone.catch(reject);});
        assertCurrent(started,id);readonly.value=!acquired;const repo=await openTgmdCollaborationRepository();if(!current(started,id)){repo.close();return;}repository=repo;publish(await repo.read(id),started,id);
        transport=createTgmdCollaborationTransport(id,()=>current(started,id));
        if(readonly.value)notice.value=globalThis.navigator?.locks?'另一个页面正在编辑协作测评，本页只读。关闭另一页后刷新本页即可编辑。':'当前浏览器无法核验独占编辑，本页保持只读。';
        onlineListener=()=>{void refresh();};offlineListener=()=>{notice.value='当前离线，评分会保存在本机；领取、邀请与交接须等服务器确认。';};visibleListener=()=>{if(document.visibilityState==='visible')void refresh();};
        globalThis.addEventListener('online',onlineListener);globalThis.addEventListener('offline',offlineListener);globalThis.document?.addEventListener('visibilitychange',visibleListener);
        poll=setInterval(()=>{if(globalThis.document?.visibilityState==='visible')void refresh();},5000);
      }catch(cause){if(current(started,id))error.value=message(cause);}finally{if(current(started,id))loading.value=false;}
      if(current(started,id)&&snapshot.value)void refresh();
    };openingId=id;openWork=lifecycleQueue.catch(()=>{}).then(work);lifecycleQueue=openWork;try{await openWork;}finally{if(ticket===lifecycle){openingId='';openWork=undefined;}}
  }
  async function refresh(options:{resume?:boolean}={}){
    if(!repository||!transport||!accountId.value)return;syncRequested=true;resumeRequested=resumeRequested||options.resume===true;if(syncWork)return syncWork;
    const started=epoch,id=accountId.value,repo=repository,api=transport;
    async function pass(resume:boolean){
      try{
        await api.authenticate();if(!current(started,id))return;
        // Another tab may have drained the same account's journal since this
        // read-only tab opened. Never keep overlaying its obsolete local copy.
        if(readonly.value)await enqueue(async()=>{assertCurrent(started,id);publish(await repo.read(id),started,id);});
        if(!readonly.value)while(current(started,id)){
          await enqueue(async()=>{assertCurrent(started,id);publish(await repo.read(id),started,id);});const head=pending.value[0];if(!head||head.status==='conflict')break;
          const lease=await registerOriginWriter('tgmd-collaboration-http');
          try{
            assertCurrent(started,id);lease.assertWritable();let receipt:TgmdCollaborationWorkspace|undefined;
            if(head.status==='uncertain'){
              const original=await api.reconcile(head.body);assertCurrent(started,id);
              if(original.status==='confirmed')receipt=original.workspace;
              else if(!resume){notice.value='原协作请求的结果尚未确认。本机评分与操作号已保留，点击“继续同步原请求”后才重发。';break;}
            }
            if(!receipt){const marked=await enqueue(async()=>{assertCurrent(started,id);const next=await repo.mark(id,head.id,'uncertain');publish(next,started,id);return next;}),original=marked.pending.find(row=>row.id===head.id);if(!original)throw Error('原协作请求已变化，请重新核对。');assertCurrent(started,id);lease.assertWritable();receipt=(await api.command(original.body)).workspace;}
            await enqueue(async()=>{assertCurrent(started,id);publish(await repo.acknowledge(id,head.id,receipt!),started,id);});
          }catch(cause){
            if(!current(started,id))return;
            if(cause instanceof TgmdRequestError&&!cause.uncertain&&[400,403,404,409].includes(cause.status)){
              await enqueue(async()=>{assertCurrent(started,id);publish(await repo.mark(id,head.id,'conflict',message(cause)),started,id);});error.value=message(cause);
            }else notice.value=cause instanceof TgmdRequestError&&cause.status===401?'登录需要重新核对，原账号的本机评分已保留。':'协作同步尚未完成，本机评分已保留；连接恢复后先核对原请求。';
            break;
          }finally{await lease.release();}
        }
        if(!current(started,id))return;
        const remote=await api.workspace();if(!current(started,id))return;
        if(readonly.value){const latest=snapshot.value;if(latest&&remote.revision>=latest.state.confirmedRevision)snapshot.value={...latest,state:{...latest.state,confirmedWorkspace:remote,confirmedRevision:remote.revision,workspace:projectCollaboration(remote,latest.pending)}};}
        else await enqueue(async()=>{assertCurrent(started,id);publish(await repo.receive(id,remote),started,id);});
        if(!pending.value.length){error.value='';if(!readonly.value)notice.value='';}
      }catch(cause){if(current(started,id)){notice.value='暂时无法同步协作测评，本机已保存的评分仍然保留。';if(!snapshot.value)error.value=message(cause);}}
    }
    const run=async()=>{syncing.value=true;try{do{const resume=resumeRequested;syncRequested=false;resumeRequested=false;await pass(resume);}while(current(started,id)&&syncRequested);}finally{syncWork=undefined;if(current(started,id))syncing.value=false;}};
    syncWork=run();return syncWork;
  }
  async function saveStudent(assessmentId:string,studentId:string,patch:StudentPatch){
    const started=epoch,id=accountId.value;saving.value=true;error.value='';
    try{await enqueue(async()=>{
      assertCurrent(started,id);assertEditor();const repo=repository!,latest=await repo.read(id);publish(latest,started,id);assertCurrent(started,id);assertEditor();
      const assessment=latest.state.workspace.assessments.find(row=>row.id===assessmentId),assignment=assessment?.assignments[studentId];
      if(!assessment?.students.some(row=>row.id===studentId)||assignment?.memberId!==id||assessment.handoffs.some(row=>row.studentId===studentId&&row.status==='pending')||assessment.status==='completed')throw Error('该学生当前不能由本页评分，请先核对分工与交接状态。');
      if(latest.pending.some(row=>row.body.command!=='saveStudent'))throw Error('请先核对正在处理的协作操作，再继续评分。');
      if(!Array.isArray(patch.scores)||patch.scores.length!==100||patch.scores.some(value=>value!==null&&value!==0&&value!==1)||!validTgmdMissing(patch.missing,patch.scores)||!['present','absent','unable'].includes(patch.attendance)||typeof patch.note!=='string'||!Number.isInteger(patch.cursor.skill)||patch.cursor.skill<0||patch.cursor.skill>12||![0,1].includes(patch.cursor.trial))throw Error('评分内容不完整，本次尚未保存。');
      const previous=[...latest.pending].reverse().find(row=>row.body.command==='saveStudent'&&row.body.payload.assessmentId===assessmentId&&row.body.payload.studentId===studentId),previousPayload=previous?.status==='prepared'&&previous.body.command==='saveStudent'?previous.body.payload:undefined,coalesce=!!previousPayload;
      const body:TgmdCollaborationCommand={operationId:coalesce?previous!.body.operationId:'tgmd-collaboration-operation-'+crypto.randomUUID(),command:'saveStudent',payload:{assessmentId,studentId,expectedVersion:previousPayload?.expectedVersion??assessment.studentVersions[studentId]!,assignmentEpoch:assignment.epoch,student:copy(patch)}};
      publish(await repo.save(id,body,coalesce?previous!.id:undefined),started,id);unsavedInput.value=false;
    });}catch(cause){if(current(started,id))error.value=message(cause);throw cause;}finally{if(current(started,id))saving.value=false;void refresh();}
  }
  async function act<K extends keyof TgmdCollaborationPayloads>(command:K,payload:TgmdCollaborationPayloads[K]):Promise<void>{
    if(command==='saveStudent')throw Error('评分须经本机安全保存入口提交。');const started=epoch,id=accountId.value;assertEditor();await refresh();assertCurrent(started,id);assertEditor();
    const body={operationId:'tgmd-collaboration-operation-'+crypto.randomUUID(),command,payload:copy(payload)} as TgmdCollaborationCommand;
    await enqueue(async()=>{assertCurrent(started,id);assertEditor();const repo=repository!,latest=await repo.read(id);publish(latest,started,id);if(latest.pending.length||unsavedInput.value)throw Error('请先保存并核对本机待同步评分，再进行领取、邀请或交接。');publish(await repo.save(id,body),started,id);});
    await refresh();assertCurrent(started,id);
    if(pending.value.some(row=>row.body.operationId===body.operationId))throw Error(error.value||notice.value||'操作结果尚未确认，请保留原请求并核对同步。');
  }
  async function useServerVersion(){
    if(readonly.value||!blocked.value||!transport||!repository)throw Error('请先读取需要核对的本机版本。');originWriteFence().assertAdmission();const started=epoch,id=accountId.value,api=transport,repo=repository;
    await refresh();assertCurrent(started,id);if(pending.value.some(row=>row.status==='uncertain'))throw Error('仍有结果未知的原请求，请先核对；不能直接丢弃或覆盖。');
    await api.authenticate();const remote=await api.workspace();await enqueue(async()=>{assertCurrent(started,id);publish(await repo.preserveConflict(id,remote),started,id);});error.value='';notice.value='本机评分和原请求已独立归档，可导出核对；当前载入服务器版本。';unsavedInput.value=false;
  }
  const recoverySnapshot=()=>snapshot.value?copy(snapshot.value):null;
  async function cleanup(){
    // Invalidate account-bound responses before waiting for an in-flight request.
    epoch++;if(poll)clearInterval(poll);poll=undefined;
    if(onlineListener)globalThis.removeEventListener('online',onlineListener);if(offlineListener)globalThis.removeEventListener('offline',offlineListener);if(visibleListener)globalThis.document?.removeEventListener('visibilitychange',visibleListener);onlineListener=offlineListener=visibleListener=undefined;
    await localQueue.catch(()=>{});await syncWork?.catch(()=>{});syncRequested=false;resumeRequested=false;repository?.close();repository=undefined;transport=undefined;releaseEditor?.();releaseEditor=undefined;await editorDone?.catch(()=>{});editorDone=undefined;snapshot.value=null;accountId.value='';requestedAssessmentId.value='';unsavedInput.value=false;loading.value=false;saving.value=false;syncing.value=false;readonly.value=false;
  }
  async function close(){lifecycle++;epoch++;openingId='';openWork=undefined;const work=lifecycleQueue.catch(()=>{}).then(cleanup);lifecycleQueue=work;await work;}
  return {snapshot,workspace,confirmedWorkspace,accountId,readonly,writable,loading,saving,syncing,error,notice,pending,conflicts,blocked,syncLabel,pendingMessageCount,unsavedInput,requestedAssessmentId,open,close,refresh,act,saveStudent,useServerVersion,recoverySnapshot};
});
