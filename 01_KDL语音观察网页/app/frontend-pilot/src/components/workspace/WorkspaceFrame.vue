<script setup lang="ts">
import { computed } from 'vue';
import { KdlBackButton, KdlButton, KdlNotice, KdlPageFrame, KdlPageHeader, KdlTaskTabs } from '../../ui/index.ts';
import type { KdlTaskTab } from '../../ui/types.ts';
import logo from '../../../../frontend/assets/kdl-logo-hd.png';
import MessageButton from '../MessageButton.vue';
import { useWorkspace } from '../../workspace.ts';
const props = defineProps<{ title?: string; caption?: string; back?: boolean; backLabel?: string; destinations?: boolean; section?: string; hideRefresh?: boolean; compact?: boolean }>();
const emit = defineEmits<{ back: [] }>();
const workspace = useWorkspace();
const destination = computed(() => workspace.route.value.kind === 'home' ? 'home' : 'management');
const destinationsList: KdlTaskTab<'home'|'management'>[] = [
  { id:'home',label:'课堂工作台',tone:'green',testId:'online-tab-local' },
  { id:'management',label:'在线课堂管理',tone:'blue',testId:'online-tab-classes' },
];
function choose(value:'home'|'management') { void workspace.navigate(value === 'home' ? '/' : '/management'); }
</script>
<template>
  <KdlPageFrame class="kdl-workspace-frame online-classroom-hub" data-testid="pilot-shell" :data-section="section" :data-compact="compact||undefined">
    <template #header>
      <KdlPageHeader v-if="!compact" class="kdl-workspace-brand">
        <div class="kdl-workspace-brand-content"><img :src="logo" alt="KDL"><strong>智能工作台</strong></div>
        <template #trailing><MessageButton :disabled="workspace.runtime.preparing.value" @click="workspace.open('messages', $event.currentTarget as HTMLElement)"/></template>
      </KdlPageHeader>
      <KdlTaskTabs v-if="destinations && workspace.store.isAdmin" class="kdl-workspace-destinations" :model-value="destination" :items="destinationsList" navigation label="管理端工作区域" @update:model-value="choose"/>
      <KdlPageHeader v-if="props.title" :title="title" :caption="caption ?? (workspace.store.member?.displayName || '') + ' · ' + (workspace.store.isAdmin ? '管理员' : '观察员')">
        <template v-if="back" #leading><KdlBackButton :label="backLabel ?? '返回课堂列表'" data-testid="online-back-list" @click="emit('back')"/></template>
        <template v-if="compact||!hideRefresh||$slots.actions" #trailing><slot name="actions"/><MessageButton v-if="compact" :disabled="workspace.runtime.preparing.value" @click="workspace.open('messages', $event.currentTarget as HTMLElement)"/><KdlButton v-if="!hideRefresh" :busy="workspace.store.loading" busy-label="更新中" data-testid="online-refresh" @click="workspace.refreshWorkspace">刷新</KdlButton></template>
      </KdlPageHeader>
      <KdlNotice v-if="workspace.routeError.value" state="error" class="kdl-workspace-notice" data-testid="workspace-route-error">{{workspace.routeError.value}}</KdlNotice>
      <KdlNotice v-if="workspace.store.error || workspace.runtime.fault.value || workspace.local.error" state="error" class="kdl-workspace-notice">{{workspace.store.error || workspace.runtime.fault.value || workspace.local.error}}</KdlNotice>
    </template>
    <slot/>
  </KdlPageFrame>
</template>
<style scoped>
.kdl-workspace-frame{width:100%;height:100%;max-width:430px;margin:auto;overflow:hidden}.kdl-workspace-brand{flex:none}.kdl-workspace-brand-content{display:flex;align-items:center;gap:12px;min-width:0}.kdl-workspace-brand-content img{display:block;flex:none;width:72px;height:34px;object-fit:contain}.kdl-workspace-brand-content strong{font-size:16px;line-height:1.4}.kdl-workspace-notice{margin:6px var(--kdl-ui-page-inset);max-height:80px;overflow:auto}
.kdl-workspace-destinations{margin-inline:var(--kdl-ui-page-inset)}
</style>
