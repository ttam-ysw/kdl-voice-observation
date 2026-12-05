<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { createCaptureMachine, type CaptureState } from '../services/capture-machine.ts';
import { mountRecorderPigment, type PigmentSnapshot } from '../services/observation-paint.ts';
import type { ObservationCaptureAdapter } from '../services/observation-view.ts';
const props = defineProps<{ adapter: ObservationCaptureAdapter; locked: boolean; preparationLocked: boolean; available?: boolean }>();
const emit = defineEmits<{ phase: [phase: string, splash: PigmentSnapshot | null]; notice: [text: string]; announce: [text: string] }>();
const root = ref<HTMLElement>(), button = ref<HTMLButtonElement>(), time = ref<HTMLElement>(), state = shallowRef<CaptureState>();
let machine: ReturnType<typeof createCaptureMachine> | null = null, pigment: ReturnType<typeof mountRecorderPigment> | null = null, unsubscribe: (() => void) | undefined;
let position: { x: number; y: number } | null = null, domPointer: number | null = null;
let visibilityObserver: IntersectionObserver | undefined;
const bounds = shallowRef<{ left: number; right: number; top: number; bottom: number } | null>(null);
const held = computed(() => state.value?.held !== null && state.value?.held !== undefined || state.value?.key !== null && state.value?.key !== undefined);
const recordingTime = computed(() => `${((state.value?.elapsed ?? 0) / 1000).toFixed(1)}s`);
const label = computed(() => state.value?.cancelArmed ? '松手取消' : state.value?.phase === 'preparing' && held.value ? '正在准备 · 请保持按住' : state.value?.phase === 'recording' ? recordingTime.value : state.value?.label ?? '正在连接麦克风');
const showTime = computed(() => state.value?.phase === 'recording' && held.value);
function releaseDomPointer() { const id = domPointer; domPointer = null; position = null; bounds.value = null; if (id !== null && button.value?.hasPointerCapture(id)) button.value.releasePointerCapture(id); }
function positionTime() {
  if (!showTime.value || !time.value || !root.value || !button.value) return;
  const r = root.value.getBoundingClientRect(), b = button.value.getBoundingClientRect(), v = window.visualViewport;
  const point = position ?? { x: b.left + b.width / 2, y: b.top }, left = v?.offsetLeft || 0, top = v?.offsetTop || 0, width = v?.width || innerWidth;
  const half = time.value.offsetWidth / 2, x = Math.max(left + half + 8, Math.min(point.x, left + width - half - 8)), y = Math.max(top + time.value.offsetHeight + 8, point.y - 32);
  time.value.style.left = `${x - r.left}px`; time.value.style.top = `${y - r.top}px`;
}
function measureBounds() {
  if (!button.value) return; const box = button.value.getBoundingClientRect(), v = window.visualViewport;
  bounds.value = { left: Math.max(v?.offsetLeft || 0, box.left - 24), right: Math.min((v?.offsetLeft || 0) + (v?.width || innerWidth), box.right + 24), top: Math.max(v?.offsetTop || 0, box.top - 24), bottom: Math.min((v?.offsetTop || 0) + (v?.height || innerHeight), box.bottom + 24) };
}
const outside = (event: PointerEvent) => !!bounds.value && (event.clientX < bounds.value.left || event.clientX > bounds.value.right || event.clientY < bounds.value.top || event.clientY > bounds.value.bottom);
function down(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || !machine || !button.value) return;
  position = { x: event.clientX, y: event.clientY };
  if (!machine.press(event.pointerId)) { position = null; return; }
  event.preventDefault(); button.value.focus({ preventScroll: true }); domPointer = event.pointerId; measureBounds(); button.value.setPointerCapture(event.pointerId);
}
function move(event: PointerEvent) {
  if (!machine || machine.getState().held !== event.pointerId) return;
  position = { x: event.clientX, y: event.clientY }; const out = outside(event); machine.drag(event.pointerId, out); positionTime();
  if (!out) pigment?.move(event.clientX, event.clientY);
}
function up(event: PointerEvent) { void machine?.release(event.pointerId, outside(event)); }
function cancelled(event: PointerEvent) { machine?.pointerCancel(event.pointerId); }
function keydown(event: KeyboardEvent) { if (machine?.keyDown(event.key, event.repeat)) event.preventDefault(); }
function keyup(event: KeyboardEvent) { if (machine?.getState().key === event.key) { event.preventDefault(); void machine.keyUp(event.key); } }
function autoPrepare() {
  const value = machine?.getState();
  const visible = root.value?.getClientRects().length && getComputedStyle(root.value).visibility !== 'hidden' && !root.value.closest('[hidden]');
  if (!document.hidden && visible && value && !value.preparationLocked && (value.phase === 'unprepared' || value.phase === 'failed' && !value.notice)) void machine?.prepare();
}
function visibility() { if (document.hidden) void machine?.interrupt(); else autoPrepare(); }
function blur() { machine?.blur(); }
function resize() { if (held.value) { measureBounds(); positionTime(); } }
function setLocked(value: boolean, options?: { preparationLocked?: boolean }) { machine?.setLocked(value, options); }
watch(() => [props.locked, props.preparationLocked] as const, ([locked, preparationLocked]) => { machine?.setLocked(locked, { preparationLocked }); if (!preparationLocked) void nextTick(autoPrepare); });
watch(() => props.available, value => { if (typeof value === 'boolean') machine?.setAvailability(value); });
onMounted(() => {
  pigment = mountRecorderPigment(root.value!, button.value!);
  machine = createCaptureMachine({ adapter: props.adapter, announce: value => emit('announce', value), onNotice: value => emit('notice', value), visual: {
    press: () => pigment?.press(position?.x, position?.y), settleCancellation: short => pigment?.settleCancellation(short), releaseHold: releaseDomPointer,
  } });
  unsubscribe = machine.subscribe(value => {
    const previous = state.value?.phase; state.value = value; pigment?.setPhase(value.phase, { startedAt: value.startedAt, elapsed: value.elapsed });
    if (previous !== value.phase) emit('phase', value.phase, value.phase === 'saving' ? pigment?.snapshot() ?? null : null);
    void nextTick(positionTime);
  });
  machine.setLocked(props.locked, { preparationLocked: props.preparationLocked });
  if (props.available === true && props.adapter.adoptPrepared?.()) machine.setPrepared();
  else if (typeof props.available === 'boolean') machine.setAvailability(props.available);
  // Preparation may ask for the browser permission, but never starts capture.
  // A rejected permission stays actionable and is not retried in a loop.
  autoPrepare();
  visibilityObserver = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) autoPrepare(); });
  visibilityObserver.observe(root.value!);
  document.addEventListener('visibilitychange', visibility); window.addEventListener('blur', blur); window.addEventListener('resize', resize);
});
onBeforeUnmount(() => { visibilityObserver?.disconnect(); unsubscribe?.(); machine?.destroy(); pigment?.destroy(); releaseDomPointer(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('blur', blur); window.removeEventListener('resize', resize); });
defineExpose({ element: root, button, getState: () => machine?.getState() ?? { phase: 'unprepared' }, interrupt: async () => { await machine?.interrupt(); }, setLocked, setPrepared: () => machine?.setPrepared(), snapshotPaint: () => pigment?.snapshot() ?? null });
</script>
<template><div ref="root" class="m021-recorder" data-testid="recorder" data-page-enter="3" data-page-enter-after-flight :data-phase="state?.phase ?? 'unprepared'" :data-held="String(held)" :data-cancel-armed="String(state?.cancelArmed ?? false)">
  <button ref="button" type="button" class="m021-record-button" data-testid="record-button" data-motion="none" :disabled="state?.disabled ?? true" :aria-label="state?.ariaLabel ?? '正在连接麦克风'" :aria-pressed="state?.phase==='recording'" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancelled" @lostpointercapture="cancelled" @click.prevent="machine?.click()" @keydown="keydown" @keyup="keyup" @contextmenu.prevent>
    <span class="m021-record-surface"><span class="m021-record-label"><span class="m021-record-icon" aria-hidden="true"><svg viewBox="0 0 24 26" width="24" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-4 0h8"/></svg></span><span>{{ label }}</span></span><span class="obs-wave m021-wave" aria-hidden="true"><i v-for="i in 47" :key="i" :style="{'--wave-height':(6+Math.sin((i-1)*1.7)**2*14)+'px','--wave-delay':(-(i-1)*31)+'ms'}"/></span><span class="m021-slide-hint" aria-hidden="true">{{ state?.cancelArmed?'移回继续录音':'滑出后松手取消' }}</span></span>
  </button><div class="m021-cancel-boundary" aria-hidden="true" :hidden="!held || !bounds" :style="bounds?{left:bounds.left+'px',top:bounds.top+'px',width:bounds.right-bounds.left+'px',height:bounds.bottom-bounds.top+'px'}:undefined"/><span ref="time" class="m021-floating-time" data-testid="recording-time" aria-hidden="true" :hidden="!showTime">{{ recordingTime }}</span>
</div></template>
