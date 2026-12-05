<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { computed, onMounted, ref } from 'vue';
import type { BrowserMaintenanceControl, BrowserMaintenanceStatus } from '../services/browser-maintenance-control.ts';
import BrowserRecoveryPanel from './BrowserRecoveryPanel.vue';
import BrowserAuthenticatedStop from './BrowserAuthenticatedStop.vue';
const props = defineProps<{ control: BrowserMaintenanceControl }>();
const state = ref<BrowserMaintenanceStatus>(), busy = ref(false), fault = ref('');
const task = ref<'stop' | 'recovery' | 'server'>('stop');
const rows = computed(() => state.value?.blockers ?? []);
const labels: Record<string, string> = {
  ORIGIN_WRITER_BUSY: '仍有页面或保存操作占用资料', ORIGIN_PARTICIPANT_UNKNOWN: '仍有参与者未完成核验',
  ORIGIN_MAINTENANCE_SCOPE_UNRECORDED: '旧版维护记录缺少核验范围，继续保持停写', UNVERIFIED_LEGACY_CLIENTS: '其他设备和未纳管旧页面尚未确认',
  ORIGIN_FENCE_LOCKS_UNAVAILABLE: '当前浏览器不支持可靠停写核验', ORIGIN_MAINTENANCE_OWNED: '另一个页面正在主持本轮维护',
  ORIGIN_MAINTENANCE_INTENT_INVALID: '维护记录无法完整读取，继续保持停写', ORIGIN_MAINTENANCE_INTENT_CHANGED: '维护记录已变化，需要重新核对',
  ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE: '本机维护记录暂时无法读取，继续保护已有资料',
  BROWSER_PROFILE_ID_INVALID: '本机身份记录需要核对', BROWSER_PROFILE_STORAGE_UNAVAILABLE: '本机身份记录暂时无法读取',
};
function writerLabel(writer: string) {
  if (writer.includes('legacy-client-runtime')) return '旧版观察页面';
  if (/interview/i.test(writer)) return '访谈资料';
  if (/task|transcri/i.test(writer)) return '转写任务';
  if (/guidance/i.test(writer)) return '课堂提醒';
  if (/observation|session|portal/i.test(writer)) return '课堂资料';
  return writer.startsWith('legacy/') ? '旧版资料页面' : '待核对设备或页面';
}
async function refresh() { state.value = await props.control.status(); }
async function verify() {
  if (busy.value) return; busy.value = true; fault.value = '';
  try { state.value = await props.control.verifyLocalStop(); }
  catch (error) { fault.value = error && typeof error === 'object' && 'code' in error ? labels[String(error.code)] ?? '本轮核验尚未完成，资料保持原样。' : '本轮核验尚未完成，资料保持原样。'; await refresh(); }
  finally { busy.value = false; }
}
async function download() {
  await refresh(); if (!state.value) return;
  const blob = new Blob([JSON.stringify({ schema: 'kdl.browser-maintenance-report.v1', generatedAt: new Date().toISOString(), status: state.value,
    scope: 'this-browser-profile-only', isLiveProof: false, wholeSystemConsistency: false }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url; anchor.download = 'kdl-local-maintenance-report.json'; anchor.click(); URL.revokeObjectURL(url);
}
onMounted(refresh);
</script>

<template>
  <section class="browser-maintenance" data-testid="browser-maintenance" aria-labelledby="maintenance-title">
    <header><strong class="maintenance-brand">KDL · 资料保护</strong><span class="maintenance-badge">维护中</span></header>
    <nav class="maintenance-tasks" aria-label="资料保护任务"><KdlButton  :aria-pressed="task === 'stop'" data-testid="maintenance-task-stop" @click="task = 'stop'">本机核验</KdlButton><KdlButton  :aria-pressed="task === 'recovery'" data-testid="maintenance-task-recovery" @click="task = 'recovery'">备份演练</KdlButton><KdlButton  :aria-pressed="task === 'server'" data-testid="maintenance-task-server" @click="task = 'server'">服务器核验</KdlButton></nav>
    <BrowserRecoveryPanel v-if="task === 'recovery'" />
    <BrowserAuthenticatedStop v-else-if="task === 'server'" />
    <template v-else>
    <div class="maintenance-heading"><h1 id="maintenance-title">本机已暂停新增操作</h1><p>保留已有资料和原操作。本页只核验本机，不会开始录音、补传或转写。</p></div>
    <div class="maintenance-checks" aria-live="polite">
      <p v-if="state?.localVerified" class="maintenance-verified" data-testid="maintenance-local-verified">本机已纳管写入已完成核验，继续保持停写。</p>
      <template v-else><h2>待核对事项<span v-if="rows.length"> · {{ rows.length }} 项</span></h2><ul v-if="rows.length" aria-label="待核对事项" data-testid="maintenance-blockers"><li v-for="(item, index) in rows" :key="item.code + index"><span>{{ labels[item.code] ?? '有保存状态尚未确认，需要继续核对' }}</span><small v-if="item.writer">{{ writerLabel(item.writer) }}</small></li></ul><p v-else>等待显式核验当前页面的保存与占用情况。</p></template>
    </div>
    <p class="maintenance-boundary">其他手机、离线设备和外部程序仍需分别核验。本机报告不代表全系统已停止写入。</p>
    <p v-if="fault" class="maintenance-fault" role="alert">{{ fault }}</p>
    <footer><KdlButton tone="blue"  data-testid="maintenance-verify" :disabled="busy" @click="verify">{{ busy ? '正在核验…' : '核验本机停写' }}</KdlButton><KdlButton  data-testid="maintenance-report" :disabled="busy || !state" @click="download">导出本机核验报告</KdlButton></footer>
    </template>
  </section>
</template>

<style scoped>
.browser-maintenance{box-sizing:border-box;height:100%;min-height:0;padding:20px 18px;display:flex;flex-direction:column;gap:14px;background:#f7f9f8;color:#162a3b;overflow:hidden;font-size:14px}.browser-maintenance header{display:flex;align-items:center;justify-content:space-between}.maintenance-brand{color:#248641}.maintenance-badge{color:#c93430;font-weight:700}.maintenance-heading h1{font-size:21px;margin:8px 0}.maintenance-heading p,.maintenance-boundary{line-height:1.55;margin:0;color:#536574}.maintenance-checks{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px}.maintenance-checks h2{font-size:15px;margin:0}.maintenance-checks h2 span{font-size:12px;font-weight:400;color:#657483}.maintenance-checks ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}.maintenance-checks li{flex-shrink:0;border-left:3px solid #c93430;background:white;padding:10px 12px;border-radius:10px;line-height:1.45}.maintenance-checks small{display:block;margin-top:4px;font-size:12px;color:#657483}.maintenance-verified{color:#248641;line-height:1.6;margin:0}.maintenance-boundary{font-size:12px}.maintenance-fault{color:#c93430;font-size:12px;margin:0}.browser-maintenance footer{display:grid;gap:8px}.browser-maintenance footer button{width:100%;min-height:44px}.browser-maintenance footer .is-blue{background:#155eef;color:white}.browser-maintenance button:disabled{opacity:.55}
@media(max-height:650px){.browser-maintenance{padding:12px;gap:8px;font-size:12px}.maintenance-heading h1{font-size:18px;margin:3px 0}.maintenance-checks li{padding:7px 10px}.browser-maintenance footer button{min-height:37px}}
</style>
<style scoped>.maintenance-tasks{display:flex;gap:8px;flex:none}.maintenance-tasks button{flex:1;min-height:38px;font-size:13px}.maintenance-tasks button[aria-pressed=true]{background:#e6f0f6;color:#155eef;border-color:#c9dced}</style>
