<script setup lang="ts">
import { computed, inject } from 'vue';
import { useRoute } from '#app';
import { KdlLink } from '../../src/ui/index.ts';
import { runtimeKey } from '../../src/runtime.ts';
import { useObservationStore } from '../../src/stores/observation.ts';
import { returnWorkspaceKey } from '../utils/return-workspace.ts';

const runtime = inject(runtimeKey);
if (!runtime) throw new Error('采集服务尚未就绪，请重新打开工作台。');
const observation = useObservationStore();
const route = useRoute();
const returnWorkspace = inject(returnWorkspaceKey);
const returnPath = computed(() => (returnWorkspace?.value ?? '/') + (route.query.compatibility === '1' ? '?compatibility=1' : ''));
const syncState = computed(() => {
  if (!observation.sharing.known || observation.sharing.pendingCount == null) return '尚未核对';
  return observation.sharing.pendingCount > 0 ? `${observation.sharing.pendingCount} 项待同步` : '当前无待同步项目';
});
</script>

<template>
  <section class="online-classroom-hub pilot-shell nuxt-recovery-page" data-testid="nuxt-route-recovery">
    <header class="online-heading"><div><h1>采集保存状态</h1><p class="online-caption">课堂页面仍保留在原处</p></div></header>
    <main class="pilot-content">
      <p class="online-caption">返回课堂后可继续查看记录、检查保存结果或结束录音。</p>
      <dl class="nuxt-recovery-status">
        <div><dt>在线观察页面</dt><dd>{{ runtime.view.value === 'recording' ? '已经打开' : '尚未打开' }}</dd></div>
        <div><dt>在线录音</dt><dd data-testid="nuxt-capture-state" :data-recording="observation.recording">{{ observation.recording ? '正在录音，请返回原页面结束并保存' : '当前未收到正在录音状态' }}</dd></div>
        <div><dt>在线同步</dt><dd data-testid="nuxt-sync-state">{{ syncState }}</dd></div>
      </dl>
      <p class="online-caption">未核对的内容请返回课堂检查。同步状态不表示所有原音已经完整保存。</p>
      <p v-if="runtime.fault.value" class="online-error" role="alert">{{ runtime.fault.value }}</p>
      <NuxtLink v-slot="{href,navigate}" :to="returnPath" custom><KdlLink :href="href||'/app/'" tone="green" priority="primary" data-testid="nuxt-return-workspace" @click="navigate">返回课堂</KdlLink></NuxtLink>
    </main>
  </section>
</template>
