<script setup lang="ts">
import { KdlBackButton, KdlButton, KdlChoice, KdlInput, KdlNativeSelect, KdlTextarea } from '../ui/index.ts';
import logo from '../../../frontend/assets/kdl-logo-hd.png';

import { vMediaPlayback, playCollectionAudio, stopCollectionAudio } from '../services/media-playback.ts';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch } from 'vue';
import type { LocalController } from '../local-contracts.ts';
import { useLocalInterviewStore } from '../stores/local-interviews.ts';
import { interviewCaptureBusy, localInterviewClock, localInterviewExtension } from '../local-interview.ts';
import type { LocalInterviewIdentity, LocalInterviewSegment, LocalInterviewTurn } from '../local-interview.ts';
import type { InterviewCaptureStrategy } from '../services/interview-strategy.ts';
import { interviewCaptureFollowup, interviewCaptureTurn } from '../services/interview-strategy.ts';
import { allowsInterviewRetry } from '../interview-types.ts';
import type { EvidenceUnit } from '../evidence.ts';
import { sourcePieces, validateEvidenceUnits } from '../evidence.ts';
import EvidenceEditor from './EvidenceEditor.vue';
import InterviewCapturePanel from './InterviewCapturePanel.vue';
import type { InterviewCaptureAction } from '../services/interview-surfaces.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
import KdlDialog from '../ui/components/KdlDialog.vue';
import AssistantText from './AssistantText.vue';
import InterviewTranscript from './InterviewTranscript.vue';
import InterviewConversation from './InterviewConversation.vue';
import { speakerChoices, type SaveSpeaker } from '../services/interview-speakers.ts';
import InterviewSheet from './InterviewSheet.vue';
import {transitionPage,type PageTransition} from '../ui/motion/page-transition.ts';
import { interviewAudioSlices } from '../../../fusion/interview-document.mjs';
import {preserveInterviewScroll} from '../services/interview-scroll.ts';

const props = defineProps<{ controller: LocalController; classId: string; owner: string; host?: HTMLElement; locked?: boolean; strategy?: InterviewCaptureStrategy; hiddenEntry?: boolean }>();
const emit = defineEmits<{ opened: [boolean] }>();
const controllerSnapshot = shallowRef(props.controller.snapshot());
const offController = props.controller.subscribe(value => { controllerSnapshot.value = value; });
const store = useLocalInterviewStore(), active = ref(false), busy = ref(false), fault = ref('');
const task = ref<'questions' | 'words' | 'audio'>('questions');
const editor = ref<'organize' | 'add' | 'text' | 'identity' | 'evidence' | 'history' | 'source' | 'outline' | 'export' | 'derived' | 'menu' | 'retry-stream' | 'followup' | ''>('');
const retryEpoch = ref<{id:string;samples:number;pending?:boolean}>();
const dialog = ref<InstanceType<typeof KdlDialog>>(), trigger = ref<HTMLElement>(), draft = ref(''), speaker = ref('声音 A'), identity = ref('');
const batch = ref<string[]>([]), future = ref(false), closeWarning = ref(false), selectedId = ref(''), derivedReview = ref(false);
const audioPart=ref(0),view=ref<'list'|'capture'|'archive'>('list'),surface=ref<HTMLElement>();
const sheet=ref<InstanceType<typeof InterviewSheet>>(),sheetTrigger=shallowRef<HTMLElement>();let pageMotion:PageTransition|undefined;
const speakerSheetOpen=ref(false);
const edits=new Map<string,{text:string;version:number}>();
const exportAudio=ref(true);
function moveView(next:typeof view.value,direction:1|-1=1){if(view.value===next)return;pageMotion?.cancel();pageMotion=transitionPage(surface.value,()=>{view.value=next;},direction);}
function rememberEdit(){if(editor.value==='organize'&&session.value&&selected.value)edits.set(session.value.id+':'+selected.value.id,{text:draft.value,version});}
function dismissEditor(){rememberEdit();editor.value='';}
async function closeEditor(){await sheet.value?.close();}
function openTurn(id:string,event:MouseEvent){const turn=session.value?.document.turns.find(t=>t.id===id);if(!turn)return;sheetTrigger.value=event.currentTarget as HTMLElement;edit('organize',turn);const saved=edits.get(session.value!.id+':'+id);if(saved){draft.value=saved.text;version=saved.version;}}
async function saveOrganized(){const turn=selected.value;if(!turn)return;if(draft.value.trim()!==turn.effectiveText)await run(()=>service.value!.revise(turn.id,draft.value.trim(),version));else fault.value='';if(!fault.value){await nextTick();await sheet.value?.close('submit');edits.delete(session.value!.id+':'+turn.id);}}
function reloadOrganized(){if(!selected.value||!session.value)return;edits.delete(session.value.id+':'+selected.value.id);edit('organize',selected.value);fault.value='';}
async function chooseRow(id:string){await run(async()=>{await service.value?.choose(id);audioPart.value=0;await loadAudio();});if(!fault.value)moveView('capture');}
async function newInterview(){await run(async()=>{await service.value?.create();audioPart.value=0;await loadAudio();});if(!fault.value)moveView('capture');}
async function openArchive(){if(recording.value)await record('pause');if(!fault.value){await loadAudio();moveView('archive');}}
async function backView(){if(editor.value){await closeEditor();return;}if(view.value==='archive'){releaseAudio();moveView('capture',-1);return;}if(view.value==='capture'){if(interviewCaptureBusy(capture.value)||capture.value?.pendingCount||capture.value?.canRetrySave){closeWarning.value=true;return;}moveView('list',-1);return;}await close();}
function turnName(id:string){const turn=session.value?.document.turns.find(t=>t.id===id);return turn?speakerDisplay(turn):'待确认';}
async function playGroup(ids:string[]){const turns=session.value?.document.turns.filter(t=>ids.includes(t.id)&&t.audio)??[];if(!turns.length)return;await run(async()=>{if(recording.value)await service.value?.capture('pause');await preview({startMs:Math.min(...turns.map(t=>t.audio!.startMs)),endMs:Math.max(...turns.map(t=>t.audio!.endMs)),method:'asr'});});}

