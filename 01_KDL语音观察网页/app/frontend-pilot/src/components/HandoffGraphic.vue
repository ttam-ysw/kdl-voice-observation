<script setup lang="ts">
import { computed } from 'vue';
const props=defineProps<{kind:'person'|'left'|'right'}>();
const paths=computed(()=>props.kind==='person'?['M32 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12','M20 29v-3a12 10 0 0 1 24 0v3']:props.kind==='left'?['M57 16H7','M19 6L7 16L19 26']:['M7 16H57','M45 6L57 16L45 26']);
</script>
<template><svg viewBox="0 0 64 32" class="online-handoff-graphic" aria-hidden="true"><path v-for="(d,i) in paths" :key="i" :d="d" :class="{'arrow-stem':i===0}"/></svg></template>
