<script setup lang="ts">
import { KdlButton, KdlEmptyState } from '../ui/index.ts';
import type { TeacherActionRow } from './teacher-actions.ts';

withDefaults(defineProps<{
  teachers: readonly TeacherActionRow[];
  disabled?: boolean;
  label?: string;
  mode?: string;
  testId?: string;
  rowTestIdPrefix?: string;
  actionTestIdPrefix?: string;
}>(), {
  label: '选择老师', testId: 'teacher-action-list', rowTestIdPrefix: 'teacher-action-row-', actionTestIdPrefix: 'teacher-action-',
});
const emit = defineEmits<{ action: [memberId: string] }>();
</script>

<template>
  <ul v-if="teachers.length" class="teacher-action-list" :aria-label="label" :data-testid="testId" :data-action-mode="mode">
    <li v-for="teacher in teachers" :key="teacher.id" :data-testid="rowTestIdPrefix + teacher.id" :data-action-state="teacher.state" :data-invite-state="teacher.state">
      <div class="teacher-action-identity"><strong>{{ teacher.displayName }}</strong><span v-if="teacher.detail">{{ teacher.detail }}</span></div>
      <KdlButton :tone="teacher.state === 'available' || teacher.state === 'sending' ? teacher.tone ?? 'blue' : 'neutral'" size="sm"
        :busy="teacher.state === 'sending'" :busy-label="teacher.actionLabel" :disabled="disabled || teacher.state !== 'available'"
        :aria-label="teacher.displayName + '，' + teacher.actionLabel" :data-testid="actionTestIdPrefix + teacher.id" @click="emit('action', teacher.id)">
        {{ teacher.actionLabel }}
      </KdlButton>
    </li>
  </ul>
  <KdlEmptyState v-else title="暂无可选老师" />
</template>

<style scoped>
.teacher-action-list{list-style:none;margin:0;padding:0;min-width:0}
.teacher-action-list>li{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:68px;padding:10px 0;border-bottom:1px solid var(--kdl-ui-line)}
.teacher-action-list>li:last-child{border-bottom:0}
.teacher-action-identity{display:grid;gap:3px;min-width:0}
.teacher-action-identity strong{font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.teacher-action-identity span{font-size:12px;line-height:1.5;color:var(--kdl-ui-muted)}
.teacher-action-list :deep([data-kdl-ui=button]){flex:none;min-width:86px;min-height:44px;padding:8px 12px;font-size:14px}
</style>
