<script setup lang="ts">
import { ref } from 'vue';
withDefaults(defineProps<{ as?: 'section' | 'main' | 'div'; label?: string }>(), { as: 'section' });
const element = ref<HTMLElement>();
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template><component :is="as" ref="element" class="kdl-page-frame" data-kdl-ui="page" :aria-label="label"><slot name="header" /><div class="kdl-page-frame__body"><slot /></div><slot name="footer" /></component></template>
<style scoped>.kdl-page-frame{box-sizing:border-box;display:flex;flex-direction:column;flex:1;min-inline-size:0;min-block-size:0;inline-size:100%;block-size:100%;overflow:hidden;background:var(--kdl-ui-canvas);color:var(--kdl-ui-ink);font-family:var(--kdl-ui-font)}.kdl-page-frame__body{display:flex;flex-direction:column;flex:1;min-inline-size:0;min-block-size:0;overflow:hidden}</style>
