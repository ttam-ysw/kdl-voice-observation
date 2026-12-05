<script setup lang="ts">
import { KdlTaskTabs } from '../ui/index.ts';
import { KdlButton, KdlChoice, KdlField, KdlInput, KdlNativeSelect, KdlTextarea } from '../ui/index.ts';

import { computed, ref, watch } from 'vue';
import type { KdlElementHandle } from '../ui/types.ts';
import type { Student } from '../contracts.ts';
import { audioRange, cloneEvidence, selectedRef, sourceRefValid, sourceTypeLabels, validateEvidenceUnits } from '../evidence.ts';
import type { EvidenceAudio, EvidenceSource, EvidenceUnit } from '../evidence.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
const props = defineProps<{source:EvidenceSource;students:Student[];indicatorIds:string[];unit?:EvidenceUnit;unitId?:string;units:EvidenceUnit[];durationMs:number;allowedSourceTypes?:string[];busy?:boolean;error?:string}>();
const emit = defineEmits<{save:[units:EvidenceUnit[]];preview:[audio:EvidenceAudio|null];cancel:[]}>();
const units = ref<EvidenceUnit[]>(cloneEvidence(props.units)), selected = ref(props.unitId ?? props.unit?.id ?? props.units[0]?.id ?? ''), step = ref('source'), fault = ref('');
const text = ref<KdlElementHandle<HTMLTextAreaElement>>(), from = ref(''), to = ref('');
const rangeDrafts = new Map<string,{from:string;to:string}>();
const current = computed(() => units.value.find(unit => unit.id === selected.value));
const types = computed(() => props.allowedSourceTypes ?? ['observer_description','unknown']);
const indicators = computed(() => guidanceCatalog.indicators.filter(i => props.indicatorIds.includes(i.id)));
const invalid = computed(() => current.value?.source_refs.some(ref => !sourceRefValid(props.source,ref)) ?? false);
function rangeDraft() {const draft=rangeDrafts.get(selected.value);from.value=draft?.from??(current.value?.audio?String(current.value.audio.startMs/1000):'');to.value=draft?.to??(current.value?.audio?String(current.value.audio.endMs/1000):'');}
function mark() { if (current.value && current.value.status !== 'rejected') current.value.status = 'human_modified'; }
function commitRange() { if (current.value) { current.value.audio = audioRange(from.value,to.value,props.durationMs); mark(); } }
function add() {
  const unit:EvidenceUnit = {id:'evidence-'+crypto.randomUUID(),subjectIds:[],indicatorIds:[],sourceType:types.value.includes('observer_description')?'observer_description':types.value[0]??'unknown',source_refs:[],audio:null,status:'human_modified'};
  units.value.push(unit); selected.value = unit.id; step.value = 'source'; fault.value = ''; rangeDraft();
}
function updateRange() { try { commitRange(); fault.value = ''; } catch(e) { fault.value = e instanceof Error?e.message:'音频范围未完成。'; } }
function remove() { units.value = units.value.filter(unit => unit.id !== selected.value); selected.value = units.value[0]?.id ?? ''; rangeDraft(); }
function useSelection() { try { const element=text.value?.getElement();if (!current.value || !element) return; current.value.source_refs = [selectedRef(props.source,element.selectionStart,element.selectionEnd)]; mark(); fault.value = ''; } catch(e) { fault.value = e instanceof Error?e.message:'请重新选择引文。'; } }
function sourceTypeChanged() { if (current.value?.sourceType === 'interviewer_question') { current.value.subjectIds = []; current.value.indicatorIds = []; } mark(); }
function rejectChanged(event:Event) { if (current.value) current.value.status = (event.target as HTMLInputElement).checked?'rejected':'human_modified'; }
function preview() { try { const value = audioRange(from.value,to.value,props.durationMs); emit('preview',value); fault.value = ''; } catch(e) { fault.value = e instanceof Error?e.message:'音频范围无法核对。'; } }
function save() {
  try { commitRange();rangeDrafts.set(selected.value,{from:from.value,to:to.value});
    for(const unit of units.value){const draft=rangeDrafts.get(unit.id);if(draft)try{unit.audio=audioRange(draft.from,draft.to,props.durationMs);}catch(e){selected.value=unit.id;step.value='audio';throw e;}}
    if (units.value.some(unit => unit.sourceType !== 'interviewer_question' && !unit.indicatorIds.length)) throw Error('请为每条表现证据至少选择一项相关指标；访谈提问不关联学生与指标。');
    emit('save',validateEvidenceUnits(units.value,props.source,props.students,props.indicatorIds,props.durationMs,types.value)); fault.value = '';
  } catch(e) { fault.value = e instanceof Error?e.message:'证据格式无法核对。'; }
}
watch(selected,(_next,previous)=>{if(previous)rangeDrafts.set(previous,{from:from.value,to:to.value});rangeDraft();},{flush:'sync'});
if (!units.value.length) add(); else rangeDraft();
</script>
<template><form class="pilot-form pilot-evidence-editor" data-pilot-surface="evidence-editor" @submit.prevent="save">
  <div class="online-actions"><KdlField >证据条目<KdlNativeSelect v-model="selected" :disabled="busy" data-testid="pilot-evidence-unit-select"><option v-for="(item,index) in units" :key="item.id" :value="item.id">第{{ index+1 }}条 · {{ item.source_refs.map(r=>r.quote).join(' … ')||'待选原文' }}</option><option v-if="!units.length" value="">没有证据条目</option></KdlNativeSelect></KdlField><KdlButton type="button"  :disabled="busy||units.length>=100" data-testid="pilot-evidence-add-unit" @click="add">添加</KdlButton><KdlButton v-if="current" type="button"  :disabled="busy" data-testid="pilot-evidence-remove-unit" @click="remove">移除此条</KdlButton></div>
  <KdlTaskTabs v-if="current" v-model="step" label="证据编辑步骤" :items="[{id:'source',label:'1 原文',tone:'blue'},{id:'students',label:'2 学生',tone:'green'},{id:'indicators',label:'3 指标',tone:'red'},{id:'audio',label:'4 回听',tone:'blue'}]"/>
  <div class="pilot-scroll pilot-text" :inert="busy">
    <template v-if="current">
      <section v-show="step==='source'" class="pilot-evidence-step"><KdlField >当前原文（选中文字，不在这里改写）<KdlTextarea ref="text" :value="source.text" rows="5" readonly data-testid="online-evidence-source-text" /></KdlField><p v-if="invalid" class="online-error" role="status">原文已变化，请重新选取依据。旧来源仍保留在历史中。</p><KdlButton tone="blue" type="button"  data-testid="online-evidence-use-selection" @click="useSelection">使用选中的文字</KdlButton><p class="online-caption" data-testid="online-evidence-selected-quote">{{ current.source_refs.length?'已引用 '+current.source_refs.map(r=>r.quote).join(' … '):'尚未选择引用文字' }}</p><KdlField >描述来源<KdlNativeSelect v-model="current.sourceType" data-testid="pilot-evidence-source-type" @change="sourceTypeChanged"><option v-for="type in types" :key="type" :value="type">{{ sourceTypeLabels[type]||type }}</option></KdlNativeSelect></KdlField></section>
      <fieldset v-show="step==='students'" class="online-checks pilot-evidence-options" :disabled="current.sourceType==='interviewer_question'"><legend>被描述学生（可多选；不明确可留空）</legend><label v-for="student in students" :key="student.id"><KdlChoice v-model="current.subjectIds" type="checkbox" :value="student.id" :data-testid="'online-evidence-student-'+student.id" @change="mark" />{{ student.number }}号 {{ student.name }}</label><p v-if="current.sourceType==='interviewer_question'" class="online-caption">访谈提问不归为学生表现。</p></fieldset>
      <fieldset v-show="step==='indicators'" class="online-checks pilot-evidence-options" :disabled="current.sourceType==='interviewer_question'"><legend>相关指标（可多选）</legend><label v-for="indicator in indicators" :key="indicator.id"><KdlChoice v-model="current.indicatorIds" type="checkbox" :value="indicator.id" :data-testid="'online-evidence-indicator-'+indicator.id" @change="mark" />{{ indicator.id }} {{ indicator.name }}</label></fieldset>
      <section v-show="step==='audio'" class="pilot-evidence-step"><div class="online-evidence-filters"><KdlField >原音起点（秒，可留空）<KdlInput v-model="from" type="number" min="0" step="0.1" inputmode="decimal" data-testid="online-evidence-audio-start" @change="updateRange" /></KdlField><KdlField >原音终点（秒，可留空）<KdlInput v-model="to" type="number" min="0" step="0.1" inputmode="decimal" data-testid="online-evidence-audio-end" @change="updateRange" /></KdlField></div><KdlButton type="button"  data-testid="online-evidence-preview" @click="preview">回听核对范围</KdlButton><p class="online-caption">回听包含前后最多各3秒；保存的引用范围不变。没有核对时间时留空，回听整条原音。</p><slot name="audio" /><label class="online-evidence-reject"><KdlChoice type="checkbox" :checked="current.status==='rejected'" data-testid="online-evidence-rejected" @change="rejectChanged" />否定这条关联（保留历史）</label></section>
    </template><p v-else>本次将保存空证据集合，旧证据保留在历史中。可点击“添加”继续编辑。</p>
  </div>
  <p v-if="fault||error" class="online-error" role="alert">{{ fault||error }}</p><footer class="online-actions"><KdlButton type="button"  :disabled="busy" @click="emit('cancel')">返回证据</KdlButton><KdlButton tone="green" priority="primary" type="submit"  :disabled="busy" data-testid="online-evidence-save">{{ busy?'正在核对…':'保存证据修订' }}</KdlButton></footer>
</form></template>
