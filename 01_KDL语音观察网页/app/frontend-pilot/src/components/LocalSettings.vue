<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import type { LocalPanelSelection } from '../local-panels.ts';
import type { LocalRecord, LocalSnapshot } from '../local-contracts.ts';
import { downloadLocalReview, mountOriginalLocalExports } from '../local-settings.ts';
import LocalTaskDialog from './LocalTaskDialog.vue';
import { localExportSurfacesKey } from '../services/local-export-surfaces.ts';

const props = defineProps<{ selection: LocalPanelSelection }>(), emit = defineEmits<{ close: [] }>();
const exportSurfaces = inject(localExportSurfacesKey, null);
const dialog = ref<InstanceType<typeof LocalTaskDialog>>(), snapshot = shallowRef<LocalSnapshot>(props.selection.controller.snapshot());
const busy = ref(false), status = ref(''), fault = ref(''), recoveryOpen = ref(false), summary = ref<HTMLElement>();
const revoked = computed(() => snapshot.value.records.filter(record => record.revoked));
let alive = true, unsubscribe: (() => void) | null = null;

async function run(task: () => Promise<unknown>) {
  if (!alive || busy.value) return; busy.value = true; status.value = ''; fault.value = '';
  try { const result = await task(); if (result && typeof result === 'object' && 'error' in result && result.error) throw Error(String(result.error)); }
  catch (e) { if (alive) fault.value = e instanceof Error ? e.message : '操作未完成，请重试。'; }
  finally { if (alive) { busy.value = false; dialog.value?.layout(); } }
}
function refresh() { return run(async () => { await props.selection.controller.refresh(); if (alive) status.value = '已核对同步状态。'; }); }
function reviewExport() { return run(async () => { await downloadLocalReview(props.selection.controller, () => alive); if (alive) status.value = '已导出观察分析与拆分对应附表；原始账本和原音仍单独保留。'; }); }
function restore(record: LocalRecord) {
  return run(async () => {
    const current = props.selection.controller.snapshot(), latest = current.records.find(item => item.id === record.id);
    if (!latest?.revoked || latest.canEdit === false || current.ended) throw Error('记录已更新或课堂已结束，请核对后再恢复。');
    const active = document.activeElement;
    const result = await props.selection.controller.restore(record.id);
    if (result && typeof result === 'object' && 'error' in result && result.error) throw Error(String(result.error));
    if (!alive) return; status.value = `已恢复第 ${record.sequence} 条记录。`;
    await nextTick();
    if (active instanceof HTMLElement && !active.isConnected) {
      (revoked.value.length ? summary.value : dialog.value?.node?.querySelector<HTMLElement>('[data-testid="detail-close"]'))?.focus({ preventScroll: true });
    }
  });
}
async function exports() {
  if (!alive || busy.value || !props.selection.controller.snapshot().ended) return;
  if (!exportSurfaces) { fault.value = '导出页面尚未就绪，请返回工作台重试。'; return; }
  busy.value = true;
  const selection = props.selection;
  await dialog.value?.close(() => { mountOriginalLocalExports(selection.controller, selection.host, () => selection.onReturn?.(), exportSurfaces, { trigger: selection.trigger }); });
}
function toggleRecovery(event: Event) { recoveryOpen.value = (event.currentTarget as HTMLDetailsElement).open; dialog.value?.layout(); }
onMounted(() => { unsubscribe = props.selection.controller.subscribe(value => { if (alive) snapshot.value = value; }); });
onBeforeUnmount(() => { alive = false; unsubscribe?.(); });
</script>

<template>
  <LocalTaskDialog ref="dialog" :before-close="reason=>reason==='navigation'||!busy" :host="selection.host" :trigger="selection.trigger" title="课堂与导出" test-id="fusion-dialog" close-test-id="detail-close" :classes="['pilot-local-settings']" @close="emit('close')">
    <div class="fusion-dialog-body fusion-settings-actions" data-pilot-surface="local-settings">
      <KdlButton type="button"  data-motion="press" data-press="soft" data-testid="fusion-refresh" :disabled="busy" @click="refresh">同步并刷新</KdlButton>
      <p v-if="status" role="status" class="fusion-caption">{{ status }}</p>
      <p v-if="fault" role="alert" class="fusion-caption fusion-text-danger">{{ fault }}</p>
      <KdlButton type="button"  data-motion="press" data-press="soft" data-testid="fusion-review-export" :disabled="busy" @click="reviewExport">导出复核表格</KdlButton>
      <KdlButton tone="blue" priority="primary" v-if="snapshot.ended" type="button"  data-motion="press" data-press="soft" data-testid="fusion-exports" :disabled="busy" @click="exports">导出本机账本与原音</KdlButton>
      <details v-if="revoked.length" class="fusion-recovery" :open="recoveryOpen" data-testid="pilot-local-recovery" @toggle="toggleRecovery">
        <summary ref="summary">已撤销 {{ revoked.length }} 条</summary>
        <div>
          <KdlButton v-for="record in revoked" :key="record.id" type="button"  data-motion="press" data-press="soft" :data-testid="'restore-' + record.id" :disabled="busy || snapshot.ended || record.canEdit === false" @click="restore(record)">恢复第 {{ record.sequence }} 条 · {{ record.subject || record.subjectNames?.join('、') || '对象待确认' }}</KdlButton>
        </div>
      </details>
    </div>
  </LocalTaskDialog>
</template>
