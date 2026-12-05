<script setup lang="ts">
import { computed } from 'vue';
import TeacherActionList from './TeacherActionList.vue';
import type { TeacherInvitationRow, TeacherInvitationState } from './teacher-invitations.ts';

const props = defineProps<{ teachers: readonly TeacherInvitationRow[]; disabled?: boolean }>();
const emit = defineEmits<{ invite: [memberId: string] }>();
const labels: Record<TeacherInvitationState, string> = {
  available: '邀请', sending: '邀请中…', pending: '已邀请', joined: '已加入', uncertain: '待核对',
};
const rows = computed(() => props.teachers.map(teacher => ({ ...teacher, actionLabel: labels[teacher.state], tone: 'green' as const })));
</script>

<template>
  <TeacherActionList :teachers="rows" :disabled="disabled" label="老师邀请名单" mode="invite" test-id="tgmd-invite-list"
    row-test-id-prefix="tgmd-invite-row-" action-test-id-prefix="tgmd-invite-send-" @action="emit('invite', $event)" />
</template>
