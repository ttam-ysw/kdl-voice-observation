<script setup lang="ts">
import { ref } from 'vue';
import KdlDialog from '../ui/components/KdlDialog.vue';
import KdlBackButton from '../ui/components/KdlBackButton.vue';
import type { DialogBeforeClose } from '../ui/dialog/types.ts';
defineProps<{ title: string; trigger?: HTMLElement; testId?: string; beforeClose?: DialogBeforeClose; bounded?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<InstanceType<typeof KdlDialog>>();
let notify = true;
async function close(shouldNotify = true): Promise<void> { notify = shouldNotify; const accepted = await dialog.value?.close(shouldNotify ? 'back' : 'submit'); if (!accepted) notify = true; }
function closed() { if (notify) emit('close'); }
defineExpose({ close, layout: () => dialog.value?.layout(), get node() { return dialog.value?.element; } });
</script>
<template><KdlDialog ref="dialog" class="online-dialog pilot-dialog" :data-testid="testId || 'pilot-dialog'" :title="title" :trigger="trigger" variant="anchored" :bounded="bounded" :before-close="beforeClose" body-class="pilot-task-body" @close="closed">
  <header class="online-dialog-heading"><KdlBackButton class="online-back" @click="close()"/><h2>{{title}}</h2></header><slot :close="close"/>
</KdlDialog></template>
<style>.pilot-task-body{padding:var(--kdl-ui-panel-inset);gap:12px}.pilot-task-body>.online-dialog-heading{flex:none;min-height:44px}@media(max-height:600px){.pilot-task-body{padding-block:12px}}</style>
