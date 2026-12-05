<script setup lang="ts">
import { KdlButton, KdlField, KdlInput } from '../ui/index.ts';

import { ref, nextTick } from 'vue';
import type { Roster } from '../contracts.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import TaskDialog from './TaskDialog.vue';
const dialog = ref<InstanceType<typeof TaskDialog>>();
const props = defineProps<{ roster?: Roster; trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const store = useClassroomStore(), school = ref(props.roster?.schoolName ?? ''), group = ref(props.roster?.className ?? '');
const rows = ref((props.roster?.students ?? [{ name: '', number: '', id: undefined }]).map(s => ({ key: crypto.randomUUID(), id: s.id, name: s.name, number: String(s.number) })));
const saving = ref(false), fault = ref(''), list = ref<HTMLElement>();
async function add() { rows.value.push({ key: crypto.randomUUID(), id: undefined, name: '', number: '' }); await nextTick(); const last = list.value?.lastElementChild; last?.querySelector<HTMLInputElement>('input')?.focus(); last?.scrollIntoView({ block: 'nearest' }); }
async function submit() {
  if (!rows.value.length) { fault.value = '请至少添加一位学生。'; return; }
  saving.value = true; fault.value = '';
  try { await store.act('saveRoster', { ...(props.roster ? { rosterId: props.roster.id } : {}), schoolName: school.value.trim(), className: group.value.trim(), students: rows.value.map(s => ({ ...(s.id ? { id: s.id } : {}), number: s.number.trim(), name: s.name.trim() })) }); await dialog.value?.close(false); emit('saved'); }
  catch (e) { fault.value = e instanceof Error ? e.message : '保存未完成。'; } finally { saving.value = false; }
}
</script>
<template><TaskDialog ref="dialog" bounded :before-close="reason=>reason==='submit'||!saving" :title="roster ? '编辑班级名单' : '新建班级名单'" :trigger="trigger" test-id="pilot-roster-editor" @close="emit('close')"><form class="pilot-form" @submit.prevent="submit">
  <fieldset class="online-dialog-fields pilot-form-content online-roster-fields" :disabled="saving">
    <div class="online-roster-context"><KdlField >学校<KdlInput v-model="school" required maxlength="120" data-testid="online-school" /></KdlField><KdlField >班级<KdlInput v-model="group" required maxlength="120" data-testid="online-class-name" /></KdlField></div>
    <p class="online-caption">同班号码长期沿用，已有课堂保留原名单。</p>
    <div ref="list" class="online-roster-editor" data-testid="online-roster-rows"><div v-for="(s, index) in rows" :key="s.key" class="online-roster-row kdl-roster-row"><KdlField >号码<KdlInput v-model="s.number" required maxlength="20" data-testid="online-student-number" /></KdlField><KdlField >真实姓名<KdlInput v-model="s.name" required maxlength="40" data-testid="online-student-name" /></KdlField><KdlButton type="button" tone="red" priority="quiet" size="sm" data-testid="online-remove-student" @click="rows.splice(index, 1)">移除</KdlButton></div></div>
    <KdlButton type="button"  data-testid="online-add-student" @click="add">＋ 添加学生</KdlButton>
  </fieldset><p v-if="fault" role="alert" class="online-error">{{ fault }}</p><footer class="online-actions"><KdlButton tone="green" priority="primary" type="submit"  :busy="saving" busy-label="保存中…" data-testid="online-dialog-save">保存名单</KdlButton></footer>
</form></TaskDialog></template>
<style scoped>
.kdl-roster-row{grid-template-columns:54px minmax(0,1fr) max-content;gap:8px}
.kdl-roster-row>[data-kdl-ui=button]{white-space:nowrap}
</style>
