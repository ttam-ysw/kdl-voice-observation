<script setup lang="ts">
import { KdlBackButton, KdlButton, KdlField, KdlNativeSelect } from '../ui/index.ts';

import { vMediaPlayback, playCollectionAudio } from '../services/media-playback.ts';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { Material, MaterialsSnapshot, Member } from '../contracts.ts';
import { object } from '../contracts.ts';
import { useEvidenceStore } from '../stores/evidence.ts';
import type { EvidenceRequest } from '../stores/evidence.ts';
import { cloneEvidence, evidenceLabels, evidencePlayback, evidenceSource, evidenceStatus, sourceRefValid } from '../evidence.ts';
import type { EvidenceAudio, EvidenceBatch, EvidenceSource as Source, EvidenceUnit } from '../evidence.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
import { verifyMaterialAudio } from '../../../fusion/online-material-export.mjs';
import { transitionPage as transitionTask,type PageTransition } from '../ui/motion/page-transition.ts';
import EvidenceEditor from './EvidenceEditor.vue';
import EvidenceSource from './EvidenceSource.vue';
const props = defineProps<{snapshot:MaterialsSnapshot;member:Member;request:EvidenceRequest;onChanged:()=>Promise<unknown>;initialStudentId?:string;initialMaterialId?:string}>();
const emit = defineEmits<{openInterview:[id:string,extra:{kind:'source';turnId:string;unitId:string},trigger:HTMLElement];navigate:[detail:boolean]}>();
const store = useEvidenceStore(), root = ref<HTMLElement>(), list = ref<HTMLElement>();
const student = ref(props.initialStudentId??''), indicator = ref(''), selectedMaterial = ref(props.initialMaterialId??'');
const page = ref<{kind:'source'|'edit';materialId:string;batchId?:string;unitId?:string}|null>(null), editorSource = shallowRef<Source>(), editorUnits = shallowRef<EvidenceUnit[]>([]), fault = ref('');
const audio = ref<HTMLAudioElement>(), audioUrl = ref(''), audioNote = ref('');
let alive = true, ticket = 0, audioTicket = 0, scroll = 0, focusId = '';
let pageMotion:PageTransition|undefined;
const material = computed(() => props.snapshot.materials.find(m=>m.id===page.value?.materialId));
const bundle = computed(() => material.value&&store.bundles[material.value.id]);
const batch = computed(() => [bundle.value?.current,...(bundle.value?.history??[])].find(b=>b?.id===page.value?.batchId));
const unit = computed(() => batch.value?.units.find(u=>u.id===page.value?.unitId));
const canEdit = (m:Material) => store.canWrite(m);
const matching = (u:EvidenceUnit) => (!student.value||(student.value==='unknown'?!u.subjectIds.length:u.subjectIds.includes(student.value)))&&(!indicator.value||u.indicatorIds.includes(indicator.value));
const entries = computed(() => props.snapshot.materials.map(m=>({material:m,bundle:store.bundles[m.id],batch:store.bundles[m.id]?.current??store.bundles[m.id]?.history.at(-1)}))
  .map(row=>({...row,units:(row.batch?.units??[]).filter(matching)})).filter(row=>(!selectedMaterial.value||row.material.id===selectedMaterial.value)&&(!student.value&&!indicator.value||row.units.length))
  .sort((a,b)=>a.material.source.capturedAt.localeCompare(b.material.source.capturedAt)||a.material.id.localeCompare(b.material.id)));