const audioParts=computed(()=>{session.value;return service.value?.audioParts()??[];});
const audioRows = shallowRef<(LocalInterviewSegment & { url: string })[]>([]), derivedUnitIndex = ref(0);
let alive = true, version = 0, playbackTicket = 0;
let activeAudio: HTMLAudioElement | null = null, derivedTimer: ReturnType<typeof setInterval> | null = null;
const expectedScope = computed(() => props.strategy?.scope ?? 'local:' + props.classId);
const ownsSource = computed(() => store.scope === expectedScope.value && (!store.session || store.session.classId === props.classId
  && store.session.observerId === (props.strategy?.observerId ?? 'local-observer')));
const service = computed(() => ownsSource.value ? store.service : null), derived = computed(() => ownsSource.value ? store.derived : null);
const sessions = computed(() => ownsSource.value ? store.sessions : []), notice = computed(() => ownsSource.value ? store.notice : '');
const session = computed(() => ownsSource.value ? store.session : null), capture = computed(() => ownsSource.value ? store.capture : null);
const recording = computed(() => ['recording', 'starting'].includes(capture.value?.phase ?? ''));
const selected = computed(() => session.value?.document.turns.find(turn => turn.id === selectedId.value));
const students = computed(() => (props.strategy?.students ?? controllerSnapshot.value.subjects).map((student, index) => ({ id: student.id, name: student.name, number: 'number' in student ? student.number ?? index + 1 : index + 1 })));
const indicators = computed(() => props.strategy ? [...props.strategy.indicatorIds] : guidanceCatalog.indicators.map(item => item.id));
const canRecord = computed(() => { const snapshot = controllerSnapshot.value; return props.strategy ? props.strategy.canRecord() : !snapshot.ended; });
const outline = computed(() => session.value?.document.outline ?? []);
const mainVisible = computed(() => { const snapshot = controllerSnapshot.value; return ['P4', 'P5', 'P6'].includes(props.strategy?.getPhase?.() ?? snapshot.guidanceState.phase ?? ''); });
const members = computed(() => props.strategy?.members ?? [{ id: 'local-observer', name: props.owner }]);
const identities = computed(() => [...members.value.map(member => ({ value: 'member:' + member.id, name: member.id === (props.strategy?.observerId ?? 'local-observer') ? member.name + '（观察员自己）' : '同课观察员 · ' + member.name })),
  ...students.value.map(student => ({ value: 'student:' + student.id, name: (props.strategy?.ownedStudentIds?.includes(student.id) ? '本人负责 · ' : props.strategy ? '同课学生 · ' : '') + student.name })),
  { value: 'unrelated:', name: '无关人员（仅本次访谈）' }, { value: '', name: '发言人待确认' }]);
const people = computed(() => speakerChoices(members.value, props.strategy?.observerId ?? 'local-observer', students.value, props.strategy?.ownedStudentIds));
const saveSpeaker: SaveSpeaker = async (turns, person) => {
  const source = service.value, id = session.value?.id;
  if (!source || !id || !ownsSource.value) throw Error('访谈已切换，请重新打开。');
  await source.bind(turns.map(turn => turn.id), person, null, { sessionId: id, turns });
};
async function listenToSpeaker(id:string) {
  const turn = session.value?.document.turns.find(row => row.id === id);
  if (!turn) return;
  if (activeAudio && !activeAudio.paused) {
    await stopCollectionAudio(activeAudio);
    releaseAudio();
  }
  await playTurn(turn);
}
const followup = computed(() => interviewCaptureFollowup(session.value, derived.value));
const selectedDerived = computed(() => interviewCaptureTurn(selected.value, derived.value));
const derivedUnit = computed(() => selectedDerived.value?.evidence?.units[derivedUnitIndex.value]);
const editingUnits = computed(() => derivedReview.value ? selectedDerived.value?.evidence?.units ?? [] : selected.value?.evidence?.units ?? []);
const evidenceSource = computed(() => derivedReview.value ? selectedDerived.value?.evidence?.source ?? selected.value?.source : selected.value?.evidence?.source ?? selected.value?.source);
const sourceNames = { observer_description: '观察员描述', unknown: '来源待确认', student_self_report: '学生自述', peer_report: '同伴转述', interviewer_question: '访谈提问' };
const derivedLabel = (status: string) => ({ human: '已保存人工修订', human_stale: '原话或身份已变化，请人工核对旧关联', queued: '指标候选等待提取', running: '正在提取指标候选', completed: '指标候选已更新',
  failed: '本次提取失败，可手动核对重试', unknown: '上次提取结果待核对，请刷新查看', waiting_source: '先保存原音与原话，再提取指标候选', unavailable: '指标提取暂未启用', idle: '等待下一段已保存原话', stale: '原话或上下文已变化' } as Record<string, string>)[status] ?? '状态待核对';
