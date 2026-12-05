<script setup lang="ts">
import { computed, inject, onBeforeUnmount, provide, ref } from 'vue';
import { useRoute, useRouter } from '#app';
import { KdlLink } from '../src/ui/index.ts';
import PilotApp from '../src/App.vue';
import { returnWorkspaceKey } from './utils/return-workspace.ts';
import BrowserMaintenance from '../src/components/BrowserMaintenance.vue';
import { browserMaintenanceKey, browserMaintenanceBootKey } from '../src/services/browser-maintenance-control.ts';

const route = useRoute(), router = useRouter();
const maintenance = inject(browserMaintenanceKey), maintenanceBlocked = inject(browserMaintenanceBootKey, false);
const pilotApp = ref<InstanceType<typeof PilotApp>>();
// Guard before NuxtPage unmounts the card scene or a page with unsaved work.
let historyPosition = typeof history !== 'undefined' ? Number(history.state?.position ?? 0) : 0;
const removeGuard = router.beforeEach(to => {
  const nextPosition = typeof history !== 'undefined' ? Number(history.state?.position ?? historyPosition) : historyPosition;
  const direction = nextPosition === historyPosition ? undefined : nextPosition < historyPosition ? -1 : 1;
  return pilotApp.value?.guardRoute(to.path, direction) ?? true;
});
const removeAfter = router.afterEach((_to, _from, failure) => {
  if (failure) pilotApp.value?.cancelNavigationMotion();
  else historyPosition = Number(history.state?.position ?? historyPosition);
});
onBeforeUnmount(() => { removeGuard(); removeAfter(); });
const returnPath = ref('/');
provide(returnWorkspaceKey, returnPath);
const sampleVisible = computed(() => route.query.compatibility === '1' && route.path !== '/recovery');
function accepted(path: string) { if (path !== '/recovery') returnPath.value = path; }
function navigate(path: string, options?: { replace?: boolean }) {
  const target = { path, query: route.query.compatibility === '1' ? { compatibility: '1' } : {} };
  return options?.replace ? router.replace(target) : router.push(target);
}
</script>

<template>
  <main class="nuxt-preview-device" data-testid="preview-device">
    <div class="nuxt-preview-label" aria-hidden="true"><strong data-preview-role>KDL · 手机预览</strong><span>手机界面 · 390 × 844</span></div>
    <div class="nuxt-preview-phone" data-testid="preview-phone">
      <div id="app" class="fusion-phone-app" :data-nuxt-route="route.path">
        <BrowserMaintenance v-if="maintenanceBlocked && maintenance" :control="maintenance" />
        <PilotApp v-else ref="pilotApp" :route-path="route.path" @navigate="navigate" @route-accepted="accepted"><NuxtPage /></PilotApp>
        <nav v-if="!maintenanceBlocked" class="nuxt-route-support" :hidden="!sampleVisible" aria-label="采集保存状态" data-testid="nuxt-route-index">
          <NuxtLink v-slot="{href,navigate:follow}" to="/recovery?compatibility=1" custom><KdlLink :href="href||'/app/recovery?compatibility=1'" data-testid="nuxt-open-recovery" @click="follow">查看保存状态</KdlLink></NuxtLink>
        </nav>
      </div>
    </div>
  </main>
</template>
