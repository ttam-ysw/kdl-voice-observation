<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, computed, nextTick } from 'vue';
import { KdlBackButton,KdlButton,KdlDialog,KdlDialogHost } from '../../src/ui/index.ts';
import DemoClassroom from './components/DemoClassroom.vue';
import DemoInterview from './components/DemoInterview.vue';
import DemoTgmd from './components/DemoTgmd.vue';
import { data, ui, actor, current, own, isAdmin, reset, canCollect } from './demo-state.ts';
import { transitionPage, type PageTransition } from './demo-page-transition.ts';
import { changes } from './changes.ts';
import { resetTgmdDemo } from './tgmd-demo-state.ts';
import '../../../frontend/online-classroom.css';
import '../../../frontend/online-reading-layout.css';
import '../../src/ui/tokens.css';
import './demo.css';
import './complete.css';
import './refined-shell.css';
const classroom=ref<InstanceType<typeof DemoClassroom>>(),tgmd=ref<InstanceType<typeof DemoTgmd>>(), dialog=ref<InstanceType<typeof KdlDialog>>(),modal=ref(''),trigger=ref<HTMLElement>(),message=ref(''),resetPending=ref(false),resetVersion=ref(0);
const visited=ref<string[]>([]),area=computed(()=>ui.area),selectedActor=ref('m1');
const interviewBackLabel=ref('返回课堂');
const classroomPage=ref<HTMLElement>(),tgmdPage=ref<HTMLElement>(),areaMoving=ref(false);
let areaMotion:PageTransition|undefined;
const interviewPages=new Map<string,HTMLElement>();
function interviewPage(id:string,el:unknown){if(el instanceof HTMLElement)interviewPages.set(id,el);else interviewPages.delete(id);}
function areaElement(name:string){return name==='classroom'?classroomPage.value:name==='tgmd'?tgmdPage.value:interviewPages.get(current.value.id);}
let timer:ReturnType<typeof setTimeout>|undefined;
function notice(text:string){message.value=text;clearTimeout(timer);timer=setTimeout(()=>message.value='',4200);}
function open(kind:string,event:MouseEvent){areaMotion?.cancel();trigger.value=event.currentTarget as HTMLElement;modal.value=kind;selectedActor.value=ui.actor;resetPending.value=false;}
function canLeaveArea(){if(areaMoving.value)return false;return ui.area==='classroom'?classroom.value?.canLeave()!==false:ui.area==='tgmd'?tgmd.value?.canLeave()!==false:true;}
async function navigate(next:string,backLabel?:string){
 if(next===ui.area||!canLeaveArea())return;
 const previous=ui.area;
 if(next==='interview'){
  if(!own.value){notice('请先加入具体课堂，再进入课堂访谈。');return;}
  interviewBackLabel.value=backLabel||(classroom.value?.route==='observe'?'返回课堂观察':'返回课堂资料');
  if(!visited.value.includes(current.value.id))visited.value.push(current.value.id);
 }
 if(next!==previous){
  areaMoving.value=true;
  const transition=areaMotion=transitionPage(areaElement(previous),()=>{ui.area=next;},next==='classroom'?-1:1,()=>areaElement(next));
  try{await transition.finished;}finally{if(areaMotion===transition){areaMotion=undefined;areaMoving.value=false;}}
 }else{ui.area=next;await nextTick();}
 if(ui.area!==next)return;
 if(next==='interview')areaElement(next)?.querySelector<HTMLElement>('[data-testid=demo-interview-exit],[data-testid=demo-interview-back]')?.focus({preventScroll:true});
 if(next==='tgmd')tgmdPage.value?.querySelector<HTMLElement>('.dt-header h2')?.focus({preventScroll:true});
 if(next==='classroom'){
  if(previous==='interview')classroom.value?.focusInterviewReturn();
  else if(previous==='tgmd')[...classroomPage.value?.querySelectorAll<HTMLButtonElement>('button')??[]].find(el=>el.textContent?.trim()==='TGMD 测评'&&el.getClientRects().length)?.focus({preventScroll:true});
 }
}

