<script setup lang="ts">
import { ref } from 'vue';
import KdlDialog from './KdlDialog.vue';
import KdlButton from './KdlButton.vue';
import KdlBackButton from './KdlBackButton.vue';
import type { DialogBeforeClose, DialogCloseReason } from '../dialog/types.ts';
withDefaults(defineProps<{ title: string; open?: boolean; trigger?: HTMLElement; busy?: boolean; confirmLabel?: string; beforeClose?: DialogBeforeClose }>(), { open: true, busy: false, confirmLabel: '确认' });
const emit = defineEmits<{ confirm: []; close: [reason: DialogCloseReason]; 'update:open': [open: boolean] }>();
const dialog = ref<InstanceType<typeof KdlDialog>>();
defineExpose({ close: (reason?: DialogCloseReason) => dialog.value?.close(reason) });
</script>
<template><KdlDialog ref="dialog" :title="title" :open="open" :trigger="trigger" variant="anchored" :close-on-outside="false" :before-close="reason => !busy && beforeClose?.(reason)" body-class="kdl-confirm-dialog-body" @close="emit('close',$event)" @update:open="emit('update:open',$event)"><header class="kdl-confirm-dialog-header"><KdlBackButton :disabled="busy" @click="dialog?.close('back')"/><h2>{{title}}</h2></header><div class="kdl-confirm-dialog-content"><slot/></div><footer class="kdl-confirm-dialog-actions"><KdlButton :disabled="busy" @click="dialog?.close('back')">取消</KdlButton><KdlButton tone="red" priority="primary" :busy="busy" @click="emit('confirm')">{{confirmLabel}}</KdlButton></footer></KdlDialog></template>
<style>.kdl-confirm-dialog-body{padding:16px;gap:16px}.kdl-confirm-dialog-header{display:flex;align-items:center;gap:8px;flex:none}.kdl-confirm-dialog-header h2{margin:0;font-size:20px}.kdl-confirm-dialog-content{min-height:0;overflow:auto;line-height:1.6}.kdl-confirm-dialog-actions{display:flex;gap:8px;flex:none}.kdl-confirm-dialog-actions>*{flex:1}</style>
