<script setup lang="ts">
import { KdlButton, KdlTaskTabs } from '../ui/index.ts';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { phaseNames } from '../../../fusion/guidance-prompts.mjs';
import type { Classroom } from '../contracts.ts';
import type { ObservationControls } from '../adapters.ts';
import type { LocalSnapshot } from '../local-contracts.ts';
import { createGuidanceCommands } from '../services/guidance-commands.ts';
import { createOnlineGuidanceView, guidanceAllowsRetry, guidanceOutcomeUnknown, guidanceScope } from '../services/online-guidance-view.ts';
import type { GuidanceDisplayState } from '../services/online-guidance-view.ts';
import TaskDialog from './TaskDialog.vue';
import GuidanceText from './GuidanceText.vue';
import ObservationContext from './ObservationContext.vue';
import ObservationTodos from './ObservationTodos.vue';
import type { ObservationPlayer } from './ObservationPlayers.vue';
import { createObservationTodoModel } from '../services/observation-todos.ts';

const props = defineProps<{ classroom: Classroom; controls: ObservationControls; cards: readonly ObservationPlayer[]; snapshot: LocalSnapshot; recording: boolean; notify?(): void; setPhase(stage: string): Promise<unknown> }>();
const emit = defineEmits<{ lock: [value: boolean]; interview: [trigger: HTMLElement]; review: [id:string,trigger:HTMLElement] }>();
const cue = ref<HTMLElement>(), dialog = ref<InstanceType<typeof TaskDialog>>();
const opened = ref(false), panel = ref(0), statusPanel = ref(0), phaseSaving = ref(false), phaseError = ref('');
const requestedPhase = ref(''), phaseMenu = ref(false);
let alive = true, dialogScope = '', soundArmed = false;
const commands = createGuidanceCommands({ classId: props.classroom.id, getMember: () => props.controls.getMember(), getCsrfToken: () => props.controls.getCsrfToken(), isCurrent: () => alive && props.controls.isCurrent?.() !== false });
const model = createOnlineGuidanceView({ commands, getClassroom: () => props.classroom, getMember: () => props.controls.getMember(),
  isCurrent: () => alive && props.controls.isCurrent?.() !== false, isBusy: () => props.recording || opened.value || phaseSaving.value,
  isVisible: () => !document.hidden, notify: () => { if (soundArmed && !props.recording && !document.hidden) props.notify?.(); } });