const retryClassification = computed(() => !!selected.value && !!derived.value && allowsInterviewRetry(derived.value, 'classify', selected.value.id));
function identityName(value: LocalInterviewIdentity | null) {
  return !value ? '发言人待确认' : value.kind === 'unrelated' ? '无关人员（仅本次）'
    : value.kind === 'member' ? members.value.find(member => member.id === value.id)?.name ?? value.id ?? '观察员待核对'
    : students.value.find(student => student.id === value.id)?.name ?? '学生待核对';
}
function speakerDisplay(turn:LocalInterviewTurn) {
  return turn.identity ? identityName(turn.identity) : turn.firstFinal?.provider === 'iflytek'
    ? '声音 ' + (turn.speakerLabel.match(/:role:([^:]+)$/)?.[1] ?? '待确认') : turn.speakerLabel;
}
async function playTurn(turn:LocalInterviewTurn){if(activeAudio&&!activeAudio.paused){activeAudio.pause();await stopCollectionAudio(activeAudio);return;}if(!turn.audio)return;await run(async()=>{
  // Playback cannot share the microphone owner: preserve the tail before
  // acquiring playback, and require an explicit click to resume recording.
  if(recording.value)await service.value?.capture('pause');
  await preview(turn.audio);
});}
function releaseAudio() {
  playbackTicket++; if (activeAudio) { activeAudio.pause(); activeAudio.ontimeupdate = activeAudio.onended = null; activeAudio = null; }
  for (const audio of dialog.value?.element?.querySelectorAll('audio') ?? []) audio.pause();
  for (const row of audioRows.value) URL.revokeObjectURL(row.url); audioRows.value = [];
}
async function loadAudio(range?:LocalInterviewTurn['audio']) {
  const source = service.value, sessionId = session.value?.id, value = await source?.segments({part:audioPart.value,...(range?{range}:{})}) ?? [];
  if (!alive || !active.value || service.value !== source || session.value?.id !== sessionId) return;
  releaseAudio(); audioRows.value = value.map(row => ({ ...row, url: URL.createObjectURL(row.blob) }));
}
async function run(fn: () => Promise<unknown>) {
  if (busy.value) return; busy.value = true; fault.value = '';
  try { await fn(); if (alive && active.value && ownsSource.value) await store.reload(); }
  catch (error) { if (alive) fault.value = error instanceof Error ? error.message : '操作未完成，已保存原音保留。'; }
  finally { if (alive) busy.value = false; }
}
async function openFrom(source: HTMLElement) {
  if (active.value || props.locked) return;
  const strategy = props.strategy;
  if (strategy && (strategy.classId !== props.classId || strategy.isCurrent?.() === false)) { fault.value = '访谈来源已变化，请返回课堂核对。'; return; }
  trigger.value = source; active.value = true; emit('opened', true); await nextTick();
  if (!alive || !dialog.value || !trigger.value) return;
  const scoped = strategy ? { ...strategy, students: strategy.students.map(student => ({ ...student })), members: strategy.members.map(member => ({ ...member })), indicatorIds: [...strategy.indicatorIds],
    isCurrent: () => alive && active.value && props.classId === strategy.classId && strategy.isCurrent?.() !== false } : undefined;
  await run(() => store.attach({ classId: props.classId, scope: strategy?.scope ?? 'local:' + props.classId, observerId: strategy?.observerId ?? 'local-observer',
    indicators: strategy ? [...strategy.indicatorIds] : [...controllerSnapshot.value.guidanceState.focus], canRecord: () => canRecord.value, ...(scoped ? { strategy: scoped } : {}) }));
  await loadAudio();view.value=interviewCaptureBusy(capture.value)||capture.value?.pendingCount?'capture':'list';
  if (strategy?.getDerived && alive && active.value) derivedTimer = setInterval(() => {
    if (alive && active.value && !busy.value && !globalThis.document?.hidden) void service.value?.readDerived().catch(() => {});
  }, 1800);
}
function open(event:MouseEvent){void openFrom(event.currentTarget as HTMLElement);}
async function beforeClose() {
  if (busy.value) return false;
  if (interviewCaptureBusy(capture.value)) { closeWarning.value = true; return false; }
  if (capture.value?.pendingCount || capture.value?.canRetrySave) { fault.value = '仍有原音未保存，请重试保存或导出尚未保存原音。'; closeWarning.value = true; return false; }
  if (ownsSource.value) { await run(() => store.detach()); if (fault.value) return false; }
  if (derivedTimer) clearInterval(derivedTimer); derivedTimer = null;
  releaseAudio();return true;
}
async function close(_force=false) {await dialog.value?.close('back');}
function closed(){active.value=false;editor.value='';closeWarning.value=false;emit('opened',false);}
async function record(action: 'start' | 'resume' | 'pause' | 'stop' | 'retrySave') {
  await run(async () => { await service.value?.capture(action); if (action !== 'start' && action !== 'resume') await loadAudio(); });
}
function captureAction(action: InterviewCaptureAction) { if (action === 'exportPending') void exports(true, true); else void record(action); }
function edit(kind: typeof editor.value, turn?: LocalInterviewTurn, useDerived = false) {
  if (busy.value) return; fault.value = ''; selectedId.value = turn?.id ?? ''; version = turn?.version ?? 0;
  draft.value = kind === 'outline' ? outline.value.join('\n') : kind === 'add' ? '' : turn?.effectiveText ?? ''; speaker.value = '声音 A';
  batch.value = turn ? [turn.id] : []; future.value = false; identity.value = turn?.identity ? turn.identity.kind + ':' + (turn.identity.id ?? '') : '';
  derivedReview.value = useDerived; derivedUnitIndex.value = 0; editor.value = kind;
}
async function saveText() {
  const item = selected.value, text = draft.value;
  await run(async () => { if (editor.value === 'outline') await service.value?.outline(text.split('\n').map(line => line.trim()).filter(Boolean));
    else if (editor.value === 'add') await service.value?.add(text, speaker.value); else if (item) await service.value?.revise(item.id, text, version); editor.value = ''; });
}
async function bind() {
  const [kind, id] = identity.value.split(':'), person: LocalInterviewIdentity | null = kind === 'member' || kind === 'student' ? { kind, id: id! } : kind === 'unrelated' ? { kind } : null;
  await run(async () => { await service.value?.bind(batch.value, person, future.value && selected.value?.identityVersion === 0 ? selected.value.speakerLabel : null); editor.value = ''; });
}
async function saveEvidence(units: EvidenceUnit[]) {
  const turn = selected.value; if (!turn || !session.value) return;
  await run(async () => { validateEvidenceUnits(units, turn.source, students.value, indicators.value, session.value!.durationMs, Object.keys(sourceNames));
    await service.value?.evidence(turn.id, toRaw(units), students.value); editor.value = ''; });
}
async function retryDerived(action: 'classify' | 'followup') { await run(async () => { await service.value?.retryDerived(action, action === 'classify' ? selected.value?.id : undefined); }); }
async function preview(range: LocalInterviewTurn['audio']) {
  await loadAudio(range); if (!alive || !active.value) return;
  const ticket = ++playbackTicket;if(editor.value!=='organize'&&!speakerSheetOpen.value){task.value='audio';editor.value='';view.value='archive';}await nextTick();
  const rows = audioRows.value;
  // ASR ranges already refer to the saved utterance; retain the old padded
  // manual evidence preview without relabelling or rewriting either source.
  const slices = range?.method === 'asr'
    ? rows.filter(row => row.endMs > range.startMs && row.startMs < range.endMs).map(row => ({segmentId:row.id,startMs:Math.max(0,range.startMs-row.startMs),endMs:Math.min(row.endMs,range.endMs)-row.startMs}))
    : range ? interviewAudioSlices(rows, range) : rows.map(row => ({ segmentId: row.id, startMs: 0, endMs: row.endMs - row.startMs }));
  const play = async (index: number): Promise<void> => {
    if (!alive || ticket !== playbackTicket || index >= slices.length) return;
    const slice = slices[index]!, rowIndex = rows.findIndex(row => row.id === slice.segmentId);
    const audio = dialog.value?.element?.querySelectorAll<HTMLAudioElement>('[data-local-interview-audio]')[rowIndex]; if (!audio) return; activeAudio = audio;
    const begin = async () => {
      if (!alive || ticket !== playbackTicket) return; audio.currentTime = slice.startMs / 1000; let advanced = false;
      const finish = () => { if (advanced || ticket !== playbackTicket) return; advanced = true; audio.pause(); audio.ontimeupdate = audio.onended = null; void Promise.resolve(stopCollectionAudio(audio)).then(() => play(index + 1)); };
      audio.ontimeupdate = () => { if (audio.currentTime * 1000 >= slice.endMs) finish(); }; audio.onended = finish;
      await playCollectionAudio(audio).catch(() => { if (alive) fault.value = '原音已核对，请点击播放器继续。'; });
    };
    if (audio.readyState >= 1) await begin();
    else { audio.addEventListener('loadedmetadata', () => { void begin(); }, { once: true }); audio.addEventListener('error', () => { if (alive && ticket === playbackTicket) fault.value = '原音暂不能播放，请核对。'; }, { once: true }); }
  }; await play(0);
}
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link);
  try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); }
}
async function exports(includeAudio: boolean, pendingOnly = false) {
  const source = service.value, sessionId = store.session?.id, classId = props.classId;
  await run(async () => { const value = await source?.exportFiles(includeAudio, pendingOnly, audioPart.value);
    if (value && alive && active.value && service.value === source && store.session?.id === sessionId && props.classId === classId && props.strategy?.isCurrent?.() !== false)
      download(new Blob([new Uint8Array(value.bytes).buffer], { type: 'application/zip' }), value.filename);
  });
}
watch(()=>session.value?.document.turns,()=>{const restore=preserveInterviewScroll(dialog.value?.element?.querySelector<HTMLElement>('[data-testid="interview-turns"]'));void nextTick(restore);},{flush:'pre'});
watch([task, editor], () => {
  if (editor.value || task.value !== 'audio') { playbackTicket++; if (activeAudio) { activeAudio.pause(); activeAudio.ontimeupdate = activeAudio.onended = null; activeAudio = null; } for (const audio of dialog.value?.element?.querySelectorAll('audio') ?? []) audio.pause(); }
});
onBeforeUnmount(() => {
  alive = false;pageMotion?.cancel(); if (derivedTimer) clearInterval(derivedTimer); offController(); releaseAudio();
  if (active.value && ownsSource.value) { if (interviewCaptureBusy(capture.value)) void service.value?.suspend().catch(() => {}); else void store.detach().catch(() => {}); } emit('opened', false);
});
defineExpose({openFrom});
</script>
<template><section class="interview-entry" data-testid="interview-entry" :data-pilot-surface="strategy ? 'online-interview' : 'local-interview'"><KdlButton v-if="mainVisible&&!hiddenEntry" data-testid="interview-open" :disabled="locked" @click="open">开始访谈</KdlButton><details v-if="!hiddenEntry" class="interview-more"><summary>更多</summary><KdlButton data-testid="interview-more-open" :disabled="locked" @click="open">访谈与原音</KdlButton></details>
<KdlDialog v-if="active" ref="dialog" title="课堂访谈" :trigger="trigger" :host="host" variant="page" :close-on-outside="false" :before-close="beforeClose" class="pilot-local-interview" body-class="interview-body" data-testid="interview-dialog" :data-interview-id="session?.id" :data-recording="recording" :data-recording-phase="capture?.phase" @close="closed">
<div ref="surface" class="simple-interview-page" :data-view="view">
<header class="timeline-heading"><KdlBackButton data-testid="interview-close" label="返回" :disabled="busy" @click="backView"/><div class="timeline-heading-copy"><h2>{{view==='archive'?'资料与导出':'课堂访谈'}}</h2><small>{{controllerSnapshot.classTitle||'课堂交流记录'}}</small></div><KdlButton v-if="view==='capture'" priority="quiet" tone="blue" data-testid="interview-materials" :disabled="busy" @click="openArchive">资料</KdlButton><img v-else :src="logo" alt="KDL"/></header>
<template v-if="view==='list'"><main class="simple-list pilot-scroll"><h3>本课访谈</h3><p class="online-caption">打开已有记录，或开始一次新访谈。</p><KdlButton v-for="row in sessions" :key="row.id" class="simple-record" priority="quiet" :disabled="busy" :data-testid="'interview-session-'+row.id" @click="chooseRow(row.id)"><strong>{{new Date(row.createdAt).toLocaleString('zh-CN')}}</strong><span>{{localInterviewClock(row.durationMs)}} · {{row.status==='stopped'?'已结束':row.chunkCount?'已暂停或中断':'未开始'}}</span><span>{{row.document.turns.length}}段原话</span></KdlButton><p v-if="!sessions.length" class="online-caption">还没有访谈记录。</p></main><footer class="simple-footer"><KdlButton tone="blue" priority="primary" data-testid="interview-new" :disabled="busy||!canRecord||interviewCaptureBusy(capture)" @click="newInterview">开始新访谈</KdlButton></footer></template>
<template v-else-if="view==='capture'">
<InterviewCapturePanel layout="timeline" :capture="capture" :session="session" :busy="busy" :can-record="canRecord" :error="fault" @action="captureAction"/>
<div v-if="capture?.liveTranscription&&['unknown','pending','failed'].includes(capture.liveTranscription.status)" class="interview-transcription-state" role="status" data-testid="interview-transcription-state"><span>{{capture.liveTranscription.notice}}</span><KdlButton size="sm" :disabled="busy" data-testid="interview-transcription-reconcile" @click="run(()=>service!.reconcileTranscription())">核对转写</KdlButton><KdlButton v-if="capture.liveTranscription.unknownEpochs?.length&&!recording" size="sm" :disabled="busy" data-testid="interview-stream-retry-open" @click="retryEpoch=capture.liveTranscription.unknownEpochs[0];editor='retry-stream'">处理待核对音频</KdlButton></div>
<main class="simple-conversation"><InterviewConversation v-if="session" :key="session.id" :turns="session.document.turns" :pending-speakers="derived?.pendingSpeakers" :partial="capture?.liveTranscription?.partial"
  :listening="recording" :busy="busy" :ended="session.status==='stopped'" :single-segment="session.segments.length<=1"
  :choices="people" :save-speaker="saveSpeaker" local :resolve-speaker="turnName" @edit="openTurn" @play="playGroup"
  @speaker-opened="speakerSheetOpen=$event" @stop-audio="releaseAudio">
  <template #speaker-audio="{turn}"><KdlButton v-if="turn.audio" size="sm" priority="quiet" tone="blue" :disabled="busy" data-testid="speaker-listen" @click="listenToSpeaker(turn.id)">{{recording?'暂停并回听这句':'回听这句'}}</KdlButton></template>
