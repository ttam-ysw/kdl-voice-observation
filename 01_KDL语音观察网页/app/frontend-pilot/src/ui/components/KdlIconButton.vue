<script setup lang="ts">
import { ref, useAttrs } from 'vue';
import KdlButton from './KdlButton.vue';
import type { KdlElementHandle, KdlPriority, KdlSize, KdlTone } from '../types.ts';
defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ label: string; tone?: KdlTone; priority?: KdlPriority; size?: KdlSize; busy?: boolean; disabled?: boolean }>(), { tone: 'blue', priority: 'quiet', size: 'md', busy: false, disabled: false });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const button = ref<KdlElementHandle<HTMLButtonElement>>(), attrs = useAttrs();
defineExpose({ get element() { return button.value?.getElement(); }, getElement: () => button.value?.getElement(), focus: (options?: FocusOptions) => button.value?.focus(options) });
</script>
<template><KdlButton ref="button" v-bind="attrs" class="kdl-icon-button" :aria-label="label" :title="attrs.title ?? label" :tone="tone" :priority="priority" :size="size" :busy="busy" :disabled="disabled" @click="emit('click', $event)"><slot /></KdlButton></template>
<style scoped>.kdl-icon-button{inline-size:44px;min-inline-size:44px;block-size:44px;flex:none;padding:8px;border-radius:12px}.kdl-icon-button[data-size=lg]{inline-size:50px;block-size:50px}.kdl-icon-button :deep(svg){inline-size:22px;block-size:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}</style>
