<script setup lang="ts">
import { ref, useAttrs, watch } from 'vue';
import { clearKdlPress, useKdlPress } from '../motion/press.ts';
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ busy?: boolean; disabled?: boolean; label?: string }>(), { busy: false, disabled: false, label: '开始观察' });
const emit = defineEmits<{ click: [event: MouseEvent] }>();
const element = ref<HTMLButtonElement>(), attrs = useAttrs();
useKdlPress(element);
watch(() => props.disabled || props.busy, value => { if (value && element.value) clearKdlPress(element.value); });
function click(event: MouseEvent) { if (props.busy || props.disabled) { event.preventDefault(); return; } emit('click', event); }
defineExpose({ element, getElement: () => element.value, focus: (options?: FocusOptions) => element.value?.focus(options) });
</script>
<template><button ref="element" v-bind="attrs" type="button" class="kdl-go-button" data-kdl-ui="go" data-motion="none" :disabled="disabled || busy" :aria-label="busy ? '正在准备观察' : label" :aria-busy="busy || undefined" @click="click"><span aria-hidden="true"><slot>GO!</slot></span></button></template>
<style scoped>.kdl-go-button{box-sizing:border-box;display:grid;place-items:center;flex:none;inline-size:116px;block-size:116px;padding:0;border:8px solid #f4deda;border-radius:50%;color:#fff;font:750 36px/1 var(--kdl-ui-font);background:radial-gradient(circle at 32% 23%,#d94238,#c73029 56%,#ac201c);box-shadow:inset 0 -4px 9px #ac201c40;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}.kdl-go-button:disabled{background:#cad2d8;border-color:#eef1f2;color:var(--kdl-ui-muted);opacity:.65;cursor:not-allowed}.kdl-go-button:focus{outline:none}.kdl-go-button:focus-visible{outline:none;border-color:var(--kdl-ui-red);box-shadow:inset 0 0 0 3px #fff}.kdl-go-button[aria-busy=true] span{font-size:36px}</style>
