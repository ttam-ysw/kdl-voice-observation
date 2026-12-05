<script setup lang="ts">
import { ref } from 'vue';
withDefaults(defineProps<{ label?: string; padded?: boolean }>(), { padded: false });
const element = ref<HTMLElement>();
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template><div ref="element" class="kdl-scroll-region" data-kdl-ui="scroll" :data-padded="padded || undefined" :role="label ? 'region' : undefined" :aria-label="label" tabindex="0"><slot /></div></template>
<style scoped>.kdl-scroll-region{box-sizing:border-box;flex:1;min-inline-size:0;min-block-size:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;scroll-padding:12px;-webkit-overflow-scrolling:touch}.kdl-scroll-region[data-padded]{padding:12px}.kdl-scroll-region:focus{outline:none}.kdl-scroll-region:focus-visible{box-shadow:inset 0 0 0 1px var(--kdl-ui-blue)}</style>
