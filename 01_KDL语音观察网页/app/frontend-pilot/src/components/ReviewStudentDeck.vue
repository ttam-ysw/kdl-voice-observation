<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { StudentCard } from '../cards/types.ts';
import { createCardScene, visibleCard } from '../cards/scene.ts';
import type { CardEntry } from '../cards/scene.ts';
import StudentCardScene from './StudentCardScene.vue';
const props=defineProps<{cards:StudentCard[];disabled?:boolean}>(),emit=defineEmits<{select:[card:StudentCard,trigger:HTMLButtonElement]}>();
const scene=createCardScene(),entries=shallowRef<CardEntry[]>([]),deck=ref<HTMLElement>();
function anchor(entry:CardEntry,value:Element|ComponentPublicInstance|null){entry.anchor=value instanceof HTMLElement?value:null;}
async function update(){if(!deck.value)return;const previous=entries.value;entries.value=props.cards.map((card,i)=>{const entry=previous.find(e=>visibleCard(e)?.id===card.id)??scene.create(card);if(!entry.locked){entry.front=card;entry.back=null;entry.side=0;entry.dock='fan';entry.target=deck.value!;}entry.home=deck.value!;entry.pose={...entry.pose,layer:i};entry.mode='review';entry.disabled=props.disabled??false;entry.select=(_,node)=>emit('select',card,node);return entry;});for(const entry of previous)if(!entries.value.includes(entry)&&!entry.locked)scene.remove(entry);await nextTick();}
watch(()=>[props.cards,props.disabled],()=>{void update();},{deep:true});onMounted(()=>{void update();});onBeforeUnmount(()=>scene.dispose());
</script>
<template><div ref="deck" class="review-deck vue-review-deck" data-card-renderer="vue"><span v-for="entry in entries.filter(e=>e.reserved&&e.dock!=='fan')" :key="entry.uid" :ref="value=>anchor(entry,value)" class="subject-card review-card-origin" :style="{order:entry.pose.layer,visibility:'hidden'}" aria-hidden="true"/></div><StudentCardScene :scene="scene"/></template>
<style scoped>.vue-review-deck:deep(>.candidate-card){position:relative;left:auto;top:auto;transform:none;min-width:0;padding:0;height:174px}.vue-review-deck:deep(.card-face){position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-between;padding:14px;border:1px solid var(--accent);border-radius:16px;background:var(--soft);color:var(--accent);box-shadow:0 10px 24px #18232d15}.vue-review-deck:deep(.card-turn){position:absolute;inset:0}.review-card-origin{height:174px}</style>