const state = shallowRef<GuidanceDisplayState>(model.snapshot()), off = model.subscribe(value => { state.value = value; });
const todoModel = createObservationTodoModel();
const todos = computed(() => todoModel.online(state.value, props.classroom, props.controls.getMember()?.id ?? '', props.snapshot));
const value = computed(() => state.value.value);
const shown = computed(() => value.value?.state.current ?? value.value?.current ?? value.value?.state.fallback ?? value.value?.fallback ?? null);
const member = computed(() => props.classroom.members.find(row => row.memberId === props.controls.getMember()?.id));
const scope = () => guidanceScope(props.classroom, props.controls.getMember()?.id ?? '');
const reminder = computed(() => value.value?.state.stageReminder);
const error = computed(() => phaseError.value || state.value.error);
const status = computed(() => value.value?.state.status ?? value.value?.status ?? '');
const disabled = computed(() => state.value.denied || state.value.busy || phaseSaving.value || props.recording || member.value?.observation.state !== 'observing');
const retryAllowed = computed(() => guidanceAllowsRetry(value.value) && !state.value.pending);
const nextDisabled = computed(() => state.value.busy || state.value.pending || guidanceOutcomeUnknown(value.value) || ['running','queued','failed'].includes(status.value));
const question = computed(() => shown.value?.question || shown.value?.action || '记录具体发生的事');
const advice = computed(() => [question.value, shown.value?.condition].filter(Boolean).join('\n'));
const sources = computed(() => shown.value?.source_refs?.length ? shown.value.source_refs.map((row, i) => `${i + 1}.「${row.quote}」\n来源 ${row.record_id} · 版本 ${row.raw_revision} · 字符 ${row.start}–${row.end}`).join('\n\n') : '当前为基础观察提示，没有新增证据来源。');
const statusText = computed(() => error.value || ({ queued: '正在等待生成', running: '正在更新建议', failed: retryAllowed.value ? '更新失败，可手动重试' : '更新失败，当前不可重新提交', unknown: '上次请求结果待核对，请勿重复提交', outcome_unknown: '上次请求结果待核对，请勿重复提交', completed: '建议已更新', unavailable: '模型未启用，使用基础提示' } as Record<string, string>)[status.value] || '建议仅供选择，不改变已有记录和指标分类。');
const stageText = computed(() => reminder.value?.question || (['unavailable','unknown'].includes(value.value?.state.stageStatus?.frequency?.status ?? '') ? '当前无阶段切换建议。比赛频率资料未齐，课末提醒暂未确定。' : '当前无阶段切换建议。'));
const coverageText = computed(() => value.value?.context?.coverage?.length ? value.value.context.coverage.map(row => `${props.classroom.students.find(student => student.id === row.subjectId)?.name ?? row.subjectId}：已涉及 ${row.involved} / ${row.planned} 项，${row.pending} 项待核对。`).join('\n\n') + '\n覆盖情况只说明已有材料，不代表学生综合评价。' : '覆盖资料尚未齐，不能据此推断学生表现。');
function arm() { soundArmed = true; }
watch(()=>phaseMenu.value || opened.value || phaseSaving.value, active=>emit('lock',active), {flush:'sync'});
function open(trigger:HTMLElement) { if (disabled.value || document.hidden || opened.value) return; cue.value=trigger; dialogScope = scope(); panel.value = reminder.value ? 2 : 0; statusPanel.value = reminder.value ? 1 : 0; opened.value = true; }
function closed() { opened.value = false; model.render(); }
async function close() { await dialog.value?.close(false); if (alive) closed(); }
function actionCurrent(captured: string) { return alive && props.controls.isCurrent?.() !== false && captured === scope() && !props.recording && !document.hidden; }
async function action(name: string) { const captured = dialogScope; await close(); if (actionCurrent(captured)) await model.request(name); }
async function changePhase(stage: string, closeDialog = false) {
  const captured = scope(); if (disabled.value || !Object.hasOwn(phaseNames, stage)) return;
  if (closeDialog) await close(); if (!actionCurrent(captured)) return;
  phaseSaving.value = true; phaseError.value = ''; requestedPhase.value = stage;
  try { await props.setPhase(stage); if (alive && props.controls.isCurrent?.() !== false) await model.refresh(); }
  catch (cause) { if (alive && props.controls.isCurrent?.() !== false) phaseError.value = cause instanceof Error ? cause.message : '阶段尚未保存，请稍后重试。'; }
  finally { if (alive) phaseSaving.value = false; }
}
watch(() => [props.classroom, props.recording, props.controls.getMember()?.id, props.controls.getMember()?.role], () => {
  if (!phaseSaving.value && requestedPhase.value && member.value?.stage === requestedPhase.value) phaseError.value = '';
  model.render(); if (opened.value && (props.recording || dialogScope !== scope() || props.controls.isCurrent?.() === false)) void close();
}, { deep: true });
onBeforeUnmount(() => { alive = false; off(); model.destroy(); emit('lock', false); });
defineExpose({ refresh: model.refresh, read: model.read, render: model.render });
</script>

