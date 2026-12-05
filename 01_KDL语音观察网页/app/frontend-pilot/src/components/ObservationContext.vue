<script setup lang="ts">
import { ref, watch } from 'vue';
import { phaseNames } from '../../../fusion/guidance-prompts.mjs';
import { KdlButton, KdlNotice } from '../ui/index.ts';
import KdlPopover from '../ui/components/KdlPopover.vue';
import ObservationPlayers, { type ObservationPlayer } from './ObservationPlayers.vue';

const props = defineProps<{
  title?: string; cards: readonly ObservationPlayer[]; phase: string; testPrefix: string;
  disabled: boolean; phaseDisabled: boolean; busy: boolean; ended?: boolean; error?: string;
}>();
const emit = defineEmits<{ phase: [id: string]; interview: [trigger: HTMLElement]; guidance: [trigger: HTMLElement]; lock: [value: boolean] }>();
const trigger = ref<HTMLElement>(), menu = ref<InstanceType<typeof KdlPopover>>(), requested = ref('');
function open(event: MouseEvent) {
  trigger.value = event.currentTarget as HTMLElement;
  emit('lock', true);
}
function closed() { trigger.value = undefined; requested.value = ''; emit('lock', false); }
async function details() {
  const source = trigger.value;
  if (source && await menu.value?.close() !== false) emit('guidance', source);
}
function choose(id: string) {
  if (id === props.phase) { void menu.value?.close(); return; }
  if (props.disabled || props.phaseDisabled || props.busy) return;
  requested.value = id;
  emit('phase', id);
}
watch(() => [props.phase, props.busy] as const, ([phase, busy]) => {
  if (!busy && requested.value === phase) void menu.value?.close();
});
watch(() => props.disabled, disabled => { if (disabled && !props.busy) void menu.value?.close(); });
</script>
<template>
  <section class="fusion-class observation-context" aria-label="当前课堂">
    <div class="context-heading">
      <h1>{{ title || '课堂观察' }}</h1>
      <KdlButton v-if="!ended" class="context-interview" tone="green" :disabled="disabled || busy"
        :data-testid="testPrefix+'-interview'" @click="emit('interview', $event.currentTarget as HTMLElement)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h13a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3v4l-5-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/><path d="M21 8v10h-3v3l-3-3"/></svg>访谈
      </KdlButton>
    </div>
    <div class="context-objects">
      <KdlButton class="context-phase" priority="quiet" tone="green" :disabled="disabled || ended" :data-testid="testPrefix+'-phase'"
        :data-current-phase="phase" :data-phase-disabled="phaseDisabled || busy" aria-haspopup="dialog" :aria-expanded="!!trigger" @click="open">
        <i aria-hidden="true"/>{{ phaseNames[phase as keyof typeof phaseNames] || '课堂阶段' }}<span v-if="!ended" aria-hidden="true">⌄</span>
      </KdlButton>
      <ObservationPlayers :cards="cards" />
    </div>
    <KdlNotice v-if="error && !trigger" state="error" :data-testid="testPrefix+'-error'">{{ error }}</KdlNotice>
    <KdlPopover v-if="trigger" ref="menu" title="课堂阶段" :trigger="trigger" :max-width="282" :before-close="()=>!busy" @close="closed">
      <div class="context-phases" aria-label="课堂阶段">
        <KdlButton v-for="(name,id) in phaseNames" :key="id" :data-phase="id" :aria-pressed="phase===id" :tone="phase===id?'green':'neutral'" :disabled="phaseDisabled || busy" @click="choose(id)">{{ name }}</KdlButton>
      </div>
      <KdlButton tone="blue" :data-testid="testPrefix+'-details'" :disabled="busy" @click="details">查看提醒与依据</KdlButton>
      <KdlNotice v-if="error" state="error" :data-testid="testPrefix+'-error'">{{ error }}</KdlNotice>
    </KdlPopover>
  </section>
</template>
<style scoped>
.fusion-workspace .fusion-class.observation-context{display:flex;flex-direction:column;align-items:stretch;gap:4px;padding:0;margin:0;border:0;background:transparent;min-height:0}
.context-heading,.context-objects{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.context-heading h1{flex:1;min-width:0;margin:0;font-size:20px;font-weight:750;line-height:1.35;letter-spacing:-.4px;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.context-interview.kdl-button{flex:none;min-height:42px;min-width:72px;padding:0 10px;box-shadow:none;color:#236b3c;background:#f0f6f0;border:1px solid #bcd3c3;border-radius:11px;font-size:14px}
.context-interview svg{width:17px;height:17px}
.context-phase.kdl-button{min-height:42px;padding:0 4px;color:#315c43;white-space:nowrap;font-size:12px;background:transparent;border:0;box-shadow:none}
.context-phase i{width:6px;height:6px;border-radius:50%;background:#248641}.context-phase span[aria-hidden]{font-size:15px}
.context-objects :deep(.observation-player-strip){flex:0 1 auto;inline-size:auto;max-inline-size:min(74%,230px);padding:2px 1px}
.context-objects :deep(.observation-player){flex-basis:31px;width:31px;inline-size:31px;height:40px;block-size:40px}
.context-objects :deep(.observation-player-face){padding:3px 4px;gap:2px}.context-objects :deep(.observation-player-face small){font-size:8px}.context-objects :deep(.observation-player-face strong){font-size:15px}
.context-phases{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.context-phases .kdl-button{min-height:44px;padding:5px 8px}
@media(max-width:350px){.context-heading h1{font-size:18px}}
</style>
