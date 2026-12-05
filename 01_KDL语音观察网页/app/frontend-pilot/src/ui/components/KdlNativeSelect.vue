<script setup lang="ts" generic="T = string">
import { computed, getCurrentInstance, ref, useAttrs } from 'vue';
import type { KdlModelModifiers } from '../types.ts';
defineOptions({ inheritAttrs: false });
const controlled = Object.hasOwn(getCurrentInstance()?.vnode.props ?? {}, 'modelValue');
const props = defineProps<{ modelValue?: T; modelModifiers?: KdlModelModifiers; multiple?: boolean; invalid?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: T]; input: [event: Event]; change: [event: Event]; blur: [event: FocusEvent]; focus: [event: FocusEvent] }>();
const element = ref<HTMLSelectElement>(), attrs = useAttrs();
const model = computed({ get: () => props.modelValue, set: (value: T | undefined) => {
  const number = (item: unknown) => { if (typeof item !== 'string') return item; const parsed = Number.parseFloat(item); return Number.isNaN(parsed) ? item : parsed; };
  emit('update:modelValue', (props.modelModifiers?.number ? Array.isArray(value) ? value.map(number) : number(value) : value) as T);
} });
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template><select v-if="!controlled" ref="element" v-bind="attrs" class="kdl-control" data-kdl-ui="select" :multiple="multiple" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"><slot /></select><select v-else ref="element" v-bind="attrs" v-model="model" class="kdl-control" data-kdl-ui="select" :multiple="multiple" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"><slot /></select></template>
<style scoped src="./control-field.css" />
