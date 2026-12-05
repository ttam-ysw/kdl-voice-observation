<script setup lang="ts">
import { ref, useAttrs, watch } from 'vue';
import type { KdlPriority, KdlSize, KdlTone } from '../types.ts';
import { clearKdlPress, useKdlPress } from '../motion/press.ts';
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ tone?: KdlTone; priority?: KdlPriority; size?: KdlSize; busy?: boolean; busyLabel?: string; disabled?: boolean; type?: 'button' | 'submit' | 'reset'; block?: boolean }>(), { tone: 'neutral', priority: 'secondary', size: 'md', busy: false, disabled: false, type: 'button', block: false });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const element = ref<HTMLButtonElement>(), attrs = useAttrs();
useKdlPress(element);
watch(() => props.busy || props.disabled, blocked => { if (blocked && element.value) clearKdlPress(element.value); });
function click(event: MouseEvent) { if (props.busy || props.disabled) { event.preventDefault(); event.stopImmediatePropagation(); return; } emit('click', event); }
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template>
  <button ref="element" v-bind="attrs" class="kdl-button" data-kdl-ui="button" data-motion="none" :data-tone="tone" :data-priority="priority" :data-size="size" :data-block="block || undefined" :type="type" :disabled="disabled || busy" :aria-busy="busy || attrs['aria-busy'] === true || attrs['aria-busy'] === 'true' || undefined" @click="click">
    <span v-if="busy" class="kdl-button__busy" aria-hidden="true" />
    <span v-if="busyLabel" class="kdl-button__labels"><span :class="{ 'kdl-button__hidden': busy }" :aria-hidden="busy || undefined"><slot /></span><span class="kdl-button__busy-label" :class="{ 'kdl-button__hidden': !busy }" :aria-hidden="!busy || undefined">{{ busyLabel }}</span></span>
    <span v-else class="kdl-button__content"><slot /></span>
  </button>
</template>
<style scoped src="./button.css"></style>
