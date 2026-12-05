<script setup lang="ts">
import { computed, useId } from 'vue';
const props = withDefaults(defineProps<{ label?: string; for?: string; help?: string; error?: string; required?: boolean; as?: 'label' | 'div' }>(), { required: false, as: 'label' });
const uid = useId();
const controlId = computed(() => props.for || `kdl-field-${uid}`);
const describedBy = computed(() => [props.help ? `${controlId.value}-help` : '', props.error ? `${controlId.value}-error` : ''].filter(Boolean).join(' ') || undefined);
</script>
<template><component :is="as" class="kdl-field" data-kdl-ui="field" :for="as === 'label' ? props.for : undefined" :data-invalid="!!error || undefined"><span v-if="label" class="kdl-field__label">{{ label }}<span v-if="required" aria-hidden="true" class="kdl-field__required"> *</span></span><slot :id="controlId" :described-by="describedBy" :invalid="!!error" /><small v-if="help" :id="`${controlId}-help`" class="kdl-field__help">{{ help }}</small><small v-if="error" :id="`${controlId}-error`" class="kdl-field__error" role="alert">{{ error }}</small></component></template>
<style scoped>.kdl-field{display:flex;flex-direction:column;gap:6px;min-inline-size:0;color:var(--kdl-ui-ink);font:400 var(--kdl-ui-text-sm)/var(--kdl-ui-line-height) var(--kdl-ui-font);overflow-wrap:anywhere}.kdl-field__label{font-weight:600}.kdl-field__required,.kdl-field__error{color:var(--kdl-ui-red)}.kdl-field__help,.kdl-field__error{font-size:var(--kdl-ui-text-xs);line-height:1.5}.kdl-field__help{color:var(--kdl-ui-muted)}</style>
