<script setup lang="ts">
withDefaults(defineProps<{ title?: string; detail?: string }>(), { title: '暂无内容' });
</script>
<template><div class="kdl-empty-state" data-kdl-ui="empty"><strong>{{ title }}</strong><p v-if="detail">{{ detail }}</p><slot /><div v-if="$slots.actions" class="kdl-empty-state__actions"><slot name="actions" /></div></div></template>
<style scoped>.kdl-empty-state{box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-inline-size:0;padding:24px 16px;text-align:center;color:var(--kdl-ui-muted);font:400 var(--kdl-ui-text-sm)/1.6 var(--kdl-ui-font);overflow-wrap:anywhere}.kdl-empty-state>strong{color:var(--kdl-ui-ink);font-size:var(--kdl-ui-text-md)}.kdl-empty-state>p{margin:0}.kdl-empty-state__actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}</style>
