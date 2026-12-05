<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { strToU8, zipSync } from 'fflate';
import { KdlActionBar, KdlBackButton, KdlButton, KdlChoice, KdlDialog, KdlField, KdlIconButton, KdlNativeSelect, KdlNotice, KdlPageFrame, KdlPageHeader, KdlScrollRegion, KdlStatus, KdlTextarea } from '../../../src/ui/index.ts';
import InterviewConversation from '../../../src/components/InterviewConversation.vue';
import type { ConversationTurn } from '../../../src/services/interview-conversation.ts';
import {createDemoNavigation} from '../demo-navigation.ts';
import { data, ui, clone } from '../demo-state.ts';
import type { DialogCloseReason } from '../../../src/ui/dialog/types.ts';

const props = defineProps<{ simplified: boolean; scenario: string; active?: boolean; classId: string; readOnly?: boolean; backLabel?: string }>();
const emit = defineEmits<{ notice: [message: string]; back: [] }>();
type View = 'list' | 'timeline' | 'materials' | 'details';
type Modal = '' | 'edit' | 'identity' | 'tools' | 'outline' | 'prompt' | 'finish' | 'request';
type Revision = { text: string; speaker: string; version: number };
type DemoTurn = ConversationTurn & { firstText: string; firstSpeaker: string; history: Revision[] };
type PendingEdit = { id: string; text: string; speaker: string; version: number };
type PendingIdentity = { ids: string[]; speaker: string; versions: Record<string, number> };
const classroom = computed(() => data.lessons.find(c => c.id === props.classId)!);
const sessionAuthor=ref(ui.actor);
const people = computed(()=>[{id:'teacher',name:data.people.find(p=>p.id===sessionAuthor.value)?.name||'演示老师',kind:'member'}, ...classroom.value.students.map(s=>({id:s.id,name:s.name,kind:'student'})), {id:'unknown',name:'待确认',kind:'unknown'}]);
const firstStudent=classroom.value.students[0]?.id||'unknown', secondStudent=classroom.value.students[1]?.id||firstStudent;
function makeTurn(id: string, speaker: string, text: string, start: number): DemoTurn {
  const person = people.value.find(p => p.id === speaker) ?? people.value[people.value.length-1]!;
  return { id, speakerLabel: speaker, effectiveText: text, version: 1, identity: { id: person.id, kind: person.kind, name: person.name }, audio: { startMs: start * 1000, endMs: (start + 5) * 1000 }, firstText: text, firstSpeaker: person.name, history: [] };
}
const initialTurns = () => [
  makeTurn('demo-turn-1', 'teacher', '刚才的小组练习，哪一次配合让你印象最深？', 0),
  makeTurn('demo-turn-2', firstStudent, '第一遍我们都想自己带球，后来决定先看队友的位置。', 6),
  makeTurn('demo-turn-3', firstStudent, '第二遍我先传给了队友，再跑到空的位置接球。', 12),
  makeTurn('demo-turn-4', 'teacher', '你们是怎么商量这个办法的？', 18),
  makeTurn('demo-turn-5', secondStudent, '我们停下来互相说了一下，约好接球前先举手。', 24),
];
const defaultOutline='1. 刚才哪一次配合让你印象最深？\n2. 你们是怎么商量办法的？\n3. 下一次想怎样改进？',outline=ref(defaultOutline);
const pageFrame=ref<InstanceType<typeof KdlPageFrame>>(),pageScroll=ref<InstanceType<typeof KdlScrollRegion>>();
const viewTrail:View[]=[];
const view = ref<View>('list'), turns = ref<DemoTurn[]>(initialTurns()), running = ref(false), ended = ref(true), seconds = ref(29), sessionTitle = ref('小组合作 · 课后访谈');
type StoredSession={id:string;title:string;turns:DemoTurn[];seconds:number;ended:boolean;author:string;outline?:string};
const archive=ref<StoredSession[]>([]),sessionId=ref('');
const stored=clone((data.interviews[props.classId]||[]) as StoredSession[]);
if(stored.length){const last=stored.pop()!;archive.value=stored;sessionId.value=last.id;sessionAuthor.value=last.author;turns.value=last.turns;sessionTitle.value=last.title;seconds.value=last.seconds;ended.value=last.ended;outline.value=last.outline??defaultOutline;}
else if(props.classId==='sample'){sessionId.value='sample-interview';}else{turns.value=[];seconds.value=0;}
const mayEdit=computed(()=>ui.scenario!=='readonly'&&classroom.value.members.some(m=>m.id===ui.actor&&m.state!=='completed'&&(classroom.value.status==='open'||m.started))&&(ui.actor===sessionAuthor.value||data.people.find(p=>p.id===ui.actor)?.role==='admin'));
const mayRecord=computed(()=>!props.readOnly&&ui.actor===sessionAuthor.value&&!ended.value);
watch(mayRecord,allowed=>{if(!allowed){running.value=false;stopAudio();}});
function snapshot():StoredSession{return{id:sessionId.value,title:sessionTitle.value,turns:clone(turns.value),seconds:seconds.value,ended:ended.value,author:sessionAuthor.value,outline:outline.value};}
const sessions=computed(()=>[...archive.value,...(sessionId.value?[snapshot()]:[])]);
watch([turns,seconds,ended,sessionTitle,archive,sessionId,outline],()=>{data.interviews[props.classId]=clone(sessions.value);},{deep:true});
function selectSession(id:string){void navigate('timeline',()=>{if(id===sessionId.value)return;const all=sessions.value,selected=all.find(s=>s.id===id)!;archive.value=all.filter(s=>s.id!==id);sessionId.value=selected.id;sessionAuthor.value=selected.author;turns.value=clone(selected.turns);sessionTitle.value=selected.title;seconds.value=selected.seconds;ended.value=selected.ended;outline.value=selected.outline??defaultOutline;});}
const modal = ref<Modal>(''), trigger = ref<HTMLElement>(), dialog = ref<InstanceType<typeof KdlDialog>>();
const selectedId = ref(''), draftText = ref(''), draftSpeaker = ref(firstStudent), showHistory = ref(false), drafts = new Map<string, { text: string; speaker: string }>();
const includeAudio = ref(false), downloading = ref(false), playing = ref(false), reconciled = ref(false), savingResolved = ref(false), saved = ref(false), outlineDraft = ref('');
const pendingEdit = ref<PendingEdit | null>(null), pendingIdentity = ref<PendingIdentity | null>(null);
const identityTurnId = ref('demo-turn-2'), identityTarget = ref(firstStudent), batchIdentity = ref(false);
const selected = computed(() => turns.value.find(t => t.id === selectedId.value));
const isSaving = computed(() => props.scenario === 'saving' && !savingResolved.value);
const isUnknown = computed(() => props.scenario === 'unknown' && !reconciled.value);
const missingAudio = computed(() => props.scenario === 'missing');
const identityTurn = computed(() => turns.value.find(t => t.id === identityTurnId.value));
const identityTargets = computed(() => { const turn = identityTurn.value; if (!turn) return []; return batchIdentity.value ? turns.value.filter(item => item.speakerLabel === turn.speakerLabel).map(item => item.id) : [turn.id]; });
const identityScope = computed(() => pendingIdentity.value?.ids ?? identityTargets.value);
const clock = (value: number) => `${Math.floor(value / 60).toString().padStart(2, '0')}:${Math.floor(value % 60).toString().padStart(2, '0')}`;
const modalTitle = computed(() => ({ edit: '整理这句话', identity: '确认发言人', tools: '访谈工具', outline: '本次访谈提纲', prompt: '可选追问', finish: '结束这次访谈', request: '核对原请求' }[modal.value || 'tools']));
const requestId = 'DEMO-INTERVIEW-042';
let interval: ReturnType<typeof setInterval> | undefined;
let audio: HTMLAudioElement | undefined;
let audioUrl: string | undefined;
const downloadUrls = new Set<string>();


