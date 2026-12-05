<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { InterviewTurn } from '../services/interview-types.ts';
import type { FullInterview } from '../interview-types.ts';
import { interviewCaptureTurn } from '../services/interview-strategy.ts';
import { interviewHighlights, domainTones } from '../services/interview-highlights.ts';
import type { HighlightPiece } from '../services/interview-highlights.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
import { KdlButton, KdlEmptyState, KdlIconButton } from '../ui/index.ts';
import KdlPopover from '../ui/components/KdlPopover.vue';
import {preserveInterviewScroll} from '../services/interview-scroll.ts';
const props=defineProps<{turns:readonly InterviewTurn[];derived:FullInterview|null;listening?:boolean;partial?:string;timeline?:boolean;durationMs?:number;busy?:boolean;resolveSpeaker?:(turn:InterviewTurn)=>string}>();
const emit=defineEmits<{inspect:[turn:InterviewTurn,derived:boolean];play:[turn:InterviewTurn]}>();
interface Selection { turnId:string; signature:string; trigger:HTMLElement }
const selected=ref<Selection>();let alive=true,selectionGeneration=0,invalidating:Selection|undefined;
const popover=ref<InstanceType<typeof KdlPopover>>();
const scroll=ref<HTMLElement>();
watch(()=>props.turns,()=>{const restore=preserveInterviewScroll(scroll.value);void nextTick(restore);},{flush:'pre'});
const rows=computed(()=>props.turns.map(turn=>{
  const projection=interviewCaptureTurn(turn,props.derived), current=turn.evidence&&!turn.evidence.stale&&(!turn.evidence.source||turn.evidence.source.sha256===turn.source.sha256&&turn.evidence.source.version===turn.source.version)?turn.evidence:null;
  const units=current?.units??projection?.evidence?.units??[];
  return{turn,pieces:interviewHighlights(turn.source,units),derived:!current&&!!projection};
}));
function signature(turn:InterviewTurn,piece:HighlightPiece,derived:boolean){return JSON.stringify([turn.source,turn.identityVersion,turn.identity,derived,piece.text,piece.tones,piece.units]);}
function resolveSelection(item:Selection|undefined){
  if(!item)return undefined;const row=rows.value.find(row=>row.turn.id===item.turnId);
  const piece=row?.pieces.find(piece=>piece.units.length&&signature(row.turn,piece,row.derived)===item.signature);
  return row&&piece?{turn:row.turn,piece,derived:row.derived,trigger:item.trigger}:undefined;
}
const currentSelection=computed(()=>resolveSelection(selected.value));
function select(turn:InterviewTurn,piece:HighlightPiece,derived:boolean,event:MouseEvent){selectionGeneration++;selected.value={turnId:turn.id,signature:signature(turn,piece,derived),trigger:event.currentTarget as HTMLElement};}
watch(rows,()=>{
  const item=selected.value;if(!item||resolveSelection(item)||invalidating===item)return;
  selectionGeneration++;invalidating=item;
  // Hide invalid actions immediately, then let the common surface finish its
  // normal closing motion before removing the shell and restoring focus.
  void nextTick().then(async()=>{if(!alive||selected.value!==item)return;const closed=await popover.value?.close();if(closed!==false&&selected.value===item)selected.value=undefined;})
    .finally(()=>{if(invalidating===item)invalidating=undefined;});
},{flush:'sync'});
async function inspectSelected(){
  const item=selected.value,generation=selectionGeneration;if(!item||!resolveSelection(item))return;
  if(await popover.value?.close()===false||!alive||generation!==selectionGeneration)return;
  // Closing animation is asynchronous; source, speaker and current units must
  // still describe the original selection before handing it to the editor.
  const current=resolveSelection(item);if(current)emit('inspect',current.turn,current.derived);
}
onBeforeUnmount(()=>{alive=false;selectionGeneration++;});
function color(tones:string[]){const colors=tones.map(tone=>({blue:'#dbe7ff',green:'#d8efde',red:'#f8d9d7'})[tone]);return tones.length===1?colors[0]:`linear-gradient(to bottom,${colors.map((value,index)=>`${value} ${index*100/colors.length}% ${(index+1)*100/colors.length}%`).join(',')})`;}
function speakerName(turn:InterviewTurn){return turn.identity?.name ?? (turn.identity?.kind==='unrelated'?'无关人员':turn.firstFinal?.provider==='iflytek'?'声音 '+(turn.speakerLabel.match(/:role:([^:]+)$/)?.[1]??'待确认'):turn.speakerLabel);}
function indicatorNames(ids:string[]){return ids.map(id=>{const item=guidanceCatalog.indicators.find(i=>i.id===id);return item?`${item.domain} · ${item.name??id}`:id;}).join('；');}
function timeLabel(ms:number|undefined){if(ms===undefined||!Number.isFinite(ms))return '—';const seconds=Math.floor(ms/1000);return `${Math.floor(seconds/60).toString().padStart(2,'0')}:${(seconds%60).toString().padStart(2,'0')}`;}
</script>
<template><section class="interview-transcript" :class="{'interview-timeline':timeline}" data-testid="interview-live-transcript" aria-label="已保存访谈文字">
  <p v-if="!timeline" class="transcript-legend"><span v-for="(tone,domain) in domainTones" :key="domain" :data-tone="tone">{{ domain }}</span></p>
  <div ref="scroll" class="transcript-scroll" tabindex="0" aria-label="访谈文字记录"><article v-for="row in rows" :key="row.turn.id" :data-turn="row.turn.id" :data-speaker-kind="row.turn.identity?.kind??'unknown'"><template v-if="timeline"><time class="timeline-time" :aria-label="row.turn.audio?'原音起始时间':'暂无可靠原音时间'">{{timeLabel(row.turn.audio?.startMs)}}</time><span class="timeline-dot" aria-hidden="true"/><header class="timeline-turn-heading"><strong>{{resolveSpeaker?.(row.turn)??speakerName(row.turn)}}</strong><KdlIconButton class="timeline-play" tone="blue" priority="quiet" :label="'回听'+(resolveSpeaker?.(row.turn)??speakerName(row.turn))+'的这段原话'" :disabled="busy||!row.turn.audio" :title="!row.turn.audio?'这段原话暂无可靠的回听范围':listening?'暂停录音并回听这段原话':'回听这段原话'" :data-testid="'interview-timeline-play-'+row.turn.id" @click="emit('play',row.turn)"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12"/><path d="m10 7 7 5-7 5Z"/></svg></KdlIconButton></header></template><small v-else>{{ row.turn.firstFinal?'首次转写已保存':'人工整理' }} · {{ speakerName(row.turn) }}</small><p><template v-for="(piece,index) in row.pieces" :key="index"><KdlButton v-if="piece.units.length" class="transcript-highlight" priority="quiet" :style="{background:color(piece.tones)}" :aria-label="'查看分类与来源：'+piece.text" @click="select(row.turn,piece,row.derived,$event)">{{ piece.text }}</KdlButton><template v-else>{{ piece.text }}</template></template></p><small v-if="timeline" class="timeline-text-saved">{{row.turn.manualOriginal?'人工整理已保存':'原话已保存'}}{{row.turn.version>1?' · 修订记录保留':''}}</small></article><article v-show="partial" class="transcript-partial" data-testid="interview-partial"><template v-if="timeline"><time class="timeline-time">{{timeLabel(durationMs)}}</time><span class="timeline-dot" aria-hidden="true"/></template><small>正在转写 · 尚未确定</small><p>{{partial}}</p></article><KdlEmptyState v-if="!rows.length&&!partial" :title="listening?'正在聆听，等待转写':'从一段对话开始'" :detail="timeline?'点击下方开始访谈；原音和原话会按时间保留。':'分类结果出现后，可点按彩色片段查看来源。'"/></div>
  <KdlPopover v-if="selected" ref="popover" title="分类与原句" :trigger="selected.trigger" @close="selected=undefined"><div v-if="currentSelection" class="transcript-source"><p>「{{ currentSelection.piece.text }}」</p><article v-for="unit in currentSelection.piece.units" :key="unit.id"><strong>{{ unit.status==='human_modified'?'人工核对关联':'模型候选，待教师核对' }}</strong><p>{{ indicatorNames(unit.indicatorIds) }}</p><small>来源版本 {{ currentSelection.turn.source.version }} · {{ currentSelection.turn.id }}</small></article><KdlButton @click="inspectSelected">查看完整来源与记录</KdlButton></div><p v-else class="transcript-source" role="status">关联已更新，请重新点选。</p></KdlPopover>
