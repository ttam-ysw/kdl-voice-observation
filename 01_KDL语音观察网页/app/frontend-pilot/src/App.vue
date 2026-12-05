<script setup lang="ts">
import { defineAsyncComponent, inject, onBeforeUnmount, onMounted, provide, ref } from 'vue';
import { createRuntime, runtimeKey } from './runtime.ts';
import { createWorkspace, workspaceKey } from './workspace.ts';
import type { NavigateOptions } from './workspace.ts';
import { installFusionTouch } from './adapters.ts';
import { useLocalPanelStore } from './stores/local-panel.ts';
import WorkspacePage from './components/workspace/WorkspacePage.vue';
import LocalClassroom from './components/LocalClassroom.vue';
import LocalClassEditor from './components/LocalClassEditor.vue';
import CandidateEditor from './components/CandidateEditor.vue';
import LocalSettings from './components/LocalSettings.vue';
import LocalReview from './components/LocalReview.vue';
import LocalProgress from './components/LocalProgress.vue';
import MaterialReader from './components/MaterialReader.vue';
import LocalRecordDetail from './components/LocalRecordDetail.vue';
import ClassEditor from './components/ClassEditor.vue';
import RosterEditor from './components/RosterEditor.vue';
import AssignmentDialog from './components/AssignmentDialog.vue';
import ActionDialog from './components/ActionDialog.vue';
import MessagesDialog from './components/MessagesDialog.vue';
import OnlineObservationWorkspace from './components/OnlineObservationWorkspace.vue';
import LocalExportPortal from './components/LocalExportPortal.vue';
import { localExportSurfacesKey } from './services/local-export-surfaces.ts';
import KdlDialogHost from './ui/components/KdlDialogHost.vue';

const props = defineProps<{ routePath?: string }>();
const DevUi=import.meta.env.DEV?defineAsyncComponent(()=>import('./ui/UiExamples.vue')):undefined;
const showDevUi=ref(import.meta.env.DEV&&typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('ui')==='components');
const emit = defineEmits<{ navigate: [path: string, options?: NavigateOptions]; routeAccepted: [path: string] }>();
const providedRuntime = inject(runtimeKey, undefined), runtime = providedRuntime ?? createRuntime();
provide(runtimeKey, runtime);
provide(localExportSurfacesKey, runtime.localExportSurfaces);
const workspace = createWorkspace({ runtime, routePath: () => props.routePath, emitNavigate: (path, options) => emit('navigate', path, options), onRouteAccepted: path => emit('routeAccepted', path) });
provide(workspaceKey, workspace);
const { store, local, modal } = workspace, localPanels = useLocalPanelStore();
function guardRoute(pathname: string, direction?: 1 | -1) { const allowed = workspace.checkRoute(pathname); if (allowed) workspace.prepareRouteMotion(pathname, direction); return allowed; }
defineExpose({ guardRoute, cancelNavigationMotion: workspace.cancelNavigationMotion });
const recorderHost = ref<HTMLElement>(), overlays = ref<HTMLElement>();
let stopTouch: (() => void) | undefined;
const suspend = () => runtime.suspend(), focus = () => runtime.readiness();
const visibility = () => { if (document.hidden) suspend(); else focus(); };
onMounted(async () => {
  stopTouch = installFusionTouch(); runtime.attach(recorderHost.value!, overlays.value!);
  window.addEventListener('pagehide', suspend); window.addEventListener('focus', focus); document.addEventListener('visibilitychange', visibility);
  await workspace.start();
});
onBeforeUnmount(() => {
  stopTouch?.(); workspace.stop(); if (!providedRuntime) runtime.destroy();
  window.removeEventListener('pagehide', suspend); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', visibility);
});
</script>

