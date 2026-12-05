<script setup lang="ts">
import { KdlTaskTabs } from '../ui/index.ts';
import { computed, nextTick, onMounted, onBeforeUnmount, ref, shallowRef } from 'vue';
import type { LocalDetailSelection } from '../runtime.ts';
import type { LocalSnapshot } from '../local-contracts.ts';
import KdlDialog from '../ui/components/KdlDialog.vue';
import KdlBackButton from '../ui/components/KdlBackButton.vue';
import KdlButton from '../ui/components/KdlButton.vue';
import KdlField from '../ui/components/KdlField.vue';
import KdlTextarea from '../ui/components/KdlTextarea.vue';
import LocalRecordReview from './LocalRecordReview.vue';
const props = defineProps<{ selection: LocalDetailSelection }>(), emit = defineEmits<{ close: [] }>();
const dialog = ref<InstanceType<typeof KdlDialog>>(), snapshot = shallowRef<LocalSnapshot>(props.selection.controller.snapshot());
const record = computed(() => snapshot.value.records.find(r => r.id === props.selection.id) ?? snapshot.value.sourceRecords?.find(r => r.id === props.selection.id));
const face = ref<'text' | 'source'>('text'), editing = ref(false), draft = ref(''), busy = ref(false), fault = ref('');
const directReview = props.selection.initialView === 'review', directEdit = props.selection.initialView === 'edit';
const reviewing = ref(directReview), reviewId = ref(props.selection.id), reviewPanel = ref<InstanceType<typeof LocalRecordReview>>();
let alive = true, version = 0, resolvedEdit = false, unsubscribe: (() => void) | null = null;
if (directEdit) edit();
async function close() { await dialog.value?.close('back'); }
function beforeClose(){if(busy.value||reviewPanel.value?.canClose()===false)return false;if(!resolvedEdit&&editing.value&&draft.value!==(record.value?.editedText??record.value?.rawText??'')){fault.value='修订尚未保存，请先保存或取消修订。';return false;}return true;}
function edit() { if (!record.value || record.value.canEdit === false || snapshot.value.ended || !record.value.rawText) return; version = record.value.version; draft.value = record.value.editedText ?? record.value.rawText; editing.value = true; }
async function finishEdit() {
  if (!directEdit) { editing.value = false; return; }
  // Retain the editor throughout the original retract animation.
  resolvedEdit = true;
  if (!await dialog.value?.close('back')) resolvedEdit = false;
}
async function cancelEdit() { if (!busy.value) await finishEdit(); }
async function save() {
  if (!record.value || busy.value || !draft.value.trim() || resolvedEdit) return;
  busy.value = true; fault.value = ''; let saved = false;
  try {
    const result = await props.selection.controller.edit(record.value.id, draft.value.trim(), version);
    if (result && typeof result === 'object' && 'error' in result) throw Error(String(result.error));
    if (alive) { props.selection.onSaved(); saved = true; }
  } catch (e) { if (alive) fault.value = e instanceof Error ? e.message : '修订未完成，输入仍保留。'; }
  finally { if (alive) busy.value = false; }
  if (alive && saved) await finishEdit();
}
async function play() { busy.value = true; try { if (record.value) await props.selection.controller.exportController.play(record.value.parentId ?? record.value.id); } catch (e) { fault.value = e instanceof Error ? e.message : '原音未打开。'; } finally { busy.value = false; } }
function review() { reviewId.value = props.selection.id; reviewing.value = true; }
async function closeReview() { if(directReview){await close();return;} reviewing.value = false; await nextTick(); dialog.value?.element?.querySelector<HTMLElement>('[data-testid="pilot-local-review"]')?.focus({preventScroll:true}); }
const history = computed(() => (record.value?.history || []).map(value => typeof value === 'string' ? value : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)));
onMounted(() => { unsubscribe = props.selection.controller.subscribe(s => { if (alive) snapshot.value = s; }); });
onBeforeUnmount(() => { alive = false; unsubscribe?.(); props.selection.controller.observation.capture.interrupt(); });
</script>
<template><KdlDialog ref="dialog" class="online-dialog online-material-dialog pilot-reader pilot-local-detail" data-testid="pilot-local-record-detail" :title="directReview?'指标与复核':directEdit?'修改文字':'本地观察记录'" :host="selection.host" :trigger="selection.trigger" variant="anchored" bounded body-class="pilot-reader-dialog-body" :before-close="beforeClose" @close="emit('close')"><div class="pilot-reader-body"><header v-if="!directReview" class="online-material-header"><KdlBackButton class="online-back" :label="directEdit?'返回观察记录':'返回学生记录'" @click="close"/><div><h2>{{ directEdit?'修改文字':'本地观察记录' }}</h2><p class="online-caption">第{{ record?.sequence }}条 · {{ record?.at }}</p></div></header><main class="pilot-reader-content"><LocalRecordReview v-if="reviewing" ref="reviewPanel" :back-label="directReview?'返回观察记录':'返回记录详情'" :controller="selection.controller" :id="reviewId" :on-saved="selection.onSaved" @back="closeReview" @navigate="reviewId=$event" /><article v-else-if="record && (!directEdit || editing)" class="online-card pilot-detail-card"><KdlTaskTabs v-if="!editing" v-model="face" label="观察文字" :items="[{id:'text',label:'当前文字',tone:'green'},{id:'source',label:'来源与历史',tone:'blue'}]"/><template v-if="!editing"><div class="pilot-scroll pilot-text"><template v-if="face === 'text'"><p data-testid="pilot-local-current-text">{{ record.editedText ?? record.rawText }}</p><p class="online-caption">{{ record.statusText }}</p></template><template v-else><h4>{{ record.isDerived ? '拆分内容' : '首次文字' }}</h4><p data-testid="pilot-local-first-text">{{ record.rawText }}</p><p>原始记录：{{ record.parentId ?? record.id }} · 文字版本{{ record.version }}</p><p v-if="record.isDerived">原音与首次转写保留在原始记录中。</p><p v-for="(h, index) in history" :key="index">{{ h }}</p><p v-if="!history.length">尚无修订</p></template></div><footer class="online-actions"><KdlButton :disabled="busy" data-testid="pilot-local-play" @click="play">回听原音</KdlButton><KdlButton v-if="record.canEdit !== false && !snapshot.ended && record.rawText" tone="blue" :disabled="busy" data-testid="pilot-local-edit" @click="edit">修订文字</KdlButton><KdlButton data-testid="pilot-local-review" @click="review">指标与复核</KdlButton></footer></template><form v-else class="pilot-form" @submit.prevent="save"><KdlField class="pilot-detail-editor" label="修订文字"><KdlTextarea v-model="draft" maxlength="1000" required :disabled="busy" data-testid="pilot-local-edit-text" /></KdlField><footer class="online-actions"><KdlButton type="button" :disabled="busy" data-testid="pilot-local-edit-cancel" @click="cancelEdit">取消修订</KdlButton><KdlButton type="submit" tone="blue" priority="primary" :disabled="busy" data-testid="pilot-local-edit-save">保存修订</KdlButton></footer></form><p v-if="fault" class="online-error" role="alert">{{ fault }}</p></article><p v-else>记录已更新或暂不可修改，请返回核对。</p></main></div></KdlDialog></template>
