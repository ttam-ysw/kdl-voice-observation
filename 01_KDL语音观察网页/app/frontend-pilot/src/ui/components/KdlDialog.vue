<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';
import { registerDialogLayer, resolveDialogHost } from '../dialog/host.ts';
import type { DialogBeforeClose, DialogCloseReason, DialogMotion, DialogMotionContext, DialogMotionFactory, DialogPhase, DialogVariant } from '../dialog/types.ts';
import { createDialogSurface } from '../motion/dialog-surface.ts';
import { clearKdlPress } from '../motion/press.ts';
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ title: string; open?: boolean; trigger?: HTMLElement; host?: HTMLElement; variant?: DialogVariant; bounded?: boolean; modal?: boolean; closeOnOutside?: boolean; beforeClose?: DialogBeforeClose; createMotion?: DialogMotionFactory; bodyClass?: string; initialFocus?: string; returnFocus?: boolean; keepTriggerVisible?: boolean; maxWidth?: number }>(),
  { open: true, variant: 'center', bounded: false, modal: true, closeOnOutside: true, returnFocus: true });
const emit = defineEmits<{ close: [reason: DialogCloseReason]; closed: [reason: DialogCloseReason]; opened: []; ready: [context: DialogMotionContext]; 'update:open': [open: boolean]; blocked: [reason: DialogCloseReason]; error: [error: unknown] }>();
const host = shallowRef<HTMLElement>(), panel = ref<HTMLElement>(), body = ref<HTMLElement>(), overlay = ref<HTMLElement>();
const present = ref(false), logicalOpen = ref(false), phase = ref<DialogPhase>('closed');
let alive = true, generation = 0, motion: DialogMotion | undefined, mounting: Promise<void> | undefined, closing: Promise<boolean> | undefined;
let layer: ReturnType<typeof registerDialogLayer> | undefined;
const trigger = props.trigger ?? (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
function focusPanel() {
  if (!panel.value || !layer?.isTop()) return;
  const target = props.initialFocus ? panel.value.querySelector<HTMLElement>(props.initialFocus) : panel.value.querySelector<HTMLElement>('[data-dialog-autofocus],button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]');
  (target ?? panel.value).focus({ preventScroll: true });
}
async function open() {
  const ticket = ++generation; closing = undefined;
  if (!host.value) host.value = resolveDialogHost(props.host ?? trigger);
  present.value = true; logicalOpen.value = true; phase.value = 'opening';
  await nextTick();
  if (!alive || ticket !== generation || !panel.value || !body.value || !overlay.value) return;
  clearKdlPress(trigger);
  if (!layer) layer = registerDialogLayer(host.value, { panel: panel.value, overlay: overlay.value, modal: props.modal });
  body.value.inert = false;
  const context = { panel: panel.value, body: body.value, overlay: overlay.value, host: host.value, trigger };
  emit('ready', context);
  if (motion?.reopen) await motion.reopen();
  else {
    motion?.destroy();
    const next = await (props.createMotion?.(context) ?? createDialogSurface(context, props));
    if (!alive || ticket !== generation) { next.destroy(); return; }
    motion = next;
  }
  focusPanel();
  void Promise.resolve(motion.opening).then(() => {
    if (alive && ticket === generation && phase.value === 'opening') { phase.value = 'open'; emit('opened'); }
  });
}
function close(reason: DialogCloseReason = 'programmatic'): Promise<boolean> {
  if (closing) return closing;
  if (!alive || !present.value) return Promise.resolve(true);
  // Only the top layer may consume dismissal. Programmatic business completion
  // still obeys the same guard and never submits or retries anything here.
  if (layer && !layer.isTop()) return Promise.resolve(false);
  const ticket = generation;
  const operation = (async () => {
    let allowed: boolean | void;
    try { allowed = await props.beforeClose?.(reason); }
    catch (error) { emit('error', error); return false; }
    if (!alive || ticket !== generation) return false;
    if (allowed === false) { emit('blocked', reason); if (!props.open) emit('update:open', true); return false; }
    phase.value = 'closing';
    await mounting;
    if (!alive || ticket !== generation) return false;
    panel.value?.focus({ preventScroll: true });
    if (body.value) body.value.inert = true;
    await motion?.close();
    if (!alive || ticket !== generation) return false;
    motion?.destroy(); motion = undefined;
    const completedLayer = layer; completedLayer?.remove(); layer = undefined;
    logicalOpen.value = false; present.value = false; phase.value = 'closed';
    await nextTick();
    if (props.returnFocus) completedLayer?.restoreFocus(trigger);
    emit('update:open', false); emit('closed', reason); emit('close', reason);
    return true;
  })();
  closing = operation;
  void operation.finally(() => { if (closing === operation && phase.value !== 'closed') closing = undefined; });
  return operation;
}
function escape(event: KeyboardEvent) { event.preventDefault(); if (layer?.isTop()) void close('escape'); }
function outside(event: Event) {
  event.preventDefault();
  if (!props.closeOnOutside || !layer?.isTop() || phase.value === 'closing') return;
  const original = 'detail' in event ? (event as CustomEvent<{ originalEvent?: PointerEvent }>).detail.originalEvent : undefined;
  if (original && (original.button !== 0 || original.ctrlKey)) return;
  void close('outside');
}
function layout() { motion?.layout?.(); }
watch(() => props.open, value => { if (value) { if (phase.value === 'closed' || phase.value === 'closing' || closing) mounting = open(); } else void close('programmatic'); });
onMounted(() => { if (props.open) mounting = open(); });
onBeforeUnmount(() => { alive = false; generation++; motion?.destroy(); layer?.remove(); if (props.returnFocus) layer?.restoreFocus(trigger); layer = undefined; });
defineExpose({ close, layout, element: panel, phase });
</script>

<template>
  <DialogRoot :open="logicalOpen" :modal="modal" @update:open="value => { if (!value) void close('programmatic'); }">
    <DialogPortal v-if="present && host" :to="host" force-mount>
      <DialogOverlay v-if="modal" as-child force-mount><div ref="overlay" class="kdl-dialog-overlay" :data-modal="modal" :data-phase="phase" /></DialogOverlay>
      <div v-else ref="overlay" class="kdl-dialog-overlay" data-modal="false" :data-phase="phase" aria-hidden="true" />
      <DialogContent as-child force-mount :aria-describedby="undefined" @escape-key-down="escape" @pointer-down-outside="outside" @open-auto-focus.prevent @close-auto-focus.prevent>
        <section ref="panel" v-bind="$attrs" class="kdl-dialog" data-kdl-ui="dialog" :data-variant="variant" :data-dialog-phase="phase" :aria-modal="modal || undefined" tabindex="-1">
          <DialogTitle class="kdl-dialog-title">{{ title }}</DialogTitle>
          <div ref="body" class="kdl-dialog-body" :class="bodyClass" data-task-motion-body @toggle.capture="layout"><slot :close="close" :phase="phase" /></div>
        </section>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style>
.kdl-dialog-overlay{position:absolute;inset:0;pointer-events:auto;background:rgb(24 35 45 / 20%);opacity:1;touch-action:none}
.kdl-dialog-overlay[data-modal=false]{background:transparent;pointer-events:none}
.kdl-dialog[data-state=open]{box-sizing:border-box;position:absolute;display:flex;flex-direction:column;inset:auto;margin:0;padding:0;min-width:0;min-height:0;max-width:none;max-height:none;overflow:hidden;pointer-events:auto;scale:none;transform:none;border:1px solid var(--kdl-ui-line,#dce1e5);border-radius:22px;background:var(--kdl-ui-canvas,#f7f8f6);color:var(--kdl-ui-ink,#18232d);box-shadow:0 14px 30px rgb(24 35 45 / 15%);outline:none;isolation:isolate}
.kdl-dialog-title{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;margin:0;padding:0;border:0}
.kdl-dialog-body{box-sizing:border-box;display:flex;flex-direction:column;flex:none;min-width:0;min-height:0;overflow:hidden}
/* The motion shell clips its final-width body while expanding; it must not
   become a scroll container when focus/scrollIntoView runs during that phase.
   Content regions keep their own scrolling. Explicit padding wins over the
   retained legacy .online-dialog:not(.online-material-dialog) selector. */
.kdl-dialog[data-state=open]:not([data-variant=custom]){padding:0;overflow:clip}
.kdl-dialog[data-variant=custom]{left:12px;top:12px;width:calc(100% - 24px);height:calc(100% - 24px);padding:20px}
.kdl-dialog[data-variant=custom]>.kdl-dialog-body{display:contents}
.kdl-dialog[data-dialog-phase=closing]>.kdl-dialog-body{pointer-events:none}
.kdl-dialog.online-card-detail{padding:0;gap:0;border:0;background:transparent;box-shadow:none;overflow:visible;perspective:1200px}
.kdl-dialog .kdl-back-button{flex:none}
@media(max-width:350px){.kdl-dialog[data-variant=custom]{padding:16px}}
</style>
