<script setup lang="ts">
import { computed, ref, useAttrs } from 'vue';
import KdlIconButton from './KdlIconButton.vue';
import KdlBadge from './KdlBadge.vue';
import type { KdlElementHandle } from '../types.ts';
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ count: number | null; disabled?: boolean; label?: string }>(), { disabled: false, label: '消息' });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const button = ref<KdlElementHandle<HTMLButtonElement>>(), attrs = useAttrs();
const name = computed(() => props.count === null ? `${props.label}，待核对` : props.count > 0 ? `${props.label}，${props.count}条待处理` : props.label);
defineExpose({ get element() { return button.value?.getElement(); }, getElement: () => button.value?.getElement(), focus: (options?: FocusOptions) => button.value?.focus(options) });
</script>
<template><KdlIconButton ref="button" v-bind="attrs" class="kdl-message-button" data-message-button="true" :data-pending-count="count ?? 'unknown'" :label="name" :disabled="disabled" @click="emit('click', $event)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" /><path d="M7 9h10M7 13h6" /></svg><KdlBadge class="kdl-message-button__badge" :count="count" aria-hidden="true" /></KdlIconButton></template>
<style scoped>.kdl-message-button{position:relative;overflow:visible;isolation:isolate}.kdl-message-button__badge{position:absolute;inset-block-start:1px;inset-inline-end:0;pointer-events:none}</style>
