<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import ObservationCaptureArea from './ObservationCaptureArea.vue';
import type { CaptureSurfaceEntry } from '../services/capture-surfaces.ts';
const props = defineProps<{ entry: CaptureSurfaceEntry }>();
const area = ref<InstanceType<typeof ObservationCaptureArea>>();
onMounted(() => props.entry.bind(area.value ?? null));
onBeforeUnmount(() => props.entry.bind(null));
</script>
<template>
  <Teleport :to="entry.target">
    <ObservationCaptureArea ref="area" :observation="entry.options.controller" :analysis-records="entry.records.value" :host="entry.options.host" @detail="entry.options.onRecordDetail" @phase="entry.changed" />
  </Teleport>
</template>
