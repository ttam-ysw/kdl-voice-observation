<script setup lang="ts">
import StudentDeck from './StudentDeck.vue';
import type { StudentCard } from '../cards/types.ts';
const props=defineProps<{cards:StudentCard[];disabled:boolean}>(),emit=defineEmits<{select:[name:string]}>();
</script>
<template><div class="pilot-local-candidate-stage" :inert="disabled || undefined" data-testid="pilot-local-candidates"><StudentDeck :cards="props.cards" label="候选对象" @select="card=>{if(!props.disabled)emit('select',card.name);}"/></div></template>
<style scoped>.pilot-local-candidate-stage{display:flex;flex-direction:column;flex:1;min-height:0}.pilot-local-candidate-stage:deep(.online-student-deck){display:flex;flex-direction:column;flex:1;min-height:0}.pilot-local-candidate-stage:deep(.online-student-toolbar){flex:none;height:44px;margin:0}.pilot-local-candidate-stage:deep(.online-student-fan){min-height:220px;flex:1}</style>
