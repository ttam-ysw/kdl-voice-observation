<script setup lang="ts">
import { KdlBackButton, KdlButton, KdlIconButton } from '../ui/index.ts';

import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { OnlineObservationSession } from '../services/online-observation-controller.ts';
import type { LocalSnapshot, LocalRecordView } from '../local-contracts.ts';
import { runtimeKey } from '../runtime.ts';
import ObservationCaptureArea from './ObservationCaptureArea.vue';
import { studentCardTone } from '../cards/palette.ts';
import OnlineGuidance from './OnlineGuidance.vue';
import LocalInterview from './LocalInterview.vue';
import LocalTaskDialog from './LocalTaskDialog.vue';
import MessageButton from './MessageButton.vue';
import KdlPopover from '../ui/components/KdlPopover.vue';
import logo from '../../../frontend/assets/kdl-logo-hd.png';
const props = defineProps<{ session: OnlineObservationSession }>(), runtime = inject(runtimeKey)!;
const interview=ref<InstanceType<typeof LocalInterview>>(), menuTrigger=ref<HTMLElement>(), menu=ref<InstanceType<typeof KdlPopover>>();
const root = ref<HTMLElement>(), capture = ref<InstanceType<typeof ObservationCaptureArea>>(), guidance = ref<InstanceType<typeof OnlineGuidance>>();
const state = shallowRef(props.session.snapshot()), snapshot = shallowRef<LocalSnapshot>(props.session.controller.snapshot());
const phase = ref('unprepared'), interviewOpen = ref(false), externalLock = ref(false), guidanceLock = ref(false), endTrigger = ref<HTMLElement>(), endDialog = ref<InstanceType<typeof LocalTaskDialog>>();
let alive = true, unsubscribe: (() => void) | undefined, unsubscribeController: (() => void) | undefined;
const capturing = computed(() => ['starting', 'recording', 'saving'].includes(phase.value));
const busy = computed(() => capturing.value || interviewOpen.value || state.value.captureBusy || state.value.leaving);
const modal = computed(() => externalLock.value || guidanceLock.value || !!endTrigger.value || !!menuTrigger.value);
const players = computed(() => state.value.classroom.students.flatMap((student, index) => props.session.interview.ownedStudentIds?.includes(student.id) ? [{ ...student, tone: studentCardTone(index) }] : []));
const interviewStrategy = computed(() => { void state.value; return { ...props.session.interview }; });
const sharing = computed(() => state.value.sharing), attention = computed(() => !!state.value.syncError || !sharing.value.known || !!sharing.value.error || (sharing.value.pendingCount ?? 0) > 0 || (state.value.interviewPendingCount ?? 0) > 0);
const sharingSummary = computed(() => state.value.syncError || sharing.value.error ? '共享未完成 · 本机材料保留'
  : !sharing.value.known ? '采集共享状态待核对' : (sharing.value.pendingCount ?? 0) > 0 || (state.value.interviewPendingCount ?? 0) > 0 ? `待共享：${sharing.value.pendingCount || 0} 份采集、${state.value.interviewPendingCount ?? '未知'} 次访谈`
    : (sharing.value.awaitingLocalCount ?? 0) > 0 ? '有采集待本机保存核对' : `已共享 ${sharing.value.syncedCount ?? 0} 份采集` + (sharing.value.waitingTranscriptCount ? ` · ${sharing.value.waitingTranscriptCount} 份首次文字待补` : '') + (state.value.interviewPendingCount === null ? ' · 访谈待核对' : ' · 访谈已核对'));
function lock() { capture.value?.setLocked(modal.value || interviewOpen.value || state.value.readOnly || state.value.assignmentsChanged || snapshot.value.ended); }
function detail(id: string, trigger: HTMLElement, view: LocalRecordView = 'text') { if (!root.value) return; externalLock.value = true; lock(); runtime.readLocal(props.session.controller, id, trigger, root.value, () => {}, () => { externalLock.value = false; lock(); }, view); }
function settings(event:MouseEvent){if(!busy.value)menuTrigger.value=event.currentTarget as HTMLElement;}
async function openSettings(){const trigger=menuTrigger.value;if(!trigger||!root.value)return;if(await menu.value?.close()===false)return;externalLock.value=true;lock();runtime.openLocalPanel({kind:'settings',controller:props.session.controller,trigger,host:root.value,
  onClose() { externalLock.value = false; lock(); } }); }