<template>
  <div class="workspace-route-content" :hidden="!workspace.showPage.value" v-show="workspace.showPage.value">
    <slot><WorkspacePage /></slot>
  </div>
  <!-- The acquisition host is an application sibling of the actual routed page. -->
  <div class="nuxt-persistent-workspace" data-testid="nuxt-stable-workspace">
    <LocalExportPortal :surfaces="runtime.localExportSurfaces" />
    <section ref="recorderHost" :hidden="!workspace.showOnlineRecorder.value" :inert="!workspace.showOnlineRecorder.value" v-show="workspace.showOnlineRecorder.value" class="pilot-recorder-host" data-testid="pilot-recorder-host"><OnlineObservationWorkspace v-if="runtime.onlineSession.value" :key="runtime.onlineSession.value.sessionId" :session="runtime.onlineSession.value" /></section>
    <div v-if="local.selectedId && store.member" class="workspace-local-content" :hidden="!workspace.showLocalClassroom.value" :inert="!workspace.showLocalClassroom.value" v-show="workspace.showLocalClassroom.value" data-testid="pilot-local-host"><LocalClassroom :key="store.member.id + ':' + local.selectedId" :member-id="store.member.id" :class-id="local.selectedId" @back="workspace.localBack" /></div>
    <LocalSettings v-if="localPanels.selection?.kind === 'settings'" :key="localPanels.sequence" :selection="localPanels.selection" @close="runtime.closeLocalPanel" />
    <LocalReview v-if="localPanels.selection?.kind === 'review'" :key="localPanels.sequence" :selection="localPanels.selection" @close="runtime.closeLocalPanel" />
    <LocalProgress v-if="localPanels.selection?.kind === 'progress'" :key="localPanels.sequence" :selection="localPanels.selection" @close="runtime.closeLocalPanel" />
    <section ref="overlays" class="online-classroom-hub pilot-overlays"><MaterialReader v-if="runtime.selection.value" :selection="runtime.selection.value" @close="runtime.clearReader" /><LocalRecordDetail v-if="runtime.localDetail.value" :selection="runtime.localDetail.value" @close="runtime.closeLocal" /></section>
  </div>
  <p v-if="!workspace.showPage.value && workspace.routeError.value" class="online-error workspace-navigation-notice" role="alert" data-testid="workspace-route-error">{{ workspace.routeError.value }}</p>
  <LocalClassEditor v-if="modal?.kind === 'local'" :trigger="modal.trigger" @close="workspace.saved" @saved="workspace.savedLocal" />
  <CandidateEditor v-if="modal?.kind === 'candidates'" :trigger="modal.trigger" @close="workspace.saved" @saved="workspace.saved" />
  <ClassEditor v-if="modal?.kind === 'class'" :classroom="modal.classroom" :trigger="modal.trigger" @close="workspace.saved" @saved="workspace.savedClass" />
  <RosterEditor v-else-if="modal?.kind === 'roster'" :roster="modal.roster" :trigger="modal.trigger" @close="workspace.saved" @saved="workspace.saved" />
  <AssignmentDialog v-else-if="store.selected && modal && ['claim', 'allocate', 'delegated'].includes(modal.kind)" :classroom="store.selected" :allocate="modal.kind === 'allocate'" :delegated="modal.kind === 'delegated'" :trigger="modal.trigger" @close="workspace.saved" @saved="workspace.saved" />
  <MessagesDialog v-else-if="modal?.kind === 'messages'" :trigger="modal.trigger" :navigation-error="workspace.messageError.value" @close="workspace.saved" @open="workspace.messageOpen" @open-tgmd="workspace.messageOpenTgmd" />
  <ActionDialog v-else-if="modal && ['invite', 'closeClass', 'complete', 'account'].includes(modal.kind)" :kind="modal.kind as 'invite' | 'closeClass' | 'complete' | 'account'" :classroom="store.selected ?? undefined" :account="'account' in modal ? modal.account : undefined" :trigger="modal.trigger" @close="workspace.saved" @saved="workspace.saved" />
  <KdlDialogHost />
  <component :is="DevUi" v-if="showDevUi&&DevUi" @close="showDevUi=false" />
</template>

<style>
.workspace-route-content,.workspace-local-content{display:contents}
.workspace-route-content[hidden],.workspace-local-content[hidden]{display:none!important}
.workspace-navigation-notice{position:absolute;top:8px;left:12px;right:12px;z-index:900;margin:0;padding:10px;border-radius:12px;background:#fff1ed;font-size:13px;line-height:1.5}
/* The retained Vite entry uses this same persistent application host. */
.nuxt-persistent-workspace{display:contents}
</style>
