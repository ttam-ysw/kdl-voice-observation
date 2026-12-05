<script setup lang="ts">
import { KdlTaskTabs } from '../ui/index.ts';
import { KdlButton, KdlField, KdlTextarea } from '../ui/index.ts';

import { computed, defineAsyncComponent, onBeforeUnmount, ref } from 'vue';
const InterviewTools = defineAsyncComponent(() => import('./InterviewTools.vue'));
import type { Interview, Classroom, Member } from '../contracts.ts';
import { useInterviewStore } from '../stores/interviews.ts';
import { useMaterialsStore } from '../stores/materials.ts';
import { useClassroomStore } from '../stores/classroom.ts';
const props = defineProps<{ interview: Interview; classroom: Classroom; member: Member }>();
const store = useMaterialsStore(), commands = useInterviewStore(), classrooms = useClassroomStore(), face = ref<'text' | 'source'>('text'), advanced = ref(false), busy = ref(false), fault = ref('');
const editing = ref(''), draft = ref(''), canWrite = computed(() => props.interview.authorId === props.member.id || props.member.role === 'admin');
const needsCheck = ref(false), writeConfirmed = ref(false), notice = ref('');
const audioState = computed(() => props.interview.completeAudio === true ? '原音已保存' : props.interview.completeAudio === false ? '原音尚未齐全' : '原音保存状态待确认');
const missingAudio = computed(() => [typeof props.interview.missingSequenceCount === 'number' && props.interview.missingSequenceCount > 0 ? `缺少${props.interview.missingSequenceCount}块原音` : '',
  props.interview.pendingAudioChunkIds?.length ? `${props.interview.pendingAudioChunkIds.length}块原音待补传` : ''].filter(Boolean).join(' · '));