function showFinish(event: MouseEvent) { if (busy.value) return; if (state.value.readOnly) { void props.session.leave(); return; } endTrigger.value = event.currentTarget as HTMLElement; lock(); }
function closeFinish() { endTrigger.value = undefined; lock(); }
async function finish() { if (busy.value) return; await endDialog.value?.close(() => { void props.session.leave(state.value.classroom.status !== 'open'); }); }
function messages(event: MouseEvent) { if (!busy.value) void props.session.controls.onMessages?.(event.currentTarget as HTMLElement, { beforeNavigate: () => props.session.leave() }); }
watch([modal, interviewOpen, () => state.value, () => snapshot.value], lock);
watch(guidance, value => props.session.bindGuidance(value ?? null));
onMounted(async () => {
  unsubscribe = props.session.subscribe(value => { if (alive) state.value = value; });
  unsubscribeController = props.session.controller.subscribe(value => { if (alive) snapshot.value = value; });
  props.session.bindWorkspace({ canReset: () => !busy.value && !modal.value, interrupt: async () => capture.value?.interrupt() });
  lock(); await nextTick(); root.value?.querySelector<HTMLElement>('[data-testid="back-workbench"]')?.focus({ preventScroll: true });
});
onBeforeUnmount(() => { alive = false; unsubscribe?.(); unsubscribeController?.(); props.session.bindWorkspace(null); props.session.bindGuidance(null); });
</script>
<template>
  <section class="online-observation-screen" data-testid="online-observation" data-renderer="vue" :data-class-state="state.classroom.status" :data-read-only="state.readOnly">
    <main ref="root" class="fusion-workspace m021-workspace fusion-compact-observation pilot-online-observation" data-testid="fusion-workspace">
      <header class="fusion-header">
        <KdlBackButton type="button"  data-testid="back-workbench" :label="state.readOnly?'返回课堂':'暂时退出'" :disabled="busy" @click="session.leave()"></KdlBackButton>
        <div class="online-brand"><img :src="logo" alt="KDL"><strong>智能观察</strong></div>
        <KdlButton type="button" class="fusion-finish" data-testid="finish-observation" :disabled="busy" @click="showFinish">完成本次观察</KdlButton>
        <KdlIconButton tone="blue" priority="quiet" type="button"  data-testid="demo-settings" label="课堂、共享与导出" :data-attention="attention||undefined" :disabled="busy" @click="settings">⋯</KdlIconButton>
        <MessageButton test-id="observation-messages" :disabled="busy" @click="messages" />
      </header>
      <div class="online-observation-state">
        <p v-show="state.showNotice" class="fusion-demo-notice" role="status" data-testid="online-observation-status">{{ state.notice }}</p>
        <KdlButton v-show="state.recovery" type="button"  data-testid="online-capture-recover" :disabled="state.captureBusy||state.recoveryBusy" @click="session.recover()">核对录音状态</KdlButton>
        <OnlineGuidance ref="guidance" :classroom="state.classroom" :controls="session.controls" :snapshot="snapshot" :cards="players" :recording="busy||externalLock||!!endTrigger" :notify="session.notify" :set-phase="session.setPhase" @lock="guidanceLock=$event" @review="(id,source)=>detail(id,source,'review')" @interview="interview?.openFrom($event)" />
      </div>
      <KdlPopover v-if="menuTrigger" ref="menu" title="课堂与共享" :trigger="menuTrigger" :before-close="()=>!state.syncBusy" @close="menuTrigger=undefined">
        <div class="online-material-sync" :data-attention="attention || (sharing.awaitingLocalCount??0)>0">
          <details class="online-capture-sharing" data-testid="online-capture-sharing" open><summary>{{ sharingSummary }}</summary>
            <p role="status" data-testid="online-material-sync-status">{{ !sharing.known ? '待同步数量尚未核对，本机原音保持保存。' : sharing.error ? `本机材料已保留，${sharing.pendingCount??'未知'} 份待同步。${sharing.error}` : `已共享 ${sharing.syncedCount??0} 份采集，${sharing.pendingCount??0} 份待同步；${sharing.waitingTranscriptCount??0} 份首次文字待补。` + (sharing.awaitingLocalCount?`${sharing.awaitingLocalCount} 份仍待本机保存核对。`:'') }}</p>
            <p role="status">{{ state.interviewPendingCount===null?'访谈共享状态待核对。':state.interviewPendingCount?`${state.interviewPendingCount} 次访谈仍有内容待共享，本机原音保留。`:'本机访谈共享已核对。' }}</p>
            <KdlButton v-if="!attention" type="button"  data-testid="online-material-sync-retry" :disabled="state.syncBusy||state.captureBusy" @click="session.sync()">重新核对与补传</KdlButton>
          </details>
          <KdlButton v-if="attention" type="button"  data-testid="online-material-sync-retry" :disabled="state.syncBusy||state.captureBusy" @click="session.sync()">补传</KdlButton>
        </div>
