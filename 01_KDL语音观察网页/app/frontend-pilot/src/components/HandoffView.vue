<script setup lang="ts">
import { KdlButton, KdlNativeSelect } from '../ui/index.ts';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { Classroom, Handoff, Member } from '../contracts.ts';
import { object } from '../contracts.ts';
import type { StudentCard } from '../cards/types.ts';
import { cardOwner, createCardScene, setCardDock, visibleCard } from '../cards/scene.ts';
import type { CardEntry } from '../cards/scene.ts';
import { createCardMovement } from '../cards/relocation.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import StudentDeck from './StudentDeck.vue';
import StudentCardScene from './StudentCardScene.vue';
import HandoffGraphic from './HandoffGraphic.vue';
const props=defineProps<{classroom:Classroom;member:Member}>(),emit=defineEmits<{delegated:[trigger:HTMLElement]}>();
const store=useClassroomStore(),scene=createCardScene(),movement=createCardMovement(),current=shallowRef(toRaw(props.classroom));
const root=ref<HTMLElement>(),incoming=ref<HTMLElement>(),deck=ref<InstanceType<typeof StudentDeck>>(),selectedId=ref<string|null>(null),recipient=ref(''),writing=ref(false),error=ref(''),motionState=ref('idle');
interface Row { key:string;handoff:Handoff|null;state:string;node:HTMLElement|null }
const rows=ref<Row[]>([]),departing=new Set<string>(),remembered=new Map<string,CardEntry>(),targets=new Map<string,HTMLElement>(),effects=new Set<Animation>();
const responseQueue:{row:Row;action:'accept'|'decline'|'cancel'}[]=[],unresolved=ref(false);let processingResponses=false;
let route:Row|null=null,alive=true,selectionTicket=0,externalTicket=0,latestProps:Classroom|undefined;
const outgoingOrder:string[]=[];
const pending=computed(()=>current.value.handoffs.filter(h=>h.status==='pending'&&(h.fromMemberId===props.member.id||h.toMemberId===props.member.id)));
const mine=computed(()=>current.value.students.filter(s=>current.value.assignments.some(a=>a.studentId===s.id&&a.memberId===props.member.id)));
const tone=(id:string)=>['green','blue','red'][Math.max(0,current.value.students.findIndex(s=>s.id===id))%3]!;
function descriptor(id:string,caption='学生卡'):StudentCard{const student=current.value.students.find(s=>s.id===id);if(!student)throw Error('STUDENT_CARD_NOT_FOUND');return{...student,tone:tone(id),caption,testId:'online-send-'+id,actionOnly:true};}
const cards=computed(()=>mine.value.filter(s=>s.id!==selectedId.value&&!pending.value.some(h=>h.studentIds.includes(s.id))).map(s=>descriptor(s.id,'点按发送')));
const recipients=computed(()=>current.value.members.filter(m=>m.memberId!==props.member.id&&m.observation.state!=='completed'&&(current.value.status==='open'||m.observation.startedAt)));
const sendDisabled=computed(()=>writing.value||unresolved.value||!selectedId.value||!recipient.value||current.value.status==='closed');
function entryFor(id:string,node?:HTMLButtonElement){const registered=cardOwner(node),rememberedEntry=remembered.get(id);const entry=registered?.entry??(rememberedEntry&&visibleCard(rememberedEntry)?.id===id?rememberedEntry:undefined)??deck.value?.getEntry(id)??scene.create(descriptor(id));remembered.set(id,entry);return entry;}
function hold(entry:CardEntry,id:string,staged=false){const card=descriptor(id);entry.front=card;entry.back=card;entry.locked=true;entry.reserved=false;entry.hidden=false;entry.disabled=!staged;entry.select=()=>{if(!writing.value)void selectCard(null);};}
function target(id:string,value:Element|ComponentPublicInstance|null){if(value instanceof HTMLElement){targets.set(id,value);const entry=remembered.get(id);if(entry&&entry.dock==='parked')setCardDock(entry,value,'pending');}else targets.delete(id);}
function rowNode(row:Row,value:Element|ComponentPublicInstance|null){row.node=value instanceof HTMLElement?value:null;}
function synchronize(){
  const previous=rows.value,active=[...pending.value].sort((a,b)=>{const ai=outgoingOrder.indexOf(a.id),bi=outgoingOrder.indexOf(b.id);return(ai<0?999:ai)-(bi<0?999:bi);});
  rows.value=[...(route?[route]:[]),...active.map(h=>{let row=previous.find(r=>r.handoff?.id===h.id);if(!row)row={key:'handoff-'+h.id,handoff:h,state:'',node:null};else row.handoff=h;for(const id of h.studentIds){const entry=entryFor(id);hold(entry,id);if(!entry.target)setCardDock(entry,null,'parked');}return row;}),...previous.filter(r=>r.handoff&&departing.has(r.handoff.id)&&!active.some(h=>h.id===r.handoff?.id))];
  if(!recipients.value.some(m=>m.memberId===recipient.value))recipient.value=recipients.value[0]?.memberId??'';
}
function nodes(){return[...scene.entries.flatMap(e=>e.node&&!e.hidden?[e.node]:[]),...rows.value.flatMap(r=>r.node?[r.node]:[])];}
async function dockPending(){await nextTick();for(const h of pending.value)for(const id of h.studentIds){const entry=remembered.get(id),place=targets.get(id);if(entry&&place&&entry.dock!=='floating'&&entry.dock!=='staged')setCardDock(entry,place,'pending');}}
async function selectCard(id:string|null,node?:HTMLButtonElement){
  if(!alive||writing.value||id===selectedId.value)return;const old=selectedId.value,oldEntry=old?remembered.get(old):undefined,nextEntry=id?entryFor(id,node):undefined;if(id&&!nextEntry?.node)return;
  const own=++selectionTicket,before=movement.capture(nodes());movement.stop(before.keys());
  if(oldEntry){oldEntry.locked=false;oldEntry.disabled=false;}
  selectedId.value=id;
  if(id&&nextEntry){hold(nextEntry,id,true);route??={key:'compose-'+crypto.randomUUID(),handoff:null,state:'',node:null};}
  else route=null;
  synchronize();await nextTick();await deck.value?.refresh();if(!alive||own!==selectionTicket)return;
  const tasks:Promise<unknown>[]=[];
  if(old&&oldEntry?.node){await deck.value?.adopt(old,oldEntry);if(oldEntry.home)tasks.push(movement.dock(oldEntry,oldEntry.home,'fan',undefined,520,before));}
  if(id&&nextEntry){const place=targets.get('staged');if(place)tasks.push(movement.dock(nextEntry,place,'staged',root.value,520,before));incoming.value!.scrollTop=0;}
  tasks.push(movement.settle(new Map([...before].filter(([n])=>n!==oldEntry?.node&&n!==nextEntry?.node))));await Promise.all(tasks);
}
async function command(name:string,payload:unknown){const classId=current.value.id,memberId=props.member.id;await store.command(name,payload);await store.readWorkspace();const result=await store.getClass(classId);if(!alive||props.classroom.id!==classId||props.member.id!==memberId)throw Error('课堂或账号已变化，请重新核对。');return toRaw(result);}
async function send(){
  const id=selectedId.value,toMemberId=recipient.value;if(!id||!toMemberId||sendDisabled.value)return;
  writing.value=true;error.value='';motionState.value='sending';
  try{const result=await command('sendHandoff',{classId:current.value.id,studentIds:[id],toMemberId});if(!alive)return;
    const entry=remembered.get(id)!,before=movement.capture(nodes()),sent=result.handoffs.find(h=>h.status==='pending'&&h.fromMemberId===props.member.id&&h.studentIds.includes(id));if(!sent)throw Error('交接状态尚未更新，请刷新后查看。');
    const promoted=route!;promoted.handoff=sent;promoted.state='';route=null;selectedId.value=null;outgoingOrder.unshift(sent.id);current.value=result;hold(entry,id);synchronize();rows.value=[promoted,...rows.value.filter(r=>r.handoff?.id!==sent.id)];await nextTick();
    const place=targets.get(id);if(place)await movement.dock(entry,place,'pending',root.value,680,before);
  }catch(cause){if(alive){error.value=cause instanceof Error?cause.message:'发送未完成，学生卡仍保留。';unresolved.value=object(cause)&&cause.uncertain===true;clearResponseQueue();}}
  finally{motionState.value='idle';await finishWrite();}
}
async function animateRow(row:Row,decline:boolean){if(!row.node||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const effect=row.node.animate(decline?[{transform:'translateX(0)',opacity:1},{transform:'translateX(-112%)',opacity:0}]:[{opacity:1},{opacity:0}],{duration:decline?420:200,easing:'cubic-bezier(.22,.75,.2,1)',fill:'both'});effects.add(effect);await effect.finished.catch(()=>{});effect.cancel();effects.delete(effect);}
function respond(row:Row,action:'accept'|'decline'|'cancel'){
  if(!row.handoff||!alive||unresolved.value||['queued','saving','accept','decline','cancel'].includes(row.state))return;
  row.state='queued';responseQueue.push({row,action});void drainResponses();
}
async function drainResponses(){
  if(processingResponses||writing.value||!alive||unresolved.value)return;processingResponses=true;writing.value=true;error.value='';
  try{while(alive&&responseQueue.length){const item=responseQueue.shift()!;if(!current.value.handoffs.some(h=>h.id===item.row.handoff?.id&&h.status==='pending')){item.row.state='';continue;}if(!await performResponse(item.row,item.action)){for(const queued of responseQueue)queued.row.state='';responseQueue.length=0;break;}}}
  finally{processingResponses=false;await finishWrite();}
}
function clearResponseQueue(){for(const item of responseQueue)item.row.state='';responseQueue.length=0;}
async function reconcileResponses(){
  if(writing.value)return;writing.value=true;error.value='';try{
    const pending=(await store.pendingCommands()).filter(entry=>entry.classId===current.value.id&&object(entry.body)&&['respondHandoff','sendHandoff'].includes(String(entry.body.command)));
    for(const entry of pending)await store.recoverCommand(entry);
    unresolved.value=false;for(const row of rows.value)if(row.state==='error')row.state='';await store.readWorkspace();await applyExternal(await store.getClass(current.value.id));
  }catch(cause){error.value=cause instanceof Error?cause.message:'原交接仍待核对。';}finally{await finishWrite();}
}
async function performResponse(row:Row,action:'accept'|'decline'|'cancel'){
  const h=row.handoff;if(!h||!alive)return false;row.state='saving';
  try{const result=await command('respondHandoff',{classId:current.value.id,handoffId:h.id,action});if(!alive)return;
    const before=movement.capture(nodes()),transferred=h.studentIds.map(id=>remembered.get(id)).filter((e):e is CardEntry=>!!e);departing.add(h.id);row.state=action;
    if(action!=='decline')for(const entry of transferred){entry.locked=false;entry.disabled=false;}
    current.value=result;synchronize();await nextTick();await deck.value?.refresh();const jobs:Promise<unknown>[]=[animateRow(row,action==='decline')];
    if(action!=='decline')for(const[id,entry]of h.studentIds.map((id,i)=>[id,transferred[i]] as const)){if(!entry)continue;await deck.value?.adopt(id,entry);if(entry.home)jobs.push(movement.dock(entry,entry.home,'fan',undefined,600,before));}
    await Promise.all(jobs);departing.delete(h.id);rows.value=rows.value.filter(r=>r.key!==row.key);await nextTick();await movement.settle(new Map([...before].filter(([node])=>!transferred.some(e=>e.node===node)&&node!==row.node)),360);
    if(action==='decline')for(const entry of transferred){scene.remove(entry);const id=visibleCard(entry)?.id;if(id)remembered.delete(id);}return true;
  }catch(cause){if(alive){error.value=cause instanceof Error?cause.message:'交接未完成，请重试。';row.state='error';unresolved.value=object(cause)&&cause.uncertain===true;if(unresolved.value)error.value+=' 其余点击尚未发送，请先核对原交接。';}return false;}
}
async function applyExternal(next:Classroom){
  if(!alive)return;
  const stagedId=selectedId.value;
  // A recovered send is confirmed by this server snapshot. Its student still
  // belongs to the sender until acceptance, so ownership alone cannot retire
  // the old composer. Promote its existing row/card without issuing a command.
  const confirmed=stagedId&&route?next.handoffs.find(h=>h.status==='pending'&&h.fromMemberId===props.member.id&&h.studentIds.includes(stagedId)):undefined;
  if(!confirmed&&JSON.stringify(next)===JSON.stringify(current.value))return;
  const own=++externalTicket,before=movement.capture(nodes());
  const returning=pending.value.filter(h=>!next.handoffs.some(n=>n.id===h.id&&n.status==='pending')).flatMap(h=>h.studentIds).filter(id=>next.assignments.some(a=>a.studentId===id&&a.memberId===props.member.id));
  for(const id of returning){const entry=remembered.get(id);if(entry){entry.locked=false;entry.disabled=false;}}
  const promoted=confirmed?route:null,recoveredEntry=confirmed&&stagedId?remembered.get(stagedId):undefined;
  current.value=toRaw(next);
  if(promoted&&confirmed){
    promoted.handoff=confirmed;promoted.state='';route=null;selectedId.value=null;
    if(!outgoingOrder.includes(confirmed.id))outgoingOrder.unshift(confirmed.id);
  }else if(selectedId.value&&!mine.value.some(s=>s.id===selectedId.value)){route=null;selectedId.value=null;}
  synchronize();
  if(promoted&&confirmed)rows.value=[promoted,...rows.value.filter(row=>row.handoff?.id!==confirmed.id)];
  await nextTick();if(!alive||own!==externalTicket)return;
  if(recoveredEntry&&stagedId){const place=targets.get(stagedId);if(place)await movement.dock(recoveredEntry,place,'pending',root.value,680,before);}
  await dockPending();
  for(const id of returning){const entry=remembered.get(id);if(entry){await deck.value?.adopt(id,entry);if(entry.home)await movement.dock(entry,entry.home,'fan',undefined,520,before);}}
  for(const[id,entry]of remembered){if(entry.locked&&id!==selectedId.value&&!pending.value.some(h=>h.studentIds.includes(id))){scene.remove(entry);remembered.delete(id);}}
}
async function finishWrite(){try{while(alive&&latestProps){const latest=toRaw(store.details[props.classroom.id]??latestProps);latestProps=undefined;await applyExternal(latest);}}finally{writing.value=false;if(alive&&responseQueue.length&&!unresolved.value)void drainResponses();}}
watch(()=>props.classroom,next=>{if(!alive)return;if(writing.value){latestProps=next;return;}void applyExternal(toRaw(next));});
onMounted(async()=>{synchronize();await dockPending();});onBeforeUnmount(()=>{alive=false;responseQueue.length=0;selectionTicket++;movement.destroy(scene);for(const effect of effects)effect.cancel();scene.dispose();});
defineExpose({get working(){return writing.value||movement.active;},updateLayout(){deck.value?.updateLayout();}});
</script>
<template><div class="pilot-handoff-host"><section ref="root" class="online-handoff-stage" data-testid="online-handoff-stage" data-card-renderer="vue" :data-motion-state="motionState" :aria-busy="writing">
  <section ref="incoming" class="online-handoff-incoming" data-testid="online-handoffs" aria-label="交接消息" tabindex="0">
    <article v-for="row in rows" :key="row.key" :ref="value=>rowNode(row,value)" class="online-handoff-card online-handoff-message" :class="{'online-handoff-route':!row.handoff}" :data-testid="row.handoff?'online-handoff-card-'+row.handoff.id:'online-handoff-route'" :data-direction="row.handoff?(row.handoff.toMemberId===member.id?'incoming':'outgoing'):undefined" :data-state="row.state" :data-sending="!row.handoff?writing:undefined">
      <template v-if="!row.handoff"><div :ref="value=>target('staged',value)" class="online-handoff-card-slot online-handoff-staged" data-testid="online-handoff-staged"/><HandoffGraphic kind="right" class="online-handoff-arrow is-ready"/><label class="online-handoff-recipient"><HandoffGraphic kind="person"/><KdlNativeSelect v-model="recipient" data-testid="online-handoff-target" aria-label="接手观察员" :disabled="writing"><option v-if="!recipients.length" value="">暂无接手者</option><option v-for="item in recipients" :key="item.memberId" :value="item.memberId">{{store.memberName(item.memberId)}}</option></KdlNativeSelect></label></template>
      <template v-else><div class="online-handoff-person" :class="{'is-self':row.handoff.fromMemberId===member.id}"><span class="online-person-avatar"><HandoffGraphic kind="person"/></span><strong>{{row.handoff.fromMemberId===member.id?'我':store.memberName(row.handoff.fromMemberId)}}</strong></div>
        <KdlButton type="button" class="online-handoff-arrow-button" :class="row.handoff.toMemberId===member.id?'decline':'cancel'" :data-testid="'online-handoff-'+(row.handoff.toMemberId===member.id?'decline':'cancel')+'-'+row.handoff.id" :aria-label="row.handoff.toMemberId===member.id?'退回学生卡':'撤回学生卡'" :busy="row.state==='saving'" :disabled="unresolved||['queued','saving','accept','decline','cancel'].includes(row.state)" @click="respond(row,row.handoff.toMemberId===member.id?'decline':'cancel')"><HandoffGraphic kind="left"/><small>{{row.handoff.toMemberId===member.id?'退回':'撤回'}}</small></KdlButton>
        <small v-if="row.handoff.fromMemberId===member.id" class="online-handoff-waiting">待接收</small><div class="online-handoff-mini-fan" :title="row.handoff.studentIds.map(id=>current.students.find(s=>s.id===id)?.name||id).join('、')"><div v-for="(id,i) in row.handoff.studentIds" :key="id" :ref="value=>target(id,value)" class="online-handoff-card-slot" :style="{'--stack':i}"/><small v-if="row.handoff.studentIds.length>1" class="online-handoff-stack-count">{{'×'+row.handoff.studentIds.length}}</small></div>
        <KdlButton v-if="row.handoff.toMemberId===member.id" type="button" class="online-handoff-arrow-button accept" :data-testid="'online-handoff-accept-'+row.handoff.id" aria-label="接收学生卡" :busy="row.state==='saving'" :disabled="unresolved||['queued','saving','accept','decline','cancel'].includes(row.state)" @click="respond(row,'accept')"><HandoffGraphic kind="right"/><small>接收</small></KdlButton><div class="online-handoff-person" :class="{'is-self':row.handoff.toMemberId===member.id}"><span class="online-person-avatar"><HandoffGraphic kind="person"/></span><strong>{{row.handoff.toMemberId===member.id?'我':store.memberName(row.handoff.toMemberId)}}</strong></div>
      </template>
    </article>
  </section>
  <section class="online-handoff-compose"><StudentDeck ref="deck" :cards="cards" :scene="scene" label="" test-id="online-send-deck" :animate-entrance="false" @select="(card,node)=>selectCard(card.id,node)"/></section>
  <p class="online-error" role="alert">{{error}}</p><KdlButton v-if="unresolved" :busy="writing" data-testid="online-handoff-reconcile" @click="reconcileResponses">核对原交接</KdlButton><footer class="online-handoff-sendbar"><KdlButton type="button" class="online-round-send" data-testid="online-handoff-send" :disabled="sendDisabled" @click="send">发送</KdlButton><KdlButton v-if="store.isAdmin" type="button" class="online-delegated-open" data-testid="online-delegated-open" :disabled="writing" @click="emit('delegated',$event.currentTarget as HTMLElement)">代为交接</KdlButton></footer>
  <StudentCardScene :scene="scene"/>
</section></div></template>
