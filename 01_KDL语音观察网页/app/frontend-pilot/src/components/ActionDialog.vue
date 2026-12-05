<script setup lang="ts">
import { KdlButton, KdlField, KdlInput, KdlNativeSelect } from '../ui/index.ts';

import { ref, computed } from 'vue';
import { useClassroomStore } from '../stores/classroom.ts';
import type { Classroom, Member } from '../contracts.ts';
import TaskDialog from './TaskDialog.vue';
const dialog = ref<InstanceType<typeof TaskDialog>>();
const props = defineProps<{ kind: 'invite' | 'closeClass' | 'complete' | 'account'; classroom?: Classroom; account?: Member; trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const store = useClassroomStore(), target = ref(''), name = ref(props.account?.displayName ?? ''), role = ref(props.account?.role ?? 'observer');
const saving = ref(false), fault = ref(''), step = ref(0);
const titles = { invite: '邀请观察员', closeClass: '结束课堂', complete: '完成自己的观察', account: '编辑账号' };
const targets = computed(() => store.workspace?.members.filter(m => !props.classroom?.members.some(c => c.memberId === m.id)) ?? []);
function presence(m: Classroom['members'][number]) {
  const active = props.classroom?.captureLeases.some(l => l.memberId === m.memberId && l.active), r = m.reportedState;
  const fresh = !!r && Date.now() - Date.parse(r.reportedAt) <= 60000;
  return active ? '录音进行中，尚未收到结束回执' : fresh ? `录音${r.recording === true ? '进行中' : r.recording === false ? '未进行' : '未知'} · 待同步 ${r.pendingUploads ?? '未知'}` : '录音、连接及待同步状态未知';
}
async function submit() {
  if (props.kind === 'closeClass' && step.value < 2) { step.value++; return; }
  saving.value = true; fault.value = '';
  try {
    if (props.kind === 'account' && props.account) await store.act('setRole', { memberId: props.account.id, displayName: name.value.trim(), role: role.value });
    else if (props.kind === 'invite') await store.act('invite', { classId: props.classroom?.id, memberId: target.value });
    else if (props.kind === 'closeClass') await store.act('closeClass', { classId: props.classroom?.id, confirmation: 'END_CLASS' });
    else await store.act('observationAction', { classId: props.classroom?.id, action: 'complete' });
    await dialog.value?.close(false); emit('saved');
  } catch (e) { fault.value = e instanceof Error ? e.message : '操作未完成。'; } finally { saving.value = false; }
}
</script>
<template><TaskDialog ref="dialog" :bounded="kind==='closeClass'" :before-close="reason=>reason==='submit'||!saving" :title="titles[kind]" :trigger="trigger" @close="emit('close')"><form class="pilot-form" @submit.prevent="submit"><fieldset class="online-dialog-fields pilot-form-content" :disabled="saving">
  <template v-if="kind === 'account'"><KdlField >显示姓名<KdlInput v-model="name" required maxlength="80" data-testid="online-account-name" /></KdlField><KdlField >账号权限<KdlNativeSelect v-model="role" data-testid="online-account-role"><option value="observer">观察员</option><option value="admin">管理员</option></KdlNativeSelect></KdlField></template>
  <KdlField v-else-if="kind === 'invite'" >选择KDL成员<KdlNativeSelect v-model="target" required data-testid="online-invite-member"><option value="">请选择</option><option v-for="m in targets" :key="m.id" :value="m.id">{{ m.displayName }}</option></KdlNativeSelect></KdlField>
  <template v-else-if="kind === 'closeClass'"><div v-if="step === 0" class="pilot-scroll"><article v-for="m in classroom?.members" :key="m.memberId" class="online-card"><h3>{{ store.memberName(m.memberId) }}</h3><p class="online-caption">{{ presence(m) }}</p></article></div>
    <p v-else class="online-caption">{{ step === 1 ? '发出通知后停止新加入，不能重新开放。未完成的个人观察仍可继续，原音和待处理材料保留。' : '最后确认：通知全体成员开始收尾，之后不能重新开放这节课。' }}</p></template>
  <p v-else class="online-caption">完成后不能再为本次观察新增记录。已经保存的材料仍可继续上传和处理，其他观察员不受影响。</p>
</fieldset><p v-if="fault" role="alert" class="online-error">{{ fault }}</p><footer class="online-actions"><KdlButton type="submit"  :tone="kind === 'closeClass' && step === 2 ? 'red' : 'green'" priority="primary" :busy="saving" busy-label="保存中…" data-testid="online-dialog-save">{{ kind === 'closeClass' ? step === 2 ? '确认结束课堂' : '继续确认' : kind === 'invite' ? '发送邀请' : kind === 'complete' ? '确认完成' : '保存' }}</KdlButton></footer></form></TaskDialog></template>
