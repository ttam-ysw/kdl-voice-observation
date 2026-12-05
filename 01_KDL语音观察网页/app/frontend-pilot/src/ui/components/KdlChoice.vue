<script setup lang="ts" generic="T = boolean, V = string">
import { computed, getCurrentInstance, ref, useAttrs } from 'vue';
defineOptions({ inheritAttrs: false });
const controlled = Object.hasOwn(getCurrentInstance()?.vnode.props ?? {}, 'modelValue');
const props = defineProps<{ modelValue?: T; type?: 'checkbox' | 'radio'; value?: V; trueValue?: unknown; falseValue?: unknown; invalid?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: T]; input: [event: Event]; change: [event: Event]; blur: [event: FocusEvent]; focus: [event: FocusEvent] }>();
const element = ref<HTMLInputElement>(), attrs = useAttrs();
const model = computed({ get: () => props.modelValue, set: (value: T | undefined) => emit('update:modelValue', value as T) });
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template><input v-if="!controlled" ref="element" v-bind="{ ...attrs, ...(value === undefined ? {} : { value }) }" class="kdl-choice" data-kdl-ui="choice" :type="type ?? 'checkbox'" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"><input v-else ref="element" v-bind="attrs" v-model="model" class="kdl-choice" data-kdl-ui="choice" :type="type ?? 'checkbox'" :value="value" :true-value="trueValue === undefined ? true : trueValue" :false-value="falseValue === undefined ? false : falseValue" :aria-invalid="invalid || (attrs['aria-invalid'] as 'grammar' | 'spelling' | 'true' | 'false' | boolean | undefined)" @input="emit('input', $event)" @change="emit('change', $event)" @blur="emit('blur', $event)" @focus="emit('focus', $event)"></template>
<style scoped>.kdl-choice{box-sizing:border-box;inline-size:18px;block-size:18px;flex:none;margin:3px 0;accent-color:var(--kdl-ui-green);cursor:pointer}.kdl-choice:focus{outline:none}.kdl-choice:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--kdl-ui-blue)}.kdl-choice:disabled{cursor:not-allowed;opacity:.55}.kdl-choice[aria-invalid=true]{accent-color:var(--kdl-ui-red)}</style>
