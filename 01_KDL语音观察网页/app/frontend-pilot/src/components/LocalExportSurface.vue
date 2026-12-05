<script setup lang="ts">
import { ref } from 'vue';
import type { LocalExportSurfaceEntry } from '../services/local-export-surfaces.ts';
import KdlDialog from '../ui/components/KdlDialog.vue';
import LocalExports from './LocalExports.vue';
const props = defineProps<{entry:LocalExportSurfaceEntry}>(), emit = defineEmits<{close:[]}>();
const dialog = ref<InstanceType<typeof KdlDialog>>(), busy = ref(false);
const trigger = props.entry.trigger ?? props.entry.host.querySelector<HTMLElement>('[data-action="export"],button') ?? props.entry.host;
</script>
<template><KdlDialog ref="dialog" class="obs-dialog obs-anchored-dialog pilot-local-export-dialog" data-testid="pilot-local-export-dialog" title="导出本次观察" :host="entry.host" :trigger="trigger" variant="page" :before-close="() => !busy" :return-focus="entry.isCurrent()" initial-focus="[data-testid='export-back-workbench']" body-class="pilot-local-export-content" @close="emit('close')"><LocalExports :controller="entry.controller" :is-current="entry.isCurrent" @busy="busy=$event" @close="dialog?.close('back')"/></KdlDialog></template>
<style>.pilot-local-export-content{padding:0}.pilot-local-export-content .pilot-local-exports{box-sizing:border-box;flex:1;height:100%;min-height:0;overflow:hidden}</style>
