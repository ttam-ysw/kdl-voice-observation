<script setup lang="ts">
import { KdlButton, KdlChoice, KdlTextarea } from '../ui/index.ts';

import { computed, ref } from 'vue';
import LocalTaskDialog from './LocalTaskDialog.vue';
import type { ObservationControllerPort, ObservationPending } from '../services/observation-view.ts';
const props = defineProps<{ controller: ObservationControllerPort; item: ObservationPending; mode: 'manual' | 'retry'; host: HTMLElement; trigger: HTMLElement }>();
const emit = defineEmits<{ close: [] }>(), dialog = ref<InstanceType<typeof LocalTaskDialog>>(), text = ref(''), acknowledged = ref(false), busy = ref(false), fault = ref('');
const disabled = computed(() => busy.value || props.mode === 'manual' && (!text.value.trim() || !props.item.hasAudio && !acknowledged.value));
async function submit() {
  if (disabled.value) return; busy.value = true; fault.value = '';
  try {
    const result = await (props.mode === 'manual' ? props.controller.manual(props.item.id, text.value, acknowledged.value) : props.controller.retryRecognition(props.item.id));
    if (result === false || result && typeof result === 'object' && 'error' in result) throw Error(result && typeof result === 'object' && 'error' in result ? String(result.error) : '本次操作尚未完成，请核对原操作。');
    busy.value=false;await dialog.value?.close();
  } catch (error) { fault.value = error instanceof Error ? error.message : '操作未完成，请保留输入并重试。'; }
  finally { busy.value = false; }
}
</script>
<template><LocalTaskDialog ref="dialog"  :before-close="()=>!busy" :host="host" :trigger="trigger" :title="mode==='manual'?'手动输入首次原文':'确认重新识别？'" test-id="m021-dialog" @close="emit('close')"><div class="fusion-dialog-body">
  <template v-if="mode==='manual'"><p>按观察原意输入，保留原有录音尝试。</p><KdlTextarea v-model="text" class="obs-text-editor" aria-label="首次原始文字" maxlength="2000" data-testid="record-text-input" :disabled="busy"/><label v-if="!item.hasAudio" class="obs-acknowledge"><KdlChoice v-model="acknowledged" type="checkbox" data-testid="missing-audio-confirm" :disabled="busy"/>此条没有可播放原音，仍按手动输入记录</label></template>
  <p v-else>上次请求可能已计费，重新识别可能再次计费。原音仍保留。</p><p v-if="fault" class="m021-error" role="alert">{{ fault }}</p>
  </div><footer class="fusion-dialog-foot"><KdlButton tone="blue" priority="primary" type="button"  :data-testid="mode==='manual'?'save-record-text':'retry-confirm'" :disabled="disabled" @click="submit">{{ busy?'正在核对保存…':mode==='manual'?'保存首次原文':'确认重新识别' }}</KdlButton><KdlButton type="button"  :data-testid="mode==='manual'?'editor-cancel':'retry-cancel'" :disabled="busy" @click="dialog?.close()">取消</KdlButton></footer></LocalTaskDialog></template>