</InterviewConversation></main>
<footer class="timeline-dock"><KdlButton v-if="session?.status==='stopped'" priority="quiet" tone="blue" @click="moveView('list',-1)">返回访谈记录</KdlButton><KdlButton class="timeline-followup-card" data-testid="interview-followup" priority="quiet" :disabled="busy" @click="editor='followup'"><span class="timeline-followup-copy"><small>⊙ 可选追问</small><span data-testid="interview-followup-question"><AssistantText :text="followup.question"/></span></span></KdlButton></footer>
</template>
<template v-else><main class="simple-archive pilot-scroll"><div class="simple-save-state"><p>本机原音 <strong>{{capture?.pendingCount||capture?.canRetrySave?'待核对':session?.chunkCount?'已保存':'尚无原音'}}</strong></p><p v-if="strategy">服务器原音 <strong>{{derived?.completeAudio===true?'已保存':derived?.completeAudio===false?'尚未齐全':'待核对'}}</strong></p><p>访谈文字 <strong>{{capture?.liveTranscription?.status==='unknown'?'待核对':session?.document.turns.length?'已保存':'尚无确定原话'}}</strong></p></div>
<section class="pilot-scroll interview-recordings" data-testid="interview-recordings"><nav v-if="audioParts.length>1" class="online-actions" aria-label="原音分段"><KdlButton :disabled="busy||audioPart===0" @click="run(async()=>{audioPart--;await loadAudio()})">上一段</KdlButton><span>{{audioPart+1}} / {{audioParts.length}}</span><KdlButton :disabled="busy||audioPart+1>=audioParts.length" @click="run(async()=>{audioPart++;await loadAudio()})">下一段</KdlButton></nav><article v-for="row in audioRows" :key="row.id" class="interview-audio"><p>{{localInterviewClock(row.startMs)}}–{{localInterviewClock(row.endMs)}} · {{row.complete?'已保存原音':'已保存部分 · 尾段完整性待核对'}}</p><audio v-media-playback @media-blocked="fault = ($event as CustomEvent).detail.message" data-local-interview-audio controls preload="metadata" :src="row.url"/><KdlButton  :data-testid="'interview-audio-'+row.id" @click="download(row.blob,session?.id+'-'+row.id+'.'+localInterviewExtension(row.mimeType))">导出这一段</KdlButton></article><p v-if="!audioRows.length">录音暂停或保存后，可在这里逐段回听。</p></section>
<div class="simple-export-choice"><KdlButton :aria-pressed="!exportAudio" :disabled="busy" @click="exportAudio=false">文字与索引</KdlButton><KdlButton :aria-pressed="exportAudio" :disabled="busy" @click="exportAudio=true">文字与原音</KdlButton></div><p v-if="session?.captureFormat==='pcm16-stream-v1'" class="online-caption">长录音按每份不超过10分钟导出，保留来源索引。</p><details class="simple-tools"><summary>整理与来源</summary><KdlButton data-testid="interview-menu-add" :disabled="busy" @click="edit('add')">人工整理原话</KdlButton><KdlButton data-testid="interview-outline-section" :disabled="busy" @click="edit('outline')">本次提纲</KdlButton><InterviewTranscript :turns="session?.document.turns??[]" :derived="derived" @inspect="(turn,isDerived)=>edit(isDerived?'derived':'source',turn,isDerived)"/></details></main><footer class="simple-footer"><KdlButton tone="blue" priority="primary" data-testid="interview-export" :disabled="busy" @click="exports(exportAudio)">导出访谈资料</KdlButton></footer></template>
<p v-if="notice" class="timeline-notice" role="status">{{notice}}</p><p v-if="fault&&view!=='capture'" class="interview-error" role="alert">{{fault}}</p>
</div>
<div v-if="(editor==='organize'||speakerSheetOpen)&&view!=='archive'" hidden><audio v-for="row in audioRows" :key="row.id" v-media-playback data-local-interview-audio preload="metadata" :src="row.url"/></div>
<InterviewSheet v-if="closeWarning" title="访谈还在进行" :busy="busy" @close="closeWarning=false"><p>先停止并保存，再返回记录列表。</p><template #footer><KdlButton tone="blue" data-testid="interview-save-close" :disabled="busy" @click="async()=>{await record('stop');if(!fault){closeWarning=false;moveView('list',-1)}}">停止保存后返回</KdlButton></template></InterviewSheet>
<InterviewSheet v-if="editor==='organize'&&selected" ref="sheet" title="整理这句话" :trigger="sheetTrigger" :busy="busy" @close="dismissEditor"><div class="simple-turn-meta"><span>{{selected.audio?localInterviewClock(selected.audio.startMs)+'–'+localInterviewClock(selected.audio.endMs):'暂无可靠原音范围'}}</span><KdlButton priority="quiet" tone="blue" :disabled="busy||!selected.audio" data-testid="interview-sentence-play" @click="playTurn(selected)">{{recording?'暂停并回听':'回听原音'}}</KdlButton></div><label for="interview-sentence">这句话的文字</label><KdlTextarea id="interview-sentence" v-model="draft" data-testid="interview-revise-text" maxlength="10000" :disabled="busy"/><p class="sheet-note">仅修改这句文字。首次文字与修订记录保留。</p><details><summary>来源与其他操作</summary><div class="online-actions"><KdlButton @click="rememberEdit();edit('history',selected)">原文与历史</KdlButton><KdlButton @click="rememberEdit();edit('evidence',selected)">对象与指标</KdlButton><KdlButton @click="rememberEdit();edit('identity',selected)">高级声音绑定</KdlButton><KdlButton v-if="selectedDerived" @click="rememberEdit();edit('derived',selected)">指标候选</KdlButton></div></details><div v-if="fault"><p class="interview-error" role="alert">{{fault}}</p><KdlButton :disabled="busy" @click="reloadOrganized">放弃本页草稿，载入已保存内容</KdlButton></div><template #footer><KdlButton tone="blue" priority="primary" data-testid="interview-revise-save" :disabled="busy||!draft.trim()" @click="saveOrganized">保存修改</KdlButton></template></InterviewSheet>
<InterviewSheet v-else-if="editor" ref="sheet" title="访谈资料" :busy="busy" @close="editor=''">
<section v-if="editor==='followup'" class="pilot-form timeline-followup-detail"><h3>可选追问</h3><div class="pilot-scroll"><p><AssistantText :text="followup.question"/></p><p data-testid="interview-followup-status">{{followup.label}}</p><KdlButton v-if="strategy?.getDerived" data-testid="interview-followup-refresh" :disabled="busy" @click="run(async()=>{await service?.readDerived()})">核对处理状态</KdlButton><KdlButton v-if="strategy?.retryFollowup&&followup.canRetry" data-testid="interview-followup-retry" :disabled="busy" @click="retryDerived('followup')">重试追问</KdlButton><KdlButton @click="edit('outline')">查看与调整提纲</KdlButton></div><KdlButton data-testid="interview-followup-close" @click="editor=''">返回访谈</KdlButton></section>
<section v-else-if="editor==='retry-stream'&&retryEpoch" class="pilot-form" data-testid="interview-stream-retry-confirm"><h3>{{retryEpoch.pending?'核对已确认的重转请求':'重新转写这段原音'}}</h3><p>这段音频约{{(retryEpoch.samples/16000).toFixed(1)}}秒。上次提交的结果尚未确认，原音和已有文字均已保留。</p><p>{{retryEpoch.pending?'将核对同一个请求，不会另建重转操作。':'重新转写可能重复产生费用；只处理这次选中的范围，不覆盖原来的文字。'}}</p><footer class="online-actions"><KdlButton :disabled="busy" @click="editor=''">保留待核对</KdlButton><KdlButton tone="blue" :disabled="busy" data-testid="interview-stream-retry-submit" @click="run(async()=>{await service?.retryUnknownTranscription(retryEpoch!.id);editor=''})">{{retryEpoch.pending?'核对原请求':'确认重新转写'}}</KdlButton></footer></section>
<section v-else-if="editor==='menu'&&selected" class="pilot-form"><h3>这段原话</h3><div class="pilot-scroll"><KdlButton v-for="item in ([['text','修订文字','revise'],['history','原文记录','history'],['source','查看来源','quote']] as const)" :key="item[0]"  :data-testid="'interview-'+item[2]+'-'+selected.id" @click="edit(item[0],selected)">{{item[1]}}</KdlButton><KdlButton v-if="selectedDerived"  :data-testid="'interview-derived-'+selected.id" @click="edit('derived',selected)">提取状态与记录</KdlButton></div><KdlButton  data-testid="interview-more-close" @click="editor=''">返回原话</KdlButton></section>
<section v-else-if="editor==='derived'&&selected" class="pilot-form" data-testid="interview-derived-editor"><h3>指标候选与来源</h3><div class="pilot-scroll" data-testid="interview-derived-text"><template v-if="selectedDerived"><p>{{derivedLabel(selectedDerived.status)}}</p><p>{{selectedDerived.status.startsWith('human')?'共享人工修订':'模型候选，核对后再保存人工判断'}}</p><template v-if="derivedUnit"><p>被描述学生：{{derivedUnit.subjectIds.map(id=>students.find(student=>student.id===id)?.name??id).join('、')||'待确认'}}</p><p>关联指标：{{derivedUnit.indicatorIds.join('、')||'无'}}</p><p>{{sourceNames[derivedUnit.sourceType as keyof typeof sourceNames]??'来源待确认'}}</p><p v-for="(ref,index) in derivedUnit.source_refs" :key="index">原句：{{ref.quote}}</p></template><p v-else>{{selectedDerived.status==='completed'?'当前未提取到可关联的指标，原话完整保留。':'原话与原音不受派生状态影响。'}}</p><p v-if="selectedDerived.history.length">已有{{selectedDerived.history.length}}个历史版本，可在同课访谈查看精确来源。</p></template><p v-else>原话或身份已更新，请刷新核对当前共享来源。</p></div><nav v-if="(selectedDerived?.evidence?.units.length??0)>1" class="online-actions" data-testid="interview-derived-pages"><KdlButton  :disabled="derivedUnitIndex===0" @click="derivedUnitIndex--">上一项</KdlButton><span>{{derivedUnitIndex+1}} / {{selectedDerived?.evidence?.units.length}}</span><KdlButton  :disabled="derivedUnitIndex+1>=(selectedDerived?.evidence?.units.length??0)" @click="derivedUnitIndex++">下一项</KdlButton></nav><footer class="online-actions"><KdlButton v-if="derivedUnit"  data-testid="interview-derived-source" @click="edit('source',selected,true)">定位原句</KdlButton><KdlButton tone="blue" v-if="derivedUnit"  data-testid="interview-derived-review" @click="edit('evidence',selected,true)">核对并修改</KdlButton><KdlButton tone="red" v-if="strategy?.retryClassification&&retryClassification"  data-testid="interview-derived-retry" :disabled="busy" @click="retryDerived('classify')">重试提取</KdlButton><KdlButton  data-testid="interview-derived-close" @click="editor=''">返回原话</KdlButton></footer></section>
<EvidenceEditor v-else-if="editor==='evidence'&&selected&&session" :source="selected.source" :students="students" :indicator-ids="indicators" :units="editingUnits" :unit="editingUnits[0]" :duration-ms="session.durationMs" :allowed-source-types="Object.keys(sourceNames)" :busy="busy" :error="fault" @save="saveEvidence" @preview="preview" @cancel="editor=''"/>
<form v-else-if="['add','text','outline'].includes(editor)" class="pilot-form" @submit.prevent="saveText"><h3>{{editor==='outline'?'本次访谈提纲':editor==='add'?'人工整理原话':'修订这段文字'}}</h3><KdlTextarea v-model="draft" :data-testid="editor==='add'?'interview-turn-text':editor==='outline'?'interview-outline':'interview-revise-text'" required maxlength="10000" :disabled="busy"/><label v-if="editor==='add'">本次声音标签<KdlInput v-model="speaker" aria-label="本次声音标签" maxlength="80" /></label><p>首次文字与旧版本保留，不制造ASR文字。</p><footer class="online-actions"><KdlButton type="button"  @click="editor=''">取消</KdlButton><KdlButton tone="green" priority="primary" type="submit"  :data-testid="editor==='add'?'interview-turn-save':editor==='outline'?'interview-outline-save':'interview-revise-save'" :disabled="busy||!draft.trim()">保存</KdlButton></footer></form>
<form v-else-if="editor==='identity'&&selected" class="pilot-form" @submit.prevent="bind"><h3>确认发言人</h3><label>选择身份<KdlNativeSelect v-model="identity" data-testid="interview-speaker-select" aria-label="发言人身份"><option v-for="p in identities" :key="p.value" :value="p.value">{{p.name}}</option></KdlNativeSelect></label><div class="pilot-scroll"><label v-for="turn in session?.document.turns" :key="turn.id" class="online-choice"><KdlChoice v-model="batch" type="checkbox" :value="turn.id" />{{turn.effectiveText}}</label></div><label v-if="selected.identityVersion===0" class="online-choice"><KdlChoice v-model="future" type="checkbox" />后续相同声音使用本次确认；不会修改长期声纹档案。</label><footer class="online-actions"><KdlButton type="button"  @click="editor=''">返回原话</KdlButton><KdlButton tone="blue" type="submit"  data-testid="interview-speaker-save" :disabled="busy||!batch.length">保存发言人</KdlButton></footer></form>
<section v-else-if="editor==='history'&&selected" class="pilot-form"><h3>原文与修订记录</h3><div class="pilot-scroll"><h4>{{selected.firstFinal?'首次确定转写':'首次人工整理'}}</h4><p>{{selected.firstFinal?.text??selected.manualOriginal?.text}}</p><p v-for="(h,index) in selected.history" :key="index">{{new Date(h.at).toLocaleString('zh-CN')}} · {{h.type}} · {{h.actor}}<br>{{h.source?.text}}</p></div><KdlButton  @click="editor=''">返回原话</KdlButton></section>
<section v-else-if="editor==='source'&&selected&&evidenceSource" class="pilot-form"><h3>引用原话与来源</h3><div class="pilot-scroll"><p data-testid="interview-source-text"><template v-for="(part,index) in sourcePieces(evidenceSource,editingUnits.flatMap(u=>u.source_refs))" :key="index"><mark v-if="part.marked">{{part.text}}</mark><template v-else>{{part.text}}</template></template></p><p>引用文字版本{{evidenceSource.version}} · {{evidenceSource.sha256}}</p><article v-for="unit in editingUnits" :key="unit.id"><p>{{sourceNames[unit.sourceType as keyof typeof sourceNames]??'来源待确认'}} · {{unit.indicatorIds.join('、')}}</p><p v-for="(r,i) in unit.source_refs" :key="i">[{{r.start}},{{r.end}}) · {{r.quote}}</p><KdlButton  @click="preview(unit.audio)">回听核对范围</KdlButton></article></div><KdlButton  @click="editor=''">返回原话</KdlButton></section>
<section v-else-if="editor==='export'" class="pilot-form"><h3>导出本次访谈</h3><nav v-if="audioParts.length>1" class="online-actions" aria-label="原音分段"><KdlButton :disabled="busy||audioPart===0" @click="run(async()=>{audioPart--;await loadAudio()})">上一段</KdlButton><span>{{audioPart+1}} / {{audioParts.length}}</span><KdlButton :disabled="busy||audioPart+1>=audioParts.length" @click="run(async()=>{audioPart++;await loadAudio()})">下一段</KdlButton></nav><p v-if="session?.captureFormat==='pcm16-stream-v1'">原音每份不超过10分钟；当前导出第{{audioPart+1}}段，共{{audioParts.length}}段。</p><p>包含当前本机已有内容，缺失或未知状态保留。</p><KdlButton tone="green" priority="primary"  data-testid="interview-export" :disabled="busy" @click="exports(true)">{{session?.captureFormat==='pcm16-stream-v1'?'文字、索引与所选原音':'文字、索引与原音'}}</KdlButton><KdlButton tone="blue"  data-testid="interview-export-text" :disabled="busy" @click="exports(false)">仅文字与索引</KdlButton><KdlButton  data-testid="interview-export-cancel" @click="editor=''">返回原音</KdlButton></section>
<p v-if="fault" class="interview-error" role="alert">{{fault}}</p></InterviewSheet>
</KdlDialog></section></template>
<style scoped>
.interview-partial{color:#155eef;white-space:pre-wrap;overflow-wrap:anywhere}.interview-partial small{color:#52606d}
/* Keep the final-width content inside the viewport while the motion adapter's
   resize listener updates its pixel dimensions. Use the viewport for both
   bounds so the content keeps its final width while the outline morphs. */
.pilot-local-interview{max-width:100%;max-height:100%}
.pilot-local-interview :deep(.interview-body){height:100%;max-width:100%;max-height:100%;display:flex;flex-direction:column;min-width:0;min-height:0}
.interview-content{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}.interview-content>.pilot-scroll{flex:1;min-height:0;overflow:auto}.interview-turn-actions{display:flex;flex-wrap:wrap;gap:6px}.interview-content>.pilot-form{flex:1;min-height:0;overflow:hidden}.pilot-form>textarea{min-height:110px;flex:1;resize:none}.interview-controls{flex-wrap:wrap}.interview-audio audio{max-width:100%;width:100%}.interview-entry{flex:none}.interview-save-state{font-size:11px;line-height:1.4}.interview-recorder-card{flex:none}.pilot-form h3{margin:4px 0}.online-choice{display:flex;gap:8px;align-items:flex-start;margin:8px 0}.interview-assistant-layout{display:grid;grid-template-columns:minmax(0,1fr) 42px;grid-template-rows:minmax(0,1fr) minmax(90px,30%);gap:8px;flex:1;min-height:0;overflow:hidden}.interview-listening-stage{grid-column:1;display:flex;flex-direction:column;align-items:center;min-height:0}.interview-speech{display:flex;flex:1;min-height:0;width:100%;padding:12px;border:1px solid #dce8df;border-radius:18px 18px 18px 4px;background:#fff;box-sizing:border-box}.interview-speech>.interview-transcript{width:100%}.interview-listening-stage>.kdl-assistant-figure{width:64px;height:64px}.interview-side-tabs{grid-column:2;grid-row:1;display:flex;flex-direction:column;gap:8px}.interview-side-tabs>button{min-width:0;padding:8px 4px;writing-mode:vertical-rl}.interview-side-chat{grid-column:1/-1;min-height:0;overflow:auto;border:1px solid #d7e2f6;border-radius:14px;background:#f6f9ff;padding:10px;font-size:12px;line-height:1.6}.interview-side-chat p{margin:4px 0}.interview-side-chat .interview-followup{padding:0;border:0;background:transparent}.interview-transcription-state{display:flex;align-items:center;gap:6px;flex:none;font-size:11px;line-height:1.5;color:#52606d}.interview-transcription-state>span{flex:1;min-width:0}
:global(.pilot-local-interview .interview-body){height:100%;max-height:100%;min-height:0;display:flex;flex-direction:column;padding:12px 18px 6px;background:#f7f8f6;gap:0;box-sizing:border-box;color:#18232d}
.timeline-heading{order:1;display:flex;align-items:center;gap:8px;padding:0;margin:0;min-height:62px;background:transparent;border:0;flex:none}
.timeline-heading img{width:54px;height:30px;object-fit:contain}.timeline-heading-copy{flex:1;min-width:0}.timeline-heading h2{font-size:18px;line-height:1.4;margin:0;font-weight:650}.timeline-heading small{display:block;font-size:11px;line-height:1.6;color:#52606d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.timeline-heading>button{width:32px;min-width:32px;height:44px;padding:4px;color:#155eef;background:transparent;border:0;box-shadow:none}
.interview-content{order:5;padding:0;gap:0}.timeline-tabs{margin:0 0 14px;flex:none;background:#e9eded;border-radius:12px;padding:3px;gap:0}
.timeline-tabs :deep(button){flex:1;min-height:36px;border:0;border-radius:9px;background:transparent;color:#687b88;box-shadow:none;font-size:13px}
.timeline-tabs :deep(button[aria-pressed=true]){background:#fff;color:#155eef;border:0;box-shadow:0 1px 4px #2434430d}
.timeline-main{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.timeline-dock{order:7;flex:none;display:flex;flex-direction:column;padding-top:8px}
.timeline-dock :deep(.timeline-followup-card[data-kdl-ui=button]){display:block;width:100%;padding:12px;border:1px solid #dce1e5;border-radius:18px;background:#fff;box-shadow:none;text-align:left;min-height:76px}
.timeline-followup-card :deep(.kdl-button__content){display:flex;width:100%;align-items:center;gap:10px}
.timeline-question-icon{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:50%;background:#e0eee2;color:#248641;font-size:18px}
.timeline-followup-copy{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;line-height:1.5}.timeline-followup-copy>small{font-size:10px;color:#248641}.timeline-followup-copy>span{font-size:14px;font-weight:400;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.timeline-chevron{margin-left:auto;font-size:22px;color:#829b91;flex:none}.timeline-dock :deep(.timeline-identity[data-kdl-ui=button]){display:block;width:100%;padding:7px 0 0;min-height:44px;margin-top:12px;border-radius:0;border:0;border-top:1px solid #dce1e5;background:transparent;box-shadow:none;text-align:left;font-size:12px}
.timeline-identity :deep(.kdl-button__content){display:flex;width:100%;align-items:center;gap:8px}.timeline-identity small{color:#52606d;font-size:11px;flex:1;min-width:0}.timeline-identity svg{width:18px;height:18px;stroke:#7d929a;fill:none;stroke-width:1.5;flex:none}
.interview-transcription-state,.timeline-notice{order:4;flex:none;margin:0 0 8px;font-size:12px;max-height:84px;overflow:auto}.interview-close-warning{order:5;flex:1;min-height:0;overflow:auto}
.timeline-menu{display:flex;flex-direction:column;gap:8px;max-height:65dvh;overflow:auto;min-width:220px}.timeline-menu .interview-sessions-row{display:flex;flex-direction:column;gap:8px}.timeline-menu select{width:100%;font-size:12px}.timeline-menu button{text-align:left;min-height:44px}
.timeline-followup-detail{font-size:15px;line-height:1.7}.interview-turns{padding:0 2px}.interview-turn{font-size:14px}.interview-turn-actions>button{font-size:12px;min-height:36px}
@media(max-height:650px){.pilot-local-interview :deep(.interview-body){padding-top:5px}.timeline-heading{min-height:48px}.timeline-tabs{margin-bottom:6px}.timeline-dock{padding-top:4px}.timeline-followup-card{min-height:60px;padding:8px 10px}.timeline-identity{margin-top:6px}}
@media(max-width:350px){.pilot-local-interview :deep(.interview-body){padding-left:12px;padding-right:12px}.timeline-heading{gap:5px}.timeline-heading img{width:45px}.timeline-heading h2{font-size:17px}}
</style>

<style scoped>
.simple-interview-page{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}.simple-interview-page .timeline-heading{order:0}.simple-interview-page .timeline-heading>button:last-of-type{width:auto;min-width:44px;font-size:13px}.simple-list,.simple-archive{flex:1;min-height:0;overflow:auto;padding:18px 2px}.simple-list h3{font-size:23px;margin:0 0 10px}.simple-record[data-kdl-ui=button]{display:block;width:100%;text-align:left;padding:20px 0;border:0;border-bottom:1px solid #dce5df;border-radius:0;background:transparent;box-shadow:none}.simple-record :deep(.kdl-button__content){display:flex;flex-direction:column;align-items:flex-start;gap:8px}.simple-record strong{font-size:16px}.simple-record span{font-size:12px;color:#6b7e87}.simple-footer{padding:12px 0 max(12px,env(safe-area-inset-bottom));flex:none}.simple-footer>button{width:100%;min-height:49px;border-radius:13px}.simple-conversation{order:5;display:flex;flex:1;min-height:0;overflow:hidden}.simple-conversation>.conversation-scroll{width:100%}.simple-interview-page .timeline-dock{padding-top:6px}.simple-interview-page .timeline-followup-card{min-height:64px!important;padding:10px 14px!important;border-radius:15px!important}.simple-save-state p{display:flex;justify-content:space-between;padding:12px 0;margin:0;border-bottom:1px solid #e0e7e3;font-size:13px}.simple-save-state strong{font-size:12px;color:#248641;font-weight:400}.simple-archive .interview-recordings{margin:18px 0}.simple-export-choice{display:flex;gap:10px;margin:14px 0}.simple-export-choice>button{flex:1;font-size:13px;min-height:55px}.simple-export-choice>button[aria-pressed=true]{background:#edf3ff;border-color:#9bb7f8;color:#155eef}.simple-tools{margin:22px 0}.simple-tools>button{margin:12px 5px 12px 0}.simple-turn-meta{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#7b8b94}.simple-turn-meta button{font-size:12px}.simple-pending{font-size:12px;min-height:36px}.simple-archive .interview-transcript{max-height:40dvh}.interview-error{overflow-wrap:anywhere;font-size:12px}.simple-interview-page :deep(.interview-controls button){transition:transform .13s ease}.simple-interview-page :deep(.interview-controls button:active){transform:scale(.97)}@media(prefers-reduced-motion:reduce){.simple-interview-page :deep(button){transition:none!important}}
</style>
