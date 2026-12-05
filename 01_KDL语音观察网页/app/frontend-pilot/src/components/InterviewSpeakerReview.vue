<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { KdlButton, KdlChoice } from '../ui/index.ts';
import InterviewSheet from './InterviewSheet.vue';
import { hasConversationContent, isReviewableVoice, type ConversationTurn } from '../services/interview-conversation.ts';
import { sameVoice, speakerIdentity, type SaveSpeaker, type SpeakerChoice, type SpeakerTarget } from '../services/interview-speakers.ts';
import { identityValue, type InterviewIdentity } from '../interview-types.ts';

const props = defineProps<{
  turns: readonly ConversationTurn[]; choices: readonly SpeakerChoice[]; save: SaveSpeaker;
  ended: boolean; busy: boolean; singleSegment: boolean; local: boolean;
}>();
const emit = defineEmits<{ opened:[open:boolean]; stopAudio:[] }>();
const visible = computed(() => props.turns.filter(turn => hasConversationContent(turn.effectiveText)));
const pending = computed(() => visible.value.filter(turn => !turn.identity));
const sheet = ref<InstanceType<typeof InterviewSheet>>(), trigger = shallowRef<HTMLElement>();
const group = shallowRef<ConversationTurn[]>([]), otherVoices = shallowRef<ConversationTurn[]>([]);
const selected = ref<string[]>([]), candidate = shallowRef<SpeakerChoice>(), queue = ref<string[]>([]);
const reviewing = ref(false), more = ref(false), showRelated = ref(false), working = ref(false), error = ref('');
const message = ref(''), undoError = ref('');
const blocked = computed(() => props.busy || working.value);
const related = computed(() => {
  const origins = group.value.filter(t => selected.value.includes(t.id));
  const first = origins[0] ?? group.value[0];
  if (!first || origins.some(t => !sameVoice(first, t, props.singleSegment))) return [];
  return otherVoices.value.filter(t => sameVoice(first, t, props.singleSegment));
});
watch(related, rows => {
  const eligible = new Set([...group.value, ...rows].map(t => t.id));
  if (selected.value.some(id => !eligible.has(id))) selected.value = selected.value.filter(id => eligible.has(id));
  if (!rows.length) showRelated.value = false;
});
const multiple = computed(() => !reviewing.value && (group.value.length > 1 || (showRelated.value && related.value.length > 0)));
const allGroup = computed(() => group.value.every(turn => selected.value.includes(turn.id)));
const secondary = computed(() => props.choices.filter(p => !p.primary && (p.identity || group.value.some(turn => turn.identity))));
type UndoRow = SpeakerTarget & { previous: InterviewIdentity };
const undoRows = shallowRef<UndoRow[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined, alive = true;

function snapshot(turn: ConversationTurn): ConversationTurn {
  return { ...turn, identity: turn.identity && { ...turn.identity }, audio: turn.audio && { ...turn.audio } };
}
function resetSelection(rows: ConversationTurn[]) {
  emit('stopAudio');
  group.value = rows.map(snapshot);
  selected.value = [rows[0]!.id];
  // Freeze the offered utterances and their versions. Live arrivals must not enlarge a batch.
  const ids = new Set(rows.map(t => t.id)), voices = new Set(rows.map(t => t.speakerLabel).filter(label => isReviewableVoice(label, props.singleSegment)));
  otherVoices.value = reviewing.value ? [] : visible.value.filter(t => !ids.has(t.id) && voices.has(t.speakerLabel)).map(snapshot);
  candidate.value = undefined; showRelated.value = false; more.value = false; error.value = '';
}
function open(rows: ConversationTurn[], from: HTMLElement, review = false) {
  if (blocked.value || !rows.length || group.value.length) return;
  reviewing.value = review;
  queue.value = review ? pending.value.map(t => t.id) : [];
  trigger.value = from; resetSelection(rows); emit('opened', true);
}
function startQueue(event: MouseEvent) {
  if (pending.value[0]) open([pending.value[0]], event.currentTarget as HTMLElement, true);
}
function closed() {
  emit('stopAudio'); group.value = []; otherVoices.value = []; queue.value = [];
  reviewing.value = false; error.value = ''; emit('opened', false);
}
async function advance() {
  if (reviewing.value) {
    const current = group.value[0]!.id;
    queue.value = queue.value.slice(queue.value.indexOf(current) + 1);
    const next = queue.value.map(id => pending.value.find(t => t.id === id)).find(t => t !== undefined);
    if (next) { resetSelection([next]); return; }
  }
  await sheet.value?.close('submit');
}
function notify(text: string, undo: UndoRow[] = []) {
  clearTimeout(timer); message.value = text; undoRows.value = undo; undoError.value = '';
  timer = setTimeout(() => { message.value = ''; undoRows.value = []; undoError.value = ''; }, 8000);
}
function toggleGroup() {
  const outside = selected.value.filter(id => !group.value.some(t => t.id === id));
  selected.value = allGroup.value ? outside : [...outside, ...group.value.map(t => t.id)];
}
function toggleRelated() {
  showRelated.value = !showRelated.value;
  if (!showRelated.value) selected.value = selected.value.filter(id => group.value.some(t => t.id === id));
}
function checkCurrent(items: SpeakerTarget[]) {
  if (items.some(item => {
    const current = props.turns.find(t => t.id === item.id);
    return !current || current.version !== item.version || current.identityVersion !== item.identityVersion;
  })) throw Error('这几句已有更新，请关闭后重新核对。');
}
async function confirm(person: SpeakerChoice) {
  if (blocked.value || !selected.value.length) return;
  working.value = true; error.value = '';
  try {
    const rows = [...group.value, ...related.value].filter(t => selected.value.includes(t.id));
    checkCurrent(rows);
    const changed = rows.filter(t => identityValue(speakerIdentity(t)) !== identityValue(person.identity));
    if (changed.length) {
      const undo = changed.map(t => ({ id:t.id, version:t.version, identityVersion:t.identityVersion + 1, previous:speakerIdentity(t) }));
      await props.save(changed.map(({id,version,identityVersion}) => ({id,version,identityVersion})), person.identity);
      if (!alive) return;
      notify((props.local ? '本机已保存' : '已保存') + ' · ' + changed.length + '句' + (person.identity ? '归为' + person.label : '恢复待确认'), undo);
    }
  } catch (e) { error.value = e instanceof Error ? e.message : '身份保存未完成，请重试。'; return; }
  finally { working.value = false; }
  await nextTick(); if (alive) await advance();
}
function choose(person: SpeakerChoice) {
  if (multiple.value) candidate.value = person;
  else void confirm(person);
}
async function undoLast() {
  if (blocked.value || !undoRows.value.length) return;
  clearTimeout(timer); working.value = true; undoError.value = '';
  try {
    checkCurrent(undoRows.value);
    // The shared command accepts one identity per commit. Keep only unfinished rows after each receipt.
    while (undoRows.value.length) {
      const previous = undoRows.value[0]!.previous;
      const rows = undoRows.value.filter(t => identityValue(t.previous) === identityValue(previous));
      await props.save(rows.map(({id,version,identityVersion}) => ({id,version,identityVersion})), previous);
      if (!alive) return;
      undoRows.value = undoRows.value.filter(t => !rows.includes(t));
    }
    notify('已撤销发言人修改');
  } catch (e) { undoError.value = e instanceof Error ? e.message : '撤销未完成，请重新核对。'; }
  finally { working.value = false; }
}
onBeforeUnmount(() => { alive = false; clearTimeout(timer); if (group.value.length) { emit('stopAudio'); emit('opened', false); } });
defineExpose({open, working});
</script>

<template>
  <KdlButton v-if="ended && pending.length" class="speaker-pending" size="sm" priority="quiet" tone="blue" data-testid="speaker-review-pending" :disabled="blocked" @click="startQueue">还有 {{pending.length}} 句待确认 <span aria-hidden="true">›</span></KdlButton>
  <div v-if="message && !group.length" class="speaker-toast" role="status">
    <span>{{message}}</span><KdlButton v-if="undoRows.length" priority="quiet" tone="blue" size="sm" :disabled="blocked" data-testid="speaker-undo" @click="undoLast">撤销</KdlButton>
    <small v-if="undoError" role="alert">{{undoError}}</small>
  </div>
  <InterviewSheet v-if="group[0]" ref="sheet" :trigger="trigger" :busy="blocked" :title="reviewing?'核对待确认发言':'这句话是谁说的？'" @close="closed">
    <div class="speaker-review" data-testid="speaker-review">
      <p v-if="reviewing" class="eyebrow">还有 {{pending.length}} 句待确认</p>
      <div v-if="group.length===1" class="quote">{{group[0].effectiveText}}</div>
      <template v-else>
        <div class="section-title"><strong>本组 {{group.length}} 句</strong><KdlButton size="sm" priority="quiet" tone="blue" :disabled="blocked" @click="toggleGroup">{{allGroup?'取消全选':'选中本组'}}</KdlButton></div>
        <div v-for="t in group" :key="t.id" class="sentence-row"><label class="utterance-choice"><KdlChoice v-model="selected" :value="t.id" :disabled="blocked"/><span>{{t.effectiveText}}</span></label><slot name="audio" :turn="t"/></div>
      </template>
      <slot v-if="group.length===1" name="audio" :turn="group[0]"/>
      <template v-if="related.length">
        <KdlButton priority="quiet" size="sm" :aria-expanded="showRelated" :disabled="blocked" data-testid="speaker-related" @click="toggleRelated">{{showRelated?'收起其他发言':group.length>1?'查看与所选句子同声音的发言':'查看同声音的其他发言'}}（{{related.length}}）</KdlButton>
        <template v-if="showRelated"><div v-for="t in related" :key="t.id" class="sentence-row"><label class="utterance-choice"><KdlChoice v-model="selected" :value="t.id" :disabled="blocked"/><span>{{t.effectiveText}}</span></label><slot name="audio" :turn="t"/></div></template>
      </template>
      <strong class="people-heading">选择发言人</strong>
      <div class="people-grid">
        <KdlButton v-for="p in choices.filter(p=>p.primary)" :key="p.key" class="person" :data-person="p.key" :aria-pressed="candidate?.key===p.key" :disabled="blocked||!selected.length" @click="choose(p)">{{p.label}}</KdlButton>
      </div>
      <KdlButton v-if="secondary.length" priority="quiet" size="sm" :disabled="blocked" :aria-expanded="more" data-testid="speaker-more" @click="more=!more">{{more?'收起人员':'更多人员'}} <span aria-hidden="true">⌄</span></KdlButton>
      <div v-if="more" class="people-grid"><KdlButton v-for="p in secondary" :key="p.key" class="person" :data-person="p.key" :aria-pressed="candidate?.key===p.key" :disabled="blocked||!selected.length" @click="choose(p)">{{p.label}}</KdlButton></div>
      <div v-if="message && reviewing" class="inline-status" role="status">{{message}} <KdlButton v-if="undoRows.length" data-testid="speaker-undo" size="sm" priority="quiet" tone="blue" :disabled="blocked" @click="undoLast">撤销</KdlButton></div>
      <p v-if="error||undoError" role="alert" class="speaker-error">{{error||undoError}}</p>
    </div>
    <template v-if="multiple||reviewing" #footer>
      <KdlButton v-if="multiple" priority="primary" tone="blue" :disabled="blocked||!candidate||!selected.length" data-testid="speaker-batch-save" @click="candidate&&confirm(candidate)">{{candidate?'将选中的 '+selected.length+' 句设为'+candidate.label:'选择发言人后确认'}}</KdlButton>
      <KdlButton v-else priority="quiet" :disabled="blocked" data-testid="speaker-skip" @click="advance">暂时不确定，跳过这句</KdlButton>
    </template>
  </InterviewSheet>
</template>
<style scoped>
.speaker-review{display:grid;gap:10px;min-width:0}.eyebrow{font-size:12px;color:#677c86;margin:0}.quote{border-left:3px solid #a9c4f1;background:#f0f5fd;border-radius:0 12px 12px 0;padding:12px 14px;line-height:1.7;overflow-wrap:anywhere}.people-heading{font-size:14px;margin-top:7px}
.people-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.person{min-height:46px;min-width:0;white-space:normal;overflow-wrap:anywhere}.person[aria-pressed=true]{border-color:#155eef;background:#eaf1ff;color:#124dbe}
.sentence-row{border-bottom:1px solid #e4eae6;padding:0 0 5px}.sentence-row :deep(.kdl-button){max-width:100%}.section-title,.inline-status{display:flex;align-items:center;justify-content:space-between;gap:8px}.speaker-review :deep(.utterance-choice){display:flex;align-items:flex-start;gap:8px;color:#263c49;font-size:14px;line-height:1.6;margin:0;padding:8px 2px;min-height:44px;box-sizing:border-box;overflow-wrap:anywhere}
.speaker-pending{flex:none;align-self:flex-start;min-height:44px}.speaker-toast{position:absolute;bottom:8px;left:8px;right:8px;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;border:1px solid #d9e7dd;border-radius:12px;background:#fff;padding:3px 10px 3px 14px;box-shadow:0 4px 12px #1b382519;font-size:13px}.speaker-toast button,.inline-status button{min-height:44px}.speaker-error,.speaker-toast small{color:#ad252c}.speaker-toast small{flex-basis:100%}
</style>
