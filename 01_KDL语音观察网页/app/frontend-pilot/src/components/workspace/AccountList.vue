<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { KdlButton, KdlEmptyState, KdlField, KdlIconButton, KdlInput, KdlNotice, KdlScrollRegion } from '../../ui/index.ts';
import { ApiClient } from '../../api.ts';
import { createTeacherAccounts } from '../../services/teacher-accounts.ts';
import type { TeacherAccount, TeacherAccountPending, TeacherAccounts } from '../../services/teacher-accounts.ts';
import { useWorkspace } from '../../workspace.ts';
import TaskDialog from '../TaskDialog.vue';
import TeacherAccountDialog from './TeacherAccountDialog.vue';
import WorkspaceFrame from './WorkspaceFrame.vue';
const workspace = useWorkspace(), accounts = ref<TeacherAccount[]>([]), query = ref(''), loading = ref(false), fault = ref('');
const service = shallowRef<TeacherAccounts>(), pending = shallowRef<TeacherAccountPending | null>(null);
const actions = shallowRef<{ account: TeacherAccount; trigger?: HTMLElement } | null>(null), actionDialog = ref<InstanceType<typeof TaskDialog>>();
const editor = shallowRef<{ account?: TeacherAccount; pending?: TeacherAccountPending; trigger?: HTMLElement } | null>(null);
let active = true, generation = 0;
const filtered = computed(() => { const term = query.value.trim().toLocaleLowerCase(); return accounts.value.filter(account => (account.displayName+' '+(account.username??'')).toLocaleLowerCase().includes(term)); });
function readPending() { try { pending.value = service.value?.pending() ?? null; } catch (error) { fault.value = error instanceof Error ? error.message : '原请求暂时无法读取。'; } }
async function refresh() {
  const api = service.value; if (!api) return;
  const ticket = ++generation; loading.value = true; fault.value = '';
  try { const next = await api.list(); if (active && ticket === generation) { accounts.value = next; readPending(); } }
  catch (error) { if (active && ticket === generation && !(error instanceof Error && error.name === 'AbortError')) fault.value = error instanceof Error ? error.message : '账号暂时无法读取。'; }
  finally { if (ticket === generation) loading.value = false; }
}
watch([() => workspace.store.member?.id, () => workspace.store.isAdmin], ([actorId, admin]) => {
  service.value?.dispose(); service.value = undefined; generation++; accounts.value = []; pending.value = null; actions.value = null; editor.value = null;
  if (!actorId || !admin) return;
  const client = new ApiClient();
  client.onDenied = status => { if (status === 401) workspace.store.clear(); };
  service.value = createTeacherAccounts({ actorId, api: client, isCurrent: () => active && workspace.store.member?.id === actorId && workspace.store.isAdmin });
  readPending(); void refresh();
}, { immediate: true });
// Existing profile edits still publish through the classroom command.
watch(() => workspace.store.workspace?.members.map(account => `${account.id}:${account.displayName}:${account.role}`).join('|'), () => { if (service.value) void refresh(); });
function create(trigger?: HTMLElement) { if (pending.value) return recover(trigger); editor.value = { trigger }; }
function recover(trigger?: HTMLElement) { readPending(); if (!pending.value) return; editor.value = { pending: pending.value, account: accounts.value.find(account => account.id === pending.value?.memberId), trigger }; }
async function editDetails() {
  const selected = actions.value; if (!selected) return;
  await actionDialog.value?.close(false); actions.value = null;
  workspace.open('account', selected.trigger, selected.account);
}
async function editCredentials() {
  const selected = actions.value; if (!selected) return;
  await actionDialog.value?.close(false); actions.value = null;
  if (pending.value) recover(selected.trigger); else editor.value = selected;
}
function saved(account: TeacherAccount) {
  const index = accounts.value.findIndex(row => row.id === account.id);
  if (index < 0) accounts.value.push(account); else accounts.value[index] = account;
  readPending(); if (account.id !== workspace.store.member?.id) void workspace.refreshWorkspace();
}
function closed() { editor.value = null; readPending(); void refresh(); }
function relogin() { globalThis.location.replace('/app/'); }
onBeforeUnmount(() => { active = false; generation++; service.value?.dispose(); });
</script>
<template>
  <WorkspaceFrame title="账号管理" caption="" back compact hide-refresh @back="workspace.back">
    <div class="teacher-accounts-tools">
      <KdlButton block tone="green" priority="primary" :disabled="!service||!workspace.store.isAdmin" data-testid="online-add-teacher" @click="create($event.currentTarget as HTMLElement)">＋ 新增老师</KdlButton>
      <KdlField label="查找老师" for="teacher-account-search" class="teacher-account-search"><KdlInput id="teacher-account-search" v-model="query" type="search" placeholder="姓名或账号" autocomplete="off" data-testid="teacher-account-search"/></KdlField>
      <KdlNotice v-if="pending" state="pending" data-testid="teacher-account-recovery">有一笔账号请求待核对。<template #actions><KdlButton tone="blue" size="sm" data-testid="teacher-account-resume" @click="recover($event.currentTarget as HTMLElement)">核对结果</KdlButton></template></KdlNotice>
      <KdlNotice v-if="fault" state="error">{{fault}}<template #actions><KdlButton :busy="loading" @click="refresh">重新读取</KdlButton></template></KdlNotice>
    </div>
    <KdlScrollRegion label="成员账号" class="teacher-account-list" data-testid="teacher-account-list">
      <div v-for="account in filtered" :key="account.id" class="teacher-account-row" :data-member-id="account.id">
        <div class="teacher-account-row__content"><div class="teacher-account-row__title"><strong>{{account.displayName}}</strong><small v-if="account.id===workspace.store.member?.id">（我）</small><span v-if="account.role==='admin'" class="teacher-account-admin">管理员</span></div><small v-if="account.username" class="teacher-account-username">{{account.username}}</small></div>
        <KdlIconButton :label="account.displayName+'的账号选项'" :data-testid="'online-account-'+account.id" @click="actions={account,trigger:$event.currentTarget as HTMLElement}"><span aria-hidden="true">⋯</span></KdlIconButton>
      </div>
      <KdlEmptyState v-if="!filtered.length&&!loading&&!fault" :title="query.trim()?'没有找到老师':'暂无账号'"/>
      <p v-if="loading&&!accounts.length" class="teacher-account-loading" role="status">正在读取…</p>
    </KdlScrollRegion>
    <TaskDialog v-if="actions" ref="actionDialog" :title="actions.account.displayName" :trigger="actions.trigger" test-id="teacher-account-actions" @close="actions=null"><div class="teacher-account-options"><KdlButton data-testid="teacher-account-edit-profile" @click="editDetails">编辑姓名与权限</KdlButton><KdlButton tone="blue" data-testid="teacher-account-edit-credentials" @click="editCredentials">{{actions.account.username?'修改账号／重置密码':'设置登录账号'}}</KdlButton></div></TaskDialog>
    <TeacherAccountDialog v-if="editor&&service" :service="service" :current-member-id="workspace.store.member?.id??''" :account="editor.account" :pending="editor.pending" :trigger="editor.trigger" @saved="saved" @close="closed" @reauthenticate="relogin"/>
  </WorkspaceFrame>
