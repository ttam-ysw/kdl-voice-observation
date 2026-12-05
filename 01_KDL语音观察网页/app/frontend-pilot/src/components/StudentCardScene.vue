<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { CardEntry, CardScene } from '../cards/scene.ts';
import { visibleCard } from '../cards/scene.ts';
import StudentCardFace from './StudentCardFace.vue';
const props=defineProps<{scene:CardScene}>(),parking=ref<HTMLElement>();
function node(entry:CardEntry,value:Element|ComponentPublicInstance|null){props.scene.register(entry,value instanceof HTMLButtonElement?value:null);}
function turn(entry:CardEntry,value:Element|ComponentPublicInstance|null){entry.turn=value instanceof HTMLElement?value:null;}
const entries=computed(()=>props.scene.entries);
function style(entry:CardEntry){return entry.dock==='fan'?(entry.mode==='review'?{order:entry.pose.layer,...entry.style}:{'--left':entry.pose.left+'px','--top':entry.pose.top+'px','--angle':entry.pose.angle+'deg','--pull':visibleCard(entry)?.selected?'-32px':'0px',zIndex:entry.pose.layer,...entry.style}):entry.style;}
</script>
<template><span ref="parking" hidden aria-hidden="true" data-card-parking/>
  <template v-for="entry in entries" :key="entry.uid"><Teleport v-if="entry.target || parking" :to="entry.target || parking!">
    <button :ref="value=>node(entry,value)" type="button" class="subject-card candidate-card" :class="{selected:visibleCard(entry)?.selected,'is-transfer-card':['staged','pending','floating'].includes(entry.dock),'is-floating-card':entry.dock==='floating'}" :style="style(entry)" :hidden="entry.hidden" :disabled="entry.disabled || visibleCard(entry)?.disabled"
      :data-card-render-id="entry.uid" :data-card-dock="entry.dock" data-motion="none" :data-mode="entry.mode" :data-subject="visibleCard(entry)?.id||''" :data-student-id="visibleCard(entry)?.id||''" :data-front="entry.front?.id||''" :data-back="entry.back?.id||''" :data-testid="visibleCard(entry)?.testId"
      :role="visibleCard(entry)&&Object.hasOwn(visibleCard(entry)!,'selected')?'checkbox':undefined" :aria-checked="visibleCard(entry)&&Object.hasOwn(visibleCard(entry)!,'selected')?!!visibleCard(entry)?.selected:undefined" :aria-pressed="visibleCard(entry)?.actionOnly || Object.hasOwn(visibleCard(entry)||{},'selected')?undefined:false"
      :aria-label="visibleCard(entry)?`${visibleCard(entry)?.number??''}号 ${visibleCard(entry)?.name||''}，${visibleCard(entry)?.caption||'点按选择'}`:'空卡位'" @click="entry.node&&entry.select(entry,entry.node)">
      <span :ref="value=>turn(entry,value)" class="card-turn" :style="{transform:`rotateY(${entry.side*180}deg)`}"><StudentCardFace :card="entry.front" :side="0" :visible="entry.side===0"/><StudentCardFace :card="entry.back" :side="1" :visible="entry.side===1"/></span>
    </button>
  </Teleport></template>
</template>
