<script setup lang="ts">
import { KdlEmptyState, KdlRecordRow, KdlTaskTabs } from '../ui/index.ts';

import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { processingStages } from '../../../fusion/processing-progress.mjs';
import { recordNumber } from '../../../fusion/record-grammar.mjs';
import type { LocalPanelSelection } from '../local-panels.ts';
import type { LocalSnapshot } from '../local-contracts.ts';
import { filteredProgressRows, progressConnection, progressEmptyText, progressStageLabels, progressSummary } from '../local-progress.ts';
import type { ProgressFilter, ProgressRow } from '../local-progress.ts';
import { runtimeKey } from '../runtime.ts';
import LocalTaskDialog from './LocalTaskDialog.vue';

const props = defineProps<{ selection: LocalPanelSelection }>(), emit = defineEmits<{ close: [] }>();
const runtime = inject(runtimeKey)!;
const dialog = ref<InstanceType<typeof LocalTaskDialog>>(), body = ref<HTMLElement>();
const snapshot = shallowRef<LocalSnapshot>(props.selection.controller.snapshot());
const filter = ref<ProgressFilter>('pending'), openingRecord = ref(false);
const progress = computed(() => snapshot.value.progress);
const rows = computed(() => filteredProgressRows(progress.value, filter.value));
const counts = computed(() => processingStages.filter(stage => (progress.value?.counts[stage.id] ?? 0) > 0));
const filters: { id: ProgressFilter; label: string }[] = [{ id: 'pending', label: '待处理' }, { id: 'done', label: '已处理' }, { id: 'all', label: '全部' }];
let alive = true, unsubscribe: (() => void) | null = null;
let detail: { destroy(): void } | null = null;

async function changeFilter(value: ProgressFilter) {
  filter.value = value;
  await nextTick();
  if (alive && body.value) body.value.scrollTop = 0;
  dialog.value?.layout();
}

async function openRecord(row: ProgressRow, trigger: HTMLButtonElement) {
  if (!alive || openingRecord.value) return;
  // A row may have been revoked or replaced while its button was pressed.
  const current = props.selection.controller.snapshot();
  if (row.canOpen && !current.records.some(record => record.id === row.id)) {
    snapshot.value = current;
    return;
  }
  openingRecord.value = true;
  if (!row.canOpen) {
    await dialog.value?.close(() => { if (alive) props.selection.onObserve?.(); });
    return;
  }
  const position = body.value?.scrollTop ?? 0, host = dialog.value?.node;
  if (!host) { openingRecord.value = false; return; }
  detail?.destroy();
  detail = runtime.readLocal(props.selection.controller, row.id, trigger, host,
    () => { if (alive) snapshot.value = props.selection.controller.snapshot(); },
    () => {
      detail = null;
      if (!alive) return;
      openingRecord.value = false;
      void nextTick().then(() => {
        if (!alive) return;
        if (body.value) body.value.scrollTop = position;
        if (trigger.isConnected) trigger.focus({ preventScroll: true });
        dialog.value?.layout();
      });
    });
}

onMounted(() => {
  unsubscribe = props.selection.controller.subscribe(state => {
    if (!alive) return;
    snapshot.value = state;
    void nextTick().then(() => { if (alive) dialog.value?.layout(); });
  });
});
onBeforeUnmount(() => { alive = false; unsubscribe?.(); detail?.destroy(); });
</script>

<template>
  <LocalTaskDialog ref="dialog" :host="selection.host" :trigger="selection.trigger" title="课堂处理进度"
    test-id="processing-dialog" close-test-id="processing-close" bounded
    :classes="['fusion-bounded-review', 'fusion-processing-dialog']" @close="emit('close')">
    <div ref="body" class="fusion-review-body fusion-processing-body" data-pilot-surface="local-progress">
      <p data-testid="processing-summary" role="status">{{ progressSummary(progress) }}</p>
      <p class="fusion-caption" data-testid="processing-connection">{{ progressConnection(progress) }}</p>
      <div class="fusion-processing-counts">
        <span v-for="stage in counts" :key="stage.id" :data-progress-count="stage.id">{{ stage.label }} {{ progress?.counts[stage.id] }}</span>
      </div>
      <KdlTaskTabs :model-value="filter" :items="filters.map(item=>({...item,testId:'processing-filter-'+item.id}))" label="处理状态筛选" @change="changeFilter"/>
      <div class="fusion-processing-list" data-testid="processing-list">
        <KdlRecordRow v-for="row in rows" :key="row.id" class="fusion-processing-record"
          :data-testid="'processing-record-' + row.id" :data-progress-record="row.id"
          :aria-label="`${recordNumber(row.sequence)} · ${progressStageLabels[row.stage]} · 打开记录`"
          :disabled="openingRecord" data-motion="press" data-press="soft"
          @click="openRecord(row, $event.currentTarget as HTMLButtonElement)">
          <strong>{{ recordNumber(row.sequence) }} · {{ progressStageLabels[row.stage] }}</strong>
          <span>{{ row.text || row.reason }}</span>
          <small>{{ row.canOpen ? `${row.subjectNames.join('、') || '对象待确认'} · 打开记录` : '打开课堂记录处理' }}</small>
          <small v-if="row.canOpen && ['blocked', 'needs_subject', 'awaiting_sync'].includes(row.stage)">{{ row.reason }}</small>
        </KdlRecordRow>
        <KdlEmptyState v-if="progress&&!rows.length" :title="progressEmptyText(progress,filter)"/>
      </div>
      <p class="fusion-caption">按拆分后的记录统计；处理完成不代表证据充分或学生达标。</p>
    </div>
  </LocalTaskDialog>
</template>
