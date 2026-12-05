<script setup lang="ts">
import { ref } from 'vue';
import KdlDialog from './KdlDialog.vue';
import type { DialogBeforeClose, DialogCloseReason } from '../dialog/types.ts';
withDefaults(defineProps<{ title: string; open?: boolean; trigger: HTMLElement; beforeClose?: DialogBeforeClose; keepTriggerVisible?: boolean; maxWidth?: number }>(), { open: true });
const emit = defineEmits<{ close: [reason: DialogCloseReason]; 'update:open': [open: boolean] }>();
const dialog = ref<InstanceType<typeof KdlDialog>>();
defineExpose({ close: (reason?: DialogCloseReason) => dialog.value?.close(reason) });
</script>
<template><KdlDialog ref="dialog" :title="title" :open="open" :trigger="trigger" :before-close="beforeClose" :keep-trigger-visible="keepTriggerVisible" :max-width="maxWidth" :modal="false" variant="anchored" body-class="kdl-popover-body" @close="emit('close',$event)" @update:open="emit('update:open',$event)"><slot :close="dialog?.close"/></KdlDialog></template>
<style>.kdl-popover-body{padding:12px;gap:8px}</style>
