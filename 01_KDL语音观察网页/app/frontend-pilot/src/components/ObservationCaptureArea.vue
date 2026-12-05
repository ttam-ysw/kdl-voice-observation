<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import ObservationRecorder from './ObservationRecorder.vue';
import ObservationRecordCard from './ObservationRecordCard.vue';
import ObservationPendingEditor from './ObservationPendingEditor.vue';
import type { LocalRecord, LocalRecordView } from '../local-contracts.ts';
import type { ObservationCardModel, ObservationControllerPort, ObservationPending, ObservationViewSnapshot } from '../services/observation-view.ts';
import type { PigmentSnapshot } from '../services/observation-paint.ts';
const props = defineProps<{ observation: ObservationControllerPort; analysisRecords?: LocalRecord[]; host?: HTMLElement; locked?: boolean }>();
const emit = defineEmits<{ phase: [phase: string]; detail: [id: string, trigger: HTMLElement, view?: LocalRecordView]; lock: [value: boolean] }>();
const root = ref<HTMLElement>(), list = ref<HTMLElement>(), recorder = ref<InstanceType<typeof ObservationRecorder>>(), paintSpace = ref<HTMLElement>();
const state = shallowRef<ObservationViewSnapshot>(props.observation.snapshot()), notice = ref(''), live = ref(''), phase = ref('unprepared'), externalLock = ref(false), externalPreparationLock = ref(false);
const editor = shallowRef<{ item: ObservationPending; mode: 'manual' | 'retry'; trigger: HTMLElement }>(), recoveryBusy = ref(''), recoveryError = ref('');
const spaceVisible = ref(false), spaceHeight = ref('0px');
let readingLatest = true;
let initialListSize: ResizeObserver | undefined;
const splashes = new Map<string, PigmentSnapshot | null>(), heights = new Map<string, string>();
let pendingSplash: PigmentSnapshot | null = null, unsubscribe: (() => void) | undefined, interruptSubscription: (() => void) | undefined, alive = true, spaceFrame = 0, scrollFrame = 0, spaceAnimation: Animation | null = null;
const quiet = new Set(['正在读取原音…', '正在播放原音', '播放已暂停', '播放结束', '原音已保存，等待转写；可继续录下一条', '修改已保存', '记录已撤销，原文和原音仍保留', '记录已恢复', '已确认原操作保存成功，没有重复写入。']);
const feedback = computed(() => notice.value || (quiet.has(state.value.message) ? '' : state.value.message));
const dialogHost = computed(() => props.host ?? root.value);
const lock = computed(() => !!(props.locked || externalLock.value || editor.value || state.value.busy || state.value.ended || state.value.recordingBlocked));
const preparationLock = computed(() => !!(props.locked || externalPreparationLock.value || editor.value || state.value.busy || state.value.ended || state.value.preparationBlocked));
const rows = computed(() => [
  ...state.value.records.map(record => ({ key: record.paintSourceId ?? record.id, model: {
    ...record, pending: false, order: Number(record.order ?? record.sequence), paintPhase: null, reason: '', query: false, canRetry: false, canManual: false, canRerecord: false,
    analysis: props.analysisRecords?.find(row => row.id === record.id),
  } satisfies ObservationCardModel })),
  ...state.value.pending.map(pending => ({ key: pending.id, model: {
    ...pending, pending: true, order: pending.order ?? pending.sequence, rawText: '', editedText: null, revoked: false, source: '',
  } satisfies ObservationCardModel })),
].sort((a, b) => a.model.order - b.model.order));
const savedCount = computed(() => state.value.records.filter(record => !record.revoked).length);
const hasVisible = computed(() => state.value.pending.length > 0 || savedCount.value > 0);
function announce(text: string) { live.value = text; }
function nearLatest() {
  const element = list.value;
  return !!element && element.scrollHeight - element.clientHeight - element.scrollTop <= 32;
}
function rememberScroll() { readingLatest = nearLatest(); }
function stopFollowing() { cancelAnimationFrame(scrollFrame); }
function onCardResized() { if (readingLatest && !editor.value && !props.locked) followLatest(); }
function followLatest() {
  cancelAnimationFrame(scrollFrame); const until = performance.now() + 250;
  const follow = () => { if (!alive || !list.value) return; list.value.scrollTop = list.value.scrollHeight; if (performance.now() < until) scrollFrame = requestAnimationFrame(follow); }; follow();
}
function update(snapshot: ObservationViewSnapshot) {
  const keepLatest = !editor.value && nearLatest();
  const previous = state.value, changed = JSON.stringify([...previous.records.map(record => record.id), ...previous.pending.map(pending => [pending.id, pending.paintPhase])]) !== JSON.stringify([...snapshot.records.map(record => record.id), ...snapshot.pending.map(pending => [pending.id, pending.paintPhase])]);
  for (const item of snapshot.pending) if (item.paintPhase && !splashes.has(item.id)) {
    splashes.set(item.id, pendingSplash); heights.set(item.id, spaceHeight.value); pendingSplash = null;
    spaceVisible.value = false;
  }
  state.value = snapshot;
  if (quiet.has(snapshot.message) && snapshot.message !== previous.message) announce(snapshot.message);
  if (changed && keepLatest && !snapshot.ended) void nextTick(followLatest);
}
function onPhase(value: string, splash: PigmentSnapshot | null) {
  phase.value = value; emit('phase', value);
  if (value === 'recording') {
    spaceAnimation?.cancel(); spaceAnimation = null; spaceVisible.value = true; spaceHeight.value = '0px';
    cancelAnimationFrame(spaceFrame); spaceFrame = requestAnimationFrame(() => {
      if (!alive || phase.value !== 'recording') return;
      const element = recorder.value?.element, canvas = element?.querySelector('canvas');
      spaceHeight.value = `${Math.max(72, (canvas?.clientHeight ?? 0) - (element?.clientHeight ?? 0) - 18)}px`; void nextTick(followLatest);
    });
  } else if (value === 'saving') pendingSplash = splash;
  else if (value === 'cancelled') {
    cancelAnimationFrame(spaceFrame);
    if (paintSpace.value && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const height = paintSpace.value.getBoundingClientRect().height, gap = list.value ? parseFloat(getComputedStyle(list.value).rowGap) || 0 : 0;
      const elapsed = recorder.value?.getState();
      const animation = spaceAnimation = paintSpace.value.animate([{ height: `${height}px`, marginBottom: '0px' }, { height: '0px', marginBottom: `${-gap}px` }], { duration: elapsed && 'elapsed' in elapsed && elapsed.elapsed < 800 ? 360 : 420, easing: 'cubic-bezier(.25,.7,.25,1)', fill: 'both' });
      void animation.finished.then(() => { if (alive && animation === spaceAnimation) spaceVisible.value = false; }, () => {});
    } else spaceVisible.value = false;
  } else if (!['starting', 'recording'].includes(value)) { cancelAnimationFrame(spaceFrame); spaceAnimation?.cancel(); spaceAnimation = null; spaceVisible.value = false; pendingSplash = null; }
}
function pendingById(id: string) { return state.value.pending.find(item => item.id === id); }
function openManual(id: string, trigger: HTMLElement) { const item = pendingById(id); if (!item || item.canManual === false || state.value.busy) return; editor.value = { item, trigger, mode: 'manual' }; emit('lock', true); }
async function retry(id: string, trigger: HTMLElement) {
  const item = pendingById(id); if (!item || state.value.busy || !item.canRetry) return;
  if (!item.query) { editor.value = { item, trigger, mode: 'retry' }; emit('lock', true); return; }
  notice.value = '';
  try { const result = await props.observation.retryRecognition(id); if (result === false || result && typeof result === 'object' && 'error' in result) notice.value = result && typeof result === 'object' && 'error' in result ? String(result.error) : '原操作仍待核对，请保留原音。'; }
  catch (error) { notice.value = error instanceof Error ? error.message : '原操作核对未完成，请重试。'; }
}
function closeEditor() { editor.value = undefined; emit('lock', false); }
function rerecord(id: string) { if (!state.value.busy) { props.observation.selectRerecord(id); recorder.value?.button?.focus({ preventScroll: true }); } }
async function play(id: string) { try { await props.observation.play(id); } catch (error) { notice.value = error instanceof Error ? error.message : '原音未打开，请保留本机内容。'; } }
async function recover() { notice.value = ''; try { await props.observation.recover?.(); } catch (error) { notice.value = error instanceof Error ? error.message : '本机记录核对未完成。'; } }
async function recoveryAction(key: string, action: 'restore' | 'cancel' | 'export') {
  if (recoveryBusy.value) return; recoveryBusy.value = key; recoveryError.value = '';
  try {
    if (action === 'restore') await props.observation.restoreCapture?.(key);
    else if (action === 'cancel') await props.observation.cancelRecovery?.(key);
    else {
      const blob = await props.observation.exportRecovery?.(key); if (!blob) throw Error('救援文件尚未取得，请保留本机内容。');
      const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url; anchor.download = `KDL-录音备份-${Date.now()}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (error) { recoveryError.value = error instanceof Error ? error.message : '恢复操作未完成，分块仍保留。'; }
  finally { recoveryBusy.value = ''; }
}
function setLocked(value: boolean, options: { preparationLocked?: boolean } = {}) { externalLock.value = value; externalPreparationLock.value = options.preparationLocked ?? value; }
onMounted(() => {
  unsubscribe = props.observation.subscribe(update);
  interruptSubscription = props.observation.capture.subscribeInterrupt?.(() => { void recorder.value?.interrupt(); });
  // The online recorder is mounted under a hidden host during card entry.
  const element = list.value!;
  initialListSize = new ResizeObserver(() => {
    if (!element.clientHeight) return;
    element.scrollTop = element.scrollHeight;
    initialListSize?.disconnect();
  });
  initialListSize.observe(element);
});
onBeforeUnmount(() => { alive = false; initialListSize?.disconnect(); unsubscribe?.(); interruptSubscription?.(); cancelAnimationFrame(spaceFrame); cancelAnimationFrame(scrollFrame); spaceAnimation?.cancel(); });
defineExpose({ element: root, getState: () => recorder.value?.getState() ?? { phase: 'unprepared' }, interrupt: async () => { await recorder.value?.interrupt(); }, setLocked, setPrepared: () => recorder.value?.setPrepared() });
</script>
<template><section ref="root" class="observation-shell m021-observation" data-testid="observation-page" data-capture-owner="vue" data-paint-flow="true">
  <p class="m021-feedback" role="status" data-testid="observation-feedback" :hidden="!feedback">{{ feedback }}</p><KdlButton type="button" class="m021-recovery-action" data-testid="recover-records" :hidden="!state.recoveryNeeded" @click="recover">重新核对本机记录</KdlButton>
  <section v-if="state.recoveryCandidates?.length" class="capture-recovery-banner" data-testid="capture-recovery" aria-label="待恢复录音"><p>发现尚未完成的录音分块。请先核对，恢复不会自动转写。</p><article v-for="(candidate,index) in state.recoveryCandidates" :key="candidate.key"><strong>待核对录音 {{ index+1 }}</strong><p>{{ candidate.message }}</p><small>{{ candidate.chunkCount }} 块 · {{ candidate.byteLength }} 字节<span v-if="candidate.tailUnknown"> · 结尾可能缺失</span></small><div class="obs-pending-actions"><KdlButton v-if="observation.restoreCapture && candidate.status==='available' && candidate.chunkCount>0 && candidate.byteLength>0" type="button"  :data-testid="'restore-capture-'+candidate.key" :disabled="!!recoveryBusy" @click="recoveryAction(candidate.key,'restore')">核对并恢复为待处理片段</KdlButton><KdlButton v-if="observation.cancelRecovery && candidate.cancelable && candidate.status!=='promoted'" type="button"  :data-testid="'cancel-recovery-'+candidate.key" :disabled="!!recoveryBusy" @click="recoveryAction(candidate.key,'cancel')">{{ candidate.cancelPending?'重试取消清理':'取消这次录音' }}</KdlButton><KdlButton v-if="observation.exportRecovery" type="button"  :data-testid="'export-recovery-'+candidate.key" :disabled="!!recoveryBusy" @click="recoveryAction(candidate.key,'export')">下载录音备份</KdlButton></div></article><p v-if="recoveryError" role="alert">{{ recoveryError }}</p></section>
  <div class="observation-record-heading"><h2>观察记录</h2><span data-testid="observation-record-count">{{ savedCount }} 条</span></div>
  <div ref="list" class="obs-records" data-testid="observation-records" data-page-enter="2" aria-label="观察记录"
    @scroll.passive="rememberScroll" @wheel.passive="stopFollowing" @touchstart.passive="stopFollowing">
    <ObservationRecordCard v-for="row in rows" :key="row.key" :item="row.model" :busy="state.busy" :playback="state.playback" :modal-open="!!editor || !!locked || externalLock" :splash="splashes.get(row.key)" :paint-height="heights.get(row.key)" @detail="(id,trigger,view)=>emit('detail',id,trigger,view)" @manual="openManual" @retry="retry" @rerecord="rerecord" @play="play" @changed="onCardResized"/>
    <div v-if="!hasVisible" class="obs-empty" data-testid="observation-empty"><h2>{{ state.records.length?'当前没有有效观察':'等待第一条观察' }}</h2><p>{{ state.records.length?'可从课堂与导出恢复已撤销记录，或继续录音。':'准备好后，按住下方按钮记录一条观察。' }}</p></div>
    <div v-if="spaceVisible" ref="paintSpace" class="m021-paint-space" data-testid="paint-space" aria-hidden="true" :style="{height:spaceHeight}"/>
  </div>
  <ObservationRecorder ref="recorder" :adapter="observation.capture" :locked="lock" :preparation-locked="preparationLock" :available="state.microphonePrepared" @phase="onPhase" @notice="notice=$event" @announce="announce"/>
  <p class="visually-hidden" role="status" aria-live="polite">{{ live }}</p><ObservationPendingEditor v-if="editor && dialogHost" :controller="observation" :item="editor.item" :mode="editor.mode" :host="dialogHost" :trigger="editor.trigger" @close="closeEditor"/>
</section></template>
<style scoped>
.observation-shell.m021-observation{display:flex;flex-direction:column;gap:8px;min-width:0;min-height:0;height:100%;overflow:hidden}
.observation-shell.m021-observation>.m021-feedback{flex:none;margin:0;padding:0 2px;max-height:4.5em;font-size:12px;line-height:1.5;overflow:auto;overflow-wrap:anywhere}
.observation-record-heading{display:flex;flex:none;align-items:baseline;justify-content:space-between;gap:8px;padding:0 1px}
.observation-record-heading h2{margin:0;font-size:16px;line-height:1.4;color:#24342a}.observation-record-heading span{flex:none;color:#607068;font-size:12px}
.observation-shell.m021-observation>.obs-records{flex:1 1 0;min-height:0;min-width:0;width:100%;margin:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;padding:2px 0 12px;gap:12px;scroll-padding-block:8px;justify-content:safe flex-end}
.observation-shell.m021-observation :deep(.m021-recorder){flex:none;width:100%;align-self:stretch;margin:0;padding:0}
.capture-recovery-banner{flex:none;max-height:38%;overflow:auto;padding:8px;border:1px solid #c48b38;border-radius:12px;background:#fff9ec;font-size:12px}.capture-recovery-banner p{margin:4px 0}.capture-recovery-banner article+article{border-top:1px solid #e6d9bb;margin-top:6px;padding-top:6px}.capture-recovery-banner .obs-pending-actions{flex-wrap:wrap}
</style>
