<script setup lang="ts">
import { KdlActionBar, KdlButton, KdlEmptyState, KdlInfoCard, KdlLink, KdlScrollRegion, KdlStatus } from '../../ui/index.ts';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { stateNames } from '../../contracts.ts';
import { useWorkspace } from '../../workspace.ts';
import WorkspaceFrame from './WorkspaceFrame.vue';
import PasswordLogin from './PasswordLogin.vue';
import { createHttpTransport } from '../../services/http-transport.ts';
const workspace = useWorkspace(), list = ref<InstanceType<typeof KdlScrollRegion>>();
const signingOut = ref(false);
async function logout() {
  if (signingOut.value || workspace.store.writing || workspace.local.writing) return;
  signingOut.value = true;
  try {
    const transport = createHttpTransport(), session = await transport.request({ path: '/api/online/session' });
    const value = session.value;
    if (!session.ok || !value || typeof value !== 'object' || !('csrfToken' in value) || typeof value.csrfToken !== 'string') throw Error();
    const result = await transport.request({ path: '/api/auth/logout', json: {}, csrfToken: () => value.csrfToken as string });
    if (!result.ok) throw Error();
    window.location.replace('/app/');
  } catch { workspace.routeError.value = '退出尚未确认，请刷新核对。'; signingOut.value = false; }
}
const classes = computed(() => [...(workspace.store.workspace?.classes ?? [])].sort((a, b) => Number(b.visibility === 'public') - Number(a.visibility === 'public') || b.plannedStartAt.localeCompare(a.plannedStartAt)));
const entries = computed(() => [...classes.value.map(item => ({ source: 'online' as const, id: item.id, title: item.title, date: item.plannedStartAt, priority: item.visibility === 'public' ? 0 : 1, online: item, local: undefined })), ...workspace.local.metadata.classes.map(item => ({ source: 'local' as const, id: item.id, title: item.title, date: item.createdAt, priority: 2, local: item, online: undefined }))].sort((a, b) => a.priority - b.priority || b.date.localeCompare(a.date)));
const localStateNames = { draft: '准备中', ongoing: '进行中', ended: '已结束', unknown: '状态待核对' };
onMounted(() => { const element = list.value?.getElement(); if (element) element.scrollTop = workspace.scrollPosition('home'); });
onBeforeUnmount(() => workspace.rememberScroll('home', list.value?.getElement()?.scrollTop ?? 0));
</script>
<template>
  <PasswordLogin v-if="!workspace.store.member && !workspace.store.loading" />
  <WorkspaceFrame v-else destinations>
    <main class="kdl-workbench-content">
      <KdlActionBar label="课堂与测评操作"><KdlButton :disabled="workspace.local.loading || workspace.local.writing || !workspace.store.member" data-testid="pilot-create-local" @click="workspace.open('local', $event.currentTarget as HTMLElement)">＋ 创建</KdlButton><KdlButton tone="green" :disabled="!workspace.store.member" data-testid="pilot-tgmd" @click="workspace.navigate('/tgmd')">TGMD 测评</KdlButton><KdlButton tone="blue" :disabled="workspace.local.loading || workspace.local.writing || !workspace.store.member" data-testid="pilot-candidates" @click="workspace.open('candidates', $event.currentTarget as HTMLElement)">对象</KdlButton></KdlActionBar>
      <KdlScrollRegion ref="list" class="kdl-class-list" label="课堂列表" data-testid="pilot-class-list">
        <KdlInfoCard v-for="item in entries" :key="item.source + ':' + item.id" interactive :tone="item.source==='online'?'green':'red'" class="pilot-class-tile" :data-source="item.source" :data-testid="item.source === 'local' ? 'pilot-local-' + item.id : 'online-card-' + item.id" @click="item.source === 'local' ? workspace.selectLocal(item.id,$event.currentTarget as HTMLElement) : workspace.select(item.id,false,$event.currentTarget as HTMLElement)">
          <span class="kdl-class-source"><svg v-if="item.source==='online'" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 17a4 4 0 0 1 6 0"/><circle cx="12" cy="20" r=".7"/></svg><svg v-else viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/></svg>{{item.source==='online'?'在线课堂':'本地课堂'}}</span>
          <h2>{{item.title}}</h2>
          <KdlStatus :state="item.source==='local'&&!workspace.local.statuses[item.id]?'unknown':'normal'">{{ item.online ? stateNames[item.online.status] + ' · ' + (item.online.joined ? '已加入' : item.online.canJoin ? '可加入' : '仅受邀') : localStateNames[workspace.local.statuses[item.id] || 'unknown'] + ' · 本机保存' }}</KdlStatus>
        </KdlInfoCard>
        <KdlEmptyState v-if="!entries.length && !workspace.store.loading && !workspace.local.loading" title="还没有课堂" detail="创建本地课堂，或从消息接受在线课堂邀请。"/>
      </KdlScrollRegion>
      <KdlActionBar label="刷新与账号" align="start"><KdlButton :disabled="workspace.store.loading || workspace.local.loading" data-testid="online-refresh-home" @click="workspace.refreshWorkspace">刷新课堂</KdlButton><KdlLink tone="red" priority="quiet" size="sm" href="/legacy.html">打开原版</KdlLink><KdlButton priority="quiet" size="sm" :busy="signingOut" :disabled="workspace.store.writing || workspace.local.writing" data-testid="teacher-logout" @click="logout">退出登录</KdlButton></KdlActionBar>
    </main>
  </WorkspaceFrame>
</template>
<style scoped>
.kdl-workbench-content{display:flex;flex:1;min-height:0;flex-direction:column;gap:12px;padding:8px var(--kdl-ui-page-inset) 12px;overflow:hidden}.kdl-class-list{display:flex;flex-direction:column;gap:12px;overflow-x:hidden}.kdl-class-list>*{flex:none}.kdl-class-source{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600}.kdl-class-source svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7}.kdl-workspace-legacy{align-self:center;padding:10px 6px;color:var(--kdl-ui-red);font-size:12px;text-decoration:none}
</style>
