<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { onMounted, computed, ref } from 'vue';
import { useClassroomStore } from '../stores/classroom.ts';
import { useTgmdCollaborationStore } from '../stores/tgmd-collaboration.ts';
import { stateNames } from '../contracts.ts';
import TaskDialog from './TaskDialog.vue';
import CommandRecovery from './CommandRecovery.vue';
const props = defineProps<{ trigger?: HTMLElement; navigationError?: string }>();
const emit = defineEmits<{ close: []; open: [id: string, handoff: boolean]; openTgmd:[id:string] }>();
const store = useClassroomStore(), fault = ref(''), pendingOperations = ref(0);
const collaboration=useTgmdCollaborationStore();
const tgmdActing=ref(false);
const tgmdInvitations=computed(()=>collaboration.workspace.invitations.filter(item=>item.status==='pending'&&item.toMemberId===store.member?.id));
const tgmdHandoffs=computed(()=>collaboration.workspace.assessments.flatMap(assessment=>assessment.handoffs.filter(item=>item.status==='pending'&&item.toMemberId===store.member?.id).map(handoff=>({assessment,handoff}))));
async function respondTgmd(invitationId:string,assessmentId:string,action:'accept'|'decline') {if(tgmdActing.value)return;tgmdActing.value=true;fault.value='';try{await collaboration.act('respondInvitation',{invitationId,action});if(action==='accept')emit('openTgmd',assessmentId);}catch(error){fault.value=error instanceof Error?error.message:'测评邀请尚未确认，请保留原请求核对。';}finally{tgmdActing.value=false;}}
const invitations = computed(() => store.workspace?.invitations.filter(i => i.status === 'pending' && i.toMemberId === store.member?.id) ?? []);
const classes = computed(() => store.messageClasses);
async function act(name: string, payload: unknown) { try { await store.act(name, payload); } catch (e) { fault.value = e instanceof Error ? e.message : '操作未完成。'; } }
onMounted(() => { void store.refreshMessages();void collaboration.refresh(); });
</script>
<template><TaskDialog bounded :before-close="()=>!store.writing&&!collaboration.saving" title="消息" :trigger="props.trigger" test-id="pilot-messages" @close="emit('close')"><div class="pilot-scroll"><CommandRecovery @count="pendingOperations=$event"/>
  <article v-for="i in tgmdInvitations" :key="'tgmd-'+i.id" class="online-card" :data-testid="'tgmd-message-invitation-'+i.id"><h3>TGMD · {{i.assessmentName}}</h3><p class="online-caption">{{i.fromName}} 邀请你参加测评，按学生分工评分。</p><div class="online-actions"><KdlButton tone="green" priority="primary" :disabled="collaboration.saving||collaboration.pending.length>0||collaboration.readonly" :data-testid="'tgmd-message-accept-'+i.id" @click="respondTgmd(i.id,i.assessmentId,'accept')">接受并进入测评</KdlButton><KdlButton :disabled="collaboration.saving||collaboration.pending.length>0||collaboration.readonly" @click="respondTgmd(i.id,i.assessmentId,'decline')">拒绝邀请</KdlButton></div></article>
  <article v-for="item in tgmdHandoffs" :key="'tgmd-handoff-'+item.handoff.id" class="online-card" :data-testid="'tgmd-message-handoff-'+item.handoff.id"><h3>TGMD · 待接收学生</h3><p class="online-caption">{{item.assessment.name}} · {{item.assessment.students.find(student=>student.id===item.handoff.studentId)?.name}}</p><KdlButton tone="blue" @click="emit('openTgmd',item.assessment.id)">进入测评核对交接</KdlButton></article>
  <article v-for="i in invitations" :key="i.id" class="online-card"><h3>{{ i.classTitle }}</h3><p class="online-caption">{{ store.memberName(i.fromMemberId) }}邀请你加入</p><div class="online-actions"><KdlButton tone="green" priority="primary"  :disabled="store.writing" @click="act('respondInvitation', { invitationId:i.id, action:'accept' })">接受并加入</KdlButton><KdlButton  :disabled="store.writing" @click="act('respondInvitation', { invitationId:i.id, action:'decline' })">拒绝</KdlButton></div></article>
  <template v-for="c in classes" :key="c.id"><article v-for="h in c.handoffs.filter(h => h.status === 'pending' && (h.toMemberId === store.member?.id || h.fromMemberId === store.member?.id))" :key="h.id" class="online-card"><h3>{{ c.title }} · 待处理交接</h3><p class="online-caption">{{ h.studentIds.map(id => c.students.find(s => s.id === id)?.name).join('、') }}</p><KdlButton tone="blue"  @click="emit('open', c.id, true)">查看交接 →</KdlButton></article><article v-if="c.status !== 'open'" class="online-card"><h3>{{ c.title }} · {{ stateNames[c.status] }}</h3><p class="online-caption">未完成的个人观察仍可继续</p><KdlButton  @click="emit('open', c.id, false)">返回课堂</KdlButton></article></template><p v-if="!pendingOperations && !invitations.length&&!tgmdInvitations.length&&!tgmdHandoffs.length && !classes.some(c => c.status !== 'open' || c.handoffs.some(h => h.status === 'pending'))" class="online-caption">暂无待处理消息</p></div><p v-if="navigationError" role="alert" class="online-error" data-testid="workspace-message-navigation-error">{{ navigationError }}</p><p v-if="fault" role="alert" class="online-error">{{ fault }}</p></TaskDialog></template>
