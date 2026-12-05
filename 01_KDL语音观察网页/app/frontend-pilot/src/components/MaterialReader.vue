<script setup lang="ts">
import { KdlTaskTabs } from '../ui/index.ts';
import { computed, inject, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import type { ReaderSelection } from '../runtime.ts';
import { runtimeKey } from '../runtime.ts';
import { useMaterialsStore } from '../stores/materials.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import { cardOwner } from '../cards/scene.ts';
import StudentCardSurface from './StudentCardSurface.vue';
import { transitionPage, type PageTransition } from '../ui/motion/page-transition.ts';
import KdlDialog from '../ui/components/KdlDialog.vue';
import KdlBackButton from '../ui/components/KdlBackButton.vue';
import type { DialogCloseReason, DialogMotionContext } from '../ui/dialog/types.ts';
import MaterialsView from './MaterialsView.vue';
import MaterialDetail from './MaterialDetail.vue';
import InterviewDetail from './InterviewDetail.vue';
import EvidenceWorkspace from './EvidenceWorkspace.vue';
import InterviewWorkspace from './InterviewWorkspace.vue';
import SharedExports from './SharedExports.vue';
import MessageButton from './MessageButton.vue';
import type {RequestOptions} from '../api.ts';
const props = defineProps<{ selection: ReaderSelection }>(), emit = defineEmits<{ close: [] }>();
const store = useMaterialsStore(), classroomStore = useClassroomStore(), runtime = inject(runtimeKey)!;
const dialog = ref<InstanceType<typeof KdlDialog>>(), page = ref<HTMLElement>(), fault = ref('');
const cardSurface=ref<InstanceType<typeof StudentCardSurface>>(),cardEntry=!!props.selection.studentId&&!!cardOwner(props.selection.trigger);
const toolView=ref<'evidence'|'interviews'|'export'|''>(props.selection.tool??''),evidenceTools=ref<InstanceType<typeof EvidenceWorkspace>>(),interviewTools=ref<InstanceType<typeof InterviewWorkspace>>();
const interviewEntry=ref(''),interviewExtra=ref<{kind?:string;turnId?:string;unitId?:string;batchRevision?:number}>(),interviewOrigin=ref<'evidence'|''>('');
let alive = true;
let pageMotion:PageTransition|undefined;
function moveTool(next:typeof toolView.value,direction:1|-1=1,update?:()=>void){if(next===toolView.value){update?.();return;}pageMotion?.cancel();pageMotion=transitionPage(page.value?.closest<HTMLElement>('.pilot-reader-body')??page.value,()=>{update?.();toolView.value=next;},direction);}
const directEntry = !!props.selection.recordId;
const source = computed(() => store.snapshot?.classroom.id === props.selection.classroom.id ? store.snapshot : null);
const material = computed(() => source.value?.materials.find(m => m.id === props.selection.recordId));
const interview = computed(() => source.value?.interviews.find(i => i.id === props.selection.recordId));
const title = computed(() => toolView.value==='interviews'?'访谈记录':toolView.value==='evidence'?'证据与来源':toolView.value==='export'?'导出课堂资料':props.selection.kind === 'observation' ? '观察记录' : props.selection.kind === 'interview' ? '访谈记录' : '课堂资料');
function request(path:string,options?:RequestOptions){return store.detailRequest(props.selection.classroom.id,path,options);}
function refresh(){return store.load(props.selection.classroom.id);}
function openInterview(id:string,extra:{kind?:string;turnId?:string;unitId?:string;batchRevision?:number},_trigger:HTMLElement){moveTool('interviews',1,()=>{interviewEntry.value=id;interviewExtra.value=extra;interviewOrigin.value='evidence';});}
function closeInterview(){moveTool(interviewOrigin.value==='evidence'?'evidence':'',-1,()=>{interviewOrigin.value='';});}
async function load() { try { await store.load(props.selection.classroom.id); } catch (e) { if (alive && e instanceof Error && e.name !== 'AbortError') fault.value = e.message; } }
async function close() { await dialog.value?.close('back'); }
function cardMotion(context:DialogMotionContext){if(!context.trigger)throw Error('STUDENT_CARD_TRIGGER_REQUIRED');return cardSurface.value!.start(context.panel,context.trigger);}
function back() { if(toolView.value==='evidence'&&evidenceTools.value?.back())return;if(toolView.value==='interviews'){if(interviewTools.value?.back())return;closeInterview();return;}if(toolView.value){moveTool('',-1);return;}if (props.selection.recordId && !directEntry) {pageMotion?.cancel();pageMotion=transitionPage(page.value, () => runtime.read(undefined, props.selection.studentId), -1);} else void close(); }
function beforeClose(reason: DialogCloseReason) { if(reason === 'escape' && (toolView.value || (props.selection.recordId && !directEntry))) { back(); return false; } return true; }
watch(() => [props.selection.recordId,props.selection.tool], async () => { toolView.value=props.selection.tool??'';fault.value = ''; await nextTick(); page.value?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true }); });
onMounted(() => { void load(); });
onBeforeUnmount(() => { pageMotion?.cancel();alive = false; });
</script>
<template><KdlDialog ref="dialog" class="online-dialog online-material-dialog pilot-reader" data-testid="online-materials-dialog" :data-reading="!!selection.recordId" :title="title" :trigger="selection.trigger" :variant="cardEntry?'custom':'navigation'" :create-motion="cardEntry?cardMotion:undefined" :body-class="cardEntry?'':'pilot-reader-dialog-body'" :before-close="beforeClose" @close="emit('close')">
  <StudentCardSurface ref="cardSurface" :enabled="cardEntry"><div class="pilot-reader-body">
    <header class="online-material-header"><KdlBackButton class="online-back" data-testid="online-materials-close" @click="back"/><div><h2>{{ title }}</h2><p class="online-caption">{{ selection.classroom.title }}</p></div><MessageButton test-id="online-materials-messages" @click="runtime.openMessages($event.currentTarget as HTMLElement)"/></header>
    <p v-if="fault || store.error" class="online-error" role="alert">{{ fault || store.error }}</p>
    <main ref="page" class="online-material-workspace pilot-reader-content" data-testid="pilot-material-reader">
      <template v-if="source&&toolView&&classroomStore.member"><KdlTaskTabs v-model="toolView" class="pilot-tool-tabs" label="资料工具" :items="[{id:'evidence',label:'证据',tone:'green',testId:'pilot-tools-evidence'},{id:'interviews',label:'访谈',tone:'blue',testId:'pilot-tools-interviews'},{id:'export',label:'导出',tone:'red',testId:'pilot-tools-export'}]"/><EvidenceWorkspace v-if="toolView==='evidence'" ref="evidenceTools" :snapshot="source" :member="classroomStore.member" :request="request" :on-changed="refresh" :initial-student-id="selection.studentId" :initial-material-id="selection.recordId" @open-interview="openInterview"/><InterviewWorkspace v-else-if="toolView==='interviews'" ref="interviewTools" :classroom="source.classroom" :member="classroomStore.member" :initial-interview-id="interviewEntry" :initial-extra="interviewExtra" @close="closeInterview"/><SharedExports v-else :snapshot="source" :request="request" :refresh="refresh"/></template>
      <MaterialsView v-else-if="source&&!selection.recordId" :classroom="source.classroom" :active="true" :embedded="true" :student-id="selection.studentId" />
      <MaterialDetail v-if="!toolView&&selection.kind === 'observation' && material && classroomStore.member" :key="material.id" :material="material" :classroom="source!.classroom" :member="classroomStore.member" />
      <InterviewDetail v-else-if="!toolView&&selection.kind === 'interview' && interview && classroomStore.member" :key="interview.id" :interview="interview" :classroom="source!.classroom" :member="classroomStore.member" />
      <p v-else-if="!toolView&&(selection.recordId || !source)" class="online-caption">{{ store.loading ? '正在核对原始资料…' : '这份资料尚未读到，请返回刷新核对。' }}</p>
    </main>
  </div></StudentCardSurface>
</KdlDialog></template>
<style>.pilot-reader-dialog-body{padding:20px}@media(max-width:350px){.pilot-reader-dialog-body{padding:16px}}.pilot-tool-tabs>*{flex:1;min-width:0}</style>
