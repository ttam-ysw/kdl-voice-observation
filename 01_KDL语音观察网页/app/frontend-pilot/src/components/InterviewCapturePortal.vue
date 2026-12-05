<script setup lang="ts">
import InterviewCapturePanel from './InterviewCapturePanel.vue';
import type { InterviewSurfaceEntry } from '../services/interview-surfaces.ts';
defineProps<{entry:InterviewSurfaceEntry}>();
</script>
<template><Teleport :to="entry.target"><InterviewCapturePanel v-bind="entry.view.value" @action="entry.action"/></Teleport></template>
