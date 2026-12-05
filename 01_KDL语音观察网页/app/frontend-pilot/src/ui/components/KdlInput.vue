<script setup lang="ts" generic="T extends KdlInputValue = string">
import { computed, getCurrentInstance, ref, useAttrs } from 'vue';
import type { KdlInputValue, KdlModelModifiers } from '../types.ts';
defineOptions({ inheritAttrs: false });
const controlled = Object.hasOwn(getCurrentInstance()?.vnode.props ?? {}, 'modelValue');
const props = defineProps<{ modelValue?: T; modelModifiers?: KdlModelModifiers; type?: 'text' | 'search' | 'password' | 'email' | 'tel' | 'url' | 'number' | 'date' | 'datetime-local' | 'time'; invalid?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: T]; input: [event: Event]; change: [event: Event]; blur: [event: FocusEvent]; focus: [event: FocusEvent] }>();
const element = ref<HTMLInputElement>(), attrs = useAttrs();
const model = computed({ get: () => props.modelValue ?? '', set: (value: KdlInputValue) => {
  let result = value;
  if (props.modelModifiers?.trim && typeof result === 'string') result = result.trim();
  if ((props.modelModifiers?.number || props.type === 'number') && typeof result === 'string') { const number = Number.parseFloat(result); if (!Number.isNaN(number)) result = number; }
  emit('update:modelValue', result as T);
} });
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options), select: () => element.value?.select() });
</script>
<template><input v-if="!controlled" ref="element" v-bind="attrs" class="kdl-control" data-kdl-ui="input" :type="type ?? 'text'" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"><input v-else-if="modelModifiers?.lazy" ref="element" v-bind="attrs" v-model.lazy="model" class="kdl-control" data-kdl-ui="input" :type="type ?? 'text'" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"><input v-else ref="element" v-bind="attrs" v-model="model" class="kdl-control" data-kdl-ui="input" :type="type ?? 'text'" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"></template>
<style scoped src="./control-field.css" />
