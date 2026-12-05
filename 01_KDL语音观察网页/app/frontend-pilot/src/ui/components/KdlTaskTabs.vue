<script setup lang="ts" generic="T extends string = string">
import { computed, ref } from 'vue';
import KdlButton from './KdlButton.vue';
import type { KdlTaskTab } from '../types.ts';
const props = withDefaults(defineProps<{ modelValue: T; items: readonly KdlTaskTab<T>[]; label?: string; navigation?: boolean }>(), { label: '当前任务' });
const emit = defineEmits<{ 'update:modelValue': [id: T]; change: [id: T, event: MouseEvent | KeyboardEvent] }>();
const element = ref<HTMLElement>();
const panels = computed(() => !props.navigation && props.items.length > 0 && props.items.every(item => item.controls));
function select(item: KdlTaskTab<T>, event: MouseEvent | KeyboardEvent) { if (item.disabled || item.id === props.modelValue) return; emit('update:modelValue', item.id); emit('change', item.id, event); }
function keyboard(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const available = props.items.filter(item => !item.disabled); if (!available.length) return;
  const current = available.findIndex(item => item.id === props.modelValue);
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + available.length) % available.length;
  const next = available[index]; if (!next) return;
  event.preventDefault(); select(next, event);
  const buttons = element.value?.querySelectorAll<HTMLButtonElement>('button');
  buttons?.[props.items.findIndex(item => item.id === next.id)]?.focus({ preventScroll: true });
}
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus(options) });
</script>
<template><nav ref="element" class="kdl-task-tabs" data-kdl-ui="tabs" :aria-label="label" :role="navigation ? 'navigation' : panels ? 'tablist' : 'group'" @keydown="keyboard"><KdlButton v-for="(item,index) in items" :key="item.id" class="kdl-task-tabs__tab" :tone="item.tone ?? 'blue'" priority="quiet" :disabled="item.disabled" :data-testid="item.testId" :data-active="modelValue === item.id || undefined" :role="panels ? 'tab' : undefined" :aria-controls="item.controls" :aria-selected="panels ? modelValue === item.id : undefined" :aria-pressed="panels || navigation ? undefined : modelValue === item.id" :aria-current="navigation && modelValue === item.id ? 'page' : undefined" :tabindex="modelValue === item.id || (!items.some(tab => tab.id === modelValue) && index === 0) ? 0 : -1" @click="select(item, $event)">{{ item.label }}</KdlButton></nav></template>
<style scoped>.kdl-task-tabs{display:flex;flex:none;align-items:stretch;gap:6px;min-inline-size:0;padding:2px 0 5px}.kdl-task-tabs__tab{flex:1;min-inline-size:0;font-size:var(--kdl-ui-text-sm);padding-inline:6px;border-radius:12px}.kdl-task-tabs__tab[data-active]{background:var(--control-soft);border-block-end:3px solid var(--control-tone);font-weight:600}</style>
