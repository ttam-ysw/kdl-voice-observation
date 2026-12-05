<script setup lang="ts">
import { KdlButton } from '../../ui/index.ts';

import { useWorkspace } from '../../workspace.ts';
import WorkspaceFrame from './WorkspaceFrame.vue';
import ClassroomHome from './ClassroomHome.vue';
import OnlineClassList from './OnlineClassList.vue';
import RosterList from './RosterList.vue';
import AccountList from './AccountList.vue';
import OnlineClassroomPage from './OnlineClassroomPage.vue';
import TgmdPage from '../tgmd/TgmdPage.vue';
const workspace = useWorkspace(), route = workspace.route;
</script>
<template>
  <ClassroomHome v-if="route.kind === 'home'" />
  <TgmdPage v-else-if="route.kind === 'tgmd' && workspace.store.member" :key="workspace.store.member.id" :member-id="workspace.store.member.id" :member-name="workspace.store.member.displayName" :classroom-rosters="workspace.store.workspace?.rosters ?? []" @back="workspace.back" />
  <OnlineClassList v-else-if="route.kind === 'management' && workspace.store.isAdmin" />
  <RosterList v-else-if="route.kind === 'rosters' && workspace.store.isAdmin" />
  <AccountList v-else-if="route.kind === 'accounts' && workspace.store.isAdmin" />
  <OnlineClassroomPage v-else-if="route.kind === 'classroom'" :key="route.id" />
  <WorkspaceFrame v-else :title="route.kind === 'local' ? '本地课堂' : route.kind === 'recovery' ? '采集保存状态' : '页面尚未打开'" back @back="workspace.back"><main class="pilot-content"><p v-if="!workspace.routeError.value" class="online-caption" :role="route.kind === 'missing' ? 'alert' : 'status'">{{ route.kind === 'missing' ? '没有找到这个页面，请返回课堂列表。' : !workspace.ready.value || workspace.loadingRoute.value ? '正在核对课堂与账号…' : '请返回课堂列表检查当前入口。' }}</p><KdlButton  data-testid="workspace-return-home" @click="workspace.navigate('/')">返回课堂列表</KdlButton></main></WorkspaceFrame>
</template>