function changeActor(){if(!canLeaveArea()){selectedActor.value=ui.actor;return;}const preserveTgmd=ui.area==='tgmd';ui.actor=selectedActor.value;if(!preserveTgmd)ui.area='classroom';const url=new URL(location.href);url.searchParams.set('role',isAdmin.value?'admin':'observer');url.searchParams.set('actor',ui.actor);history.replaceState(null,'',url);}
async function resetDemo(){if(!resetPending.value){resetPending.value=true;return;}await dialog.value?.close('submit');reset();resetTgmdDemo();visited.value=[];resetVersion.value++;notice('演示资料已重置。');}
async function jump(change:typeof changes[number]){if(!canLeaveArea())return;await dialog.value?.close('submit');if(change.area==='classroom'){ui.area='classroom';ui.classId='sample';selectedActor.value=change.view==='manage'?'m0':'m1';changeActor();await nextTick();classroom.value?.jump(change.view);}else if(change.area==='interview'){ui.classId='sample';ui.area='classroom';await nextTick();classroom.value?.jump('materials');navigate('interview');}else{await navigate('tgmd');await nextTick();tgmd.value?.jump(change.id);}}
onMounted(()=>{const q=new URLSearchParams(location.search),person=q.get('actor');ui.actor=person&&data.people.some(p=>p.id===person)?person:q.get('role')==='admin'?'m0':'m1';if(q.get('view')==='manage')classroom.value?.jump('manage');});
onBeforeUnmount(()=>{clearTimeout(timer);areaMotion?.cancel();});
</script>
<template>
 <main class="demo-layout complete-demo">
  <aside class="demo-guide"><div class="brand-mark"><i/><i/><i/></div><span class="eyebrow">KDL · COMPLETE WORKFLOW</span><h1>课堂与测评，<br>各有清晰流程。</h1><p class="guide-intro">保留熟悉的卡片，把课堂观察、TGMD 测评和报告整理成连贯的操作流程。</p><ol class="guide-steps"><li><b>准备</b><span>名单 · 建课 · 邀请与分工</span></li><li><b>观察</b><span>原式卡牌 · 课堂访谈 · TGMD 评分</span></li><li><b>收尾</b><span>交接 · 复核 · 报告与导出</span></li></ol><div class="guide-stat"><strong>8</strong><span>组按钮精简建议<br><small>仍可随时切换原按钮对照</small></span></div><p class="guide-foot">虚构资料 · 独立演示<br>在“选项”切换老师，体验完整协作流程。</p></aside>
  <div id="app" class="demo-phone" :data-role="isAdmin?'admin':'observer'" :data-simplified="ui.simplified" :data-area-moving="areaMoving||undefined">
   <div class="demo-ribbon"><KdlButton size="sm" priority="quiet" @click="open('changes',$event)" data-testid="demo-changes">完整流程演示 ⓘ</KdlButton><KdlButton size="sm" priority="quiet" @click="open('options',$event)" data-testid="demo-options">{{actor.name}} · 选项</KdlButton></div>
   <div v-if="ui.persistenceError" role="alert" class="state-notice persistence-error">此浏览器未允许保存；刷新会丢失本次演示资料。</div>
   <div v-show="area==='classroom'" ref="classroomPage" class="demo-child" data-demo-area="classroom"><DemoClassroom :key="resetVersion" ref="classroom" @notice="notice" @interview="navigate('interview',$event)" @tgmd="navigate('tgmd')"/></div>
   <template v-for="id in visited" :key="id+'-'+resetVersion"><div v-show="area==='interview'&&current.id===id" :ref="el=>interviewPage(id,el)" class="demo-child" data-demo-area="interview"><DemoInterview :class-id="id" :back-label="interviewBackLabel" :read-only="!canCollect" :simplified="ui.simplified" :scenario="ui.scenario" :active="area==='interview'&&current.id===id" @notice="notice" @back="navigate('classroom')"/></div></template>
   <div v-show="area==='tgmd'" ref="tgmdPage" class="demo-child" data-demo-area="tgmd"><DemoTgmd :key="resetVersion" ref="tgmd" :simplified="ui.simplified" :scenario="ui.scenario" :active="area==='tgmd'" @notice="notice" @back="navigate('classroom')"/></div>
   <div v-if="message" class="demo-toast" role="status">{{message}}</div><KdlDialogHost/>
   <KdlDialog v-if="modal" ref="dialog" :title="modal==='options'?'演示选项':'精简建议'" :trigger="trigger" variant="anchored" bounded body-class="full-dialog-body" @closed="modal=''">
    <header class="full-dialog-header"><KdlBackButton label="收起选项" @click="dialog?.close('back')"/><h3>{{modal==='options'?'演示选项':'精简建议 · J01—J08'}}</h3></header>
    <div class="full-dialog-scroll" v-if="modal==='options'"><label class="field-label">当前老师<select v-model="selectedActor" data-testid="demo-role" @change="changeActor"><option v-for="p in data.people" :value="p.id">{{p.name}} · {{p.role==='admin'?'管理员':'观察员'}}</option></select></label><p class="small-note">切换老师可体验课堂或 TGMD 的邀请、领取和交接。</p><label class="switch-row"><span>采用精简后的按钮</span><input type="checkbox" v-model="ui.simplified" data-testid="demo-simplified"/></label><label class="field-label">特殊状态对照<select v-model="ui.scenario" data-testid="demo-scenario"><option value="normal">正常流程</option><option value="readonly">只读</option><option value="saving">保存中</option><option value="unknown">结果待核对</option><option value="missing">部分原音缺失</option></select></label><p class="small-note">正式关课请使用课堂管理里的“结束课堂”。演示不使用麦克风，也不连接真实课堂资料。</p><KdlButton tone="red" data-testid="reset-demo" @click="resetDemo">{{resetPending?'确认重置全部演示资料':'重置演示资料'}}</KdlButton></div>
    <div v-else class="full-dialog-scroll"><article v-for="change in changes" :key="change.id" class="change-item"><div><span class="change-code">{{change.id}}</span><span class="lesson-tag">{{change.kind}}</span></div><h4>{{change.title}}</h4><p>{{change.detail}}</p><p class="impact">影响：{{change.impact}}</p><small>合并表编号：{{change.ids}}</small><KdlButton tone="blue" @click="jump(change)">查看对应界面</KdlButton></article></div>
   </KdlDialog>
  </div>
 </main>
</template>
