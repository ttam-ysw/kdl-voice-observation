<script setup lang="ts">
import { KdlTaskTabs } from '../ui/index.ts';
import { KdlButton } from '../ui/index.ts';

import { computed, ref } from 'vue';
import type { Student } from '../contracts.ts';
import type { EvidenceBatch, EvidenceUnit } from '../evidence.ts';
import { evidenceLabels, sourcePieces, sourceRefValid, sourceTypeLabels } from '../evidence.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
const props = defineProps<{batch:EvidenceBatch;unit:EvidenceUnit;students:Student[];stale?:boolean;firstText?:string;history?:{actor:string;at:string;text:string}[];canEdit?:boolean;audioReady?:boolean}>();
const emit = defineEmits<{edit:[];play:[]}>(), face = ref('source');
const valid = computed(() => props.unit.source_refs.every(ref => sourceRefValid(props.batch.source,ref)));
const pieces = computed(() => sourcePieces(props.batch.source,props.unit.source_refs));
const indicatorNames = computed(() => props.unit.indicatorIds.map(id=>id+' '+(guidanceCatalog.indicators.find(i=>i.id===id)?.name||'')).join('；')||'待定');
</script>
<template><section class="pilot-evidence-source pilot-reader-content" data-pilot-surface="evidence-source">
  <p class="online-caption">文本版本{{ batch.source.version }} · 证据版本{{ batch.revision }} · {{ evidenceLabels[unit.status] }}</p>
  <p v-if="stale||batch.stale" class="online-evidence-source-warning" role="status">原文或分类已更新。这里展示历史分类使用的文字，旧引用不会套到新版本。</p>
  <KdlTaskTabs v-model="face" label="证据来源" :items="[{id:'source',label:'引用原文',tone:'blue'},{id:'relations',label:'学生与指标',tone:'green'},{id:'history',label:'版本历史',tone:'red'}]"/>
  <div class="pilot-scroll pilot-text">
    <section v-if="face==='source'"><p v-if="!valid" class="online-error" role="alert">引用与来源文字不一致，暂不高亮；请核对来源。</p><p data-testid="online-evidence-source-version-text"><template v-for="(piece,index) in pieces" :key="index"><mark v-if="piece.marked" data-testid="online-evidence-mark">{{ piece.text }}</mark><template v-else>{{ piece.text }}</template></template></p><p class="online-caption">{{ unit.audio?'片段时间由人工核对，回听含前后最多各3秒上下文。':'片段时间待定位，回听整条原音。' }}</p><slot name="audio" /></section>
    <section v-else-if="face==='relations'"><h4>被描述学生</h4><p>{{ unit.subjectIds.map(id=>students.find(s=>s.id===id)?.name||id).join('、')||'待定' }}</p><h4>描述来源</h4><p>{{ sourceTypeLabels[unit.sourceType]||unit.sourceType }}</p><h4>关联指标</h4><p>{{ indicatorNames }}</p><p class="online-caption">模型关联和人工修订分别留痕，关联本身不代表学生评价或证据充分。</p></section>
    <section v-else><h4>首次文字</h4><p>{{ firstText||'尚无首次文字' }}</p><h4>文字修订</h4><article v-for="(row,index) in history||[]" :key="index"><small>{{ row.actor }} · {{ new Date(row.at).toLocaleString('zh-CN') }}</small><p>{{ row.text }}</p></article><p v-if="!history?.length">尚无修订</p><h4>证据来源</h4><p>原记录 {{ batch.source.materialId }}<br>原文 SHA-256 {{ batch.source.sha256 }}<br>证据 {{ batch.id }} · {{ batch.origin==='human'?'人工修订':'模型候选' }} · {{ batch.actorId }}<br>{{ new Date(batch.createdAt).toLocaleString('zh-CN') }}</p><p v-if="batch.reason">修订说明：{{ batch.reason }}</p></section>
  </div>
  <footer class="online-actions"><KdlButton  :disabled="!audioReady" data-testid="online-evidence-play" @click="emit('play')">{{ unit.audio?'播放引用片段':'回听整条原音' }}</KdlButton><KdlButton tone="blue" v-if="canEdit"  :data-testid="'online-evidence-edit-'+unit.id" @click="emit('edit')">修订证据</KdlButton></footer>
</section></template>
