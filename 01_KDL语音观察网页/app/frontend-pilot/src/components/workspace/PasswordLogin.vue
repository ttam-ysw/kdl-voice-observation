<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { KdlButton, KdlField, KdlInput, KdlNotice, KdlPageFrame, KdlPageHeader } from '../../ui/index.ts';
import { createHttpTransport } from '../../services/http-transport.ts';
import logo from '../../../../frontend/assets/kdl-logo-hd.png';

const username = ref(''), password = ref(''), visible = ref(false), busy = ref(false), error = ref('');
const transport = createHttpTransport();
let active = true, controller: AbortController | undefined;
async function login() {
  if (busy.value) return;
  error.value = ''; busy.value = true; controller = new AbortController();
  try {
    const response = await transport.request({ path: '/api/auth/login', json: { username: username.value.trim(), password: password.value },
      signal: controller.signal, timeoutMs: 15000, maxResponseBytes: 4096 });
    if (!active) return;
    password.value = '';
    if (!response.ok) {
      error.value = response.status === 401 ? '账号或密码不正确。' : response.status === 429 ? '尝试较多，请稍后再登录。'
        : response.status === 503 ? '登录服务暂不可用，请稍后重试。' : '登录未完成，请重新输入密码。';
      return;
    }
    if (!response.value || typeof response.value !== 'object' || !('ok' in response.value) || response.value.ok !== true) {
      error.value = '登录结果尚未确认，请重新输入密码。'; return;
    }
    // A full application restart drains the old identity instead of borrowing
    // its IndexedDB repositories or pending command scope for the new account.
    window.location.replace('/app/');
  } catch {
    if (active) { password.value = ''; error.value = '连接未完成，请检查网络后重新登录。'; }
  } finally { if (active) busy.value = false; }
}
onBeforeUnmount(() => { active = false; password.value = ''; controller?.abort(); });
</script>

<template>
  <KdlPageFrame class="kdl-login" data-testid="teacher-login-page">
    <template #header><KdlPageHeader><div class="kdl-login-brand"><img :src="logo" alt="KDL"><strong>智能工作台</strong></div></KdlPageHeader></template>
    <main class="kdl-login-main">
      <form class="kdl-login-form" @submit.prevent="login">
        <div class="kdl-login-heading"><h1>老师登录</h1><p>课堂观察与 TGMD 共用账号</p></div>
        <KdlField label="账号" for="teacher-login-username"><KdlInput id="teacher-login-username" v-model="username" name="username" autocomplete="username" autocapitalize="none" :spellcheck="false" required minlength="3" maxlength="32" :disabled="busy" data-testid="teacher-login-username" /></KdlField>
        <KdlField label="密码" for="teacher-login-password"><div class="kdl-login-password"><KdlInput id="teacher-login-password" v-model="password" name="password" :type="visible ? 'text' : 'password'" autocomplete="current-password" required minlength="8" maxlength="128" :disabled="busy" data-testid="teacher-login-password" /><KdlButton priority="quiet" size="sm" :aria-label="visible ? '隐藏密码' : '显示密码'" :aria-pressed="visible" @click="visible = !visible">{{ visible ? '隐藏' : '显示' }}</KdlButton></div></KdlField>
        <KdlNotice v-if="error" state="error" role="alert" data-testid="teacher-login-error">{{ error }}</KdlNotice>
        <KdlButton type="submit" tone="blue" priority="primary" block :busy="busy" busy-label="登录中" data-testid="teacher-login-submit">登录</KdlButton>
        <p class="kdl-login-help">需要账号或忘记密码，请联系管理员。</p>
      </form>
    </main>
  </KdlPageFrame>
</template>

<style scoped>
.kdl-login{width:100%;height:100%;max-width:430px;margin:auto}.kdl-login-brand{display:flex;align-items:center;gap:10px}.kdl-login-brand img{width:72px;height:34px;object-fit:contain}.kdl-login-brand strong{font-size:16px}.kdl-login-main{display:flex;flex:1;min-height:0;padding:28px 24px;overflow:auto;align-items:flex-start}.kdl-login-form{width:100%;display:flex;flex-direction:column;gap:22px;margin:auto 0}.kdl-login-heading h1{margin:0;font-size:25px}.kdl-login-heading p,.kdl-login-help{margin:10px 0 0;color:var(--kdl-ui-muted);font-size:13px;line-height:1.6}.kdl-login-password{display:flex;align-items:center;gap:4px}.kdl-login-password>input{flex:1;min-width:0}.kdl-login-help{margin:0;text-align:center}@media(max-width:350px){.kdl-login-main{padding:20px 18px}.kdl-login-form{gap:18px}}
</style>
