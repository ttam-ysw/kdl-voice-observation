<script setup lang="ts">
import { KdlActionBar, KdlButton, KdlEmptyState, KdlField, KdlNativeSelect, KdlRecordRow, KdlScrollRegion, KdlStatus } from '../ui/index.ts';

import { computed, inject, ref, watch } from 'vue';
import type { Classroom, Interview } from '../contracts.ts';
import { useMaterialsStore } from '../stores/materials.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import { runtimeKey } from '../runtime.ts';
import { useObservationStore } from '../stores/observation.ts';
const props = defineProps<{ classroom: Classroom; active: boolean; embedded?: boolean; studentId?: string }>();
const runtime = inject(runtimeKey)!, store = useMaterialsStore(), classrooms = useClassroomStore();
const observation = useObservationStore();
const student = ref(props.studentId ?? ''), author = ref(''), kind = ref('');
const current = computed(() => store.snapshot?.classroom.id === props.classroom.id ? store.snapshot : null);
const integrity = computed(() => {
  const state = current.value?.state;
  if (!state) return '资料完整性待核对，尚不能判断是否全部补齐。';
  return `资料核对：缺原音 ${state.missingAudio} 份 · 缺首次文字 ${state.missingTranscript} 份 · ${state.unknownMemberIds.length} 人状态待核对 · ${state.unfinishedMemberIds.length} 人观察未完成`;
});
function interviewAudio(item: Interview) {
  if (item.missingSequenceCount !== undefined && item.missingSequenceCount > 0) return `缺 ${item.missingSequenceCount} 段原音`;
  if (item.missingSequenceRanges?.length) return '存在缺失原音段';
  if (item.pendingAudioChunkIds?.length) return `${item.pendingAudioChunkIds.length} 段原音待传`;
  if (item.completeAudio === true) return '';
  return item.completeAudio === false ? '原音尚未齐全' : '原音完整性待核对';
}
const items = computed(() => {
  const s = current.value; if (!s) return [];
  return [...s.materials.map(m => ({ id: m.id, kind: 'observation', author: m.authorId, time: m.source.capturedAt, text: m.effectiveText ?? m.firstTranscript?.text ?? '首次文字待补', studentIds: m.studentIds, audioNotice: m.audioReady ? '' : '原音待传' })),
    ...s.interviews.map(i => ({ id: i.id, kind: 'interview', author: i.authorId, time: i.createdAt, text: i.turns.map(t => t.effectiveText).join(' ') || '共享文字待补', studentIds: i.segments.flatMap(s => s.studentIds || []), audioNotice: interviewAudio(i) }))]
    .filter(i => (!student.value || i.studentIds.includes(student.value)) && (!author.value || i.author === author.value) && (!kind.value || i.kind === kind.value)).sort((a, b) => b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
});
async function load() { try { await store.load(props.classroom.id); } catch {} }
async function sync() { try { await runtime.sync(); } catch {} }
function read(event: MouseEvent, id = '', interview = false) { if (!id) { void runtime.tools(event.currentTarget as HTMLElement, student.value); return; } runtime.read(event.currentTarget as HTMLElement, student.value, id, interview ? 'interview' : 'observation'); }
watch(() => props.active, active => { if (active && !props.embedded) void load(); }, { immediate: true });
</script>
<template><section class="pilot-materials" data-testid="pilot-materials" :aria-busy="store.loading">
  <div class="online-record-filters"><KdlField >采集时负责学生<KdlNativeSelect v-model="student" data-testid="pilot-filter-student"><option value="">全部学生</option><option v-for="s in classroom.students" :key="s.id" :value="s.id">{{ s.number }}号 · {{ s.name }}</option></KdlNativeSelect></KdlField>
    <KdlField >记录类型<KdlNativeSelect v-model="kind"><option value="">全部类型</option><option value="observation">短观察</option><option value="interview">访谈</option></KdlNativeSelect></KdlField>
    <KdlField >采集者<KdlNativeSelect v-model="author"><option value="">全部人员</option><option v-for="m in classroom.members" :key="m.memberId" :value="m.memberId">{{ classrooms.memberName(m.memberId) }}</option></KdlNativeSelect></KdlField></div>
  <KdlStatus v-if="store.error" state="error">{{ store.error }}</KdlStatus><p v-if="store.snapshot?.serviceNotice" class="online-caption">{{ store.snapshot.serviceNotice }}</p>
  <p class="online-caption pilot-sharing" role="status">已读取{{ current?.materials.length ?? '未知' }}份短观察、{{ current?.interviews.length ?? '未知' }}次访谈 · 本机待共享 {{ observation.activeClassId === classroom.id && observation.sharing.known ? observation.sharing.pendingCount ?? '未知' : '待核对' }}<br><span data-testid="pilot-material-integrity">{{ integrity }}</span></p>
  <KdlScrollRegion label="课堂资料" class="material-record-list" data-testid="pilot-material-list"><KdlRecordRow v-for="i in items" :key="i.kind+i.id" :data-testid="'pilot-material-' + i.id" @click="read($event, i.id, i.kind === 'interview')"><div class="online-record-meta"><span class="online-record-type">{{ i.kind === 'interview' ? '访谈' : '短观察' }}</span><strong>{{ classrooms.memberName(i.author) }}</strong><time>{{ new Date(i.time).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'}) }}</time></div><p class="online-record-excerpt">{{ i.text }}</p><small v-if="i.audioNotice" class="online-record-state">{{ i.audioNotice }}</small></KdlRecordRow><KdlEmptyState v-if="!items.length&&!store.loading" :title="current?'当前没有符合筛选的资料':'点击刷新核对资料'"/></KdlScrollRegion>
  <KdlActionBar label="资料操作" layout="two-column" class="pilot-material-actions"><KdlButton  :disabled="store.loading" data-testid="pilot-material-refresh" @click="load">刷新资料</KdlButton><KdlButton  data-testid="pilot-sync" @click="sync">补传本机</KdlButton><KdlButton tone="blue" class="material-full-action" data-testid="pilot-material-detail" @click="read($event)">证据与导出</KdlButton></KdlActionBar>
</section></template>

<style scoped>.material-full-action{grid-column:1/-1}.material-record-list{display:flex;flex-direction:column;gap:10px}.online-record-excerpt{margin:8px 0 0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}</style>