function speakerName(turnId: string) { return turns.value.find(t => t.id === turnId)?.identity?.name ?? '待确认'; }
function stopAudio() { audio?.pause(); if (audio) audio.currentTime = 0; playing.value = false; }
function focusPage(){if(props.active===false||document.activeElement?.closest('[data-kdl-ui=dialog]'))return;pageFrame.value?.getElement()?.querySelector<HTMLElement>('[data-testid=demo-interview-exit],[data-testid=demo-interview-back]')?.focus({preventScroll:true});}
watch(() => props.active, active => { if (active === false) { running.value = false; stopAudio(); }else void nextTick(focusPage); });
const navigation=createDemoNavigation({element:()=>pageFrame.value?.getElement(),key:()=>view.value+':'+(view.value==='list'?'':sessionId.value),active:()=>props.active!==false,storage:()=>`kdl-demo-navigation-e7b3:interview:${props.classId}:${ui.actor}`,focus:focusPage});
async function navigate(next:View,update:()=>void=()=>{},back=false){stopAudio();running.value=false;await navigation.go(()=>{if(back)viewTrail.pop();else if(next!==view.value)viewTrail.push(view.value);update();view.value=next;saved.value=false;},back?-1:1);}
function backDestination(){return viewTrail.at(-1)??(view.value==='details'?'materials':view.value==='materials'?'timeline':'list');}
function returnLabel(){return backDestination()==='materials'?'返回资料与导出':backDestination()==='timeline'?'返回访谈时间线':'返回课堂访谈';}
function back(){if(view.value==='list'){navigation.remember();stopAudio();running.value=false;emit('back');return;}void navigate(backDestination(),()=>{},true);}
function open(kind: Modal, event?: MouseEvent) { trigger.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : undefined; modal.value = kind; }
function openEdit(id: string, event: MouseEvent) { if(!mayEdit.value){emit('notice','仅采集者和管理员可整理这次访谈。');return;}
  const turn = turns.value.find(t => t.id === id); if (!turn) return;
  const draft = drafts.get(id); selectedId.value = id; draftText.value = draft?.text ?? turn.effectiveText; draftSpeaker.value = draft?.speaker ?? turn.identity?.id ?? 'unknown'; showHistory.value = false; saved.value = false; open('edit', event);
}
function retainDraft() { if (modal.value === 'edit' && selectedId.value) drafts.set(selectedId.value, { text: draftText.value, speaker: draftSpeaker.value }); }
function beforeClose(_reason: DialogCloseReason) {
  if (isSaving.value && (modal.value === 'edit' || modal.value === 'identity')) { emit('notice', '请用窗口内“核对原保存”完成本次模拟核对后再关闭。'); return false; }
  retainDraft(); stopAudio(); return true;
}
function closed() { retainDraft(); stopAudio(); modal.value = ''; }
async function closeModal() { await dialog.value?.close('back'); }
function resolveSaving() { savingResolved.value = true; emit('notice', `原演示请求 ${requestId} 已核对。草稿保持原样，现在可编辑、保存或关闭。`); }
function applyEdit(payload: PendingEdit = { id: selectedId.value, text: draftText.value, speaker: draftSpeaker.value, version: selected.value?.version ?? 0 }) {
  const turn = turns.value.find(item => item.id === payload.id); if (!turn || !payload.text.trim()) { emit('notice', '请先填写这句话的文字。'); return false; }
  if (turn.version !== payload.version) { emit('notice', '演示原句版本已改变，请先返回原句核对，未覆盖新版本。'); return false; }
  const person = people.value.find(p => p.id === payload.speaker) ?? people.value[people.value.length-1]!;
  if (turn.effectiveText !== payload.text.trim() || turn.identity?.id !== person.id) {
    turn.history.push({ text: turn.effectiveText, speaker: turn.identity?.name ?? '待确认', version: turn.version });
    turn.effectiveText = payload.text.trim(); turn.identity = { id: person.id, kind: person.kind, name: person.name }; turn.version++;
  }
  drafts.set(turn.id, { text: turn.effectiveText, speaker: person.id }); saved.value = true; return true;
}
async function saveEdit() {
  if(!mayEdit.value){emit('notice','当前访谈为只读，修改未提交。');return;}
  if (isSaving.value) return;
  if (pendingEdit.value || pendingIdentity.value) { emit('notice', '已有演示请求待核对，请先完成原请求核对。'); return; }
  if (!draftText.value.trim()) { emit('notice', '请先填写这句话的文字。'); return; }
  if (isUnknown.value && selected.value) { retainDraft(); pendingEdit.value = { id: selectedId.value, text: draftText.value, speaker: draftSpeaker.value, version: selected.value.version }; emit('notice', '模拟结果未知，原句、草稿与版本已绑定。请核对原请求，不重复提交。'); return; }
  if (applyEdit()) { await dialog.value?.close('submit'); emit('notice', '已在演示中保存这一句，首次文字和其他发言保留。'); }
}
async function reconcile() {
  if (pendingEdit.value) { if (!applyEdit(pendingEdit.value)) return; pendingEdit.value = null; reconciled.value = true; await dialog.value?.close('submit'); emit('notice', '已核对原演示请求，仅更新原来提交的那一句，没有新发请求。'); }
  else if (pendingIdentity.value) { if (!applyIdentity(pendingIdentity.value)) return; pendingIdentity.value = null; reconciled.value = true; await dialog.value?.close('submit'); emit('notice', '已核对原身份请求，仅更新原先确认的句子范围。'); }
  else { reconciled.value = true; emit('notice', '原演示请求已核对，原音和首次文字仍保留。'); }
}
function newSession(){if(props.readOnly){emit('notice','请先进入课堂开始观察。');return;}if(pendingEdit.value||pendingIdentity.value){emit('notice','请先核对原请求。');return;}void navigate('timeline',()=>{if(sessionId.value)archive.value.push(snapshot());sessionId.value=crypto.randomUUID();sessionAuthor.value=ui.actor;turns.value=[];seconds.value=0;ended.value=false;running.value=true;sessionTitle.value='新访谈 · 虚构演示';outline.value=defaultOutline;});}
function openSample() { navigate('timeline'); }
function toggleRecording() { if(!mayRecord.value)return; stopAudio(); ended.value = false; running.value = !running.value; }
async function finish() { if(!mayRecord.value||isSaving.value)return;running.value = false; ended.value = true; stopAudio(); await dialog.value?.close('submit'); emit('notice', '模拟访谈已结束，可以查看和导出演示资料。'); }
function appendTurn() { if(!mayRecord.value){running.value=false;return;}
  const samples: [string, string][] = [['teacher', '这次练习中，你们做了什么调整？'], [firstStudent, '我们先商量好传球顺序。'], [firstStudent, '我会先看队友，再把球传过去。'], [secondStudent, '接球前举手，队友就知道我准备好了。']];
  const item = samples[turns.value.length % samples.length]!;
  turns.value.push(makeTurn(`demo-turn-${crypto.randomUUID()}`, item[0], item[1], seconds.value));
}
function wavBytes() {
  const rate = 8000, duration = 3, count = rate * duration, buffer = new ArrayBuffer(44 + count * 2), data = new DataView(buffer);
  const word = (offset: number, text: string) => [...text].forEach((c, i) => data.setUint8(offset + i, c.charCodeAt(0)));
  word(0, 'RIFF'); data.setUint32(4, 36 + count * 2, true); word(8, 'WAVE'); word(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true); word(36, 'data'); data.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) { const envelope = Math.min(1, i / 1000, (count - i) / 1000); data.setInt16(44 + i * 2, Math.round(Math.sin(i / rate * Math.PI * 2 * 330) * 900 * envelope), true); }
  return new Uint8Array(buffer);
}
async function playSample(_ids?: string[]) {
  if (missingAudio.value) { emit('notice', '此演示场景的音效缺失，文字仍可查看与导出。'); return; }
  if (playing.value) { stopAudio(); return; }
  running.value = false;
  if (!audio) { audioUrl = URL.createObjectURL(new Blob([wavBytes().slice().buffer], { type: 'audio/wav' })); audio = new Audio(audioUrl); audio.onended = () => { playing.value = false; }; }
  try { await audio.play(); playing.value = true; } catch { playing.value = false; emit('notice', '浏览器未开始播放。可再次点击回听示例音效。'); }
}
function textExport() { return `KDL 访谈虚构演示\n${sessionTitle.value}\n全部为虚构文字，不是真实课堂记录。\n\n` + turns.value.map(t => `${clock((t.audio?.startMs ?? 0) / 1000)} ${t.identity?.name ?? '待确认'}\n${t.effectiveText}`).join('\n\n'); }
function downloadBlob(blob: Blob, filename: string) { const url = URL.createObjectURL(blob); downloadUrls.add(url); const link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove(); }
async function download(withAudio = includeAudio.value) {
  if (downloading.value || isSaving.value) return;
  downloading.value = true;
  try {
    if (!withAudio) downloadBlob(new Blob(['\uFEFF' + textExport()], { type: 'text/plain;charset=utf-8' }), 'KDL访谈_虚构文字演示.txt');
    else {
      const files: Record<string, Uint8Array> = { '访谈文字.txt': strToU8('\uFEFF' + textExport()), '首次文字与修订.json': strToU8(JSON.stringify(turns.value.map(t => ({ id: t.id, firstText: t.firstText, firstSpeaker: t.firstSpeaker, currentText: t.effectiveText, history: t.history })), null, 2)), '说明.txt': strToU8('虚构演示资料。没有真实录音、转写或身份识别。\n' + (missingAudio.value ? '缺料说明：当前场景模拟音效缺失，本包没有音频文件。' : '示例音效.wav为本页生成的3秒轻音，不是真人讲话。')) };
      if (!missingAudio.value) files['示例音效.wav'] = wavBytes();
      downloadBlob(new Blob([zipSync(files, { level: 0 }).slice().buffer], { type: 'application/zip' }), missingAudio.value ? 'KDL访谈_含缺料说明_演示.zip' : 'KDL访谈_文字与示例音效_演示.zip');
    }
    emit('notice', withAudio && missingAudio.value ? '已导出虚构文字与缺料说明，未把缺失音效标成已保存。' : '已导出当前虚构演示资料。');
  } finally { downloading.value = false; }
}
async function saveOutline() { if(!mayEdit.value)return; outline.value = outlineDraft.value; await dialog.value?.close('submit'); emit('notice', '仅更新本页的虚构访谈提纲。'); }
function legacyIdentity(){retainDraft();identityTurnId.value=selectedId.value;identityTarget.value=draftSpeaker.value;batchIdentity.value=false;modal.value='identity';}
function showOutline(event: MouseEvent) { outlineDraft.value = outline.value; open('outline', event); }
function showIdentity(event: MouseEvent) { if(!mayEdit.value){emit("notice","仅采集者和管理员可更正身份。");return;} identityTurnId.value = pendingIdentity.value?.ids[0] ?? turns.value.find(t => t.identity?.kind === 'student')?.id ?? turns.value[0]?.id ?? ''; identityTarget.value = pendingIdentity.value?.speaker ?? identityTurn.value?.identity?.id ?? 'unknown'; batchIdentity.value = (pendingIdentity.value?.ids.length ?? 0) > 1; open('identity', event); }
function applyIdentity(payload: PendingIdentity) {
  if (payload.ids.some(id => turns.value.find(t => t.id === id)?.version !== payload.versions[id])) { emit('notice', '原句版本已改变，先重新核对范围，未覆盖新版本。'); return false; }
  const person = people.value.find(p => p.id === payload.speaker) ?? people.value[people.value.length-1]!;
  for (const id of payload.ids) {
    const turn = turns.value.find(t => t.id === id)!; if (turn.identity?.id === person.id) continue;
    const draft = drafts.get(id);
    if (draft && draft.text === turn.effectiveText && draft.speaker === turn.identity?.id) drafts.delete(id);else if(draft)draft.speaker=person.id;
    turn.history.push({ text: turn.effectiveText, speaker: turn.identity?.name ?? '待确认', version: turn.version });
    turn.identity = { id: person.id, kind: person.kind, name: person.name }; turn.version++;
  }
  return true;
}
async function confirmIdentity() {
  if(!mayEdit.value){emit('notice','当前访谈为只读，身份未修改。');return;}
  if (isSaving.value || pendingEdit.value || pendingIdentity.value || !identityTargets.value.length) return;
  const ids = [...identityTargets.value], payload: PendingIdentity = { ids, speaker: identityTarget.value, versions: Object.fromEntries(ids.map(id => [id, turns.value.find(t => t.id === id)!.version])) };
  if (isUnknown.value) { pendingIdentity.value = payload; emit('notice', '身份修改结果待核对。原句范围已固定，不扩大或重发。'); return; }
  if (applyIdentity(payload)) { await dialog.value?.close('submit'); emit('notice', `已更新所确认的 ${ids.length} 句身份，文字与首次来源保留。`); }
}
watch(identityTurnId, () => { batchIdentity.value = false; identityTarget.value = identityTurn.value?.identity?.id ?? 'unknown'; }, { flush: 'sync' });
watch(() => props.scenario, () => { reconciled.value = false; savingResolved.value = false; });
onMounted(() => {void nextTick(focusPage); interval = setInterval(() => { if (!running.value || ended.value || isSaving.value) return; seconds.value++; if (seconds.value % 4 === 0) appendTurn(); }, 1000); });
onDeactivated(() => { running.value = false; stopAudio(); });
onBeforeUnmount(() => { navigation.dispose(); if (interval) clearInterval(interval); stopAudio(); if (audioUrl) URL.revokeObjectURL(audioUrl); for (const url of downloadUrls) URL.revokeObjectURL(url); });
</script>

