<script setup lang="ts">
import { KdlBackButton, KdlButton, KdlField, KdlTextarea, KdlNativeSelect, KdlChoice } from '../ui/index.ts';

import { computed,onBeforeUnmount,onMounted,ref } from 'vue';
import { transitionPage,type PageTransition } from '../ui/motion/page-transition.ts';
import type { Classroom,Member } from '../contracts.ts';
import { useInterviewStore } from '../stores/interviews.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import { interviewAudioState } from '../interview-types.ts';
import type { BaseInterviewOutline } from '../interview-types.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
import { indicatorQuestions } from '../../../contracts/interview-question-bank.ts';
import InterviewTools from './InterviewTools.vue';
import InterviewVoiceprints from './InterviewVoiceprints.vue';
const props=defineProps<{classroom:Classroom;member:Member;initialInterviewId?:string;initialExtra?:{kind?:string;turnId?:string;unitId?:string;batchRevision?:number}}>(),emit=defineEmits<{close:[]}>(),store=useInterviewStore(),classes=useClassroomStore();
const page=ref(props.initialInterviewId?'detail':'list'),selected=ref(props.initialInterviewId??''),tools=ref<InstanceType<typeof InterviewTools>>();
const surface=ref<HTMLElement>();let pageMotion:PageTransition|undefined;
function movePage(next:string,direction:1|-1=1,update?:()=>void){if(next===page.value){update?.();return;}pageMotion?.cancel();pageMotion=transitionPage(surface.value,()=>{update?.();page.value=next;},direction);}
function openDetail(id:string){movePage('detail',1,()=>{selected.value=id;});}
const records=computed(()=>[...store.records].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id)));
async function refresh(){try{await store.refresh(props.classroom.id);}catch{}}
type Question = BaseInterviewOutline['questions'][number];
const draft = ref<Question[]>([]);
const selectedId = ref(''), filterId = ref('');
const filtered = computed(() => draft.value.filter(q => !filterId.value || q.indicatorIds.includes(filterId.value)));
const active = computed(() => filtered.value.find(q => q.id === selectedId.value) ?? filtered.value[0]);
const currentId = computed({get:()=>active.value?.id??'',set:(id:string)=>{selectedId.value=id;}});
const enabled = computed({get:()=>active.value?.enabled!==false,set:(value:boolean)=>{if(active.value)active.value.enabled=value;}});
const conflict = computed(() => store.outline != null && expected.value !== store.outline.version);
const expected = ref(0);
async function baseOutline() {
  if(!store.outline){await refresh();if(!store.outline)return;}
  const prior = store.pendingPayload('saveBaseOutline',{classId:props.classroom.id});
  const questions = (Array.isArray(prior?.questions) ? prior.questions : store.outline?.questions ?? []) as Question[];
  draft.value = questions.map(q => ({...q, indicatorIds:[...q.indicatorIds]}));
  expected.value = typeof prior?.expectedVersion === 'number' ? prior.expectedVersion : store.outline?.version ?? 0;
  selectedId.value = questions[0]?.id ?? ''; filterId.value = '';
  movePage('baseOutline');
}
function addQuestion() {
  const id = crypto.randomUUID();
  draft.value.push({id,question:'',indicatorIds:filterId.value ? [filterId.value] : []});
  selectedId.value = id;
}
function moveQuestion(delta:number) {
  if (!active.value) return;
  const index = draft.value.indexOf(active.value), target = index + delta;
  if (target < 0 || target >= draft.value.length) return;
  draft.value.splice(target,0,...draft.value.splice(index,1));
}
function removeQuestion() {
  if(!active.value)return;
  draft.value=draft.value.filter(q=>q.id!==active.value!.id);
}
function importMissing() {
  const existing = new Set(draft.value.map(q=>q.id));
  const additions = indicatorQuestions.filter(q=>!existing.has(q.id));
  if (draft.value.length + additions.length > 100) { store.error='补入后超过100题，请先整理题库。'; return; }
  draft.value.push(...additions.map(q=>({...q,indicatorIds:[...q.indicatorIds]})));
}
async function save() {
  if (draft.value.some(q=>!q.question.trim() || q.question.length>1000)) {store.error='每题请填写1至1000字的问题。';return;}
  const questions = draft.value.map(q=>({...q,question:q.question.trim(),indicatorIds:[...q.indicatorIds]}));
  if(await store.perform('saveBaseOutline',{classId:props.classroom.id,expectedVersion:expected.value,questions})) movePage('list',-1);
  else {
    const message=store.error;
    await refresh();
    if(message)store.error=message;
  }
}
onMounted(()=>{store.enter(props.classroom.id);void refresh();});
function back(){if(page.value==='detail'&&tools.value?.back())return true;if(page.value!=='list'){movePage('list',-1);return true;}return false;}
onBeforeUnmount(()=>pageMotion?.cancel());
defineExpose({back});
</script>
<template><section ref="surface" data-pilot-surface="interview-workspace" class="pilot-interview-workspace" data-testid="pilot-interview-workspace"><InterviewTools ref="tools" v-if="page==='detail'" :key="selected" :classroom="classroom" :member="member" :interview-id="selected" :initial-extra="selected===initialInterviewId?initialExtra:undefined" @close="movePage('list',-1)"/><InterviewVoiceprints v-else-if="page==='voiceprints'" :classroom="classroom" :member="member" @back="movePage('list',-1)"/><form v-else-if="page==='baseOutline'" class="pilot-form" @submit.prevent="save"><header><KdlBackButton type="button"  label="返回访谈列表" data-testid="online-interview-back" :disabled="store.busy" @click="movePage('list',-1)"></KdlBackButton><h3>团队基础访谈提纲</h3></header><div class="pilot-scroll bank-editor">
<p>只用于之后新建的访谈。未关联指标的题目为通用题。</p>
<KdlField>按指标筛选<KdlNativeSelect v-model="filterId"><option value="">全部指标</option><option v-for="i in guidanceCatalog.indicators" :key="i.id" :value="i.id">{{i.id}} {{i.name}}</option></KdlNativeSelect></KdlField>
<KdlField>选择题目<KdlNativeSelect v-model="currentId"><option v-for="q in filtered" :key="q.id" :value="q.id">{{q.enabled===false?'〔停用〕':''}}{{q.question||'新问题'}}</option></KdlNativeSelect></KdlField>
<template v-if="active"><KdlField>问题<KdlTextarea v-model="active.question" data-testid="online-interview-base-outline" maxlength="1000" :disabled="store.busy"/></KdlField>
<label><KdlChoice type="checkbox" v-model="enabled"/>启用此题</label>
<details><summary>关联指标（{{active.indicatorIds.length}}）</summary><label v-for="i in guidanceCatalog.indicators" :key="i.id"><KdlChoice type="checkbox" v-model="active.indicatorIds" :value="i.id"/>{{i.id}} {{i.name}}</label></details>
<KdlButton type="button" :disabled="draft.indexOf(active)===0" @click="moveQuestion(-1)">上移</KdlButton><KdlButton type="button" :disabled="draft.indexOf(active)===draft.length-1" @click="moveQuestion(1)">下移</KdlButton><KdlButton type="button" @click="removeQuestion">移出本次编辑</KdlButton>
</template><p v-else>当前筛选没有题目。</p>
<KdlButton type="button" :disabled="draft.length>=100" @click="addQuestion">新增问题</KdlButton>
<KdlButton v-if="indicatorQuestions.some(seed=>!draft.some(q=>q.id===seed.id))" type="button" @click="importMissing">补入缺少的指标题</KdlButton>
<details v-if="conflict" open><summary>题库已更新，本页草稿仍保留</summary><ol><li v-for="q in store.outline?.questions" :key="q.id">{{q.question}} · {{q.indicatorIds.join('、')||'通用'}} · {{q.enabled===false?'停用':'启用'}}</li></ol><KdlButton type="button" @click="baseOutline">采用最新题库</KdlButton><KdlButton type="button" @click="expected=store.outline?.version??expected">已比较，继续编辑本页草稿</KdlButton></details></div>
<KdlButton tone="red" type="submit" data-testid="online-interview-base-outline-save" :disabled="store.busy||conflict">保存基础提纲</KdlButton></form><template v-else><header><KdlBackButton label="返回课堂资料" @click="emit('close')"/><h3>本课访谈</h3><KdlButton priority="quiet" tone="blue" :disabled="store.loading||store.busy" data-testid="online-interviews-refresh" @click="refresh">刷新</KdlButton></header><div class="pilot-scroll simple-shared-list"><KdlButton v-for="row in records" :key="row.id" class="simple-shared-record" priority="quiet" :data-testid="'online-interview-open-'+row.id" @click="openDetail(row.id)"><strong>{{classes.memberName(row.authorId)}}的访谈</strong><span>{{new Date(row.createdAt).toLocaleString('zh-CN')}}</span><span>{{row.state==='completed'?'已结束':row.state==='recording'?'访谈中':'已暂停或中断'}} · {{row.turns.length}}段原话 · {{interviewAudioState(row)}}{{row.countStatus==='pending' && row.state!=='recording'?' · 人声待核对':''}}</span></KdlButton><p v-if="!records.length" class="online-caption">暂无共享访谈，本机已保存的访谈可稍后补传。</p><details class="simple-management"><summary>访谈管理</summary><KdlButton tone="blue" data-testid="online-interviews-voiceprints" @click="movePage('voiceprints')">团队声纹档案</KdlButton><KdlButton v-if="member.role==='admin'" data-testid="online-interviews-base-outline" :disabled="store.busy||store.loading" @click="baseOutline">基础提纲</KdlButton></details></div></template><p v-if="store.error&&page!=='detail'" class="online-error" role="alert">{{store.error}}</p><p v-if="store.notice&&page!=='detail'" class="online-caption" role="status">{{store.notice}}</p></section></template>
<style scoped>
.bank-editor{padding:8px;min-height:0;overflow:auto}.bank-editor label{display:block;margin:8px 0}.pilot-form{min-height:0;display:flex;flex-direction:column}.pilot-interview-workspace{display:flex;flex:1;min-height:0;flex-direction:column;gap:8px;overflow:hidden;--task-color:#248641;--task-soft:#edf6ef}
.pilot-interview-workspace[data-pilot-surface] :deep(header>.online-back){display:inline-flex;align-items:center;justify-content:center}
header{display:flex;align-items:center;gap:8px;flex:none}h3,h4{margin:0;font-size:15px}header h3{flex:1}.online-card{display:flex;flex-direction:column;gap:8px}.online-task-tabs{flex:none}.online-error{max-height:72px;overflow:auto;flex:none}
</style>

<style scoped>.simple-shared-list{padding:14px 0}.simple-shared-record[data-kdl-ui=button]{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid #dce5df;border-radius:0;background:transparent;box-shadow:none;padding:20px 0}.simple-shared-record :deep(.kdl-button__content){display:flex;flex-direction:column;align-items:flex-start;gap:8px}.simple-shared-record strong{font-size:16px}.simple-shared-record span{font-size:12px;line-height:1.7;color:#70828b}.simple-management{margin-top:25px;font-size:13px}.simple-management>button{display:block;margin-top:12px}.pilot-interview-workspace{background:#f7f8f6}header{min-height:56px}header h3{font-size:20px}</style>