let editVersion = 0, editTicket = 0, draftTurn = '';
let alive = true;
function turnSource(turn: Interview['turns'][number]) { return turn.firstFinal?.text ?? turn.manualOriginal?.text ?? '首次文字尚未齐全'; }
async function edit(turn: Interview['turns'][number]) {
  if (!turn.id || !Number.isSafeInteger(turn.version)) return;
  const ticket=++editTicket,id=props.interview.id,keepDraft=needsCheck.value&&draftTurn===turn.id;
  editing.value=turn.id;if(!keepDraft)draft.value=turn.effectiveText;draftTurn=turn.id;editVersion=turn.version!;fault.value=notice.value='';
  commands.enter(props.classroom.id);
  try { await commands.restorePending();if(!alive||ticket!==editTicket||props.interview.id!==id)return;
    const prior=commands.pendingPayload('reviseTurn',{classId:props.classroom.id,interviewId:id,turnId:turn.id});
    if(prior){if(!keepDraft&&typeof prior.text==='string')draft.value=prior.text;if(typeof prior.expectedVersion==='number')editVersion=prior.expectedVersion;needsCheck.value=true;}
    else needsCheck.value=writeConfirmed.value=false;
  } catch(e){if(alive&&ticket===editTicket)fault.value=e instanceof Error?e.message:'原请求尚未读取，请稍后核对。';}
}
function cancelEdit() { editTicket++;editing.value='';fault.value=''; }
async function save() {
  if(!editing.value||busy.value||!draft.value.trim())return;
  const text=draft.value.trim(),id=props.interview.id,classId=props.classroom.id,turnId=editing.value,ticket=editTicket,owner=props.member.id,role=props.member.role;
  busy.value=true;fault.value=notice.value='';
  try {
    const saved=await commands.perform('reviseTurn',{classId,interviewId:id,turnId,expectedVersion:editVersion,text},()=>alive&&ticket===editTicket&&props.interview.id===id&&props.member.id===owner&&props.member.role===role);
    if(!alive||ticket!==editTicket)return;
    needsCheck.value=commands.isPending('reviseTurn',{classId,interviewId:id,turnId});writeConfirmed.value=commands.pendingConfirmed('reviseTurn',{classId,interviewId:id,turnId});
    if(saved){writeConfirmed.value=true;await store.load(classId);if(alive){editing.value='';needsCheck.value=writeConfirmed.value=false;}}
    else {fault.value=commands.error.includes('其他修改')?'这段原话已被其他人修订，当前输入仍保留。':needsCheck.value&&(commands.error.includes('回执')||commands.error.includes('来源'))?'修订结果的原话来源无法核对，请保留原请求并核对当前状态。':commands.error;notice.value=commands.notice;const fresh=commands.records.find(row=>row.id===id)?.turns.find(turn=>turn.id===turnId);if(!needsCheck.value&&fresh)editVersion=fresh.version;}
  } catch(e){if(alive)fault.value=writeConfirmed.value?'修订已确认，资料刷新未完成，请核对当前文字。':e instanceof Error?e.message:'修订未完成。';}
  finally{if(alive)busy.value=false;}
}
function open() { if (!busy.value) { advanced.value = true; fault.value = ''; } }
function back() { advanced.value = false; }
onBeforeUnmount(() => { alive = false;editTicket++; });
</script>
<template><section class="pilot-interview-detail" data-testid="pilot-interview-detail"><template v-if="!advanced"><article class="online-card pilot-detail-card" data-kind="interview" :data-testid="'pilot-interview-' + interview.id"><h3 tabindex="-1">{{ classrooms.memberName(interview.authorId) }} · {{ interview.turns.length }}段原话</h3><p class="online-caption">{{ new Date(interview.createdAt).toLocaleString('zh-CN') }} · {{ ({recording:'录音中',paused:'已暂停',completed:'访谈已结束',interrupted:'录音中断',prepared:'未开始'} as Record<string,string>)[interview.state] || '状态待核对' }} · {{ audioState }}</p><p v-if="missingAudio" class="online-caption" data-testid="pilot-interview-audio-completeness">{{ missingAudio }}</p><template v-if="!editing"><KdlTaskTabs v-model="face" label="访谈文字" :items="[{id:'text',label:'当前原话',tone:'red'},{id:'source',label:'来源与历史',tone:'blue'}]"/><div class="pilot-scroll pilot-text"><article v-for="(turn, index) in interview.turns" :key="turn.id || index"><small>第{{ index + 1 }}段 · 文字版本{{ turn.version ?? '待核对' }}</small><p>{{ face === 'text' ? turn.effectiveText : turnSource(turn) }}</p><template v-if="face === 'source'"><small>{{ turn.firstFinal ? '首次转写' : '人工原话' }} · 发言人{{ turn.identity?.kind === 'student' ? classroom.students.find(s => s.id === turn.identity?.id)?.name || '待核对' : turn.identity?.kind === 'member' ? classrooms.memberName(turn.identity.id || '') : turn.identity?.kind === 'unrelated' ? '无关人员' : '待确认' }}</small><p v-for="(history, number) in turn.history || []" :key="number">{{ classrooms.memberName(history.actor) }} · {{ new Date(history.at).toLocaleString('zh-CN') }} · {{ history.action === 'reviseTurn' ? '文字修订' : history.action === 'bindSpeaker' ? '发言人修订' : '资料变更' }}{{ history.text ? '\n' + history.text : '' }}</p></template><KdlButton tone="blue" v-else-if="canWrite && turn.id && turn.version != null"  :data-testid="'pilot-interview-edit-' + turn.id" @click="edit(turn)">修订本段原话</KdlButton></article><p v-if="face === 'source'">访谈来源：{{ interview.id }}。发言人和证据对象分别记录，音频范围从来源工具核对。</p><p v-if="!interview.turns.length">访谈文字尚未齐全，请从原音工具核对保存状态。</p></div><footer class="online-actions"><KdlButton tone="red"  :disabled="busy" data-testid="pilot-interview-tools" @click="open">回听、归属与来源</KdlButton></footer></template><form v-else class="pilot-form" @submit.prevent="save"><KdlField class="pilot-detail-editor">修订原话（首次文字保留）<KdlTextarea v-model="draft" required maxlength="20000" :disabled="busy" data-testid="pilot-interview-edit-text" /></KdlField><footer class="online-actions"><KdlButton type="button"  :disabled="busy" @click="cancelEdit">取消修订</KdlButton><KdlButton tone="red" type="submit"  :disabled="busy" data-testid="pilot-interview-edit-save">{{ busy ? '保存中…' : needsCheck ? writeConfirmed ? '核对已保存文字' : '核对并重试原修订' : '保存修订' }}</KdlButton></footer></form></article></template><InterviewTools v-else :classroom="classroom" :member="member" :interview-id="interview.id" @close="back" /><p v-if="notice" class="online-caption" role="status">{{ notice }}</p><p v-if="fault" class="online-error" role="alert">{{ fault }}</p></section></template>
