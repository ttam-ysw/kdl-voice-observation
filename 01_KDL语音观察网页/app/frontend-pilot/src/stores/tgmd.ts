import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { validTgmdStudentProfile, mergeTgmdRosterProfile, applyTgmdRosterChanges, TGMD_ROSTER_SYNC_MESSAGES } from '../../../contracts/tgmd-contracts.ts';
import type { TgmdAssessment,TgmdRoster,TgmdStudent,TgmdCommand,TgmdWorkspace,TgmdStudentProfilePayload } from '../../../contracts/tgmd-contracts.ts';
import { openTgmdRepository, type TgmdRepository, type TgmdView, type TgmdLocalSnapshot, emptyTgmdWorkspace } from '../services/tgmd-repository.ts';
import { createTgmdTransport, TgmdRequestError } from '../services/tgmd-transport.ts';
import { originWriteFence, registerOriginWriter } from '../services/origin-write-fence.ts';

const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const message=(cause:unknown)=>cause instanceof Error?cause.message:'保存未完成，请保留当前页面。';
/** Dedicated TGMD queue: it never takes classroom-presence command slots. */
export const useTgmdStore=defineStore('tgmd',()=>{
  const snapshot=ref<TgmdLocalSnapshot|null>(null),accountId=ref(''),loading=ref(false),saving=ref(false),syncing=ref(false),error=ref(''),notice=ref(''),readonly=ref(false),connected=ref(true),unsavedInput=ref(false);
  const workspace=computed(()=>snapshot.value?.state.workspace??emptyTgmdWorkspace());
  const view=computed(()=>snapshot.value?.state.view??{page:'home' as const,assessmentId:'',studentId:'',order:'student' as const});
  const pending=computed(()=>snapshot.value?.pending??[]),conflicts=computed(()=>snapshot.value?.conflicts??[]);
  const blocked=computed(()=>pending.value.some(row=>row.status==='conflict'));
  const writable=computed(()=>!!snapshot.value&&!readonly.value&&!blocked.value&&!loading.value);
  const syncLabel=computed(()=>saving.value?'正在保存到本机':unsavedInput.value?'有输入尚未保存，请重试保存':blocked.value?'版本冲突，本机副本已保留':pending.value.length?`已保存到本机，${pending.value.length}项待同步`:snapshot.value?snapshot.value.state.lastSyncedAt?'已同步':'已读取本机，待核对服务器':'尚未读取');
  let repository:TgmdRepository|undefined,epoch=0,releaseEditor:(()=>void)|undefined,editorDone:Promise<unknown>|undefined;
  let localQueue:Promise<unknown>=Promise.resolve(),syncWork:Promise<void>|undefined,transport:ReturnType<typeof createTgmdTransport>|undefined;
  let syncRequested=false,syncResumeRequested=false;
  let onlineListener:(()=>void)|undefined,offlineListener:(()=>void)|undefined;
  const enqueue=<T>(work:()=>Promise<T>):Promise<T>=>{const value=localQueue.catch(()=>{}).then(work);localQueue=value;return value;};
  const publish=(next:TgmdLocalSnapshot,started:number)=>{if(started===epoch)snapshot.value=next;};
  function assertEditor(){if(!writable.value)throw Error(readonly.value?'另一个页面正在编辑，本页只读。':blocked.value?'请先核对版本冲突；本机评分已保留。':'尚未准备好保存。');originWriteFence().assertAdmission();}
  async function open(id:string){
    await close();const started=++epoch;accountId.value=id;loading.value=true;error.value='';notice.value='';readonly.value=false;connected.value=globalThis.navigator?.onLine!==false;
    try{
      if(!id)throw Error('请先登录工作台。');
      let acquired=false;
      if(globalThis.navigator?.locks){
        await new Promise<void>((resolve,reject)=>{editorDone=navigator.locks.request('kdl:tgmd:editor:'+id,{mode:'exclusive',ifAvailable:true},lock=>{acquired=!!lock;resolve();return lock?new Promise<void>(done=>{releaseEditor=done;}):undefined;});void editorDone.catch(reject);});
      }
      readonly.value=!acquired;
      repository=await openTgmdRepository();const next=await repository.read(id);if(started!==epoch)return;publish(next,started);
      transport=createTgmdTransport(id,()=>started===epoch&&accountId.value===id);
      if(readonly.value)notice.value=globalThis.navigator?.locks?'另一个页面正在编辑 TGMD，本页可查看和导出。关闭另一页后重新进入即可编辑。':'当前浏览器无法核验独占编辑，本页保持只读。请使用支持的最新版 Safari 或 Chrome。';
      onlineListener=()=>{connected.value=true;void refresh();};offlineListener=()=>{connected.value=false;notice.value='当前离线，评分会保存到本机，连接恢复后按原请求同步。';};
      globalThis.addEventListener('online',onlineListener);globalThis.addEventListener('offline',offlineListener);
    }catch(cause){if(started===epoch)error.value=message(cause);}finally{if(started===epoch)loading.value=false;}
    if(started===epoch&&snapshot.value)void refresh();
  }
  async function refresh(options:{resume?:boolean}={}){
    if(!transport||!repository||!accountId.value)return syncWork;
    // A save may finish while the active pass is awaiting its final workspace
    // read. Preserve that wake rather than merely joining the closing promise.
    syncRequested=true;syncResumeRequested=syncResumeRequested||options.resume===true;
    if(syncWork)return syncWork;
    const started=epoch,id=accountId.value,repo=repository,api=transport;
    const pass=async(resume:boolean)=>{
      try{
        await api.authenticate();if(started!==epoch)return;connected.value=true;
        if(readonly.value){const remote=await api.workspace();if(!pending.value.length&&remote.revision>=workspace.value.revision){const current=snapshot.value!;snapshot.value={...current,state:{...current.state,workspace:remote,confirmedRevision:remote.revision}};}return;}
        while(started===epoch){
          await enqueue(async()=>publish(await repo.read(id),started));const head=pending.value[0];if(!head||head.status==='conflict')break;
          let receipt:TgmdWorkspace|undefined;
          const lease=await registerOriginWriter('tgmd-http');
          try{
            if(head.status==='uncertain'){
              const original=await api.reconcile(head.body);
              if(original.status==='confirmed')receipt=original.workspace;
              else if(!resume){notice.value='服务器尚无这份原保存请求的回执。本机评分和操作号已保留，点击“继续同步原请求”后才重新发送。';break;}
            }
            if(!receipt){
              const marked=await enqueue(async()=>{const next=await repo.mark(id,head.id,'uncertain');publish(next,started);return next;});
              const original=marked.pending.find(row=>row.id===head.id);if(!original)throw Error('原请求已变化，请重新核对。');
              // The teacher explicitly continues a confirmed-missing data-save
              // with its identical operation ID, revision and payload.
              receipt=(await api.command(original.body)).workspace;
            }
            await enqueue(async()=>publish(await repo.acknowledge(id,head.id,receipt!),started));
          }catch(cause){
            const sessionDenied=cause instanceof TgmdRequestError&&(cause.status===401||cause.status===403&&cause.code!=='TGMD_FORBIDDEN');
            if(cause instanceof TgmdRequestError&&!cause.uncertain&&!sessionDenied){
              await enqueue(async()=>publish(await repo.mark(id,head.id,'conflict',message(cause)),started));
              error.value=cause.code==='TGMD_CONFLICT'?'其他设备有更新。当前评分和全部原请求已保留，请核对版本后继续。':message(cause);
            }else{notice.value=cause instanceof TgmdRequestError&&[401,403].includes(cause.status)?'登录或权限需要核对，当前账号的本机评分已保留。':'同步暂未完成，本机评分已保留；连接恢复后先核对原请求。';connected.value=navigator.onLine!==false;}
            break;
          }finally{await lease.release();}
        }
        if(started!==epoch||pending.value.length)return;
        const remote=await api.workspace();await enqueue(async()=>publish(await repo.receive(id,remote),started));notice.value='';error.value='';
      }catch(cause){if(started===epoch){notice.value='暂时无法同步，已保存的本机评分仍可继续使用。';if(!snapshot.value)error.value=message(cause);}}
    };
    const run=async()=>{
      syncing.value=true;
      try{
        do{
          // Resume is consumed by this pass only. An automatic save wake never
          // inherits permission to post an older request whose result is unknown.
          const resume=syncResumeRequested;syncRequested=false;syncResumeRequested=false;
          await pass(resume);
        }while(started===epoch&&syncRequested);
      }finally{
        // No await between the final wake check and clearing the worker: a new
        // refresh either joins a running pass or starts its own, never a dead one.
        syncWork=undefined;if(started===epoch)syncing.value=false;
      }
    };
    syncWork=run();return syncWork;
  }
  async function saveEntity(command:'saveRoster'|'saveAssessment',value:TgmdRoster|TgmdAssessment,prepareRoster?:(current:TgmdRoster|undefined)=>TgmdRoster){
    const started=epoch,id=accountId.value;error.value='';saving.value=true;
    try{return await enqueue(async()=>{
      assertEditor();const repo=repository!;const latest=await repo.read(id);publish(latest,started);assertEditor();
      const next=copy(latest.state.workspace),collection=command==='saveRoster'?next.rosters:next.assessments;
      const existing=collection.find(row=>row.id===value.id),source=prepareRoster?prepareRoster(existing as TgmdRoster|undefined):copy(value),tail=latest.pending.at(-1),tailEntity=tail?.body.command==='saveRoster'?tail.body.payload.roster:tail?.body.command==='saveAssessment'?tail.body.payload.assessment:undefined;
      // Each roster edit also versions affected assessments. Keep these edits
      // separate so offline projection and the server commit advance identically.
      const coalesce=command==='saveAssessment'&&tail?.status==='prepared'&&tail.body.command===command&&tailEntity?.id===source.id;
      source.version=coalesce?tailEntity!.version:existing?.version??0;source.ownerId=id;
      const body={operationId:coalesce?tail!.body.operationId:'tgmd-operation-'+crypto.randomUUID(),expectedRevision:coalesce?tail!.body.expectedRevision:next.revision,command,payload:command==='saveRoster'?{roster:copy(source as TgmdRoster),syncOngoing:true}:{assessment:copy(source as TgmdAssessment)}} as TgmdCommand;
      if(command==='saveRoster')for(const assessment of next.assessments){
        const result=applyTgmdRosterChanges(assessment,existing as TgmdRoster|undefined,source as TgmdRoster);
        if(result.issue)throw Error(TGMD_ROSTER_SYNC_MESSAGES[result.issue]);
        if(result.studentIds.length){assessment.version++;assessment.updatedAt=new Date().toISOString();}
      }
      source.version++;const index=collection.findIndex(row=>row.id===source.id);if(index<0)(collection as (TgmdRoster|TgmdAssessment)[]).push(source);else(collection as (TgmdRoster|TgmdAssessment)[])[index]=source;if(!coalesce)next.revision++;
      publish(await repo.save(id,latest.state.workspace.revision,next,body,coalesce?tail!.id:undefined),started);return source;
    });}catch(cause){if(started===epoch)error.value=message(cause);throw cause;}finally{if(started===epoch)saving.value=false;void refresh();}
  }
  const saveRoster=(value:TgmdRoster)=>saveEntity('saveRoster',value) as Promise<TgmdRoster>;
  async function saveRosterStudent(rosterId:string,value:TgmdStudent,previous?:TgmdStudent){
    const roster=workspace.value.rosters.find(row=>row.id===rosterId);
    if(!roster)throw Error('这个班级已不存在，请返回班级列表核对。');
    const student=copy(value),original=previous?copy(previous):undefined;
    return saveEntity('saveRoster',roster,current=>{
      if(!current||current.archived)throw Error('班级已变更或归档，请重新打开名单。');
      const existing=current.students.find(row=>row.id===student.id);
      if(original?original.id!==student.id||!existing||JSON.stringify(existing)!==JSON.stringify(original):!!existing)throw Error('这位学生的资料已变化，请取消后重新打开核对；本次输入仍保留。');
      student.name=student.name.trim();student.number=student.number.trim();
      if(!student.name||!student.number)throw Error('请填写姓名和班内编号。');
      if(student.name.length>80||student.number.length>24||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(student.name+student.number))throw Error('姓名或班内编号的长度、字符无效，请核对。');
      if(current.students.some(row=>row.id!==student.id&&row.number===student.number))throw Error('班内编号 '+student.number+' 已被使用，请换一个编号。');
      if(!validTgmdStudentProfile({sex:student.sex,birthDate:student.birthDate}))throw Error('出生日期无效，请核对。');
      if(!existing&&current.students.length>=500)throw Error('每个班级最多500位学生，请分班保存。');
      // Patch only this stable identity inside the serialized write, preserving
      // newer changes to classmates and class metadata; saveEntity propagates
      // changed profile fields to ongoing personal assessments in the same write.
      const students=current.students.map(row=>row.id===student.id?copy(student):row);
      if(!existing)students.push(copy(student));
      return {...current,students};
    }) as Promise<TgmdRoster>;
  }
  const saveAssessment=(value:TgmdAssessment)=>saveEntity('saveAssessment',value) as Promise<TgmdAssessment>;
  async function saveStudentProfile(payload:TgmdStudentProfilePayload){
    const started=epoch,id=accountId.value;saving.value=true;error.value='';
    try{return await enqueue(async()=>{
      assertEditor();const repo=repository!,latest=await repo.read(id);publish(latest,started);assertEditor();
      if(started!==epoch||id!==accountId.value)throw Error('登录账号已变化，请重新打开测评。');
      const next=copy(latest.state.workspace),assessment=next.assessments.find(row=>row.id===payload.assessmentId),student=assessment?.students.find(row=>row.id===payload.studentId);
      if(!assessment||!student||assessment.status==='draft')throw Error('请在已开始的测评中补填资料。');
      if(assessment.version!==payload.expectedVersion)throw Error('测评已更新，请关闭后重新打开补填资料。');
      if(!validTgmdStudentProfile(payload.profile,assessment.date))throw Error('请填写有效的性别和出生日期；出生日期不能晚于测评日期。');
      if(payload.syncRoster){
        const roster=next.rosters.find(row=>row.id===assessment.rosterId&&row.ownerId===assessment.ownerId),person=roster?.students.find(row=>row.id===student.id);
        if(!roster||!person)throw Error('班级名单中已找不到这位学生，请先核对班级名单。');
        const merged=mergeTgmdRosterProfile(person,student,payload.profile);
        if(!merged)throw Error('班级名单中的资料已更新，请先核对班级名单中的性别和出生日期。');
        if(merged.sex!==person.sex||merged.birthDate!==person.birthDate){Object.assign(person,merged);roster.version++;}
      }
      const body:TgmdCommand={operationId:'tgmd-operation-'+crypto.randomUUID(),expectedRevision:next.revision,command:'saveStudentProfile',payload:copy(payload)};
      Object.assign(student,copy(payload.profile));assessment.version++;assessment.updatedAt=new Date().toISOString();next.revision++;
      publish(await repo.save(id,latest.state.workspace.revision,next,body),started);
      return copy(assessment);
    });}catch(cause){if(started===epoch)error.value=message(cause);throw cause;}finally{if(started===epoch)saving.value=false;void refresh();}
  }
  async function setView(value:TgmdView){if(!repository||readonly.value)return;const started=epoch,id=accountId.value,repo=repository;await enqueue(async()=>publish(await repo.setView(id,value),started));}
  async function useServerVersion(){
    assertEditorForRecovery();if(!transport||!repository)return;const started=epoch,id=accountId.value,api=transport,repo=repository;
    await api.authenticate();const remote=await api.workspace();await enqueue(async()=>publish(await repo.preserveConflict(id,remote),started));error.value='';notice.value='冲突的本机评分和原请求已独立保留，可下载后核对；当前载入服务器版本。';
  }
  function assertEditorForRecovery(){if(readonly.value||!blocked.value)throw Error('请先读取冲突信息。');originWriteFence().assertAdmission();}
  async function close(){
    if(onlineListener)globalThis.removeEventListener('online',onlineListener);if(offlineListener)globalThis.removeEventListener('offline',offlineListener);onlineListener=offlineListener=undefined;
    await localQueue.catch(()=>{});await syncWork?.catch(()=>{});epoch++;syncRequested=false;syncResumeRequested=false;repository?.close();repository=undefined;transport=undefined;releaseEditor?.();releaseEditor=undefined;await editorDone?.catch(()=>{});editorDone=undefined;snapshot.value=null;accountId.value='';loading.value=false;saving.value=false;syncing.value=false;
  }
  return {snapshot,workspace,view,pending,conflicts,blocked,writable,readonly,loading,saving,syncing,error,notice,connected,syncLabel,unsavedInput,open,refresh,saveRoster,saveRosterStudent,saveAssessment,saveStudentProfile,setView,useServerVersion,close};
});
