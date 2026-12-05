<script setup lang="ts">
import { ref, useAttrs } from 'vue';
import KdlButton from './KdlButton.vue';
import type { KdlElementHandle, KdlTone } from '../types.ts';
defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ interactive?: boolean; disabled?: boolean; busy?: boolean; tone?: KdlTone; compact?: boolean }>(), { interactive: false, disabled: false, busy: false, tone: 'neutral', compact: false });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const button = ref<KdlElementHandle<HTMLButtonElement>>(), article = ref<HTMLElement>(), attrs = useAttrs();
const getElement = () => button.value?.getElement() ?? article.value;
defineExpose({ get element() { return getElement(); }, getElement, focus: (options?: FocusOptions) => getElement()?.focus(options) });
</script>
<template><KdlButton v-if="interactive" ref="button" v-bind="attrs" class="kdl-info-card" :data-compact="compact || undefined" :tone="tone" priority="secondary" :disabled="disabled" :busy="busy" @click="emit('click', $event)"><slot /></KdlButton><article v-else ref="article" v-bind="attrs" class="kdl-info-card" data-kdl-ui="card" :data-tone="tone" :data-compact="compact || undefined"><slot /></article></template>
<style scoped>.kdl-info-card{box-sizing:border-box;display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:12px;inline-size:100%;min-inline-size:0;padding:16px;border:1px solid var(--kdl-ui-line);border-radius:var(--kdl-ui-card-radius);background:var(--kdl-ui-surface);color:var(--kdl-ui-ink);font:400 var(--kdl-ui-text-md)/1.5 var(--kdl-ui-font);text-align:start;box-shadow:0 4px 14px #18232d05;overflow-wrap:anywhere}.kdl-info-card[data-compact]{padding:12px;gap:8px}.kdl-info-card[data-tone=red]{border-color:#eac3bd;background:var(--kdl-ui-red-soft)}.kdl-info-card[data-tone=blue]{border-color:#c9dced;background:var(--kdl-ui-blue-soft)}.kdl-info-card[data-tone=green]{border-color:#d7e6dc;background:var(--kdl-ui-green-soft)}.kdl-info-card :deep(h2),.kdl-info-card :deep(h3){margin:0;font-size:var(--kdl-ui-title-sm);line-height:1.5}.kdl-info-card :deep(p){margin:0}</style>
