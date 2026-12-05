<script setup lang="ts">
import { KdlButton, KdlIconButton } from '../ui/index.ts';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { LocalRecordView } from '../local-contracts.ts';
import type { ObservationCardModel } from '../services/observation-view.ts';
import { mountRecordPigment, type PigmentSnapshot } from '../services/observation-paint.ts';
const props = defineProps<{ item: ObservationCardModel; busy: boolean; playback: { id: string; playing: boolean; progress: number } | null; modalOpen: boolean; splash?: PigmentSnapshot | null; paintHeight?: string }>();
const emit = defineEmits<{ detail: [id: string, trigger: HTMLElement, view?: LocalRecordView]; manual: [id: string, trigger: HTMLElement]; retry: [id: string, trigger: HTMLElement]; rerecord: [id: string]; play: [id: string]; changed: [] }>();
const root = ref<HTMLElement>(), reviewReady = ref(false), retained = ref(false), exitPhase = ref(''), edited = ref(false);
let pigment: ReturnType<typeof mountRecordPigment> | null = null, exit: Animation | null = null, alive = true, highlightTimer: ReturnType<typeof setTimeout> | undefined;
const painting = computed(() => !!props.item.paintPhase && !reviewReady.value);
const playing = computed(() => props.playback?.id === props.item.id && props.playback.playing);
const progress = computed(() => { const value = props.playback?.id === props.item.id ? props.playback.progress : 0; return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0; });
const analysisStatus = computed(() => {
  const item = props.item;
  if (item.revoked) return '已撤销 · 原文与原音仍保留';
  const source = item.editedText != null ? '原话已修改' : item.source === 'manual' ? '手动输入' : '';
  return [source, item.analysis?.statusText || '原文已保存 · 等待同步'].filter(Boolean).join(' · ');
});
const paintLabel = computed(() => props.item.paintPhase === 'review' ? props.item.reason.includes('25秒') ? '已达25秒 · 待处理' : '录音中断 · 待处理' : props.item.paintPhase === 'saving' ? '正在保存' : '正在转写');
const clock = (value: string | number) => new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
const duration = (value: number) => `00:${String(Math.floor(value / 1000)).padStart(2, '0')}`;
function trigger(event: MouseEvent) { return event.currentTarget as HTMLElement; }
function beginPigment() {
  if (!root.value || pigment || !props.item.paintPhase) return;
  pigment = mountRecordPigment(root.value, props.splash ?? null, () => {
    if (!alive || props.item.paintPhase !== 'review') return;
    reviewReady.value = true; void nextTick(() => { if (alive) { pigment?.review(); emit('changed'); } });
  }); pigment.update(props.item.paintPhase);
}
function cancelExit() { exit?.cancel(); exit = null; retained.value = false; exitPhase.value = ''; if (root.value) root.value.inert = false; }
async function leave() {
  if (!retained.value || props.modalOpen || !root.value || exit) return;
  const node = root.value;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !node.animate) { retained.value = false; exitPhase.value = ''; return; }
  const style = getComputedStyle(node), height = node.getBoundingClientRect().height, gap = parseFloat(getComputedStyle(node.parentElement!).rowGap) || 0;
  node.inert = true; exitPhase.value = 'leaving';
  const size = { height: `${height}px`, minHeight: '0px', paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, borderTopWidth: style.borderTopWidth, borderBottomWidth: style.borderBottomWidth, marginBottom: '0px' };
  const animation = exit = node.animate([{ ...size, opacity: 1, transform: 'translateY(0) scale(1)', offset: 0 }, { ...size, opacity: .7, transform: 'translateY(-4px) scale(.99)', offset: .24 },
    { height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', marginBottom: `${-gap}px`, opacity: 0, transform: 'translateY(-10px) scale(.975)', offset: 1 }], { duration: 360, easing: 'cubic-bezier(.25,.7,.25,1)', fill: 'both' });
  try { await animation.finished; if (alive && exit === animation) { cancelExit(); emit('changed'); } } catch { /* restoration or unmount cancels only this visual effect */ }
}
watch(() => props.item.paintPhase, value => { if (!pigment) void nextTick(beginPigment); else pigment.update(value); });
watch(() => props.item.pending, (pending, before) => { if (!pending && before && pigment) void nextTick(() => pigment?.complete()); });
watch(() => props.item.revoked, (revoked, before) => {
  if (!revoked) { cancelExit(); return; }
  if (before === false) { retained.value = true; exitPhase.value = 'waiting'; void nextTick(leave); }
}, { flush: 'sync' });
watch(() => props.modalOpen, open => { if (!open) void nextTick(leave); });
watch(() => props.item.editedText, (value, before) => {
  if (before === undefined || value === before || props.item.pending || !root.value) return;
  clearTimeout(highlightTimer); edited.value = true; root.value.focus({ preventScroll: true }); root.value.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  highlightTimer = setTimeout(() => { edited.value = false; }, 6000);
});
onMounted(beginPigment);
onBeforeUnmount(() => { alive = false; pigment?.destroy(); exit?.cancel(); clearTimeout(highlightTimer); });
defineExpose({ element: root });
</script>
<template>
  <article ref="root" tabindex="-1" :class="painting ? 'm021-paint-card' : ['m021-card', item.pending ? 'obs-pending-card' : 'obs-record-card', { 'm021-revoked':item.revoked && !retained, 'm021-card-exiting':exitPhase==='leaving', 'm021-just-edited':edited }]"
    :data-testid="painting ? 'paint-card-'+item.id : undefined" :data-record-id="item.id" :data-pending-id="item.pending ? item.id : undefined" :data-revoked="String(item.revoked)" :data-paint-phase="item.paintPhase ?? undefined" :data-exit-phase="exitPhase || undefined"
    :hidden="!item.pending && item.revoked && !retained" :style="painting && paintHeight ? {height:paintHeight} : undefined" :aria-label="painting ? '第 '+item.sequence+' 条，'+paintLabel : undefined">
    <template v-if="painting"><span class="m021-paint-card-number">第 {{ item.sequence }} 条</span><p class="m021-paint-card-label" role="status">{{ paintLabel }}</p></template>
    <template v-else>
      <div class="m021-card-meta"><span><span class="m021-sequence">第 {{ item.sequence }} 条</span><span> · {{ clock(item.at) }}</span></span>
        <KdlIconButton v-if="!item.pending" tone="neutral" class="m021-icon record-action" :data-testid="'details-'+item.id" :label="'查看第 '+item.sequence+' 条指标与复核'" @click="emit('detail',item.id,trigger($event),'review')"><svg viewBox="0 0 25 26" width="25" height="26" aria-hidden="true"><circle v-for="(color,index) in ['green','blue','red']" :key="color" :cx="2.5+index*10" cy="13" r="2.5" :style="{fill:'var(--m021-'+color+')',stroke:'none'}"/></svg></KdlIconButton>
      </div>
      <span class="m021-edited-marker">刚刚修改</span>
      <p class="obs-record-text-content"><span>{{ item.pending ? item.reason : item.editedText ?? item.rawText }}</span>
        <KdlIconButton v-if="!item.pending" :hidden="item.analysis?.canEdit===false" tone="red" class="m021-pencil record-action record-action--edit" :data-testid="'edit-'+item.id" :label="'修改第 '+item.sequence+' 条文字'" :disabled="busy || item.revoked" @click="emit('detail',item.id,trigger($event),'edit')"><svg viewBox="0 0 24 26" width="24" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16v4h4L20 8l-4-4L4 16Zm9-9 4 4"/></svg></KdlIconButton>
      </p>
      <div v-if="item.pending" class="obs-pending-actions"><KdlButton type="button"  data-motion="none" :data-testid="'manual-'+item.id" :disabled="busy || !item.canManual" @click="emit('manual',item.id,trigger($event))">手动输入</KdlButton><KdlButton type="button"  data-motion="none" :data-testid="'retry-'+item.id" :disabled="busy || !item.canRetry || (!item.hasAudio && !item.query)" @click="emit('retry',item.id,trigger($event))">{{ item.query ? '核对原操作' : '重试识别' }}</KdlButton><KdlButton type="button"  data-motion="none" :data-testid="'rerecord-'+item.id" :disabled="busy || !item.canRerecord" @click="emit('rerecord',item.id)">重新录音</KdlButton></div>
      <div class="obs-player" :hidden="!item.hasAudio"><KdlIconButton tone="blue" class="obs-play-button record-action record-action--play" :data-testid="'play-'+item.id" :label="(playing?'暂停':'播放')+'第 '+item.sequence+' 条原音'" :aria-pressed="!!playing" @click="emit('play',item.id)"><svg viewBox="0 0 24 26" width="24" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="playing?'M8 5v14M16 5v14':'m8 5 11 7-11 7Z'"/></svg></KdlIconButton><div class="obs-play-track" role="progressbar" :aria-label="'第 '+item.sequence+' 条原音播放进度'" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="String(Math.round(progress*100))" :style="{'--m021-play-position':progress*100+'%'}"><span class="obs-play-fill" :style="{transform:'scaleX('+progress+')'}"/></div><span class="obs-duration">{{ duration(item.durationMs) }}</span></div>
      <p v-if="item.pending" class="m021-record-status">原音和处理过程仍保留</p>
      <p v-else class="fusion-inline-analysis record-summary" :title="analysisStatus" :data-testid="'analysis-'+item.id">{{ analysisStatus }}</p>
    </template>
  </article>
</template>
<style scoped>
.m021-card .record-action{flex:none;inline-size:44px;block-size:44px;min-inline-size:44px;min-block-size:44px;width:44px;height:44px;padding:10px;border:0;background:transparent;box-shadow:none}
.m021-card .record-action--edit{color:var(--m021-red,#c93430)}.m021-card .record-action--play{color:var(--m021-blue,#155eef)}
.m021-card .record-action:focus-visible{border:0;box-shadow:none;background:color-mix(in srgb,currentColor 9%,transparent)}
.m021-card .obs-play-track{background:#c9d9fc}.m021-card .obs-play-track::before,.m021-card .obs-play-fill{background:var(--m021-blue,#155eef)}
.m021-card .record-summary{box-sizing:border-box;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:5px 0 0;padding:0;border:0;color:#506979;font-size:11px;line-height:1.5}
.record-summary::before{content:'';display:inline-block;width:4px;height:4px;margin-right:5px;vertical-align:middle;border-radius:50%;background:currentColor}
</style>
