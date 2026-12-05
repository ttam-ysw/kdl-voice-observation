<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue';
import {KdlButton,KdlIconButton,KdlEmptyState} from '../ui/index.ts';
import {conversationGroups,hasConversationContent,type ConversationTurn} from '../services/interview-conversation.ts';
import {preserveInterviewScroll} from '../services/interview-scroll.ts';
import InterviewSpeakerReview from './InterviewSpeakerReview.vue';
import { identityValue } from '../interview-types.ts';
import { speakerIdentity, type SpeakerChoice, type SaveSpeaker } from '../services/interview-speakers.ts';
const props=defineProps<{turns:readonly ConversationTurn[];pendingSpeakers?:{turnIds:string[];promptReady:boolean}[];partial?:string;listening?:boolean;busy?:boolean; ended?:boolean; singleSegment?:boolean; local?:boolean; choices?:SpeakerChoice[]; saveSpeaker?:SaveSpeaker; resolveSpeaker:(id:string)=>string}>();
const emit=defineEmits<{edit:[id:string,event:MouseEvent];play:[ids:string[]]; speakerOpened:[open:boolean]; stopAudio:[]}>();
const groups=computed(()=>conversationGroups(props.turns, props.singleSegment ?? true)), scroll=ref<HTMLElement>();
const review=ref<InstanceType<typeof InterviewSpeakerReview>>();
let restoreReviewPosition: (() => void) | undefined;
function speakerOpened(open: boolean) {
  const box = scroll.value;
  if (open && box) {
    const top = box.scrollTop, height = box.scrollHeight;
    const restoreAnchor = preserveInterviewScroll(box);
    restoreReviewPosition = () => {
      if (!box.isConnected) return;
      if (box.scrollHeight === height) box.scrollTop = top;
      else restoreAnchor();
    };
  } else if (restoreReviewPosition) {
    void nextTick(restoreReviewPosition);
    restoreReviewPosition = undefined;
  }
  emit('speakerOpened', open);
}
function label(turn: ConversationTurn) {
  if (turn.identity?.kind==='student') {
    const match=props.choices?.find(person=>person.key===identityValue(speakerIdentity(turn)));
    if (match) return match.label;
  }
  return props.resolveSpeaker(turn.id);
}
const readySpeaker = computed(()=> {
  for(const group of props.pendingSpeakers??[]) {
    if (!group.promptReady) continue;
    const turn=props.turns.find(t=>!t.identity && group.turnIds.includes(t.id) && hasConversationContent(t.effectiveText));
    if(turn)return turn;
  }
});
const visiblePartial=computed(()=>hasConversationContent(props.partial)?props.partial:'');
watch(() => [props.turns, visiblePartial.value] as const, ([turns, draft], [previous, oldDraft]) => {
  const box = scroll.value;
  if (!box) return;
  const tailChanged = draft !== oldDraft || turns.at(-1)?.id !== previous.at(-1)?.id;
  if (props.listening && !restoreReviewPosition && tailChanged && box.scrollHeight - box.clientHeight - box.scrollTop <= 24) {
    void nextTick(() => { if (box.isConnected) box.scrollTop = box.scrollHeight; });
  } else if (turns !== previous) {
    const restore = preserveInterviewScroll(box);
    void nextTick(restore);
  }
}, { flush: 'pre' });
function clock(ms:number|undefined){if(ms==null)return '—';const sec=Math.floor(ms/1000);return `${Math.floor(sec/60).toString().padStart(2,'0')}:${(sec%60).toString().padStart(2,'0')}`;}
</script>
<template><div class="conversation-workspace">
  <KdlButton v-if="readySpeaker && !ended && saveSpeaker" size="sm" priority="quiet" tone="blue" :disabled="busy||review?.working" @click="review?.open([readySpeaker],$event.currentTarget as HTMLElement)">有一组声音可以确认发言人</KdlButton>
  <InterviewSpeakerReview v-if="saveSpeaker && choices" ref="review" :turns="turns" :choices="choices" :save="saveSpeaker" :busy="!!busy" :ended="!!ended" :single-segment="singleSegment??true" :local="!!local" @opened="speakerOpened" @stop-audio="emit('stopAudio')">
    <template #audio="{turn}"><slot name="speaker-audio" :turn="turn"/></template>
  </InterviewSpeakerReview>
  <section ref="scroll" class="conversation-scroll" :class="{'is-listening':listening}" data-testid="interview-live-transcript" aria-label="访谈时间线">
  <TransitionGroup name="speaker-arrive" tag="div" class="conversation-groups">
    <article v-for="group in groups" :key="group.id" class="conversation-group" :data-speaker-group="group.id" :data-kind="group.turns[0]?.identity?.kind??'unknown'">
      <header><span class="speaker-avatar" aria-hidden="true">{{resolveSpeaker(group.id).slice(0,1)}}</span><KdlButton v-if="saveSpeaker" class="speaker-label" :data-testid="'interview-speaker-'+group.id" priority="quiet" :disabled="busy || review?.working" :aria-label="label(group.turns[0]!)+'，'+(group.turns[0]?.identity?'更改发言人':'确认是谁')" @click="review?.open(group.turns,$event.currentTarget as HTMLElement)"><strong>{{label(group.turns[0]!)}}</strong><small>{{group.turns[0]?.identity?'更改':'确认是谁'}} ›</small></KdlButton><strong v-else>{{label(group.turns[0]!)}}</strong><time>{{clock(group.turns[0]?.audio?.startMs)}}</time><KdlIconButton label="回听这段发言" tone="blue" priority="quiet" :disabled="busy||!group.turns.some(t=>t.audio)" :data-testid="'interview-timeline-play-'+group.id" @click="emit('play',group.turns.map(t=>t.id))"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7Z"/></svg></KdlIconButton></header>
      <div class="conversation-bubble"><KdlButton v-for="turn in group.turns" :key="turn.id" class="conversation-utterance" priority="quiet" :disabled="busy" :data-turn="turn.id" :data-testid="'interview-turn-'+turn.id" @click="emit('edit',turn.id,$event)">{{turn.effectiveText}}</KdlButton></div>
    </article>
  </TransitionGroup>
  <div v-if="visiblePartial" class="conversation-draft" data-testid="interview-partial"><small>正在转写 · 发言人待确定</small><p>{{visiblePartial}}<i aria-hidden="true"/></p></div>
  <KdlEmptyState v-if="!groups.length&&!visiblePartial" :title="listening?'正在聆听，等待转写':'从一段对话开始'" detail="原音和确定的原话会保留在这里。"/>
