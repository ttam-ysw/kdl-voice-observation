<script setup lang="ts">
import { KdlButton, KdlField, KdlInput } from '../ui/index.ts';

import { ref } from 'vue';
import TaskDialog from './TaskDialog.vue';
import { useLocalStore } from '../stores/local.ts';
defineProps<{ trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [] }>(), store = useLocalStore();
const names = ref([...store.metadata.candidates]), addition = ref(''), fault = ref(''), dialog = ref<InstanceType<typeof TaskDialog>>();
async function save() { const next = [...names.value, ...addition.value.split(/[\n,，、;；]+/).map(n => n.trim()).filter(Boolean)]; try { await store.saveCandidates(next); await dialog.value?.close(false); emit('saved'); } catch (e) { fault.value = e instanceof Error ? e.message : '对象保存未完成。'; } }
</script>
<template><TaskDialog ref="dialog" bounded :before-close="reason=>reason==='submit'||!store.writing" title="本地候选对象" :trigger="trigger" test-id="pilot-candidate-editor" @close="emit('close')"><form class="pilot-form" @submit.prevent="save"><div class="pilot-scroll"><p class="online-caption">最多10个候选对象；已开始课堂的对象和记录保留。</p><article v-for="(name,index) in names" :key="name" class="pilot-candidate-row"><span>{{ name }}</span><KdlButton type="button"  :disabled="store.writing" :aria-label="'移除候选' + name" @click="names.splice(index,1)">×</KdlButton></article><KdlField >添加对象<KdlInput v-model="addition" maxlength="220" placeholder="例如：蓝07、红03、绿12" data-testid="pilot-candidate-names" /></KdlField></div><p v-if="fault" class="online-error" role="alert">{{ fault }}</p><footer class="online-actions"><KdlButton tone="blue" type="submit"  :disabled="store.writing" data-testid="pilot-candidate-save">{{ store.writing ? '保存中…' : '保存对象' }}</KdlButton></footer></form></TaskDialog></template>
