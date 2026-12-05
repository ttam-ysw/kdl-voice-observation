<script setup lang="ts">
import { ref } from 'vue';
import KdlDialog from '../ui/components/KdlDialog.vue';
import KdlBackButton from '../ui/components/KdlBackButton.vue';
import type { DialogBeforeClose } from '../ui/dialog/types.ts';
defineProps<{host:HTMLElement;trigger:HTMLElement;title:string;testId:string;closeTestId?:string;bounded?:boolean;classes?:string[];beforeClose?:DialogBeforeClose}>();
const emit = defineEmits<{close:[]}>(), dialog = ref<InstanceType<typeof KdlDialog>>();
let afterClose: (() => void) | undefined;
async function close(next?: () => void): Promise<void> { afterClose = next; const accepted = await dialog.value?.close(next ? 'navigation' : 'back'); if (!accepted) afterClose = undefined; }
function closed() { emit('close'); afterClose?.(); afterClose = undefined; }
function layout() { dialog.value?.layout(); }
defineExpose({ close, layout, get node() { return dialog.value?.element; } });
</script>
<template><KdlDialog ref="dialog" class="obs-dialog obs-anchored-dialog obs-compact-dialog m021-dialog fusion-dialog fusion-motion-dialog pilot-local-panel" :class="classes" :data-testid="testId" :title="title" :host="host" :trigger="trigger" variant="anchored" :bounded="bounded" :before-close="beforeClose" body-class="obs-dialog-content m021-dialog-body fusion-motion-body" @close="closed">
  <div class="m021-dialog-head fusion-dialog-head"><KdlBackButton class="online-back pilot-local-panel-back" :data-testid="closeTestId || 'detail-close'" @click="close()"/><h2>{{title}}</h2></div>
  <div class="pilot-local-panel-content"><slot/></div>
</KdlDialog></template>
