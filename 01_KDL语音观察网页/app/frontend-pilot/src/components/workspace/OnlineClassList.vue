<script setup lang="ts">
import { KdlActionBar, KdlButton, KdlEmptyState, KdlInfoCard, KdlLink, KdlScrollRegion, KdlStatus } from '../../ui/index.ts';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { stateNames } from '../../contracts.ts';
import { useWorkspace } from '../../workspace.ts';
import WorkspaceFrame from './WorkspaceFrame.vue';
const workspace = useWorkspace(), list = ref<InstanceType<typeof KdlScrollRegion>>();
const classes = computed(() => [...(workspace.store.workspace?.classes ?? [])].sort((a, b) => Number(b.visibility === 'public') - Number(a.visibility === 'public') || b.plannedStartAt.localeCompare(a.plannedStartAt)));
const asTime = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
onMounted(() => { const element=list.value?.getElement(); if(element) element.scrollTop=workspace.scrollPosition('management'); });
onBeforeUnmount(() => workspace.rememberScroll('management', list.value?.getElement()?.scrollTop ?? 0));
</script>
<template>
  <WorkspaceFrame title="在线课堂管理" destinations>
    <main class="kdl-management-content">
      <KdlActionBar class="kdl-management-tools" layout="two-column" label="在线课堂管理工具"><KdlButton tone="green" priority="primary" class="kdl-create-class" data-testid="online-create-class" :disabled="!workspace.store.workspace?.rosters.length" @click="workspace.open('class', $event.currentTarget as HTMLElement)">＋ 创建课堂</KdlButton><KdlButton data-testid="online-rosters" @click="workspace.navigate('/rosters')">课堂名单</KdlButton><KdlButton tone="blue" data-testid="online-accounts" @click="workspace.navigate('/accounts')">账号管理</KdlButton></KdlActionBar>
      <KdlScrollRegion ref="list" class="kdl-management-list" label="在线课堂" data-testid="pilot-class-list">
        <KdlInfoCard v-for="item in classes" :key="item.id" class="pilot-class-tile" data-source="online" tone="green">
          <span class="kdl-class-source"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 17a4 4 0 0 1 6 0"/></svg>在线课堂</span><h2>{{item.title}}</h2>
          <KdlStatus>{{stateNames[item.status]}} · {{item.memberCount}}位成员</KdlStatus><p class="kdl-class-time">{{asTime(item.plannedStartAt)}} — {{asTime(item.plannedEndAt)}}</p>
          <KdlActionBar label="管理此课堂"><KdlButton tone="green" priority="primary" :data-testid="'online-open-'+item.id" @click="workspace.select(item.id,true,$event.currentTarget as HTMLElement)">管理课堂</KdlButton></KdlActionBar>
        </KdlInfoCard>
        <KdlEmptyState v-if="!classes.length && !workspace.store.loading" title="还没有在线课堂" detail="先准备学生名单，再创建在线课堂。"/>
      </KdlScrollRegion>
      <KdlActionBar label="兼容入口" align="start"><KdlLink tone="red" priority="quiet" size="sm" href="/legacy.html">打开原版</KdlLink></KdlActionBar>
    </main>
  </WorkspaceFrame>
</template>
<style scoped>
.kdl-management-content{display:flex;flex:1;min-height:0;flex-direction:column;gap:12px;padding:8px var(--kdl-ui-page-inset) 12px;overflow:hidden}.kdl-management-tools>.kdl-create-class{grid-column:1/-1}.kdl-management-list{display:flex;flex-direction:column;gap:12px;overflow-x:hidden}.kdl-management-list>*{flex:none}.kdl-class-source{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600}.kdl-class-source svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7}.kdl-class-time{font-size:12px;color:var(--kdl-ui-muted);line-height:1.5}.kdl-workspace-legacy{align-self:center;padding:10px 6px;color:var(--kdl-ui-red);font-size:12px;text-decoration:none}
</style>