</template>
<style scoped>
.teacher-accounts-tools{display:flex;flex-direction:column;gap:16px;padding:14px var(--kdl-ui-page-inset) 10px;flex:none}.teacher-account-list{padding:0 var(--kdl-ui-page-inset) 16px}.teacher-account-search :deep(.kdl-field__label){position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.teacher-account-row{display:flex;align-items:center;gap:12px;min-height:74px;padding:8px 0;border-bottom:1px solid var(--kdl-ui-line);box-sizing:border-box}.teacher-account-row__content{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}.teacher-account-row__title{display:flex;align-items:center;flex-wrap:wrap;gap:4px 7px;line-height:1.5;min-width:0}.teacher-account-row__title strong{font-size:16px;overflow-wrap:anywhere}.teacher-account-row__title small,.teacher-account-username{font-size:12px;color:var(--kdl-ui-muted);overflow-wrap:anywhere}.teacher-account-admin{border:1px solid var(--kdl-ui-blue);border-radius:7px;padding:1px 6px;color:var(--kdl-ui-blue);font-size:11px;white-space:nowrap}.teacher-account-row :deep(.kdl-icon-button){font-size:24px}.teacher-account-options{display:flex;flex-direction:column;gap:12px;padding-top:8px}.teacher-account-loading{font-size:13px;color:var(--kdl-ui-muted);text-align:center;margin-top:22px}
</style>
