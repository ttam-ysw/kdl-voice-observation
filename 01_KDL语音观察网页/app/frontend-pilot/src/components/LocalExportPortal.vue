<script setup lang="ts">
import { computed } from 'vue';
import type { LocalExportSurfaces } from '../services/local-export-surfaces.ts';
import LocalExportSurface from './LocalExportSurface.vue';
const props = defineProps<{surfaces:LocalExportSurfaces}>();
const entries = computed(() => props.surfaces.entries.value);
</script>
<template><LocalExportSurface v-for="entry in entries" :key="entry.id" :entry="entry" @close="surfaces.finish(entry)" /></template>
