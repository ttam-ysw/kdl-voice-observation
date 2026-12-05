<script setup lang="ts">
import { computed } from 'vue';
import { useClassroomStore } from '../stores/classroom.ts';
import { useTgmdCollaborationStore } from '../stores/tgmd-collaboration.ts';
import { KdlMessageButton } from '../ui/index.ts';
withDefaults(defineProps<{ testId?: string; disabled?: boolean }>(), { testId: 'online-tab-notifications', disabled: false });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const store = useClassroomStore();
const collaboration=useTgmdCollaborationStore();
const count = computed(() => store.pendingMessageCount===null?null:store.pendingMessageCount+collaboration.pendingMessageCount);
</script>
<template>
  <KdlMessageButton :count="count" data-message-button="true" :data-testid="testId" :disabled="disabled" :data-pending-count="count" @click="emit('click', $event)" />
</template>