const interviewEntries = computed(() => {
  const result:{id:string;turnId:string;unit:EvidenceUnit;stale:boolean}[]=[];
  for(const interview of props.snapshot.interviews) for(const turn of interview.turns) {
    if(!object(turn)||typeof turn.id!=='string'||!object(turn.evidence)||!object(turn.evidence.current)||!Array.isArray(turn.evidence.current.units))continue;
    for(const raw of turn.evidence.current.units) if(object(raw)&&typeof raw.id==='string'&&Array.isArray(raw.subjectIds)&&Array.isArray(raw.indicatorIds)&&Array.isArray(raw.source_refs)
      &&raw.source_refs.every(r=>object(r)&&typeof r.quote==='string')) {const u=raw as unknown as EvidenceUnit;if(matching(u))result.push({id:interview.id,turnId:turn.id,unit:u,stale:turn.evidence.current.stale===true});}
  }return result;
});
function duration(m:Material) {const source=m.source as unknown as Record<string,unknown>;return typeof source.durationMs==='number'?source.durationMs:0;}
function name(id:string) {return props.snapshot.classroom.students.find(s=>s.id===id)?.name??id;}
function release() {audioTicket++;if(audio.value){audio.value.pause();audio.value.removeAttribute('src');audio.value.load();}if(audioUrl.value)URL.revokeObjectURL(audioUrl.value);audioUrl.value='';audioNote.value='';}
function move(next:typeof page.value) {release();fault.value='';if(!page.value)scroll=list.value?.scrollTop??0;pageMotion?.cancel();pageMotion=transitionTask(root.value,async()=>{page.value=next;emit('navigate',!!next);await nextTick();if(!next&&list.value)list.value.scrollTop=scroll;const target=next?root.value?.querySelector<HTMLElement>('h3'):root.value?.querySelector<HTMLElement>('[data-testid="'+CSS.escape(focusId)+'"]');target?.focus({preventScroll:true});},next?1:-1);}
function back(){if(!page.value)return false;move(null);return true;}
function source(m:Material,b:EvidenceBatch,u:EvidenceUnit){focusId='online-evidence-source-'+u.id;move({kind:'source',materialId:m.id,batchId:b.id,unitId:u.id});}
async function edit(m:Material,u?:EvidenceUnit) {
  const current=++ticket;release();fault.value='';
  try{const src=await evidenceSource(m);if(!alive||current!==ticket)return;const b=store.bundles[m.id];if(!b||!canEdit(m)||!src.text)throw Error('请先取得当前原文、证据状态和编辑权限。');
    const same=b.current?.source.version===src.version&&b.current.source.sha256===src.sha256;
    const values=cloneEvidence(same?b.current!.units:[]);
    if(u&&u.source_refs.every(r=>sourceRefValid(src,r))){const index=values.findIndex(v=>v.id===u.id);if(index<0)values.push(cloneEvidence(u));else values[index]=cloneEvidence(u);}
    let target=u?.id;
    if(!u||!values.some(v=>v.id===u.id)){target='evidence-'+crypto.randomUUID();values.push({id:target,subjectIds:[],indicatorIds:[],sourceType:'observer_description',source_refs:[],audio:null,status:'human_modified'});}
    editorSource.value=src;editorUnits.value=values;move({kind:'edit',materialId:m.id,unitId:target});
  }catch(e){if(alive&&current===ticket)fault.value=e instanceof Error?e.message:'编辑来源未取得。';}
}
async function save(units:EvidenceUnit[]){const m=material.value,b=bundle.value;if(!m||!b)return;const oldPending=store.pendingSave(m);
  try{const done=await store.save(m,b.revision,units);if(!alive||!done)return;await props.onChanged().catch(()=>{if(alive)fault.value='证据已确认保存，资料刷新未完成，请刷新核对。';});
    if(alive&&(!oldPending||JSON.stringify(oldPending.body.units)===JSON.stringify(units)))move(null);
  }catch{}
}
async function classify(m:Material){try{await store.classify(m);if(alive)await props.onChanged();}catch(e){if(alive)fault.value=e instanceof Error?e.message:'分类状态未取得。';}}
async function play(m:Material,range:EvidenceAudio|null){release();const current=audioTicket;fault.value='';
  try{const received=await props.request('/api/online/materials/'+encodeURIComponent(m.id)+'/audio',{binary:true});const raw=received instanceof ArrayBuffer?new Uint8Array(received):received;
    if(!(raw instanceof Uint8Array))throw Error('原音格式无法核对。');const bytes=await verifyMaterialAudio(m,raw);if(!alive||current!==audioTicket)return;
    audioUrl.value=URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer],{type:m.source.audio.mimeType}));const padded=evidencePlayback(range,duration(m));
    audioNote.value=padded?`回听 ${(padded.startMs/1000).toFixed(1)}–${(padded.endMs/1000).toFixed(1)} 秒（前后最多各3秒，引用范围不变）。`:'片段时间待定位，回听整条原音。';
    await nextTick();const player=audio.value;if(!player||current!==audioTicket)return;
    if(padded){const apply=()=>{if(!alive||current!==audioTicket)return;player.currentTime=padded.startMs/1000;player.dataset.rangeStartMs=String(padded.startMs);player.dataset.rangeEndMs=String(padded.endMs);};if(player.readyState>=1)apply();else player.addEventListener('loadedmetadata',apply,{once:true});player.addEventListener('timeupdate',()=>{if(player.currentTime>=padded.endMs/1000)player.pause();});player.addEventListener('play',()=>{if(player.currentTime<padded.startMs/1000||player.currentTime>=padded.endMs/1000)player.currentTime=padded.startMs/1000;});}
    await playCollectionAudio(player).catch(()=>{if(alive&&current===audioTicket)audioNote.value+=' 点击播放器继续。';});
  }catch(e){if(alive&&current===audioTicket)fault.value=e instanceof Error?e.message:'原音未取得。';}
}
function resetFilters(){selectedMaterial.value='';scroll=0;move(null);}
watch(()=>[props.member.id,props.snapshot.classroom.id] as const,()=>{store.configure(props.member,props.snapshot.classroom.id,props.request);page.value=null;emit('navigate',false);},{immediate:true});
watch(()=>props.member.role,()=>store.configure(props.member,props.snapshot.classroom.id,props.request));
watch(()=>props.snapshot.bundles,value=>{try{store.receive(value);}catch(e){fault.value=e instanceof Error?e.message:'证据来源未取得。';}},{immediate:true});
onBeforeUnmount(()=>{pageMotion?.cancel();alive=false;ticket++;release();store.deactivate();});
defineExpose({back,filterStudent(id:string){student.value=id;resetFilters();},openSource(materialId:string,batchId:string,unitId:string){move({kind:'source',materialId,batchId,unitId});}});
</script>
<template><section ref="root" class="pilot-evidence-workspace pilot-reader-content" data-testid="online-evidence-view" data-pilot-surface="evidence-workspace" :data-detail="!!page">
  <header v-if="page" class="online-actions"><KdlBackButton  label="返回证据列表" data-testid="online-evidence-back" @click="back"></KdlBackButton><h3 tabindex="-1">{{ page.kind==='edit'?'编辑证据':'分类依据与来源' }}</h3></header>
  <template v-if="!page"><div class="online-evidence-filters"><KdlField >被描述学生<KdlNativeSelect v-model="student" data-testid="online-evidence-student" @change="resetFilters"><option value="">全部学生</option><option value="unknown">对象待定</option><option v-for="s in snapshot.classroom.students" :key="s.id" :value="s.id">{{ s.number }}号 {{ s.name }}</option></KdlNativeSelect></KdlField><KdlField >关联指标<KdlNativeSelect v-model="indicator" data-testid="online-evidence-indicator" @change="resetFilters"><option value="">全部指标</option><option v-for="i in guidanceCatalog.indicators" :key="i.id" :value="i.id">{{ i.id }} {{ i.name }}</option></KdlNativeSelect></KdlField></div>
    <p class="online-caption">分类用于定位证据，不代表学生评价或证据充分。</p><KdlButton v-if="selectedMaterial"  @click="resetFilters">显示全部材料</KdlButton>
    <div ref="list" class="pilot-scroll" data-testid="online-evidence-list"><article v-for="entry in entries" :key="entry.material.id" class="online-card online-evidence-material" :data-testid="'online-evidence-material-'+entry.material.id"><h3>{{ new Date(entry.material.source.capturedAt).toLocaleTimeString('zh-CN',{hour12:false}) }} · 第{{ entry.material.source.sequence }}次采集</h3>
      <div v-for="u in entry.units" :key="u.id" class="online-evidence-unit" :data-testid="'online-evidence-unit-'+u.id"><strong>{{ u.subjectIds.map(name).join('、')||'被描述学生待定' }}</strong><p class="online-record-excerpt">{{ u.source_refs.map(r=>r.quote).join(' … ') }}</p><p class="online-caption">{{ evidenceLabels[u.status] }} · {{ u.indicatorIds.join('、')||'指标待定' }}</p><p v-if="entry.batch?.stale" class="online-evidence-source-warning">来源待核对 · 历史可查看</p><KdlButton class="online-evidence-open" :data-testid="'online-evidence-source-'+u.id" @click="source(entry.material,entry.batch!,u)">查看原文与依据 →</KdlButton></div>
      <p v-if="!entry.units.length" class="online-caption">暂无证据片段，原文与原音仍完整保留。</p><p class="online-caption">{{ store.checking(entry.material)?'上次分类结果待核对，只读取状态，不重复提交。':evidenceStatus[entry.bundle?.status??'']||'分类服务状态暂未取得。' }}</p>
      <div v-if="canEdit(entry.material)" class="online-actions"><KdlButton  :disabled="store.busy||(!store.checking(entry.material)&&(!entry.bundle?.available||!entry.material.audioReady||!entry.material.firstTranscript||['queued','running','complete'].includes(entry.bundle.status)||entry.bundle.status==='failed'&&!store.allowsRetry(entry.material,entry.bundle)))" :data-testid="'online-evidence-classify-'+entry.material.id" @click="classify(entry.material)">{{ store.checking(entry.material)?'核对分类状态':entry.bundle?.status==='failed'?'手动重试分类':'分类到指标' }}</KdlButton><KdlButton tone="blue"  :disabled="store.busy||!entry.material.firstTranscript||!entry.bundle" :data-testid="'online-evidence-new-'+entry.material.id" @click="edit(entry.material)">添加人工证据</KdlButton></div>
      <details v-if="entry.bundle?.history.some(b=>b.id!==entry.batch?.id)"><summary>证据历史</summary><template v-for="old in entry.bundle.history.filter(b=>b.id!==entry.batch?.id)" :key="old.id"><KdlButton v-for="u in old.units" :key="u.id"  :data-testid="'online-evidence-history-'+old.id+'-'+u.id" @click="source(entry.material,old,u)">版本{{ old.revision }} · {{ u.indicatorIds.join('、')||'指标待定' }}</KdlButton><p v-if="!old.units.length" class="online-caption">版本{{ old.revision }} · 空证据集合，历史保留</p></template></details>
    </article><article v-for="entry in interviewEntries" :key="entry.id+entry.unit.id" class="online-card" :data-testid="'online-interview-evidence-summary-'+entry.unit.id"><h3>访谈 · {{ entry.unit.subjectIds.map(name).join('、')||'对象待定' }}</h3><p>{{ entry.unit.source_refs.map(r=>r.quote).join(' … ') }}</p><p class="online-caption">{{ entry.unit.indicatorIds.join('、') }} · {{ evidenceLabels[entry.unit.status] }}{{ entry.stale?' · 来源待核对':'' }}</p><KdlButton  :data-testid="'online-interview-evidence-open-'+entry.unit.id" @click="emit('openInterview',entry.id,{kind:'source',turnId:entry.turnId,unitId:entry.unit.id},$event.currentTarget as HTMLElement)">查看原话与依据 →</KdlButton></article><p v-if="!entries.length&&!interviewEntries.length" class="online-caption">当前筛选下暂无证据；待处理或对象未定不表示没有观察。</p></div>
  </template>
  <EvidenceSource v-else-if="page.kind==='source'&&material&&batch&&unit" :batch="batch" :unit="unit" :students="snapshot.classroom.students" :stale="batch.source.version!==material.version" :first-text="material.firstTranscript?.text" :history="material.revisions" :can-edit="canEdit(material)" :audio-ready="material.audioReady" @edit="edit(material,unit)" @play="play(material,unit.source_refs.every(r=>sourceRefValid(batch!.source,r))?unit.audio:null)"><template #audio><audio v-media-playback @media-blocked="fault = ($event as CustomEvent).detail.message" v-if="audioUrl" ref="audio" controls :src="audioUrl" data-testid="online-evidence-audio" /><p v-if="audioNote" class="online-caption">{{ audioNote }}</p></template></EvidenceSource>
  <EvidenceEditor v-else-if="page.kind==='edit'&&material&&editorSource" :key="material.id+':'+editorSource.version" :source="editorSource" :units="editorUnits" :unit-id="page.unitId" :students="snapshot.classroom.students" :indicator-ids="guidanceCatalog.indicators.map(i=>i.id)" :duration-ms="duration(material)" :busy="store.busy" :error="store.error" @save="save" @cancel="back" @preview="play(material,$event)"><template #audio><audio v-media-playback @media-blocked="fault = ($event as CustomEvent).detail.message" v-if="audioUrl" ref="audio" controls :src="audioUrl" data-testid="online-evidence-audio" /><p v-if="audioNote" class="online-caption">{{ audioNote }}</p></template></EvidenceEditor>
  <p v-else class="online-caption">该历史来源暂未取得，请返回刷新核对。</p><p v-if="fault||(!page&&store.error)" class="online-error" role="alert">{{ fault||store.error }}</p><p v-if="store.notice" class="online-caption" role="status">{{ store.notice }}</p>
</section></template>
