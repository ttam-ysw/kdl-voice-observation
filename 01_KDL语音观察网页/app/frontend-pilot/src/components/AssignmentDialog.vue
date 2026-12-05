<script setup lang="ts">
import { KdlButton, KdlChoice, KdlField, KdlNativeSelect, KdlNotice, KdlStatus } from '../ui/index.ts';

import { computed, ref, watch } from 'vue';
import type { CommandEntry } from '../services/command-journal.ts';
import type { Classroom } from '../contracts.ts';
import { object } from '../contracts.ts';
import type { StudentCard } from '../adapters.ts';
import { useClassroomStore } from '../stores/classroom.ts';
import TaskDialog from './TaskDialog.vue';
const dialog = ref<InstanceType<typeof TaskDialog>>();
import StudentDeck from './StudentDeck.vue';
const props = defineProps<{ classroom: Classroom; delegated?: boolean; allocate?: boolean; trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const store = useClassroomStore(), selected = ref<string[]>([]), target = ref(''), stopped = ref(false), saving = ref(false), fault = ref('');
const order=ref(props.classroom.students.map(student=>student.id)),pending=ref<CommandEntry>(),journalUnavailable=ref(false),changed=ref('');
const commandName=computed(()=>props.delegated?'sendHandoff':'claimStudents');
const unresolved=computed(()=>!!pending.value||journalUnavailable.value);
const toneById=new Map(order.value.map((id,index)=>[id,['green','blue','red'][index%3]!]));
const current=computed(()=>store.details[props.classroom.id]??props.classroom);
function available(id:string){const assignment=current.value.assignments.find(a=>a.studentId===id);return (props.delegated?current.value.status!=='closed':current.value.status==='open')&&!current.value.handoffs.some(h=>h.status==='pending'&&h.studentIds.includes(id))&&(props.delegated?!!assignment&&assignment.memberId!==store.member?.id:!assignment);}
const cards=computed<StudentCard[]>(()=>order.value.flatMap(id=>{const student=current.value.students.find(s=>s.id===id);if(!student)return[];const assignment=current.value.assignments.find(a=>a.studentId===id),handoff=current.value.handoffs.some(h=>h.status==='pending'&&h.studentIds.includes(id));return[{...student,tone:toneById.get(id)??'green',selected:selected.value.includes(id),disabled:!available(id)||saving.value||unresolved.value,caption:handoff?'交接待确认':!available(id)?assignment?`${store.memberName(assignment.memberId)}负责`:'当前不可选择':selected.value.includes(id)?'✓ 已选择':'点按选择'}];}));
watch(current,value=>{for(const student of value.students)if(!order.value.includes(student.id)){toneById.set(student.id,['green','blue','red'][order.value.length%3]!);order.value.push(student.id);}if(saving.value||unresolved.value)return;const removed=selected.value.filter(id=>!available(id));if(removed.length){selected.value=selected.value.filter(id=>available(id));changed.value=`${removed.map(id=>value.students.find(s=>s.id===id)?.name??id).join('、')}的分工已变化，其余选择已保留。`;}});
const synchronized=computed(()=>['live','polling'].includes(store.selectionSync.status));
const targets = computed(() => props.classroom.members.filter(m => m.observation.state !== 'completed').map(m => ({ id: m.memberId, name: store.memberName(m.memberId) })));
function choose(card: StudentCard) { if (saving.value||unresolved.value||!available(card.id))return;if (props.delegated) { selected.value = [card.id]; return; } const index = selected.value.indexOf(card.id); if (index < 0) selected.value.push(card.id); else selected.value.splice(index, 1); }
async function readOriginal(){pending.value=(await store.pendingCommands()).find(entry=>entry.classId===props.classroom.id&&object(entry.body)&&entry.body.command===commandName.value);journalUnavailable.value=false;}
async function recover(){if(!unresolved.value||saving.value)return;saving.value=true;fault.value='';try{await readOriginal();if(!pending.value){await store.readWorkspace();await store.getClass(props.classroom.id);fault.value='原请求日志已核对，请检查最新分工后再确认。';return;}await store.recoverCommand(pending.value);pending.value=undefined;saving.value=false;await dialog.value?.close(false);emit('saved');}catch(error){fault.value=error instanceof Error?error.message:'原操作仍待核对。';}finally{saving.value=false;}}
async function submit() {
  fault.value = '';
  if(saving.value||unresolved.value)return;
  if(!synchronized.value){fault.value='先核对最新学生分工，再确认选择。';return;}
  if(selected.value.some(id=>!available(id))){fault.value='所选学生的分工已变化，请核对后再确认。';return;}
  if (!selected.value.length || (props.allocate || props.delegated) && !target.value) { fault.value = '请选择学生和负责观察员。'; return; }
  if (props.delegated && !stopped.value) { fault.value = '请先现场确认原观察员已经停止观察。'; return; }
  saving.value = true;
  const submitted=[...selected.value],command=props.delegated?'sendHandoff':'claimStudents';
  try { await store.act(command, { classId: props.classroom.id, studentIds: submitted, ...(props.delegated ? { toMemberId: target.value, administratorConfirmedStopped: true } : props.allocate ? { memberId: target.value } : {}) }); saving.value=false;await dialog.value?.close(false); emit('saved'); }
  catch (e) { fault.value = e instanceof Error ? e.message : '操作未完成。'; try{await readOriginal();}catch{journalUnavailable.value=true;fault.value+=' 原请求日志暂时无法读取，请先核对，当前选择已保留。';} } finally { saving.value = false; }
}
</script>
<template><TaskDialog ref="dialog" bounded :before-close="()=>!saving" :title="delegated ? '代为交接' : allocate ? '分配观察对象' : '领取观察对象'" :trigger="trigger" @close="emit('close')"><form class="pilot-form" @submit.prevent="submit">
  <KdlStatus :state="synchronized?'normal':store.selectionSync.status==='offline'?'offline':'loading'" data-testid="online-selection-sync">{{ store.selectionSync.notice }}</KdlStatus><KdlNotice v-if="changed" state="pending">{{ changed }}</KdlNotice>
  <fieldset class="online-dialog-fields pilot-form-content" :disabled="saving"><KdlField v-if="allocate || delegated" >{{ delegated ? '接手观察员' : '负责观察员' }}<KdlNativeSelect v-model="target" required data-testid="online-assign-member"><option value="">请选择</option><option v-for="m in targets" :key="m.id" :value="m.id">{{ m.name }}</option></KdlNativeSelect></KdlField>
    <StudentDeck :cards="cards" label="学生" test-id="online-claim-deck" @select="choose" />
    <label v-if="delegated" class="pilot-confirm"><KdlChoice v-model="stopped" type="checkbox" />我已现场确认原观察员停止观察该学生</label>
    <p v-if="delegated" class="online-caption">对方接受后才改变负责关系。</p>
  </fieldset><p v-if="fault" role="alert" class="online-error">{{ fault }}</p><KdlButton v-if="unresolved" :busy="saving" data-testid="online-selection-recover" @click="recover">核对原请求</KdlButton><footer class="online-actions"><KdlButton tone="green" priority="primary" type="submit" :busy="saving" busy-label="保存中…" :disabled="unresolved||!synchronized||!selected.length" data-testid="online-dialog-save">{{ delegated ? '发送交接' : '确认选择' }}</KdlButton></footer>
</form></TaskDialog></template>
