<script lang="ts">
export interface ObservationPlayer { id: string; name: string; number: string | number; tone: string; corner?: string }
</script>
<script setup lang="ts">
defineProps<{ cards: readonly ObservationPlayer[] }>();
function scroll(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const strip = event.currentTarget as HTMLElement; event.preventDefault();
  const left = event.key === 'Home' ? 0 : event.key === 'End' ? strip.scrollWidth : strip.scrollLeft + (event.key === 'ArrowLeft' ? -48 : 48);
  strip.scrollTo({ left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}
</script>
<template>
  <div class="observation-players observation-player-strip" data-testid="observation-player-strip" role="list" aria-label="本课观察对象，可左右滑动" :tabindex="cards.length ? 0 : -1" @keydown="scroll">
    <div v-for="card in cards" :key="card.id" class="observation-player" :data-player="card.id" role="listitem" :aria-label="card.name" :title="card.name">
      <div class="observation-player-face" :class="'tone-'+card.tone" :data-tone="card.tone" aria-hidden="true"><small>{{ card.corner || card.name }}</small><strong>{{ card.number }}</strong></div>
    </div>
  </div>
</template>
<style scoped>
.observation-players.observation-player-strip{display:flex;flex-wrap:nowrap;align-items:center;gap:5px;flex:0 1 46%;inline-size:46%;min-inline-size:0;max-inline-size:200px;overflow-x:auto;overflow-y:hidden;padding:3px 1px 5px;overscroll-behavior-inline:contain;touch-action:pan-x;scrollbar-width:thin;scrollbar-color:#c4cdd2 transparent;scroll-padding-inline:2px}
.observation-player-strip .observation-player{position:relative;flex:0 0 36px;inline-size:36px;block-size:58px;width:36px;height:58px}
.observation-player-strip .observation-player-face{--accent:#248641;--soft:#edf6ef;box-sizing:border-box;position:relative;inset:auto;transform:none;inline-size:100%;block-size:100%;width:100%;height:100%;display:flex;flex-direction:column;justify-content:space-between;gap:4px;padding:5px 4px;border:1px solid var(--accent);border-radius:6px;background:var(--soft);color:var(--accent)}
.observation-player-strip .tone-green{--accent:#248641;--soft:#edf6ef}.observation-player-strip .tone-blue{--accent:#155eef;--soft:#e8f2f7}.observation-player-strip .tone-red{--accent:#c93430;--soft:#fff0ed}
.observation-player-strip .observation-player-face small{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:7px;line-height:1.2}.observation-player-strip .observation-player-face strong{font-size:18px;font-weight:750;line-height:1;letter-spacing:-.4px}
.observation-player-strip:focus-visible{outline:none;background:#e8f2f744;border-radius:8px}
</style>
