<script setup lang="ts">
import { KdlTaskTabs } from '../ui/index.ts';
import { KdlButton, KdlField, KdlTextarea } from '../ui/index.ts';

import { vMediaPlayback, playCollectionAudio } from '../services/media-playback.ts';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Material, Classroom, Member } from '../contracts.ts';
import { ApiError } from '../contracts.ts';
import { useMaterialsStore } from '../stores/materials.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import { verifyMaterialAudio } from '../../../fusion/online-material-export.mjs';
const props = defineProps<{ material: Material; classroom: Classroom; member: Member }>();
const store = useMaterialsStore(), classrooms = useClassroomStore(), face = ref<'text' | 'source'>('text');
const editing = ref(false), draft = ref(''), fault = ref(''), notice = ref(''), busy = ref(false), audio = ref<HTMLAudioElement>(), audioUrl = ref('');
const canEdit = computed(() => !!props.material.firstTranscript && (props.material.authorId === props.member.id || props.member.role === 'admin'));
let alive = true, audioTicket = 0, editTicket = 0, expectedVersion = 0;
const abort = new AbortController();
function release() { audioTicket++; if (audio.value) { audio.value.pause(); audio.value.removeAttribute('src'); audio.value.load(); } if (audioUrl.value) URL.revokeObjectURL(audioUrl.value); audioUrl.value = ''; }
async function edit() { release(); const ticket=++editTicket,item=props.material; expectedVersion=item.version;draft.value=item.effectiveText??item.firstTranscript?.text??'';editing.value=true;fault.value=notice.value='';try{const pending=await store.pendingRevision(item);if(!alive||ticket!==editTicket||props.material.id!==item.id)return;if(pending){draft.value=pending.text;expectedVersion=pending.expectedVersion;notice.value='上次修订仍待核对，已恢复原请求。';}}catch(e){if(alive&&ticket===editTicket)fault.value=e instanceof Error?e.message:'原请求尚未读取，请稍后核对。';} }
async function cancel() { editTicket++;editing.value = false; fault.value = notice.value = ''; await store.load(props.material.classId).catch(e => { if (alive) fault.value = e instanceof Error ? e.message : '刷新未完成。'; }); }
async function play() {
  const item = props.material, ticket = ++audioTicket; busy.value = true; fault.value = '';
  try { const response = await store.detailRequest(item.classId, '/api/online/materials/' + encodeURIComponent(item.id) + '/audio', { binary: true, signal: abort.signal });
    if (!(response instanceof Uint8Array)) throw Error('原音读取格式无法核对。');
    const bytes = await verifyMaterialAudio(item, response); if (!alive || ticket !== audioTicket) return;
    if (audioUrl.value) URL.revokeObjectURL(audioUrl.value); audioUrl.value = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: item.source.audio.mimeType }));
    await nextTick(); if (alive && ticket === audioTicket) await (audio.value ? playCollectionAudio(audio.value) : Promise.resolve()).catch(() => { notice.value = '原音已核验，点击播放器播放。'; });
  } catch (e) { if (alive && ticket === audioTicket) fault.value = e instanceof Error ? e.message : '原音未载入。'; }
  finally { if (alive) busy.value = false; }
}
async function save() {
  if (busy.value || !draft.value.trim()) return;
  const item = props.material, text = draft.value.trim();
  busy.value = true; fault.value = '';
  let committed = false;
  try {
    const owner=props.member.id,role=props.member.role,ticket=editTicket;
    const result=await store.reviseMaterial(item,expectedVersion,text,()=>alive&&ticket===editTicket&&props.material.id===item.id&&props.member.id===owner&&props.member.role===role);
    expectedVersion=result.material.version;committed=true;
    if (!alive) return; await store.load(item.classId); if (alive) { editing.value = !result.matchesInput; notice.value = result.matchesInput?'修订已保存，首次文字和旧版本保留。':'上次修订已核对，当前新输入仍保留；再次保存提交本次修改。'; }
  } catch (e) { if (!alive) return;
    if (committed) { notice.value = '修订已确认保存，资料刷新未完成，请刷新核对；当前输入仍保留。'; return; }
    fault.value = e instanceof ApiError && e.status === 409 ? '这条文字已被其他人修改。你的输入仍保留，请复制后返回刷新，再决定如何修订。' : e instanceof Error ? e.message : '修订未完成。'; }
  finally { if (alive) busy.value = false; }
}
watch(face, () => release()); onBeforeUnmount(() => { alive = false;editTicket++; abort.abort(); release(); });
</script>
<template><article class="online-card online-material-card pilot-detail-card" :data-testid="'online-material-' + material.id" data-pilot-detail="vue">
  <h3 tabindex="-1">{{ classrooms.memberName(material.authorId) }} · 第{{ material.source.sequence }}次采集</h3><p class="online-caption">{{ new Date(material.source.capturedAt).toLocaleString('zh-CN') }} · 文字版本{{ material.version }}</p>
  <template v-if="!editing"><KdlTaskTabs v-model="face" label="观察文字" :items="[{id:'text',label:'当前文字',tone:'green'},{id:'source',label:'来源与历史',tone:'blue'}]"/>
    <div v-if="face === 'text'" class="pilot-scroll pilot-text" :data-testid="'online-material-text-' + material.id"><p>{{ material.effectiveText ?? material.firstTranscript?.text ?? '该份原音尚无首次文字。' }}</p></div>
    <div v-else class="pilot-scroll pilot-text" :data-testid="'online-material-source-' + material.id"><p>采集时负责：{{ material.studentIds.map(id => classroom.students.find(s => s.id === id)?.name ?? id).join('、') }}。这不是证据归属判断。</p><h4>首次文字{{ material.firstTranscript?.textSource === 'manual' ? '（人工输入）' : '' }}</h4><p>{{ material.firstTranscript?.text ?? '尚无首次文字' }}</p><h4>原始来源</h4><p>{{ material.id }}<br>本机记录：{{ material.source.draftId || '来源未提供' }}<br>原音SHA-256：{{ material.source.audio.sha256 }}</p><h4>修订历史</h4><article v-for="(r, index) in material.revisions || []" :key="index"><small>{{ classrooms.memberName(r.actor) }} · {{ new Date(r.at).toLocaleString('zh-CN') }}</small><p>{{ r.text }}</p></article><p v-if="!material.revisions?.length">尚无修订</p></div>
    <audio v-media-playback @media-blocked="fault = ($event as CustomEvent).detail.message" v-if="audioUrl" ref="audio" controls preload="none" :src="audioUrl" :data-testid="'online-material-audio-' + material.id" />
    <footer v-if="face === 'text'" class="online-actions"><KdlButton  :disabled="busy || !material.audioReady" :data-testid="'online-material-play-' + material.id" @click="play">{{ material.audioReady ? '回听原音' : '原音待上传' }}</KdlButton><KdlButton tone="blue" v-if="canEdit"  :disabled="busy" :data-testid="'online-material-edit-' + material.id" @click="edit">修订文字</KdlButton></footer>
  </template>
  <form v-else class="pilot-form" @submit.prevent="save"><KdlField class="pilot-detail-editor">修订后的文字（首次文字保留）<KdlTextarea v-model="draft" required maxlength="20000" :disabled="busy" data-testid="online-material-edit-text" /></KdlField><footer class="online-actions"><KdlButton type="button"  :disabled="busy" data-testid="online-material-edit-cancel" @click="cancel">取消修订</KdlButton><KdlButton tone="green" priority="primary" type="submit"  :disabled="busy" data-testid="online-material-edit-save">{{ busy ? '保存中…' : '保存修订' }}</KdlButton></footer></form>
  <p v-if="fault" class="online-error" role="alert">{{ fault }}</p><p v-if="notice" class="online-caption" role="status">{{ notice }}</p>
</article></template>
