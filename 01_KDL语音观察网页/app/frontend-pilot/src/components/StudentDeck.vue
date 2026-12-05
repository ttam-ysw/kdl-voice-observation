<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { CSSProperties, ComponentPublicInstance } from 'vue';
import type { StudentCard } from '../cards/types.ts';
import { cardMotion } from '../cards/types.ts';
import { fanGeometry, requestedPage } from '../cards/geometry.ts';
import { createCardScene, setCardDock, visibleCard } from '../cards/scene.ts';
import type { CardEntry, CardScene } from '../cards/scene.ts';
import { createWaveQueue } from '../cards/wave.ts';
import type { WavePlayback, WaveRequest } from '../cards/wave.ts';
import StudentCardScene from './StudentCardScene.vue';
const props=withDefaults(defineProps<{cards:StudentCard[];label?:string;testId?:string;scene?:CardScene;animateEntrance?:boolean}>(),{label:'观察对象',animateEntrance:true});
const emit=defineEmits<{select:[card:StudentCard,trigger:HTMLButtonElement]}>();
const ownScene=!props.scene,scene=props.scene??createCardScene(),fan=ref<HTMLElement>(),root=ref<HTMLElement>();
const slots=shallowRef<CardEntry[]>([]),page=ref(0),target=ref(0),phase=ref('idle'),failure=ref('');
const pageCount=computed(()=>Math.ceil(props.cards.length/5)),effects=new Set<Animation>(),preferred=new Map<string,CardEntry>();
let alive=true,selecting=false,entrance=true,observer:ResizeObserver|undefined,media:MediaQueryList|undefined;
let wave:ReturnType<typeof createWaveQueue<CardEntry>>|undefined;
const signature=()=>JSON.stringify(props.cards.map(card=>[card.id,card.name,card.number,card.tone,card.caption,Object.hasOwn(card,'selected')?card.selected:'uncontrolled',card.disabled,card.actionOnly,card.testId,card.actionTestId]));
let lastSignature='', lastStructure='', pendingStructure=false;
const structure=()=>JSON.stringify(props.cards.map(card=>card.id));
function refreshState(){
  const byId=new Map(props.cards.map(card=>[card.id,card]));
  for(const entry of scene.entries){
    if(entry.locked)continue;
    if(entry.front&&byId.has(entry.front.id))entry.front=byId.get(entry.front.id)!;
    if(entry.back&&byId.has(entry.back.id))entry.back=byId.get(entry.back.id)!;
    entry.disabled=!!visibleCard(entry)?.disabled;
  }
}
const reduced=()=>media?.matches??matchMedia('(prefers-reduced-motion: reduce)').matches;
const descriptor=(p:number,slot:number)=>props.cards[p*5+slot]??null;
const range=computed(()=>props.cards.length?props.label+' '+(target.value*5+1)+'–'+Math.min((target.value+1)*5,props.cards.length)+' / '+props.cards.length:props.label+' 0 / 0');
function stopEffects(){for(const effect of effects)effect.cancel();effects.clear();}
function sync(){for(const [i,entry]of slots.value.entries()){if(entry.locked)continue;entry.side=page.value%2 as 0|1;const other=pageCount.value===2?1-page.value:Math.min(pageCount.value-1,page.value+1);entry.front=descriptor(entry.side===0?page.value:other,i);entry.back=descriptor(entry.side===1?page.value:other,i);entry.hidden=!descriptor(page.value,i);entry.disabled=!!descriptor(page.value,i)?.disabled;}}
function layout(){if(!fan.value)return;const first=slots.value.map(entry=>{const node=entry.node;return node&&node.parentElement===fan.value&&!node.hidden?node:entry.anchor?.isConnected?entry.anchor:null;}).find(node=>node&&node.offsetWidth>0);const poses=fanGeometry({width:fan.value.clientWidth||342,height:fan.value.clientHeight,cardWidth:first?.offsetWidth||100,cardHeight:first?.offsetHeight||162,count:slots.value.length});for(const [i,entry]of slots.value.entries())entry.pose=poses[i]!;}
function click(entry:CardEntry,node:HTMLButtonElement){const card=visibleCard(entry),current=props.cards.find(item=>item.id===card?.id);if(!card||!current||current.disabled||phase.value!=='idle'||selecting||entry.disabled||entry.locked)return;selecting=true;try{emit('select',current,node);}finally{selecting=false;}}
function play(entry:CardEntry,request:WaveRequest):WavePlayback{
  const running:Animation[]=[];let rate=1,cancelled=false;
  const finished=(async()=>{
    const node=entry.node,turn=entry.turn;if(!node||!turn)return;
    const style=getComputedStyle(node),matrix=new DOMMatrixReadOnly(getComputedStyle(turn).transform),angle=Math.atan2(-matrix.m13,matrix.m11)*180/Math.PI;
    const nextSide=(Math.cos(angle*Math.PI/180)>=0?1:0)as 0|1,slot=slots.value.indexOf(entry),card=descriptor(request.page,slot);
    if(nextSide)entry.back=card;else entry.front=card;
    const pull=card?.selected?-cardMotion.pull:0,a=entry.pose.angle,start=style.transform,opacity=node.hidden?0:Number(style.opacity);
    entry.hidden=false;await nextTick();if(cancelled||!alive)return;
    const options:KeyframeAnimationOptions={duration:cardMotion.flip,delay:Math.max(0,request.at-performance.now()),fill:'both',easing:'linear'};
    running.push(node.animate([{transform:start,opacity,offset:0,easing:cardMotion.glide},{transform:'rotate('+a+'deg) translateY('+(pull-56)+'px) scale(1.045)',opacity:card?1:0,offset:.28,easing:'cubic-bezier(.42,0,.7,1)'},{transform:'rotate('+a+'deg) translateY('+(pull-28)+'px) scale(1.02)',opacity:card?1:0,offset:.62,easing:cardMotion.land},{transform:'rotate('+a+'deg) translateY('+pull+'px)',opacity:card?1:0,offset:1}],options),
      turn.animate([{transform:'rotateY('+angle+'deg)',offset:0,easing:cardMotion.glide},{transform:'rotateY('+(angle+request.direction*180)+'deg)',offset:.82},{transform:'rotateY('+(angle+request.direction*180)+'deg)',offset:1}],options));
    for(const effect of running){effects.add(effect);effect.updatePlaybackRate(rate);}
    await Promise.all(running.map(effect=>effect.finished.catch(()=>{})));if(cancelled||!alive)return;
    entry.side=nextSide;entry.hidden=!card;await nextTick();
  })();
  return{finished,updateRate(value){rate=value;for(const effect of running)effect.updatePlaybackRate(value);},cancel(){cancelled=true;for(const effect of running){effect.cancel();effects.delete(effect);}}};
}
function makeWave(){wave?.cancel();wave=createWaveQueue({items:slots.value,play,reduced,busy(){phase.value='flipping';},settled(value){if(!alive)return;page.value=value;target.value=value;phase.value='idle';sync();layout();if(pendingStructure){pendingStructure=false;void reconcile();}},failed(error){failure.value=error instanceof Error?error.message:'卡牌动画未完成';phase.value='error';}});}
async function reconcile(){
  if(!fan.value)return;if(new Set(props.cards.map(c=>c.id)).size!==props.cards.length)throw Error('CARD_IDS_MUST_BE_UNIQUE');
  wave?.cancel();stopEffects();phase.value='idle';page.value=Math.max(0,Math.min(pageCount.value-1,target.value));target.value=page.value;
  const previous=slots.value,wanted=props.cards.slice(page.value*5,page.value*5+5),used=new Set<CardEntry>();
  const next=Array.from({length:Math.min(5,props.cards.length)},(_,slot)=>{const card=wanted[slot];
    const entry=card?(preferred.get(card.id)??previous.find(e=>!used.has(e)&&visibleCard(e)?.id===card.id&&(!e.locked||e.reserved))??scene.entries.find(e=>!used.has(e)&&!e.locked&&visibleCard(e)?.id===card.id)??scene.create(card)):(previous.find(e=>!used.has(e)&&!e.locked&&!wanted.some(c=>c.id===visibleCard(e)?.id))??scene.create());
    if(card)preferred.delete(card.id);used.add(entry);entry.home=fan.value!;entry.select=click;
    if(!entry.locked)setCardDock(entry,fan.value!,'fan');return entry;
  });
  slots.value=next;for(const e of previous)if(!used.has(e)&&!e.locked)scene.remove(e);
  sync();await nextTick();if(!alive)return;layout();makeWave();
}
async function deal(){if(!fan.value||reduced())return;phase.value='dealing';root.value!.dataset.dealRuns=String(1+Number(root.value!.dataset.dealRuns||0));
  const generation=wave?.generation;
  await Promise.all([...slots.value].reverse().map(async(entry,i)=>{const node=entry.node;if(!node)return;const a=entry.pose.angle,pull=visibleCard(entry)?.selected?-32:0,x=fan.value!.clientWidth-node.offsetLeft+100;
    const effect=node.animate([{opacity:1,transform:'translateX('+x+'px) rotate(0deg) translateY('+pull+'px)',offset:0,easing:cardMotion.glide},{opacity:1,transform:'translateX(8px) rotate('+(a*.85)+'deg) translateY('+pull+'px)',offset:.72,easing:cardMotion.land},{opacity:1,transform:'translateX(-2px) rotate('+(a+.4)+'deg) translateY('+pull+'px)',offset:.9,easing:cardMotion.land},{opacity:1,transform:'translateX(0px) rotate('+a+'deg) translateY('+pull+'px)',offset:1}],{duration:cardMotion.deal,delay:i*cardMotion.dealStagger,easing:'linear',fill:'both'});effects.add(effect);await effect.finished.catch(()=>{});effect.cancel();effects.delete(effect);}));
  if(alive&&phase.value==='dealing'&&generation===wave?.generation)phase.value='idle';
}
function flip(delta:number){const next=requestedPage(target.value,delta,pageCount.value);if(!pageCount.value||next===target.value||selecting)return;if(phase.value==='dealing'){stopEffects();phase.value='idle';}const direction=next>target.value?1:-1;target.value=next;wave?.enqueue(next,direction);}
function resized(){if(phase.value==='flipping'){wave?.cancel();page.value=target.value;phase.value='idle';sync();}layout();if(entrance&&fan.value?.clientWidth&&fan.value.clientHeight){entrance=false;void deal();}}
function preference(){if(reduced()){wave?.cancel();stopEffects();page.value=target.value;phase.value='idle';sync();}resized();}
watch(()=>props.cards,()=>{const next=signature(),shape=structure();if(next===lastSignature)return;lastSignature=next;if(shape===lastStructure){refreshState();return;}lastStructure=shape;if(phase.value==='flipping'){pendingStructure=true;refreshState();}else void reconcile();},{deep:true});
onMounted(async()=>{media=matchMedia('(prefers-reduced-motion: reduce)');media.addEventListener('change',preference);entrance=props.animateEntrance;lastSignature=signature();lastStructure=structure();await reconcile();observer=new ResizeObserver(resized);observer.observe(fan.value!);window.addEventListener('resize',resized);resized();});
onBeforeUnmount(()=>{alive=false;wave?.cancel();stopEffects();observer?.disconnect();media?.removeEventListener('change',preference);window.removeEventListener('resize',resized);if(ownScene)scene.dispose();else for(const e of slots.value)if(!e.locked)scene.remove(e);});
function placeholder(entry:CardEntry):CSSProperties{return{position:'absolute',left:entry.pose.left+'px',top:entry.pose.top+'px',transform:'rotate('+entry.pose.angle+'deg) translateY('+(visibleCard(entry)?.selected?-32:0)+'px)',transformOrigin:'50% 90%',visibility:'hidden'};}
function anchor(entry:CardEntry,value:Element|ComponentPublicInstance|null){entry.anchor=value instanceof HTMLElement?value:null;}
defineExpose({getCard:(id:string)=>slots.value.find(e=>visibleCard(e)?.id===id)?.node,getEntry:(id:string)=>slots.value.find(e=>visibleCard(e)?.id===id),updateLayout:resized,
  async adopt(id:string,entry:CardEntry){entry.locked=false;entry.reserved=false;preferred.set(id,entry);const at=props.cards.findIndex(card=>card.id===id);if(at>=0){page.value=Math.floor(at/5);target.value=page.value;}await reconcile();},async refresh(){await reconcile();}});