</section></template>
<style scoped>.transcript-partial{color:#155eef;white-space:pre-wrap;overflow-wrap:anywhere}.interview-transcript{display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden}.transcript-legend{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 8px;font-size:10px}.transcript-legend span{border-bottom:4px solid}.transcript-legend [data-tone=blue]{border-color:#9ab8ff}.transcript-legend [data-tone=green]{border-color:#9dd3aa}.transcript-legend [data-tone=red]{border-color:#eaa19d}.transcript-scroll{flex:1;overflow:auto;min-height:0;overscroll-behavior:contain}.transcript-scroll article{margin:0 0 12px}.transcript-scroll small{font-size:10px;color:#65726d}.transcript-scroll p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;font-size:14px}.transcript-highlight{display:inline;min-height:0;min-width:0;padding:1px 0;border:0;border-radius:3px;box-shadow:none;font:inherit;line-height:inherit;vertical-align:baseline;text-align:start;color:inherit}.transcript-source{max-height:45dvh;overflow:auto;font-size:13px;line-height:1.6}
.interview-timeline{height:100%}.interview-timeline .transcript-scroll{padding:4px 0 24px;scrollbar-width:thin}
.interview-timeline .transcript-scroll article{position:relative;margin:0;padding:0 0 18px 70px;min-height:92px}
.interview-timeline .transcript-scroll article::before{content:'';position:absolute;left:54px;top:24px;bottom:0;border-left:1px solid #d8e1e1}
.interview-timeline .transcript-scroll article:last-of-type::before{display:none}
.timeline-time{position:absolute;left:0;top:15px;font-size:10px;font-variant-numeric:tabular-nums;color:#697b89;line-height:1.4}
.timeline-dot{position:absolute;left:50px;top:17px;width:8px;height:8px;border-radius:50%;background:#8a9caa}
[data-speaker-kind=member]>.timeline-dot{background:#78ad8a}[data-speaker-kind=student]>.timeline-dot{background:#7c9fe8}
.timeline-turn-heading{display:flex;gap:8px;align-items:center;min-height:40px}.timeline-turn-heading strong{flex:1;min-width:0;font-size:14px;line-height:1.45;overflow-wrap:anywhere;color:#18232d}
.interview-timeline .timeline-play{inline-size:44px;block-size:44px;min-block-size:44px;min-inline-size:44px;padding:10px;border:0;box-shadow:none;background:transparent}.interview-timeline .timeline-play :deep(svg){inline-size:24px;block-size:24px;stroke:none}.interview-timeline .timeline-play circle{fill:#e8efff;stroke:none}.interview-timeline .timeline-play path{fill:#155eef;stroke:none}
.interview-timeline .transcript-scroll p{font-size:15px;line-height:1.8;margin:4px 0 10px}
.interview-timeline .timeline-text-saved{display:block;font-size:10px;color:#697b80;padding-bottom:12px;border-bottom:1px solid #e6ebeb}
.interview-timeline .transcript-partial{padding-top:14px!important}.interview-timeline .transcript-partial small{color:#155eef;font-size:11px}.interview-timeline .transcript-partial p{color:#5976a6}
.interview-timeline .transcript-partial .timeline-dot{background:#c93430;box-shadow:0 0 0 4px #f9e4e2}.interview-timeline .transcript-partial .timeline-time{top:15px}
@media(max-width:350px){.interview-timeline .transcript-scroll article{padding-left:56px}.timeline-dot{left:39px}.interview-timeline .transcript-scroll article::before{left:43px}.timeline-time{font-size:9px}}
</style>
