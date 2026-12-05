<script setup lang="ts">
import { ref } from 'vue';
import { startCardDetail } from '../cards/detail-motion.ts';
defineProps<{enabled:boolean}>();
const rotor=ref<HTMLElement>(),front=ref<HTMLElement>(),back=ref<HTMLElement>();
defineExpose({start(dialog:HTMLElement,trigger:HTMLElement){if(!rotor.value||!front.value||!back.value)throw Error('CARD_DETAIL_SURFACE_UNAVAILABLE');return startCardDetail({dialog,trigger,rotor:rotor.value,front:front.value,back:back.value});}});
</script>
<template><div v-if="enabled" ref="rotor" class="online-card-detail-rotor"><div ref="front" class="online-card-detail-front online-student-deck" inert aria-hidden="true"/><div ref="back" class="online-card-detail-back"><slot/></div></div><slot v-else/></template>
