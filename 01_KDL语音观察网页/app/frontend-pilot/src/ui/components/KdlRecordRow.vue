<script setup lang="ts">
import { ref, useAttrs } from 'vue';
import KdlInfoCard from './KdlInfoCard.vue';
import type { KdlElementHandle, KdlTone } from '../types.ts';
defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ title?: string; meta?: string; interactive?: boolean; disabled?: boolean; tone?: KdlTone }>(), { interactive: true, disabled: false, tone: 'green' });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const card = ref<KdlElementHandle>(), attrs = useAttrs();
defineExpose({ get element() { return card.value?.getElement(); }, getElement: () => card.value?.getElement(), focus: (options?: FocusOptions) => card.value?.focus(options) });
</script>
<template><KdlInfoCard ref="card" v-bind="attrs" class="kdl-record-row" :interactive="interactive" :disabled="disabled" :tone="tone" compact @click="emit('click', $event)"><div v-if="title || meta" class="kdl-record-row__heading"><strong v-if="title">{{ title }}</strong><small v-if="meta">{{ meta }}</small></div><div class="kdl-record-row__content"><slot /></div><span v-if="interactive" class="kdl-record-row__arrow" aria-hidden="true">›</span></KdlInfoCard></template>
<style scoped>.kdl-record-row{position:relative;min-block-size:88px;padding-inline-end:28px;border-inline-start:3px solid var(--kdl-ui-green);background:var(--kdl-ui-surface)}.kdl-record-row[data-tone=blue]{border-inline-start-color:var(--kdl-ui-blue)}.kdl-record-row[data-tone=red]{border-inline-start-color:var(--kdl-ui-red)}.kdl-record-row[data-tone=neutral]{border-inline-start-color:var(--kdl-ui-line)}.kdl-record-row__heading{display:flex;align-items:baseline;gap:8px;min-inline-size:0;font-size:var(--kdl-ui-text-sm)}.kdl-record-row__heading strong{flex:1;min-inline-size:0}.kdl-record-row__heading small{flex:none;color:var(--kdl-ui-muted);font-size:var(--kdl-ui-text-xs)}.kdl-record-row__content{min-inline-size:0;overflow-wrap:anywhere}.kdl-record-row__arrow{position:absolute;inset-inline-end:12px;inset-block-start:50%;translate:0 -50%;color:var(--kdl-ui-muted);font-size:22px;line-height:1}</style>