<KdlButton data-testid="online-observation-settings" @click="openSettings">课堂设置与导出</KdlButton></KdlPopover>
      <LocalInterview ref="interview" hidden-entry :controller="session.controller" :class-id="state.classroom.id" :owner="session.account.id" :host="root" :locked="capturing||externalLock||guidanceLock||!!endTrigger" :strategy="interviewStrategy" @opened="interviewOpen=$event" />
      <div class="fusion-layout"><section class="fusion-content pilot-online-recording-surface"><div class="m021-workspace fusion-original" data-fixed data-testid="m021-workspace"><ObservationCaptureArea ref="capture" :observation="session.controller.observation" :analysis-records="[...snapshot.records,...(snapshot.sourceRecords??[])]" :host="root" @phase="phase=$event" @detail="detail" @lock="externalLock=$event;lock()" /></div></section></div>
      <LocalTaskDialog v-if="endTrigger&&root" ref="endDialog" :host="root" :trigger="endTrigger" title="完成本次个人观察" test-id="fusion-dialog" @close="closeFinish"><div class="fusion-dialog-body"><p>{{ state.classroom.status==='open'?'课堂仍然开放。现在可以暂时退出，之后点击 GO 继续观察。':'完成后不能重新开始个人观察。已有原音和待处理材料会保留。' }}</p><KdlButton tone="blue" priority="primary" type="button"  data-testid="online-finish-confirm" :disabled="busy" @click="finish">{{ state.classroom.status==='open'?'暂时退出':'确认完成' }}</KdlButton></div></LocalTaskDialog>
    </main>
  </section>
</template>
<style scoped>
.pilot-online-observation .fusion-header>.online-brand{display:flex;align-items:center;gap:4px;min-width:0;flex:1;font-size:12px;padding:0}.pilot-online-observation .fusion-header>.online-brand img{width:45px;height:32px;object-fit:contain}.pilot-online-observation .fusion-header>.online-brand strong{font-size:12px}.pilot-online-recording-surface{min-height:0}
.pilot-online-observation{display:flex;flex-direction:column;height:100%;min-height:0}.online-observation-state{flex:none}.online-observation-state:deep(.online-guidance){display:block;min-height:0;padding:0;background:transparent;border:0}.fusion-header [data-attention=true]::after{content:'';position:absolute;right:7px;top:7px;width:6px;height:6px;border-radius:50%;background:#c93430}.online-material-sync{font-size:12px;line-height:1.6;max-height:45dvh;overflow:auto}.online-material-sync details>summary{font-weight:600}.fusion-header{gap:3px}.fusion-header>.fusion-finish{font-size:11px;padding:6px;min-width:0}.fusion-header>.online-brand img{width:45px;height:32px}.fusion-header>.online-brand strong{font-size:12px}.fusion-header>:deep([data-message-button]){flex:none}
</style>
<style scoped>@media(max-width:350px){.pilot-online-observation .fusion-header>.online-brand strong{display:none}}</style>
<style scoped src="./observation-workspace.css"></style>
