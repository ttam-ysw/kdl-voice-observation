<script setup lang="ts">
import { KdlButton, KdlChoice, KdlField, KdlInput, KdlNativeSelect } from '../ui/index.ts';

import { ref, computed } from 'vue';
import { useClassroomStore } from '../stores/classroom.ts';
import type { Classroom } from '../contracts.ts';
import { object } from '../contracts.ts';
import TaskDialog from './TaskDialog.vue';
const dialog = ref<InstanceType<typeof TaskDialog>>();
const props = defineProps<{ classroom?: Classroom; trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [id: string] }>();
const store = useClassroomStore(), step = ref(0), fault = ref(''), saving = ref(false);
const titles = ['课堂信息与时间', '本课学生', '计划指标'];
const steps = computed(() => props.classroom ? [0, 2] : [0, 1, 2]);
const currentStep = computed(() => steps.value[step.value]);
const frozen = !!props.classroom && Date.now() >= Date.parse(props.classroom.plannedStartAt);
const asLocal = (value: string) => { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const title = ref(props.classroom?.title ?? ''), visibility = ref(props.classroom?.visibility ?? 'public');
const start = ref(asLocal(props.classroom?.plannedStartAt ?? new Date(Date.now() + 3600000).toISOString()));
const end = ref(asLocal(props.classroom?.plannedEndAt ?? new Date(Date.now() + 6300000).toISOString()));
const rosterId = ref(store.workspace?.rosters[0]?.id ?? '');
const roster = computed(() => store.workspace?.rosters.find(r => r.id === rosterId.value));
const students = ref<string[]>(roster.value?.students.map(s => s.id) ?? []);
const indicators = ref<string[]>(props.classroom?.indicatorIds.slice() ?? store.workspace?.indicators.map(i => i.id) ?? []);
function changeRoster() { students.value = roster.value?.students.map(s => s.id) ?? []; }
async function submit() {
  fault.value = '';
  if (step.value < steps.value.length - 1) { step.value++; return; }
  if (!title.value.trim()) { step.value = 0; fault.value = '请填写课堂名称。'; return; }
  const payload: Record<string, unknown> = { title: title.value.trim(), visibility: visibility.value };
  if (!frozen) {
    if (!start.value || !end.value || Date.parse(end.value) <= Date.parse(start.value)) { step.value = 0; fault.value = '结束时间需要晚于开始时间。'; return; }
    if (!indicators.value.length) { fault.value = '请至少选择一个计划指标。'; return; }
    Object.assign(payload, { plannedStartAt: new Date(start.value).toISOString(), plannedEndAt: new Date(end.value).toISOString(), indicatorIds: indicators.value });
  }
  if (props.classroom) payload.classId = props.classroom.id;
  else {
    if (!roster.value || !students.value.length) { step.value = 1; fault.value = '请准备名单并选择本课学生。'; return; }
    Object.assign(payload, { rosterId: rosterId.value, studentIds: students.value });
  }
  saving.value = true;
  try { const result = await store.act(props.classroom ? 'updateClass' : 'createClass', payload); await dialog.value?.close(false); emit('saved', props.classroom?.id ?? (object(result) && typeof result.id === 'string' ? result.id : '')); }
  catch (e) { fault.value = e instanceof Error ? e.message : '保存未完成。'; }
  finally { saving.value = false; }
}
</script>
<template><TaskDialog ref="dialog" bounded :before-close="reason=>reason==='submit'||!saving" :title="classroom ? '课堂设置' : '创建在线课堂'" :trigger="trigger" test-id="pilot-class-editor" @close="emit('close')">
  <form class="pilot-form" @submit.prevent="submit">
    <p class="online-step-navigation">{{ step + 1 }} / {{ steps.length }} · {{ titles[currentStep!] }}</p>
    <fieldset class="online-dialog-fields pilot-form-content" :disabled="saving">
      <template v-if="currentStep === 0"><KdlField >课堂名称<KdlInput v-model="title" required maxlength="120" data-testid="online-class-title" /></KdlField>
        <KdlField >课堂可见性<KdlNativeSelect v-model="visibility" data-testid="online-visibility"><option value="public">公开 · KDL成员可加入</option><option value="private">仅邀请加入</option></KdlNativeSelect></KdlField>
        <KdlField >计划开始时间<KdlInput v-model="start" type="datetime-local" required :disabled="frozen" data-testid="online-planned-start" /></KdlField>
        <KdlField >计划结束时间<KdlInput v-model="end" type="datetime-local" required :disabled="frozen" data-testid="online-planned-end" /></KdlField><p v-if="frozen" class="online-caption">计划开始后，计分时间和指标固定。</p></template>
      <template v-else-if="currentStep === 1"><KdlField >使用班级名单<KdlNativeSelect v-model="rosterId" data-testid="online-roster-select" @change="changeRoster"><option v-for="r in store.workspace?.rosters" :key="r.id" :value="r.id">{{ r.schoolName }} · {{ r.className }}</option></KdlNativeSelect></KdlField>
        <fieldset class="online-checks pilot-checks"><legend>本课可能被观察的学生</legend><div class="online-check-items online-scroll-list"><label v-for="s in roster?.students" :key="s.id"><KdlChoice v-model="students" type="checkbox" :value="s.id" /><span>{{ s.number }}号 · {{ s.name }}</span></label></div></fieldset></template>
      <fieldset v-else class="online-checks pilot-checks" :disabled="frozen" data-testid="online-indicators"><legend>本课计划指标</legend><div class="online-check-items online-scroll-list"><label v-for="i in store.workspace?.indicators" :key="i.id"><KdlChoice v-model="indicators" type="checkbox" :value="i.id" /><span>{{ i.id }} · {{ i.name }}</span></label></div></fieldset>
    </fieldset>
    <p v-if="fault" role="alert" class="online-error">{{ fault }}</p>
    <footer class="online-actions class-editor-actions"><KdlButton type="button"  :disabled="saving || step === 0" @click="step--; fault = ''">上一步</KdlButton><KdlButton tone="green" priority="primary" type="submit"  :busy="saving" busy-label="保存中…" data-testid="online-dialog-save">{{ step < steps.length - 1 ? '下一步' : classroom ? '保存设置' : '创建并开放' }}</KdlButton></footer>
  </form>
</TaskDialog></template>
<style scoped>.pilot-form>.pilot-form-content{display:flex;flex-direction:column;justify-content:flex-start;gap:12px;overflow-y:auto}.pilot-form>.class-editor-actions{display:grid;grid-template-columns:1fr 1fr}.online-step-navigation{flex:none;margin:0;font-size:12px;color:#52606d}</style>
