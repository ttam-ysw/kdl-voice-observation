<script setup lang="ts">
import { KdlButton, KdlField, KdlInput } from '../ui/index.ts';

import { onBeforeUnmount, ref } from 'vue';
import { authenticatedBrowserStop } from '../services/browser-authenticated-stop.ts';
import type { AuthenticatedBrowserStopStatus } from '../services/browser-authenticated-stop.ts';
const client = authenticatedBrowserStop(), current = ref<AuthenticatedBrowserStopStatus>(client.status());
const controlOrigin = ref(current.value.hold?.controlOrigin ?? ''), participantId = ref(current.value.hold?.participantId ?? ''), busy = ref(false), fault = ref('');
const stop = client.subscribe(() => { current.value = client.status(); }); onBeforeUnmount(stop);
const labels: Record<string, string> = { BROWSER_STOP_IDENTITY_REQUIRED: '请先准备本机核验身份，并由维护人员登记公钥。', BROWSER_STOP_KEY_MISMATCH: '本机密钥与已登记身份不一致，继续保持停写。',
  BROWSER_STOP_PROFILE_CHANGED: '本机原身份发生变化，请保留资料并核对。', BROWSER_STOP_UNAUTHORIZED: '当前登录或已登记身份未能核对。',
  BROWSER_STOP_CHALLENGE_INVALID: '本轮核验身份或时点不一致，请核对原维护轮次。', BROWSER_STOP_BINDING_CHANGED: '原核验绑定已变化，不能另起一轮替代未决状态。',
  BROWSER_STOP_CONTROL_ORIGIN_INVALID: '请填写同一服务器主机的独立 HTTPS 维护地址及已登记参与者编号。', BROWSER_STOP_CONNECTION_LOST: '核验连接已断开，本机继续保持停写。',
  BROWSER_STOP_RECONCILIATION_REQUIRED: '原连接尚未结清，请显式核对原连接。', BROWSER_STOP_ORIGINAL_SNAPSHOT_REQUIRED: '原轮备份资料尚未确认，不能重新采集替代。' };
const message = (error: unknown) => error && typeof error === 'object' && 'code' in error ? labels[String(error.code)] ?? '核验未完成，原资料与停写状态保留。' : '核验未完成，原资料与停写状态保留。';
function download(name: string, raw: string) { const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' })), link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url); }
async function exportIdentity() { if (busy.value) return; busy.value = true; fault.value = ''; try { download('kdl-browser-stop-public-identity.json', JSON.stringify(await client.prepareIdentity(), null, 2)); } catch (error) { fault.value = message(error); } finally { busy.value = false; } }
async function connect(recoverRound = false) { if (busy.value) return; busy.value = true; fault.value = ''; try { current.value = await client.connect({ controlOrigin: controlOrigin.value.trim(), participantId: participantId.value.trim(), reconcileExisting: !!current.value.hold, recoverRound }); } catch (error) { fault.value = message(error); current.value = client.status(); } finally { busy.value = false; } }
async function exportSnapshot() { try { const saved = await client.readSnapshot(); download('kdl-browser-original-maintenance-backup.json', saved.rawJson); } catch (error) { fault.value = message(error); } }
async function finish() { if (busy.value) return; busy.value = true; fault.value = ''; try { current.value = await client.finishVerification(); } catch (error) { fault.value = message(error); current.value = client.status(); } finally { busy.value = false; } }
</script>
<template>
  <section class="authenticated-stop" data-testid="browser-authenticated-stop">
    <main class="authenticated-stop-scroll">
      <h1>服务器停写核验</h1><p>由维护人员先登记本机公钥与原参与者，再连接同一轮核验。导出的身份不含私钥。</p>
      <KdlButton  data-testid="server-stop-export-identity" :disabled="busy" @click="exportIdentity">准备并导出本机核验身份</KdlButton>
      <KdlField >维护地址<KdlInput v-model="controlOrigin" :disabled="busy || current.state === 'connected'" type="url" placeholder="https://服务器主机:维护端口" data-testid="server-stop-control-origin" /></KdlField>
      <KdlField >已登记参与者编号<KdlInput v-model="participantId" :disabled="busy || current.state === 'connected'" data-testid="server-stop-participant" /></KdlField>
      <p v-if="current.state === 'connected'" class="server-stop-connected" data-testid="server-stop-connected">原轮核验连接保持中。本机原资料继续停写。</p>
      <p v-else-if="current.state === 'release-ready'" class="server-stop-connected" data-testid="server-stop-release-ready">原轮接管结果已由服务器核对，可完成本机核验。</p>
      <p v-else-if="current.state === 'completed'" class="server-stop-connected" data-testid="server-stop-completed">本机核验已完成。当前页面不启动采集或重发旧任务。</p>
      <p v-else-if="current.hold" class="server-stop-pending" data-testid="server-stop-pending">原核验尚未解除。本机继续停写，不自动重连或重发。</p>
      <p v-if="fault || current.code" class="server-stop-fault" role="alert">{{ fault || labels[current.code] || '核验连接未确认，停写状态保留。' }}</p>
      <p>本机连接只对应已登记范围。未返回设备和未纳管旧页面仍会阻断整体接管。</p>
    </main>
    <footer><KdlButton tone="blue" v-if="current.state === 'release-ready'"  data-testid="server-stop-finish" :disabled="busy" @click="finish">完成核验</KdlButton><KdlButton tone="blue" v-else  data-testid="server-stop-connect" :disabled="busy || !controlOrigin || !participantId || current.state === 'connected' || current.state === 'completed'" @click="connect(false)">{{ busy ? '正在核对原轮…' : current.hold ? '核对原连接' : '连接并保持原轮核验' }}</KdlButton><KdlButton v-if="current.hold && !['connected','release-ready','completed'].includes(current.state)"  data-testid="server-stop-recover-round" :disabled="busy || !controlOrigin || !participantId" @click="connect(true)">核对服务器恢复轮次</KdlButton><KdlButton  data-testid="server-stop-export-snapshot" :disabled="busy || !current.hold" @click="exportSnapshot">导出本轮原始备份包</KdlButton></footer>
  </section>
</template>
<style scoped>
.authenticated-stop{display:flex;flex:1;min-height:0;flex-direction:column;gap:12px}.authenticated-stop-scroll{display:flex;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;flex-direction:column;gap:12px}.authenticated-stop h1{font-size:20px;margin:0}.authenticated-stop p{font-size:12px;line-height:1.6;color:#536574;margin:0}.authenticated-stop .server-stop-connected{color:#248641}.authenticated-stop .server-stop-fault,.authenticated-stop .server-stop-pending{color:#c93430}.authenticated-stop footer{display:grid;gap:8px;flex:none}.authenticated-stop footer button{min-height:44px;width:100%}.authenticated-stop .is-blue{background:#155eef;color:white}.authenticated-stop button:disabled{opacity:.55}
</style>
