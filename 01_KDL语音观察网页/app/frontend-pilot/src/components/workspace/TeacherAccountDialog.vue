<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { KdlActionBar, KdlButton, KdlField, KdlInput, KdlNotice } from '../../ui/index.ts';
import type { TeacherAccount, TeacherAccountPending, TeacherAccounts } from '../../services/teacher-accounts.ts';
import TaskDialog from '../TaskDialog.vue';
const props = defineProps<{ service: TeacherAccounts; currentMemberId: string; account?: TeacherAccount; pending?: TeacherAccountPending; trigger?: HTMLElement }>();
const emit = defineEmits<{ close: []; saved: [account: TeacherAccount]; reauthenticate: [] }>();
const dialog = ref<InstanceType<typeof TaskDialog>>(), name = ref(''), username = ref(props.account?.username ?? ''), password = ref(''), showPassword = ref(false);
const saving = ref(false), checking = ref(false), fault = ref(''), needsCheck = ref(!!props.pending), result = ref<TeacherAccount | null>(null);
const command = props.pending?.command ?? (props.account ? 'setCredentials' : 'createTeacher');
const memberId = props.pending?.memberId ?? props.account?.id;
const title = computed(() => result.value ? '登录账号' : command === 'createTeacher' ? '新增老师' : props.account?.username ? '重置密码' : '设置登录账号');
const busy = computed(() => saving.value || checking.value);
function clearPassword() { password.value = ''; showPassword.value = false; }
async function close() { await dialog.value?.close(); }
function closed() { clearPassword(); emit('close'); }
async function confirmed(account: TeacherAccount) {
  clearPassword(); result.value = account; fault.value = ''; needsCheck.value = false; emit('saved', account);
  if (command === 'setCredentials' && account.id === props.currentMemberId) { await dialog.value?.close(false); emit('reauthenticate'); }
}
async function submit() {
  if (busy.value || needsCheck.value || result.value) return;
  saving.value = true; fault.value = '';
  try { await confirmed(await props.service.submit(command, { ...(command === 'createTeacher' ? { displayName: name.value } : { memberId }), username: username.value, password: password.value })); }
  catch (error) { fault.value = error instanceof Error ? error.message : '保存尚未确认，请核对原请求。'; try { needsCheck.value = !!props.service.pending(); } catch { needsCheck.value = true; } }
  finally { clearPassword(); saving.value = false; }
}
async function reconcile() {
  if (busy.value) return;
  checking.value = true; fault.value = '';
  try {
    const resolution = await props.service.reconcile();
    if (resolution?.outcome === 'confirmed') await confirmed(resolution.account);
    else { needsCheck.value = false; fault.value = '未找到已保存的请求。请填写密码，再确认保存。'; }
  } catch (error) { fault.value = error instanceof Error ? error.message : '原请求暂时无法核对，请稍后再试。'; }
  finally { clearPassword(); checking.value = false; }
}
onBeforeUnmount(clearPassword);
</script>
<template>
  <TaskDialog ref="dialog" :title="title" :trigger="trigger" :before-close="reason=>reason==='submit'&&!!result||!busy" test-id="teacher-account-dialog" @close="closed">
    <section v-if="result" class="teacher-account-result" data-testid="teacher-account-result">
      <strong>{{result.displayName}}</strong><p class="teacher-account-result__username">{{result.username}}</p>
      <p>使用此账号和刚设置的密码登录，课堂观察与TGMD通用。</p>
      <KdlButton block tone="green" priority="primary" data-testid="teacher-account-done" @click="close">完成</KdlButton>
    </section>
    <form v-else class="teacher-account-form" autocomplete="off" @submit.prevent="submit">
      <fieldset :disabled="busy||needsCheck" class="teacher-account-fields">
        <KdlField v-if="command==='createTeacher'" label="老师姓名" for="teacher-create-name" required>
          <KdlInput id="teacher-create-name" v-model="name" required maxlength="80" autocomplete="off" data-testid="teacher-account-name"/>
        </KdlField>
        <p v-else-if="account" class="teacher-account-person">{{account.displayName}}</p>
        <KdlField label="登录账号" for="teacher-create-username" required help="3–32位英文字母、数字或 . _ -">
          <KdlInput id="teacher-create-username" v-model="username" required minlength="3" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{2,31}" autocomplete="off" autocapitalize="none" autocorrect="off" :spellcheck="false" data-testid="teacher-account-username"/>
        </KdlField>
        <KdlField :label="command==='createTeacher'?'初始密码':'新密码'" for="teacher-create-password" required help="8–128位，请单独告知老师本人。">
          <div class="teacher-account-password"><KdlInput id="teacher-create-password" v-model="password" :type="showPassword?'text':'password'" required minlength="8" maxlength="128" autocomplete="new-password" autocapitalize="none" autocorrect="off" :spellcheck="false" data-testid="teacher-account-password"/><KdlButton priority="quiet" :aria-pressed="showPassword" :aria-label="showPassword?'隐藏密码':'显示密码'" data-testid="teacher-account-password-toggle" @click="showPassword=!showPassword">{{showPassword?'隐藏':'显示'}}</KdlButton></div>
        </KdlField>
      </fieldset>
      <p class="teacher-account-note">{{command==='createTeacher'?'默认普通观察员 · 课堂与TGMD共用':'保存后原登录将退出，课堂与TGMD继续使用同一账号。'}}</p>
      <KdlNotice v-if="needsCheck" state="pending" data-testid="teacher-account-pending">上次结果尚未确认，请先核对原请求。</KdlNotice>
      <KdlNotice v-if="fault" state="error" data-testid="teacher-account-error">{{fault}}</KdlNotice>
      <KdlActionBar layout="two-column" class="teacher-account-actions">
        <KdlButton :disabled="busy" @click="close">{{needsCheck?'稍后核对':'取消'}}</KdlButton>
        <KdlButton v-if="needsCheck" tone="blue" priority="primary" :busy="checking" busy-label="核对中…" data-testid="teacher-account-reconcile" @click="reconcile">核对结果</KdlButton>
        <KdlButton v-else type="submit" tone="green" priority="primary" :busy="saving" busy-label="保存中…" data-testid="teacher-account-save">{{command==='createTeacher'?'创建':'保存'}}</KdlButton>
      </KdlActionBar>
    </form>
  </TaskDialog>
</template>
<style scoped>
.teacher-account-form,.teacher-account-fields,.teacher-account-result{display:flex;flex-direction:column;gap:20px;min-width:0}.teacher-account-fields{border:0;padding:0;margin:0}.teacher-account-person,.teacher-account-note,.teacher-account-result p{margin:0;line-height:1.6}.teacher-account-person,.teacher-account-result>strong{font-size:18px}.teacher-account-note,.teacher-account-result p{font-size:12px;color:var(--kdl-ui-muted)}.teacher-account-password{display:flex;gap:6px;min-width:0}.teacher-account-password :deep(input){min-width:0;flex:1}.teacher-account-password :deep(button){flex:none}.teacher-account-actions{margin-top:2px}.teacher-account-result__username{font-size:22px!important;color:var(--kdl-ui-blue)!important;overflow-wrap:anywhere}.teacher-account-result{padding-top:12px}
</style>