<template>
  <KdlPageFrame ref="pageFrame" class="demo-interview" label="访谈精简演示" data-testid="demo-interview" :data-view="view">
    <template #header>
      <KdlPageHeader :title="view === 'list' ? '课堂访谈' : view === 'materials' ? '资料与导出' : view === 'details' ? '原话与修订记录' : sessionTitle" :caption="classroom.title">
        <template #leading><KdlBackButton :data-testid="view==='list'?'demo-interview-exit':'demo-interview-back'" :label="view==='list'?(backLabel||'返回当前课堂'):returnLabel()" :title="view==='list'?(backLabel||'返回当前课堂'):undefined" @click="back" /></template>
        <template v-if="view === 'timeline'" #trailing><KdlIconButton label="访谈工具" data-testid="demo-interview-tools" @click="open('tools', $event)"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg></KdlIconButton></template>
      </KdlPageHeader>
      <div v-if="view === 'timeline'" class="di-session-state"><span class="di-dot" :class="{ 'di-dot-live': running }" /><span>{{ ended ? '已结束' : running ? '模拟访谈中' : '已暂停' }}</span><strong>{{ clock(seconds) }}</strong><span class="di-saved">{{ isSaving ? '模拟保存中' : '演示记录' }}</span></div>
      <div v-if="view !== 'list' && (isUnknown || pendingEdit || pendingIdentity)" class="di-notice-wrap"><KdlNotice state="unknown" :live="false">原请求结果待核对，先核对已有请求。<KdlButton size="sm" priority="quiet" tone="blue" data-testid="demo-interview-request-open" @click="open('request', $event)">核对原请求</KdlButton></KdlNotice></div>
      <div v-if="view !== 'list' && isSaving" class="di-notice-wrap"><KdlNotice state="pending" :live="false">模拟保存中，保存相关操作暂不可提交。<KdlButton size="sm" priority="quiet" tone="blue" data-testid="demo-interview-saving-resolve" @click="resolveSaving">核对原保存</KdlButton></KdlNotice></div>
    </template>

    <KdlScrollRegion ref="pageScroll" v-if="view === 'list'" label="虚构访谈列表" class="di-scroll" padded>
      <div class="di-intro"><span class="di-eyebrow">{{sessions.length}} 次访谈</span><p>选择一次访谈，继续记录、整理原话或导出资料。</p></div><p v-if="!sessions.length" class="di-empty">这节课还没有访谈记录。开始观察后，可以创建本课第一场访谈。</p>
      <KdlButton v-for="session in sessions" :key="session.id" class="di-session-card" priority="quiet" :data-session-id="session.id" data-testid="demo-interview-open-sample" @click="selectSession(session.id)">
        <span class="di-session-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg></span><span class="di-session-copy"><strong>{{ session.title }}</strong><small>{{session.turns.length}} 段发言 · {{data.people.find(p=>p.id===session.author)?.name}}</small><small>{{ clock(session.seconds) }} · {{ session.ended ? '已结束' : '已暂停' }}</small></span><span class="di-chevron">›</span>
      </KdlButton>
      <p class="di-muted">{{readOnly ? "请先在课堂里开始观察，再创建新访谈。" : "演示访谈随本课保存，刷新后可以继续查看。"}}</p>
    </KdlScrollRegion>

    <div v-else-if="view === 'timeline'" class="di-conversation-wrap">
      <InterviewConversation :turns="turns" :listening="running" :busy="isSaving" :resolve-speaker="speakerName" @edit="openEdit" @play="playSample" />
      <p v-if="playing" class="di-play-hint" role="status">正在播放生成的示例音效，不是真实原音。<KdlButton priority="quiet" tone="blue" size="sm" @click="stopAudio">停止</KdlButton></p>
    </div>

    <KdlScrollRegion ref="pageScroll" v-else-if="view === 'materials'" label="访谈资料与导出" class="di-scroll" padded>
      <section class="di-data-block"><h2>保存情况</h2><div class="di-state-row"><span>访谈文字</span><KdlStatus :state="isSaving ? 'pending' : isUnknown || pendingEdit || pendingIdentity ? 'unknown' : 'success'" :live="false">{{ isSaving ? '模拟保存中' : isUnknown || pendingEdit || pendingIdentity ? '待核对' : '示例已保存' }}</KdlStatus></div><div class="di-state-row"><span>示例音效</span><KdlStatus :state="missingAudio ? 'error' : 'success'" :live="false">{{ missingAudio ? '模拟缺失' : '可回听' }}</KdlStatus></div></section>
      <KdlNotice v-if="missingAudio" state="error" :live="false" data-testid="demo-interview-missing-audio">当前模拟音效缺失。仍可导出文字，ZIP中保留缺料说明。</KdlNotice>
      <KdlButton block class="di-audio-card" tone="blue" :disabled="missingAudio" data-testid="demo-interview-play" @click="playSample()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z"/></svg>{{ playing ? '停止示例音效' : '回听示例音效' }}<span class="di-audio-label">非真实录音 · 3秒</span></KdlButton>
      <section class="di-export-block"><h2>导出内容</h2><label class="di-check"><KdlChoice v-model="includeAudio" data-testid="demo-interview-include-audio" /><span>包含生成的示例音效</span></label><p>{{ includeAudio ? missingAudio ? 'ZIP 包含虚构文字、首次文字与修订记录和缺料说明。' : 'ZIP 包含虚构文字、首次文字与修订记录、示例音效。' : '导出当前虚构文字记录为 TXT。' }}</p></section>
      <div class="di-detail-links"><KdlButton priority="quiet" tone="blue" data-testid="demo-interview-details" @click="navigate('details')">查看原话与修订记录<span aria-hidden="true">›</span></KdlButton><KdlButton priority="quiet" tone="blue" data-testid="demo-interview-outline" @click="showOutline">本次提纲<span aria-hidden="true">›</span></KdlButton></div>
    </KdlScrollRegion>

    <KdlScrollRegion ref="pageScroll" v-else label="原话和修订历史" class="di-scroll" padded>
      <p class="di-muted">首次文字与修订版本分别保留。修改只作用于选中的一句。</p>
      <article v-for="turn in turns" :key="turn.id" class="di-turn-detail" :data-testid="'demo-interview-detail-' + turn.id"><div class="di-turn-heading"><strong>{{ turn.identity?.name }}</strong><span>版本 {{ turn.version }}</span></div><p>{{ turn.effectiveText }}</p><p class="di-first-text">首次：{{ turn.firstText }}</p><KdlButton priority="quiet" tone="blue" size="sm" :disabled="isSaving" :data-testid="'demo-interview-edit-' + turn.id" @click="openEdit(turn.id, $event)">{{ simplified ? '整理这句话' : '修订这句原话' }}</KdlButton></article>
      <div v-if="!simplified" class="di-legacy-actions" data-testid="demo-interview-duplicate-exports"><KdlButton :disabled="isSaving" @click="download(false)">导出文字与索引</KdlButton><KdlButton :disabled="isSaving" @click="download(true)">导出文字与原音</KdlButton></div>
    </KdlScrollRegion>

    <template #footer>
      <div class="di-fixed-footer">
        <KdlActionBar v-if="view === 'list'" label="开始演示访谈"><KdlButton tone="blue" priority="primary" :disabled="readOnly" data-testid="demo-interview-new" @click="newSession">开始新访谈</KdlButton></KdlActionBar>
        <template v-else-if="view === 'timeline'">
          <KdlActionBar v-if="ended || !mayRecord" label="查看访谈资料"><KdlButton tone="blue" priority="primary" data-testid="demo-interview-materials" @click="navigate('materials')">资料与导出</KdlButton></KdlActionBar>
          <KdlActionBar v-else label="模拟访谈操作" layout="two-column"><KdlButton tone="blue" priority="primary" :disabled="isSaving || !mayRecord" data-testid="demo-interview-pause" @click="toggleRecording">{{ running ? '暂停访谈' : '继续访谈' }}</KdlButton><KdlButton tone="red" :disabled="isSaving || !mayRecord" data-testid="demo-interview-end" @click="open('finish', $event)">结束访谈</KdlButton></KdlActionBar>
          <p class="di-footer-caption">点文字可整理或回听 · 同人连续发言留在同一框</p>
        </template>
        <KdlActionBar v-else-if="view === 'materials'" label="导出演示资料"><KdlButton tone="blue" priority="primary" :busy="downloading" :disabled="isSaving" data-testid="demo-interview-export" @click="download()">{{ includeAudio ? '导出文字与示例音效' : '导出文字记录' }}</KdlButton></KdlActionBar>
        <KdlActionBar v-else-if="!simplified" label="原版重复返回"><KdlButton data-testid="demo-interview-duplicate-back" @click="navigate('materials',()=>{},true)">返回资料</KdlButton></KdlActionBar>
      </div>
    </template>
  </KdlPageFrame>

  <KdlDialog v-if="modal" ref="dialog" :title="modalTitle" :trigger="trigger" variant="anchored" :bounded="modal === 'edit' || modal === 'identity'" :before-close="beforeClose" body-class="di-dialog-body" :max-width="440" @close="closed">
    <KdlPageHeader :title="modalTitle" :level="2"><template #leading><KdlBackButton data-testid="demo-interview-modal-back" @click="closeModal" /></template></KdlPageHeader>
    <div v-if="isSaving && (modal === 'edit' || modal === 'identity')" class="di-modal-recovery"><KdlNotice state="pending" :live="false">原演示请求正在保存，先完成核对再编辑。<KdlButton tone="blue" size="sm" data-testid="demo-interview-modal-saving-resolve" @click="resolveSaving">核对原保存</KdlButton></KdlNotice></div>
    <div v-if="modal === 'edit' && selected" class="di-edit-content">
      <div class="di-edit-scroll">
        <div class="di-edit-meta"><span>{{ clock((selected.audio?.startMs ?? 0) / 1000) }} · 只修改这一句</span><KdlButton priority="quiet" tone="blue" size="sm" :disabled="missingAudio" data-testid="demo-interview-edit-play" @click="playSample()">{{ playing ? '停止回听' : '回听示例' }}</KdlButton></div>
        <KdlField label="这句话的文字" for="demo-interview-sentence"><KdlTextarea id="demo-interview-sentence" v-model="draftText" :disabled="isSaving || !!pendingEdit || !!pendingIdentity" rows="4" maxlength="1000" data-testid="demo-interview-sentence" /></KdlField>
        <KdlField v-if="simplified" label="发言人" for="demo-interview-speaker"><KdlNativeSelect id="demo-interview-speaker" v-model="draftSpeaker" :disabled="isSaving || !!pendingEdit || !!pendingIdentity" data-testid="demo-interview-speaker"><option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }}</option></KdlNativeSelect></KdlField>
        <KdlButton v-else :disabled="isSaving||!!pendingEdit||!!pendingIdentity" data-testid="demo-interview-legacy-identity" @click="legacyIdentity">单独确认发言人</KdlButton>
        <p class="di-muted di-draft-note">点窗口外可收回。未保存的修改会留在这句话的演示草稿中。</p>
        <KdlButton priority="quiet" tone="blue" size="sm" data-testid="demo-interview-history-toggle" @click="showHistory = !showHistory">{{ showHistory ? '收起首文与修订历史' : '查看首文与修订历史' }}</KdlButton>
        <div v-if="showHistory" class="di-history" data-testid="demo-interview-history"><strong>首次文字 · {{ selected.firstSpeaker }}</strong><p>{{ selected.firstText }}</p><div v-for="item in selected.history" :key="item.version"><strong>版本 {{ item.version }} · {{ item.speaker }}</strong><p>{{ item.text }}</p></div><p v-if="!selected.history.length" class="di-muted">还没有已保存的修订。</p></div>
        <KdlNotice v-if="pendingEdit || pendingIdentity" state="unknown" :live="false" data-testid="demo-interview-edit-pending">{{ pendingEdit ? '原句修订' : '原身份修改' }}结果未知。原范围与草稿绑定在演示请求 {{ requestId }}，核对只处理原提交，不作用于其他句子。</KdlNotice>
      </div>
      <KdlActionBar class="di-edit-footer" label="保存单句修订"><KdlButton v-if="pendingEdit || pendingIdentity" tone="blue" priority="primary" data-testid="demo-interview-edit-reconcile" @click="reconcile">核对原请求</KdlButton><KdlButton v-else tone="blue" priority="primary" :busy="isSaving" busy-label="模拟保存中" data-testid="demo-interview-save" @click="saveEdit">保存修改</KdlButton></KdlActionBar>
    </div>
    <div v-else-if="modal === 'identity'" class="di-edit-content">
      <div class="di-edit-scroll"><p class="di-muted">默认只确认选中的一句。批量处理需要明确勾选，并核对下面的句子范围。</p>
        <KdlField label="选择一句原话" for="demo-interview-identity-turn"><KdlNativeSelect id="demo-interview-identity-turn" v-model="identityTurnId" :disabled="isSaving || !!pendingEdit || !!pendingIdentity" data-testid="demo-interview-identity-turn"><option v-for="turn in turns" :key="turn.id" :value="turn.id">{{ clock((turn.audio?.startMs ?? 0) / 1000) }} {{ turn.effectiveText.slice(0, 18) }}</option></KdlNativeSelect></KdlField>
        <KdlField label="确认发言人为" for="demo-interview-identity-target"><KdlNativeSelect id="demo-interview-identity-target" v-model="identityTarget" :disabled="isSaving || !!pendingEdit || !!pendingIdentity" data-testid="demo-interview-identity-target"><option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }}</option></KdlNativeSelect></KdlField>
        <label class="di-check"><KdlChoice v-model="batchIdentity" :disabled="isSaving || !!pendingEdit || !!pendingIdentity" data-testid="demo-interview-identity-batch" /><span>同时处理本次访谈中同一原始发言来源的句子</span></label>
        <div class="di-history" data-testid="demo-interview-identity-scope"><strong>{{ pendingIdentity ? '待核对原范围' : '将处理' }} {{ identityScope.length }} 句</strong><p v-for="id in identityScope" :key="id">{{ turns.find(t => t.id === id)?.effectiveText }}</p></div>
        <KdlNotice v-if="pendingEdit || pendingIdentity" state="unknown" :live="false">原请求结果未知，范围已固定。先核对，不重复提交。</KdlNotice>
      </div>
      <KdlActionBar class="di-edit-footer" label="确认身份范围"><KdlButton v-if="pendingEdit || pendingIdentity" tone="blue" priority="primary" data-testid="demo-interview-identity-reconcile" @click="reconcile">核对原身份请求</KdlButton><KdlButton v-else tone="blue" priority="primary" :disabled="isSaving || !identityTargets.length" data-testid="demo-interview-identity-save" @click="confirmIdentity">{{ batchIdentity ? `确认这 ${identityTargets.length} 句的发言人` : '仅确认这一句的发言人' }}</KdlButton></KdlActionBar>
    </div>
    <div v-else-if="modal === 'tools'" class="di-dialog-options"><KdlButton tone="blue" block data-testid="demo-interview-tools-materials" @click="async () => { await closeModal(); navigate('materials'); }">资料与导出</KdlButton><KdlButton block :disabled="!turns.length" data-testid="demo-interview-tools-identity" @click="showIdentity">确认发言人</KdlButton><KdlButton block data-testid="demo-interview-tools-outline" @click="showOutline">本次访谈提纲</KdlButton><KdlButton block data-testid="demo-interview-tools-prompt" @click="open('prompt', $event)">可选追问</KdlButton><KdlButton v-if="!simplified" block @click="async () => { await closeModal(); navigate('details'); }">深入复核与导出</KdlButton><p class="di-muted">提纲和追问按原功能保留，本轮只精简重复入口。</p></div>
    <div v-else-if="modal === 'outline'" class="di-dialog-options"><KdlField label="本次访谈问题" for="demo-interview-outline-input"><KdlTextarea id="demo-interview-outline-input" v-model="outlineDraft" :disabled="!mayEdit" rows="5" maxlength="1000" data-testid="demo-interview-outline-input" /></KdlField><p class="di-muted">这里只改本次虚构访谈，不影响团队基础提纲。</p><KdlButton tone="blue" priority="primary" block data-testid="demo-interview-outline-save" :disabled="!mayEdit" @click="saveOutline">保存本次提纲</KdlButton></div>
    <div v-else-if="modal === 'prompt'" class="di-dialog-options"><span class="di-eyebrow">可选追问 · 预置示例</span><p class="di-prompt">如果下一次队友没有准备好，你会怎么提醒他？</p><p class="di-muted">提问由演示预置，不调用模型。老师可以按现场需要选择是否询问。</p><KdlButton block @click="closeModal">回到访谈</KdlButton></div>
    <div v-else-if="modal === 'finish'" class="di-dialog-options"><p>结束后可查看原话、整理发言人和导出演示资料。</p><KdlButton tone="red" priority="primary" block :disabled="!mayRecord || isSaving" data-testid="demo-interview-confirm-end" @click="finish">结束模拟访谈</KdlButton><KdlButton block @click="closeModal">返回访谈</KdlButton></div>
    <div v-else-if="modal === 'request'" class="di-dialog-options"><KdlNotice :state="reconciled ? 'success' : 'unknown'" :live="false">{{ reconciled ? '原演示请求已核对' : '原演示请求结果待确认' }}</KdlNotice><p class="di-muted">演示请求：{{ requestId }}<br>核对已有请求，不新建转写或收费操作。</p><KdlButton v-if="!reconciled" tone="blue" priority="primary" block data-testid="demo-interview-reconcile" @click="reconcile">核对已有请求</KdlButton><KdlButton v-else block @click="closeModal">返回访谈</KdlButton></div>
  </KdlDialog>
</template>

<style src="./interview-demo.css"></style>
