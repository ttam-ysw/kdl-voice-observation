<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, computed, nextTick } from 'vue';
import { KdlBackButton,KdlButton,KdlDialog,KdlDialogHost,KdlTaskTabs } from '../../src/ui/index.ts';
import DemoClassroom from './components/DemoClassroom.vue';
import DemoInterview from './components/DemoInterview.vue';
import DemoTgmd from './components/DemoTgmd.vue';
import { data, ui, actor, current, own, isAdmin, reset, canCollect } from './demo-state.ts';
import { changes } from './changes.ts';
import '../../../frontend/online-classroom.css';
import '../../../frontend/online-reading-layout.css';
import '../../src/ui/tokens.css';
import './demo.css';
import './complete.css';
const classroom=ref<InstanceType<typeof DemoClassroom>>(), dialog=ref<InstanceType<typeof KdlDialog>>(),modal=ref(''),trigger=ref<HTMLElement>(),message=ref(''),resetPending=ref(false),resetVersion=ref(0);
const visited=ref<string[]>([]),area=computed(()=>ui.area),selectedActor=ref('m1');
const tabs=[{id:'classroom',label:'课堂',tone:'red' as const},{id:'interview',label:'访谈',tone:'blue' as const},{id:'tgmd',label:'TGMD',tone:'green' as const}];
let timer:ReturnType<typeof setTimeout>|undefined;
function notice(text:string){message.value=text;clearTimeout(timer);timer=setTimeout(()=>message.value='',4200);}
function open(kind:string,event:MouseEvent){trigger.value=event.currentTarget as HTMLElement;modal.value=kind;selectedActor.value=ui.actor;resetPending.value=false;}
function navigate(next:string){if(next===ui.area)return;if(ui.area==='classroom'&&!classroom.value?.canLeave())return;if(next==='interview'&&!visited.value.includes(current.value.id))visited.value.push(current.value.id);ui.area=next;}
function changeActor(){if(!classroom.value?.canLeave()){selectedActor.value=ui.actor;return;}ui.actor=selectedActor.value;ui.area='classroom';const url=new URL(location.href);url.searchParams.set('role',isAdmin.value?'admin':'observer');url.searchParams.set('actor',ui.actor);history.replaceState(null,'',url);}
async function resetDemo(){if(!resetPending.value){resetPending.value=true;return;}await dialog.value?.close('submit');reset();visited.value=[];resetVersion.value++;notice('演示资料已重置。');}
async function jump(change:typeof changes[number]){if(!classroom.value?.canLeave())return;await dialog.value?.close('submit');if(change.area==='classroom'){ui.area='classroom';ui.classId='sample';selectedActor.value=change.view==='manage'?'m0':'m1';changeActor();await nextTick();classroom.value?.jump(change.view);}else navigate(change.area);}
onMounted(()=>{const q=new URLSearchParams(location.search),person=q.get('actor');ui.actor=person&&data.people.some(p=>p.id===person)?person:q.get('role')==='admin'?'m0':'m1';if(q.get('view')==='manage')classroom.value?.jump('manage');});
onBeforeUnmount(()=>clearTimeout(timer));
</script>
<template>
 <main class="demo-layout complete-demo">
  <aside class="demo-guide"><div class="brand-mark"><i/><i/><i/></div><span class="eyebrow">KDL · COMPLETE WORKFLOW</span><h1>熟悉的卡片，<br>完整的课堂。</h1><p class="guide-intro">从选卡开始，到课堂收尾。把精简后的每一步连起来，完整体验再作取舍。</p><ol class="guide-steps"><li><b>准备</b><span>名单 · 建课 · 邀请与分工</span></li><li><b>观察</b><span>原式卡牌 · 阶段 · 记录与访谈</span></li><li><b>收尾</b><span>交接 · 复核 · 导出与完成</span></li></ol><div class="guide-stat"><strong>8</strong><span>组按钮精简建议<br><small>仍可随时切换原按钮对照</small></span></div><p class="guide-foot">虚构资料 · 独立演示<br>在“选项”切换老师，体验完整协作流程。</p></aside>
  <div id="app" class="demo-phone" :data-role="isAdmin?'admin':'observer'" :data-simplified="ui.simplified">
   <div class="demo-ribbon"><KdlButton size="sm" priority="quiet" @click="open('changes',$event)" data-testid="demo-changes">完整流程演示 ⓘ</KdlButton><KdlButton size="sm" priority="quiet" @click="open('options',$event)" data-testid="demo-options">{{actor.name}} · 选项</KdlButton></div>
   <div v-if="ui.persistenceError" role="alert" class="state-notice persistence-error">此浏览器未允许保存；刷新会丢失本次演示资料。</div>
   <div v-show="area==='classroom'" class="demo-child"><DemoClassroom :key="resetVersion" ref="classroom" @notice="notice" @interview="navigate('interview')" @tgmd="navigate('tgmd')"/></div>
   <template v-for="id in visited" :key="id+'-'+resetVersion"><div v-show="area==='interview'&&current.id===id" class="demo-child"><div class="full-interview-context"><KdlButton priority="quiet" size="sm" @click="navigate('classroom')">‹ 返回课堂</KdlButton><span>{{data.lessons.find(c=>c.id===id)?.title}}</span></div><DemoInterview :class-id="id" :read-only="!canCollect" :simplified="ui.simplified" :scenario="ui.scenario" :active="area==='interview'&&current.id===id" @notice="notice"/></div></template>
   <div v-show="area==='tgmd'" class="demo-child"><DemoTgmd :key="resetVersion" :simplified="ui.simplified" :scenario="ui.scenario" @notice="notice"/></div>
   <nav v-show="area!=='classroom'||!classroom||classroom.route==='home'" class="bottom-nav"><KdlTaskTabs :model-value="ui.area" :items="tabs" label="功能区域" @update:model-value="navigate"/></nav>
   <div v-if="message" class="demo-toast" role="status">{{message}}</div><KdlDialogHost/>
   <KdlDialog v-if="modal" ref="dialog" :title="modal==='options'?'演示选项':'精简建议'" :trigger="trigger" variant="anchored" bounded body-class="full-dialog-body" @closed="modal=''">
    <header class="full-dialog-header"><KdlBackButton label="收起选项" @click="dialog?.close('back')"/><h3>{{modal==='options'?'演示选项':'精简建议 · J01—J08'}}</h3></header>
    <div class="full-dialog-scroll" v-if="modal==='options'"><label class="field-label">当前老师<select v-model="selectedActor" data-testid="demo-role" @change="changeActor"><option v-for="p in data.people" :value="p.id">{{p.name}} · {{p.role==='admin'?'管理员':'观察员'}}</option></select></label><p class="small-note">切换老师可继续同一课堂的邀请、领取和接受交接。</p><label class="switch-row"><span>采用精简后的按钮</span><input type="checkbox" v-model="ui.simplified" data-testid="demo-simplified"/></label><label class="field-label">特殊状态对照<select v-model="ui.scenario" data-testid="demo-scenario"><option value="normal">正常流程</option><option value="readonly">只读</option><option value="saving">保存中</option><option value="unknown">结果待核对</option><option value="missing">部分原音缺失</option></select></label><p class="small-note">正式关课请使用课堂管理里的“结束课堂”。演示不使用麦克风，也不连接真实课堂资料。</p><KdlButton tone="red" data-testid="reset-demo" @click="resetDemo">{{resetPending?'确认重置全部演示资料':'重置演示资料'}}</KdlButton></div>
    <div v-else class="full-dialog-scroll"><article v-for="change in changes" :key="change.id" class="change-item"><div><span class="change-code">{{change.id}}</span><span class="lesson-tag">{{change.kind}}</span></div><h4>{{change.title}}</h4><p>{{change.detail}}</p><p class="impact">影响：{{change.impact}}</p><small>合并表编号：{{change.ids}}</small><KdlButton tone="blue" @click="jump(change)">查看对应界面</KdlButton></article></div>
   </KdlDialog>
  </div>
 </main>
</template>
