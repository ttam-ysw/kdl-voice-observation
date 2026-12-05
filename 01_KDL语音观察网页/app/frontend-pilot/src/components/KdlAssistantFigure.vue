<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import { createAssistantPlayer, type AssistantFrame } from '../motion/assistant-player.ts';
import { assistantFrameUrl, preloadAssistantFrames } from '../motion/assistant-assets.ts';

const props = withDefaults(defineProps<{ phase?: string; listening?: boolean; paused?: boolean }>(), { phase: 'P0', listening: false, paused: false });
const action = computed(() => props.listening ? 'listen' : props.paused ? 'paused' : props.phase);
const frame = shallowRef<AssistantFrame>({ action: action.value, motion: 'idle', index: 0, playing: false });
const player = createAssistantPlayer(value => { frame.value = value; }, {
  schedule: (callback, delay) => window.setTimeout(callback, delay),
  cancel: handle => window.clearTimeout(handle as number),
});
let ready = false, alive = true, preference: MediaQueryList | undefined;
function environment() { player.setEnvironment({ ready, hidden: document.hidden, reduced: preference?.matches ?? false }); }
watch(action, next => player.setAction(next), { immediate: true });
onMounted(() => {
  preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  preference.addEventListener('change', environment);
  document.addEventListener('visibilitychange', environment);
  environment();
  void preloadAssistantFrames().then(() => {
    if (alive) { ready = true; environment(); }
  }).catch(() => { /* Keep the requested static pose and all assistant controls usable. */ });
});
onBeforeUnmount(() => {
  alive = false; player.dispose();
  preference?.removeEventListener('change', environment);
  document.removeEventListener('visibilitychange', environment);
});
</script>

<template>
  <span class="kdl-assistant-figure" :data-action="action" :data-motion="frame.motion" :data-frame="frame.index" :data-playing="frame.playing" aria-hidden="true">
    <img class="assistant-sprite" :src="assistantFrameUrl(frame.motion, frame.index)" width="192" height="208" alt="" draggable="false" />
  </span>
</template>

<style scoped>
.kdl-assistant-figure{display:inline-flex;align-items:center;justify-content:center;width:88px;height:88px;flex:none;pointer-events:none;user-select:none}
.assistant-sprite{display:block;width:100%;height:100%;object-fit:contain}
</style>
