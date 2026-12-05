<script setup lang="ts">
import {ref} from 'vue';
import KdlDialog from '../ui/components/KdlDialog.vue';
import {KdlIconButton} from '../ui/index.ts';
import {createInterviewSheet} from '../ui/motion/interview-sheet.ts';
import type {DialogCloseReason} from '../ui/dialog/types.ts';
defineProps<{title:string;trigger?:HTMLElement;busy?:boolean}>();
const emit=defineEmits<{close:[]}>(),dialog=ref<InstanceType<typeof KdlDialog>>();
function close(reason:DialogCloseReason='back'){return dialog.value?.close(reason)??Promise.resolve(true);}
defineExpose({close});
</script>
<template><KdlDialog ref="dialog" :title="title" :trigger="trigger" :create-motion="createInterviewSheet" :close-on-outside="true" :before-close="()=>!busy" class="interview-sheet" body-class="interview-sheet-body" data-testid="interview-sheet" @close="emit('close')"><div class="sheet-handle" aria-hidden="true"/><header class="sheet-heading"><h3>{{title}}</h3><KdlIconButton label="关闭弹窗" priority="quiet" :disabled="busy" data-testid="interview-sheet-close" @click="close()">×</KdlIconButton></header><div class="sheet-content"><slot/></div><footer v-if="$slots.footer" class="sheet-footer"><slot name="footer"/></footer></KdlDialog></template>
<style scoped>
.sheet-handle{width:34px;height:4px;border-radius:4px;background:#d5dfda;margin:12px auto 0;flex:none}.sheet-heading{display:flex;align-items:center;gap:8px;padding:9px 16px 10px 22px;flex:none}.sheet-heading h3{margin:0;font-size:18px;line-height:1.6;flex:1}.sheet-heading button{color:#74858c;font-size:26px}.sheet-content{padding:0 22px 16px;overflow:auto;min-height:0}.sheet-footer{padding:4px 22px max(18px,env(safe-area-inset-bottom));flex:none}.sheet-footer :deep(button){width:100%;min-height:48px;border-radius:13px}.sheet-content :deep(label){display:block;font-size:12px;color:#6c808b;margin:14px 0 8px}.sheet-content :deep(textarea){width:100%;min-height:112px;font-size:16px;line-height:1.85;padding:14px;border:1px solid #d8e1de;border-radius:13px;resize:vertical;box-sizing:border-box}.sheet-content :deep(select){width:100%;min-height:48px;font-size:16px;border:1px solid #d8e1de;border-radius:11px;background:#fff}.sheet-content :deep(.sheet-note){font-size:11px;line-height:1.8;color:#7b8a92;margin:12px 0}.sheet-content :deep(.pilot-form){display:flex;flex-direction:column;gap:10px;min-height:0}.sheet-content :deep(.pilot-scroll){max-height:45dvh;overflow:auto}.sheet-content :deep(.online-actions){display:flex;gap:8px;flex-wrap:wrap}
</style>
