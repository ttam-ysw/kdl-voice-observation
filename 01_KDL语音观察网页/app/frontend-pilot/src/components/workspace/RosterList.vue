<script setup lang="ts">
import { KdlActionBar, KdlButton, KdlEmptyState, KdlInfoCard, KdlScrollRegion, KdlStatus } from '../../ui/index.ts';
import { useWorkspace } from '../../workspace.ts';
import WorkspaceFrame from './WorkspaceFrame.vue';
const workspace = useWorkspace();
</script>
<template>
  <WorkspaceFrame title="学生名单" back @back="workspace.back">
    <main class="kdl-roster-content">
      <KdlActionBar label="名单操作"><KdlButton tone="green" priority="primary" data-testid="online-new-roster" @click="workspace.open('roster', $event.currentTarget as HTMLElement)">＋ 新建班级名单</KdlButton></KdlActionBar>
      <KdlScrollRegion label="班级名单" class="kdl-roster-list">
        <KdlInfoCard v-for="roster in workspace.store.workspace?.rosters" :key="roster.id">
          <h2>{{ roster.schoolName }} · {{ roster.className }}</h2>
          <KdlStatus>{{ roster.students.length }}位学生 · 名单版本{{ roster.version }}</KdlStatus>
          <KdlButton :data-testid="'online-roster-' + roster.id" @click="workspace.open('roster', $event.currentTarget as HTMLElement, roster)">查看与编辑</KdlButton>
        </KdlInfoCard>
        <KdlEmptyState v-if="!workspace.store.workspace?.rosters.length && !workspace.store.loading" title="尚无学生名单" detail="新建班级名单后，可以在课堂中选择观察对象。" />
      </KdlScrollRegion>
    </main>
  </WorkspaceFrame>
</template>
<style scoped>.kdl-roster-content{display:flex;flex:1;flex-direction:column;gap:12px;min-height:0;min-width:0;padding:8px var(--kdl-ui-page-inset) 12px;overflow:hidden}.kdl-roster-list{display:flex;flex-direction:column;gap:12px;overflow-x:hidden}.kdl-roster-list>*{flex:none}</style>