</script>
<template><div class="pilot-deck-host"><section ref="root" class="online-student-deck" :aria-label="label" :data-testid="testId" :data-page="page" :data-target-page="target" :data-motion-state="phase" :data-motion-generation="wave?.generation??0" data-card-renderer="vue">
  <div class="candidate-toolbar online-student-toolbar" :hidden="!cards.length"><span class="candidate-range online-caption" role="status" aria-live="polite">{{range}}</span><KdlButton v-if="pageCount===2" type="button" class="flip-candidates online-deck-flip" data-motion="none" :aria-label="'翻转，查看'+(target?'前':'后')+'五个'+label" @click="flip(1)">翻转</KdlButton><template v-else-if="pageCount>2"><KdlButton type="button" class="online-deck-previous" data-motion="none" :disabled="target<=0" @click="flip(-1)">上一组</KdlButton><KdlButton type="button" class="online-deck-next" data-motion="none" :disabled="target>=pageCount-1" @click="flip(1)">下一组</KdlButton></template></div>
  <div ref="fan" class="deck online-student-fan" :aria-label="label+'卡牌'" :inert="phase!=='idle'" :data-flipping="phase==='flipping'?true:undefined"><span v-for="entry in slots.filter(e=>e.reserved&&e.dock!=='fan')" :key="entry.uid" :ref="value=>anchor(entry,value)" class="student-card-origin" :style="placeholder(entry)" aria-hidden="true"/></div>
  <p v-if="failure" class="online-error" role="alert">{{failure}}</p><StudentCardScene v-if="ownScene" :scene="scene"/>
</section></div></template>
<style scoped>.student-card-origin{width:100px;height:162px}@media(max-width:350px){.student-card-origin{width:92px;height:154px}}</style>
