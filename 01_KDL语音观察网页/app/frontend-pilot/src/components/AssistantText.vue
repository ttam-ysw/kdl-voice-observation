<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
const props=defineProps<{text:string}>(), length=ref(0);let timer:ReturnType<typeof setTimeout>|undefined;
const points=computed(()=>Array.from(props.text)),shown=computed(()=>points.value.slice(0,length.value).join(''));
function clear(){clearTimeout(timer);timer=undefined;}
watch(()=>props.text,()=>{clear();length.value=0;if(typeof matchMedia==='undefined'||matchMedia('(prefers-reduced-motion: reduce)').matches){length.value=points.value.length;return;}const tick=()=>{length.value=Math.min(points.value.length,length.value+1);if(length.value<points.value.length)timer=setTimeout(tick,28);};tick();},{immediate:true});
onBeforeUnmount(clear);
</script>
<template><span class="assistant-typewriter"><span class="assistant-text-measure" aria-hidden="true">{{ text }}</span><span class="assistant-text-display" aria-hidden="true">{{ shown }}</span><span class="assistant-text-accessible">{{ text }}</span></span></template>
<style scoped>.assistant-typewriter{display:grid;white-space:pre-wrap;overflow-wrap:anywhere}.assistant-text-measure,.assistant-text-display{grid-area:1/1}.assistant-text-measure{visibility:hidden}.assistant-text-accessible{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}</style>