</section></div></template>
<style scoped>
.conversation-workspace{position:relative;display:flex;flex:1;flex-direction:column;min-width:0;min-height:0;height:100%}
.conversation-group header button.speaker-label{display:flex;flex:1;min-width:0;width:auto;height:auto;min-height:44px;padding:4px 0;justify-content:flex-start;text-align:left;white-space:normal}
.speaker-label :deep(.kdl-button__content){display:flex;flex-wrap:wrap;align-items:baseline;justify-content:flex-start;gap:2px 6px}.speaker-label small{font-size:11px;color:#315a94;white-space:nowrap}

.conversation-scroll{flex:1;min-height:0;overflow:auto;padding:14px 2px 24px;overscroll-behavior:contain;scrollbar-width:thin}.conversation-scroll.is-listening{overflow-anchor:none}.conversation-group{margin:0 0 22px;padding-left:14px;border-left:1px solid #d8e3dc;position:relative}.conversation-group::before{content:'';position:absolute;left:-4px;top:19px;width:7px;height:7px;border-radius:50%;background:#7f9388}.conversation-group[data-kind=student]::before{background:#155eef}.conversation-group[data-kind=member]::before{background:#248641}.conversation-group header{display:flex;align-items:center;gap:8px;min-height:44px;margin-bottom:7px}.speaker-avatar{display:grid;place-items:center;width:28px;height:28px;flex:none;border-radius:9px;background:#e3eee5;color:#248641;font-size:12px}.conversation-group[data-kind=student] .speaker-avatar{background:#e4ecfd;color:#155eef}.conversation-group strong{font-size:14px;flex:1;min-width:0;overflow-wrap:anywhere}.conversation-group time{font-size:10px;color:#7b8c94;font-variant-numeric:tabular-nums}.conversation-group header button{width:44px;height:44px;min-width:44px;border:0;background:transparent;padding:10px}.conversation-group svg{width:18px;height:18px;fill:#155eef;stroke:none}.conversation-bubble{padding:5px 14px;background:#fff;border:1px solid #e1e8e4;border-radius:3px 16px 16px 16px}.conversation-group[data-kind=student] .conversation-bubble{background:#edf3ff;border-color:#e0e9fc}.conversation-utterance[data-kdl-ui=button]{display:block;width:100%;min-height:44px;padding:10px 0;text-align:left;background:transparent;border:0;box-shadow:none;color:#18232d;font-size:16px;line-height:1.85;font-weight:400;white-space:pre-wrap;overflow-wrap:anywhere}.conversation-utterance :deep(.kdl-button__content){display:block;text-align:left}.conversation-utterance+.conversation-utterance{padding-top:0}.conversation-draft{padding:6px 16px;color:#637fae}.conversation-draft small{font-size:11px}.conversation-draft p{font-size:16px;line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere}.conversation-draft i{display:inline-block;width:1px;height:17px;background:#155eef;vertical-align:-2px;margin-left:3px;animation:cursor 1.2s ease-in-out infinite}.speaker-arrive-enter-active{transition:opacity .32s ease,transform .32s cubic-bezier(.22,.75,.22,1)}.speaker-arrive-enter-from{opacity:0;transform:translateY(9px)}@keyframes cursor{50%{opacity:.3}}@media(prefers-reduced-motion:reduce){.speaker-arrive-enter-active{transition:none}.conversation-draft i{animation:none}}
</style>
