import {defineStore} from 'pinia';
import {markRaw,ref,shallowRef} from 'vue';
import {createLocalInterviewService,interviewCaptureBusy} from '../local-interview.ts';
import type {LocalInterviewService,LocalInterviewSession,LocalInterviewCapture,LocalInterviewServiceOptions} from '../local-interview.ts';
import type {FullInterview} from '../interview-types.ts';
type AttachOptions=Omit<LocalInterviewServiceOptions,'changed'>;
interface InterviewEntry {service:LocalInterviewService;options:AttachOptions}
export const useLocalInterviewStore=defineStore('local-interviews',()=>{
 const session=shallowRef<LocalInterviewSession|null>(null),capture=shallowRef<LocalInterviewCapture|null>(null),derived=shallowRef<FullInterview|null>(null),notice=ref(''),sessions=shallowRef<LocalInterviewSession[]>([]),service=shallowRef<LocalInterviewService|null>(null),scope=ref('');
 // Keep the original failed recorder, including its unsaved chunks, under its
 // own scope. Another classroom never receives this source or its callbacks.
 const retained=new Map<string,InterviewEntry>();let active:InterviewEntry|null=null,generation=0,transitions:Promise<unknown>=Promise.resolve();
 function clearVisible(nextScope=''){service.value=null;session.value=null;capture.value=null;derived.value=null;notice.value='';sessions.value=[];scope.value=nextScope;}
 function serialized(task:()=>Promise<void>){const next=transitions.then(task);transitions=next.catch(()=>{});return next;}
 const needsRecovery=(entry:InterviewEntry)=>{const state=entry.service.snapshot().capture;return !!state&&(state.pendingCount>0||state.canRetrySave);};
 async function retire(entry:InterviewEntry){
  try{await entry.service.suspend();}
  finally{if(needsRecovery(entry))retained.set(entry.options.scope,entry);else await entry.service.dispose();}
 }
 async function attach(options:AttachOptions){
  const ticket=++generation;clearVisible(options.scope);
  await serialized(async()=>{
   const previous=active;active=null;if(previous)await retire(previous);if(ticket!==generation)return;
   let entry=retained.get(options.scope)??null;
   if(entry&&(entry.options.classId!==options.classId||entry.options.observerId!==options.observerId))throw Error('访谈恢复来源与当前课堂不一致。');
   const changed=(s:LocalInterviewSession|null,c:LocalInterviewCapture|null,d?:FullInterview|null,n?:string)=>{if(ticket===generation&&entry?.service===service.value){session.value=s;capture.value=c;derived.value=d??null;notice.value=n??'';}};
   if(entry){retained.delete(options.scope);entry.options=options;active=entry;service.value=markRaw(entry.service);await entry.service.reattach({...options,changed});}
   else{const next=await createLocalInterviewService({...options,changed});entry={service:next,options};if(ticket!==generation){await retire(entry);return;}active=entry;service.value=markRaw(next);}
   if(ticket!==generation)return;
   await reload();if(ticket!==generation)return;
   // Restoring a pending recorder must not choose/recover another instance:
   // its original in-memory tail remains available for retry or export.
   if(!entry.service.snapshot().session){const first=sessions.value[0];if(first)await entry.service.choose(first.id);else if(options.canRecord())await entry.service.create();}
   if(ticket===generation)await reload();
  });
 }
 async function reload(){const own=service.value,ticket=generation;if(!own)return;const next=await own.list();if(ticket===generation&&own===service.value)sessions.value=next;}
 async function detach(){
  if(interviewCaptureBusy(capture.value))throw Error('原音仍在保存，请处理后返回。');
  const ticket=++generation;clearVisible();
  await serialized(async()=>{const previous=active;active=null;if(previous)await retire(previous);if(ticket!==generation)return;});
 }
 return{session,capture,derived,notice,sessions,service,scope,attach,reload,detach};
});
