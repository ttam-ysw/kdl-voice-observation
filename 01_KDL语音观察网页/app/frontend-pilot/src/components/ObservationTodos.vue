<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { KdlButton } from '../ui/index.ts';
import type { ObservationTodo } from '../services/observation-todos.ts';

const props = defineProps<{ rows: ObservationTodo[]; disabled: boolean }>();
const emit = defineEmits<{ review: [id: string, trigger: HTMLElement]; guidance: [trigger: HTMLElement] }>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const completing = ref(new Map<string, {row:ObservationTodo; index:number}>()), recordingHint = ref('');
const visible = computed(() => {
  const rows = props.rows.filter(row => !row.done);
  for (const {row,index} of completing.value.values()) rows.splice(index,0,row);
  return rows;
});
const remaining = computed(() => props.rows.filter(row => !row.done).length);
watch(() => props.rows, (rows, previous) => {
  for (const [id, timer] of timers) {
    if (rows.some(row => row.id === id && !row.done)) { clearTimeout(timer); timers.delete(id); completing.value.delete(id); }
  }
  for (const row of rows) {
    const index = previous?.findIndex(old => old.id === row.id && !old.done) ?? -1;
    if (!row.done || index < 0 || timers.has(row.id)) continue;
    completing.value.set(row.id,{row,index});
    timers.set(row.id, setTimeout(() => { completing.value.delete(row.id); timers.delete(row.id); }, 850));
  }
  if (!rows.some(row => row.id === recordingHint.value && !row.done)) recordingHint.value = '';
});
onBeforeUnmount(() => { for (const timer of timers.values()) clearTimeout(timer); });
function act(row: ObservationTodo, event: MouseEvent) {
  const source = event.currentTarget as HTMLElement;
  if (row.action === 'review') {
    if (row.recordId) emit('review', row.recordId, source);
    else emit('guidance', source);
    return;
  }
  recordingHint.value = row.id;
  source.closest('.fusion-workspace')?.querySelector<HTMLButtonElement>('.m021-record-button')?.focus({ preventScroll: true });
}
</script>
<template>
  <Transition name="todo-box">
    <section v-if="visible.length" class="observation-todos" data-testid="observation-todos" aria-label="课堂待办">
      <header class="todo-head"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m3 6 2 2 3-4m3 3h9M3 14l2 2 3-4m3 3h9"/></svg><h2>课堂待办</h2><span class="todo-count" aria-live="polite">{{ remaining }} 项待办</span></header>
      <TransitionGroup tag="ul" class="todo-list" name="todo-row">
        <li v-for="row in visible" :key="row.id" class="todo-row" :data-todo="row.id" :data-status="row.done?'done':'pending'">
          <div class="todo-row-content">
            <span class="todo-mark" aria-hidden="true"><span v-if="row.done">✓</span></span>
            <span>{{ row.title }}<small v-if="!row.done && recordingHint===row.id" role="status">准备好麦克风后，按住下方按钮录音</small></span>
            <span v-if="row.done" class="done-label" role="status">已完成</span>
            <KdlButton v-else priority="quiet" tone="blue" class="todo-action" :disabled="disabled" @click="act(row,$event)">{{ row.action==='record'?'去记录':'去核对' }} ›</KdlButton>
          </div>
        </li>
      </TransitionGroup>
    </section>
  </Transition>
</template>
<style scoped>
.observation-todos{margin:8px 0 0;min-width:0;border:1px solid #cfdbd3;border-radius:15px;overflow:hidden;background:#fff}
.todo-head{display:flex;align-items:center;gap:7px;padding:9px 12px 4px}.todo-head svg{width:17px;height:17px;color:#248641}.todo-head h2{margin:0;color:#1e2e25;font-size:14px;line-height:1.4}
.todo-count{margin-left:auto;padding:2px 8px;border-radius:20px;background:#eff5ef;color:#396349;font-size:11px;font-weight:650}
.todo-list{list-style:none;margin:0;padding:0 0 3px;max-height:min(148px,19dvh);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.todo-row{display:grid;grid-template-rows:1fr;overflow:hidden;transition:background-color .18s}
.todo-row-content{min-height:0;display:grid;grid-template-columns:16px minmax(0,1fr) auto;align-items:center;gap:8px;margin:0 11px;font-size:13px;line-height:1.4;overflow:hidden}
.todo-row+.todo-row .todo-row-content{border-top:1px solid #edf0ed}.todo-mark{width:16px;height:16px;border:1.5px solid #a2b3a8;border-radius:5px;display:grid;place-items:center;box-sizing:border-box}
.todo-action.kdl-button{font-size:12px;min-height:44px;padding:0 2px;white-space:nowrap;color:#155eef;border:0;box-shadow:none;background:transparent}
.todo-row small{display:block;color:#52685b;font-size:11px}.done-label{display:flex;align-items:center;min-height:44px;font-size:12px;font-weight:650;color:#248641}
.todo-row[data-status=done]{background:#edf7ee}.todo-row[data-status=done] .todo-mark{background:#248641;border-color:#248641;color:white}.todo-mark span{animation:todo-tick .22s ease-out}
@keyframes todo-tick{from{transform:scale(.6);opacity:.2}}
.todo-row-enter-active,.todo-row-leave-active{transition:grid-template-rows .25s ease,opacity .22s ease}.todo-row-enter-from,.todo-row-leave-to{grid-template-rows:0fr;opacity:0}
.todo-box-enter-active,.todo-box-leave-active{max-height:220px;transition:max-height .28s ease,opacity .2s,margin .28s,border-width .28s}
.todo-box-enter-from,.todo-box-leave-to{max-height:0;opacity:0;margin:0;border-width:0}
@media(prefers-reduced-motion:reduce){.observation-todos,.todo-row,.todo-mark span{transition:none;animation:none}}
@media(max-height:600px){.todo-list{max-height:75px}}
</style>
