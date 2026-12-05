import { computed, markRaw, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import type { LocalClassroomEngine, LocalClassStatus } from '../local-engine.ts';
import type { LocalController, LocalMetadata, LocalSnapshot } from '../local-contracts.ts';
export const localSubjectId=(name:string)=>'local-subject:'+name;
export function localSubjectFace(name:string,tone:string){const numbered=name.match(/^([绿蓝红])?(?:队)?\s*0*(\d+)(?:号)?$/u);return{id:localSubjectId(name),name,corner:numbered?(numbered[1]?numbered[1]+Number(numbered[2]):Number(numbered[2])+'号'):name,number:name.replace(/^[蓝红绿](?:队)?\s*/,'')||name,tone};}
/** Cross-page classroom and source state. Animation and dialog state stay in Vue. */
export const useLocalWorkspaceStore=defineStore('localWorkspace',()=>{
  const metadata=shallowRef<LocalMetadata>({candidates:[],classes:[]}),classId=ref(''),owner=ref(''),notice=ref(''),error=ref(''),busy=ref(false),view=ref<'workbench'|'observe'>('workbench');
  const statuses=ref<Record<string,LocalClassStatus>>({}),controller=shallowRef<LocalController|null>(null),snapshot=shallowRef<LocalSnapshot|null>(null);
  let service:LocalClassroomEngine|null=null,generation=0,unsubscribe:(()=>void)|null=null;
  const current=computed(()=>metadata.value.classes.find(c=>c.id===classId.value)??null),status=computed(()=>snapshot.value?snapshot.value.ended?'ended':'ongoing':statuses.value[classId.value]??'draft');
  function clear(){generation++;unsubscribe?.();unsubscribe=null;service?.destroy();service=null;controller.value=null;snapshot.value=null;owner.value='';classId.value='';metadata.value={candidates:[],classes:[]};statuses.value={};busy.value=false;error.value='';notice.value='';view.value='workbench';}
  function initialize(engine:LocalClassroomEngine,memberId:string,id:string){clear();service=markRaw(engine);owner.value=memberId;classId.value=id;metadata.value=withTones(structuredClone(engine.metadata));statuses.value={...engine.statuses};notice.value=engine.notice;}
  function checked(){if(!service||!current.value||current.value.observer!==owner.value)throw Error('本地课堂尚未就绪，请返回重试。');return{service,c:current.value};}
  function assertCurrent(ticket:number){if(ticket!==generation)throw Error('当前课堂已变化，请返回重试。');}
  function withTones(value:LocalMetadata):LocalMetadata{const tones={...value.candidateTones},palette=['green','blue','red'],names=[...new Set([...value.candidates,...value.classes.flatMap(c=>c.selected)])],counts=new Map(palette.map(tone=>[tone,names.filter(name=>tones[name]===tone).length]));for(const name of names)if(!palette.includes(tones[name]??'')){const tone=[...palette].sort((a,b)=>counts.get(a)!-counts.get(b)!)[0]!;tones[name]=tone;counts.set(tone,counts.get(tone)!+1);}return{...value,candidateTones:tones};}
  async function persist(value:LocalMetadata,ticket:number){const s=checked().service,next=withTones(value);await s.persist(next);assertCurrent(ticket);metadata.value=next;}
  async function work(task:(ticket:number)=>Promise<void>){if(busy.value)return false;const ticket=generation;busy.value=true;error.value='';try{await task(ticket);assertCurrent(ticket);return true;}catch(e){if(ticket===generation)error.value=e instanceof Error?e.message:'操作未完成，原始资料仍保留。';return false;}finally{if(ticket===generation)busy.value=false;}}
  function select(name:string){return work(async ticket=>{const c=checked().c;if(status.value!=='draft')throw Error('已经开始的课堂保留原观察对象。');const names=c.selected.includes(name)?c.selected.filter(n=>n!==name):[...c.selected,name];await persist({...metadata.value,classes:metadata.value.classes.map(row=>row.id===c.id?{...row,selected:names}:row)},ticket);});}
  function saveCandidates(names:string[]){return work(async ticket=>{const next=[...new Set(names.map(name=>name.trim()).filter(Boolean))];if(next.length>10||next.some(name=>name.length>20))throw Error('最多10个候选对象，每个名称不超过20字。');await persist({...metadata.value,candidates:next,classes:metadata.value.classes.map(c=>statuses.value[c.id]==='draft'?{...c,selected:c.selected.filter(name=>next.includes(name))}:c)},ticket);});}
  async function ensureController(){const {service:s,c}=checked(),ticket=generation;if(controller.value)return controller.value;const control=await s.openController(c);assertCurrent(ticket);controller.value=markRaw(control);unsubscribe?.();unsubscribe=control.subscribe(value=>{if(ticket!==generation)return;snapshot.value=value;statuses.value[c.id]=value.ended?'ended':'ongoing';});return control;}
  function beginMicrophone(){const ticket=generation;try{return checked().service.prepareMicrophone().catch(()=>{if(ticket===generation)notice.value='麦克风未就绪，请检查浏览器权限与设备占用。';});}catch{return Promise.resolve();}}
  function start(){if(busy.value||status.value!=='draft'||!current.value?.selected.length)return Promise.resolve(false);const preparation=beginMicrophone();return work(async ticket=>{const {service:s,c}=checked();await persist({...metadata.value,classes:metadata.value.classes.map(row=>row.id===c.id?{...row,fictionalConfirmed:true}:row)},ticket);const control=await s.createController(current.value!);assertCurrent(ticket);controller.value=markRaw(control);unsubscribe?.();unsubscribe=control.subscribe(value=>{if(ticket===generation){snapshot.value=value;statuses.value[c.id]=value.ended?'ended':'ongoing';}});await preparation;assertCurrent(ticket);view.value='observe';});}
  function observe(){if(busy.value)return Promise.resolve(false);const preparation=status.value==='ended'?Promise.resolve():beginMicrophone();return work(async ticket=>{await ensureController();await preparation;assertCurrent(ticket);view.value='observe';});}
  function back(){controller.value?.observation.capture.interrupt();view.value='workbench';}
  function suspend(){service?.suspend();}function refreshReadiness(){service?.refreshReadiness();}
  return{metadata,classId,owner,notice,error,busy,view,statuses,controller,snapshot,current,status,initialize,clear,select,saveCandidates,ensureController,start,observe,back,suspend,refreshReadiness};
});


