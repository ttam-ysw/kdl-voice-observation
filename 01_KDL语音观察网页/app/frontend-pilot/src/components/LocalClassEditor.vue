<script setup lang="ts">
import { KdlButton, KdlField, KdlInput } from '../ui/index.ts';

import { ref } from 'vue';
import TaskDialog from './TaskDialog.vue';
import { useLocalStore } from '../stores/local.ts';
defineProps<{ trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [id: string] }>(), store = useLocalStore(), title = ref(''), fault = ref('');
const dialog = ref<InstanceType<typeof TaskDialog>>();
async function save() { try { const id = await store.create(title.value); await dialog.value?.close(false); emit('saved', id); } catch (e) { fault.value = e instanceof Error ? e.message : '创建未完成。'; } }
</script>
<template><TaskDialog ref="dialog" :before-close="reason=>reason==='submit'||!store.writing" title="创建本地课堂" :trigger="trigger" test-id="pilot-local-editor" @close="emit('close')"><form class="pilot-form" @submit.prevent="save"><div class="pilot-scroll"><KdlField >课堂名称<KdlInput v-model="title" required maxlength="80" placeholder="例如：足球 · 接传球" data-testid="pilot-local-title" /></KdlField><p class="online-caption">使用本机候选对象；下一步选卡开始观察。</p></div><p v-if="fault" class="online-error" role="alert">{{ fault }}</p><footer class="online-actions"><KdlButton tone="red" type="submit"  :disabled="store.writing" data-testid="pilot-local-save">{{ store.writing ? '保存中…' : '创建并选人' }}</KdlButton></footer></form></TaskDialog></template>
