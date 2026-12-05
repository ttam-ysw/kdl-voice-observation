<script setup lang="ts">
import { onBeforeUnmount,onMounted,ref,watch } from 'vue';
import { mountDirectionSlider } from '../motion/direction-slider.ts';
import type { DirectionValue } from '../motion/direction-slider.ts';
const props=defineProps<{id:string;modelValue:string;title:string;disabled?:boolean}>(),emit=defineEmits<{'update:modelValue':[value:DirectionValue]}>();
const container=ref<HTMLElement>(),root=ref<HTMLElement>(),rail=ref<HTMLElement>(),thumb=ref<HTMLButtonElement>(),label=ref<HTMLElement>(),checkbox=ref<HTMLInputElement>();
let motion:ReturnType<typeof mountDirectionSlider>|undefined;
onMounted(()=>{if(container.value&&root.value&&rail.value&&thumb.value&&label.value&&checkbox.value)motion=mountDirectionSlider({container:container.value,root:root.value,rail:rail.value,thumb:thumb.value,label:label.value,checkbox:checkbox.value},props.modelValue,value=>emit('update:modelValue',value),props.disabled);});
watch(()=>props.modelValue,value=>motion?.setValue(value));watch(()=>props.disabled,value=>motion?.setReadonly(!!value));onBeforeUnmount(()=>motion?.destroy());
</script>
<template><div ref="container" class="fusion-direction" :inert="disabled"><div ref="root" class="direction"><div ref="rail" class="rail"><span class="tick">反</span><span class="tick">中</span><span class="tick">正</span><button :id="id" ref="thumb" type="button" class="thumb" role="slider" aria-valuemin="-1" aria-valuemax="1" :aria-label="title+' · 教师判断'" :data-testid="id" data-motion="none"><span ref="label" /></button></div></div><label class="fusion-unable"><input ref="checkbox" type="checkbox" :data-testid="id+'-unavailable'"><span>无法评价</span></label></div></template>