<template><section class="online-guidance" data-testid="online-guidance" data-guidance-owner="vue" :data-status="error ? 'unavailable' : status || 'basic'" aria-label="课堂提醒" @pointerdown="arm" @keydown="arm">
  <ObservationContext :title="classroom.title" :cards="cards" :phase="member?.stage||'P0'" :disabled="recording || member?.observation.state!=='observing'"
    :phase-disabled="disabled" :busy="phaseSaving" :error="error" test-prefix="online-guidance"
    @phase="changePhase" @guidance="open" @interview="emit('interview',$event)" @lock="phaseMenu=$event" />
  <ObservationTodos :key="scope()" :rows="todos" :disabled="recording || member?.observation.state!=='observing' || phaseMenu || opened" @review="(id,source)=>emit('review',id,source)" @guidance="open" />
  <TaskDialog bounded  :before-close="()=>!phaseSaving" v-if="opened" ref="dialog" class="online-guidance-dialog" title="课堂提醒" :trigger="cue" test-id="online-guidance-dialog" @close="closed">
    <div class="online-task-panels pilot-guidance-panels" data-testid="online-guidance-tabs" :data-active="panel">
      <KdlTaskTabs :model-value="String(panel)" label="内容" :items="[{id:'0',label:'建议',tone:'green',testId:'online-guidance-tabs-0'},{id:'1',label:'依据',tone:'blue',testId:'online-guidance-tabs-1'},{id:'2',label:'状态',tone:'red',testId:'online-guidance-tabs-2'}]" @update:model-value="panel=Number($event)"/>
      <div class="online-task-stage">
        <section v-show="panel === 0" class="online-task-panel" data-tone="green"><GuidanceText :text="advice" test-id="online-guidance-question" /></section>
        <section v-show="panel === 1" class="online-task-panel" data-tone="blue"><GuidanceText :text="sources" test-id="online-guidance-sources" :chars="85" /></section>
        <section v-show="panel === 2" class="online-task-panel" data-tone="red"><div class="online-task-panels" data-testid="online-guidance-status-tabs" :data-active="statusPanel">
          <KdlTaskTabs :model-value="String(statusPanel)" label="提醒状态" :items="[{id:'0',label:'模型状态',tone:'blue',testId:'online-guidance-status-tabs-0'},{id:'1',label:'阶段提醒',tone:'red',testId:'online-guidance-status-tabs-1'},{id:'2',label:'覆盖情况',tone:'green',testId:'online-guidance-status-tabs-2'}]" @update:model-value="statusPanel=Number($event)"/>
          <div class="online-task-stage"><section v-show="statusPanel === 0" class="online-task-panel" data-tone="blue"><GuidanceText :text="statusText" test-id="online-guidance-status" :chars="85" /><div class="online-actions"><KdlButton type="button"  data-testid="online-guidance-next" :disabled="nextDisabled" @click="action('next')">换一条</KdlButton><KdlButton v-if="retryAllowed" type="button"  data-testid="online-guidance-retry" @click="action('retry')">重试生成</KdlButton></div></section>
            <section v-show="statusPanel === 1" class="online-task-panel" data-tone="red"><GuidanceText :text="stageText" test-id="online-guidance-stage-copy" :chars="85" /><div v-if="reminder" class="online-actions"><KdlButton type="button"  data-testid="online-guidance-stage-accept" :disabled="disabled" @click="changePhase(reminder.stage, true)">切换到{{ phaseNames[reminder.stage] || reminder.stage }}</KdlButton><KdlButton type="button"  data-testid="online-guidance-stage-keep" :disabled="disabled" @click="action('keep-stage')">保持当前阶段</KdlButton></div></section>
            <section v-show="statusPanel === 2" class="online-task-panel" data-tone="green"><GuidanceText :text="coverageText" test-id="online-guidance-coverage" :chars="85" /></section></div>
        </div></section>
      </div>
    </div>
    <KdlButton type="button"  data-testid="online-guidance-back" @click="close">返回观察</KdlButton>
  </TaskDialog>
</section></template>
<style scoped>.pilot-guidance-panels{min-height:0;flex:1}.online-task-panel{min-height:0}.online-guidance :deep(.pilot-task-body){height:min(620px,calc(100dvh - 32px));max-height:calc(100dvh - 32px)}.online-guidance :deep(.online-material-text){white-space:pre-wrap;overflow-wrap:anywhere}.online-guidance :deep(.online-reading-pages){min-height:0;display:flex;flex:1;flex-direction:column}.online-guidance :deep(.online-page-controls){margin-top:auto;flex:none}</style>
