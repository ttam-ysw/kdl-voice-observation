<script setup lang="ts">
import { computed } from 'vue';
import type { KdlTone } from '../types.ts';
const props = withDefaults(defineProps<{ count?: number | null; dot?: boolean; tone?: KdlTone; label?: string; showZero?: boolean }>(), { tone: 'red', dot: false, showZero: false });
const known = computed(() => typeof props.count === 'number' && Number.isFinite(props.count) && props.count >= 0);
const display = computed(() => known.value ? Math.floor(props.count!) > 99 ? '99+' : String(Math.floor(props.count!)) : '…');
const shown = computed(() => props.dot || !known.value || !!props.count || props.showZero);
</script>
<template><span v-if="shown" class="kdl-badge" data-kdl-ui="badge" :data-tone="tone" :data-dot="dot || undefined" :data-unknown="!known || undefined" :aria-label="label"><slot>{{ dot ? '' : display }}</slot></span></template>
<style scoped>.kdl-badge{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-inline-size:18px;block-size:18px;padding:0 5px;border:2px solid var(--kdl-ui-surface);border-radius:999px;background:var(--kdl-ui-red);color:#fff;font:700 10px/1 var(--kdl-ui-font);white-space:nowrap;flex:none}.kdl-badge[data-tone=blue]{background:var(--kdl-ui-blue)}.kdl-badge[data-tone=green]{background:var(--kdl-ui-green)}.kdl-badge[data-tone=neutral],.kdl-badge[data-unknown]{background:var(--kdl-ui-muted)}.kdl-badge[data-dot]{min-inline-size:10px;inline-size:10px;block-size:10px;padding:0}</style>
