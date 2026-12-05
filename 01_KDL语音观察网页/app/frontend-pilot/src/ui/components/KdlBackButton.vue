<script setup lang="ts">
import { ref, useAttrs } from 'vue';
import KdlIconButton from './KdlIconButton.vue';
import type { KdlElementHandle } from '../types.ts';
defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ label?: string; disabled?: boolean }>(), { label: '返回', disabled: false });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const button = ref<KdlElementHandle<HTMLButtonElement>>(), attrs = useAttrs();
defineExpose({ get element() { return button.value?.getElement(); }, getElement: () => button.value?.getElement(), focus: (options?: FocusOptions) => button.value?.focus(options) });
</script>
<template><KdlIconButton ref="button" v-bind="attrs" class="kdl-back-button" :label="label" :disabled="disabled" @click="emit('click', $event)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg></KdlIconButton></template>
