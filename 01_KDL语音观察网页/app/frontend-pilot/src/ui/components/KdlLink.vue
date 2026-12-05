<script setup lang="ts">
import { ref } from 'vue';
import type { KdlPriority, KdlSize, KdlTone } from '../types.ts';
import { useKdlPress } from '../motion/press.ts';
withDefaults(defineProps<{ href: string; tone?: KdlTone; priority?: KdlPriority; size?: KdlSize; block?: boolean }>(), { tone: 'blue', priority: 'secondary', size: 'md' });
const element = ref<HTMLAnchorElement>(); useKdlPress(element);
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template><a ref="element" :href="href" class="kdl-button" data-kdl-ui="link" data-motion="none" :data-tone="tone" :data-priority="priority" :data-size="size" :data-block="block || undefined"><slot /></a></template>
<style scoped src="./button.css"></style>
