<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { computed, onMounted, ref } from 'vue';
import { inspectBrowserRecovery, restoreBrowserRecovery, verifyBrowserRecovery, listBrowserRecoveryManifests } from '../services/browser-isolated-recovery.ts';
import type { BrowserRecoveryPlan, BrowserRecoveryManifest } from '../services/browser-isolated-recovery.ts';
const input = ref<HTMLInputElement>(), busy = ref(false), fault = ref(''), plan = ref<BrowserRecoveryPlan>(), manifest = ref<BrowserRecoveryManifest>();
const history = ref<BrowserRecoveryManifest[]>([]), sourceReady = ref(false), verifiedThisVisit = ref(false);
let bytes: Uint8Array<ArrayBuffer> | undefined, operationId = '';
const result = computed(() => manifest.value?.status === 'VERIFIED' ? verifiedThisVisit.value ? '隔离副本已完成读回核对' : '已有隔离副本，需重新读回核对' : manifest.value?.status === 'FAILED' ? '演练未完成，已创建的隔离资料保留' : manifest.value ? '先前演练尚未确认完成，资料保留' : '先检查备份，再创建隔离副本');
const labels: Record<string, string> = { BROWSER_RECOVERY_FILE_INVALID: '文件无法读取，请重新选择原备份。', BROWSER_RECOVERY_FILE_HASH_MISMATCH: '文件内容已经变化，未开始恢复。',
  BROWSER_RECOVERY_TARGET_EXISTS: '隔离位置已存在，未覆盖任何资料。', BROWSER_RECOVERY_TARGET_ABORTED: '隔离副本未能完整保存，已有部分保留供核对。',
  BROWSER_RECOVERY_READBACK_MISMATCH: '隔离副本与备份不一致，请保留当前资料继续核对。', BROWSER_RECOVERY_INCOMPLETE: '演练尚未完成，不能当作已恢复。',
  BROWSER_RECOVERY_OPERATION_CONFLICT: '本次操作与先前文件不一致，未覆盖原演练。', BROWSER_RECOVERY_PLATFORM_UNAVAILABLE: '当前浏览器无法可靠完成隔离演练。' };
function errorMessage(error: unknown) { const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''; return labels[code] ?? '备份尚未通过完整检查，原资料保持原样。'; }
async function selected() {
  if (busy.value) return; const file = input.value?.files?.[0]; if (!file) return;
  busy.value = true; fault.value = ''; plan.value = undefined; manifest.value = undefined; bytes = undefined; operationId = ''; sourceReady.value = false; verifiedThisVisit.value = false;
  try { const chosen = new Uint8Array(await file.arrayBuffer()), checked = await inspectBrowserRecovery(chosen); bytes = chosen; plan.value = checked; sourceReady.value = true;
    history.value = await listBrowserRecoveryManifests();
    manifest.value = history.value.filter(row => row.plan.sourceFileSha256 === checked.sourceFileSha256).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    operationId = manifest.value?.operationId ?? 'browser-rehearsal-' + crypto.randomUUID(); }
  catch (error) { bytes = undefined; sourceReady.value = false; plan.value = undefined; fault.value = errorMessage(error); }
  finally { busy.value = false; }
}
async function restore() {
  if (busy.value || !bytes || !plan.value || !operationId) return; busy.value = true; fault.value = '';
  try { manifest.value = await restoreBrowserRecovery(bytes, { operationId, expectedFileSha256: plan.value.sourceFileSha256 }); verifiedThisVisit.value = manifest.value.status === 'VERIFIED'; history.value = await listBrowserRecoveryManifests(); }
  catch (error) { if (error && typeof error === 'object' && 'manifest' in error) manifest.value = error.manifest as BrowserRecoveryManifest; fault.value = errorMessage(error); }
  finally { busy.value = false; }
}
async function verify() {
  if (busy.value || !bytes || !manifest.value) return; busy.value = true; fault.value = ''; verifiedThisVisit.value = false;
  try { manifest.value = await verifyBrowserRecovery(bytes, { operationId, expectedFileSha256: plan.value!.sourceFileSha256 }); verifiedThisVisit.value = true; }
  catch (error) { fault.value = errorMessage(error); } finally { busy.value = false; }
}
function download() {
  if (!plan.value) return;
  const report = { schema: 'kdl.browser-recovery-report.v1', plan: plan.value,
    manifest: manifest.value ? { ...manifest.value, metadataArchive: manifest.value.metadataArchive.map(({ key, sha256 }) => ({ key, sha256 })) } : null,
    verifiedThisVisit: verifiedThisVisit.value, sourceAuthenticated: false, remoteVerified: false, automaticReplay: false, productionSelected: false };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })), link = document.createElement('a');
  link.href = url; link.download = 'kdl-isolated-recovery-report.json'; link.click(); URL.revokeObjectURL(url);
}
function newAttempt() { if (busy.value || !sourceReady.value) return; manifest.value = undefined; operationId = 'browser-rehearsal-' + crypto.randomUUID(); verifiedThisVisit.value = false; fault.value = ''; }
function showRecord(row: BrowserRecoveryManifest) { if (busy.value) return; manifest.value = row; plan.value = row.plan; bytes = undefined; sourceReady.value = false; operationId = row.operationId; verifiedThisVisit.value = false; }
onMounted(async () => { try { history.value = await listBrowserRecoveryManifests(); } catch (error) { fault.value = errorMessage(error); } });
</script>
<template>
  <section class="recovery-panel" data-testid="browser-recovery-panel">
    <div class="recovery-scroll">
      <h1>检查备份与恢复演练</h1><p class="recovery-caption">只在本机新建隔离副本，原课堂、录音和保存状态保持原样。</p>
      <label class="recovery-file">选择原备份文件<input ref="input" type="file" accept=".json,application/json" :disabled="busy" data-testid="recovery-file" @change="selected"></label>
      <section v-if="history.length" class="recovery-history" aria-label="已有演练记录" data-testid="recovery-history"><h2>已有演练记录</h2><KdlButton v-for="(row, index) in history" :key="row.operationId"  :disabled="busy" data-testid="recovery-history-item" @click="showRecord(row)">演练 {{ index + 1 }} · {{ row.status === 'VERIFIED' ? '曾完成核对' : '尚未完成' }}</KdlButton></section>
      <p v-if="busy" role="status">正在核对，请保留此页…</p>
      <template v-if="plan"><article class="recovery-summary" :data-state="manifest?.status === 'FAILED' ? 'failed' : verifiedThisVisit ? 'verified' : 'pending'"><strong data-testid="recovery-summary">{{ result }}</strong><dl><div><dt>已收录资料库</dt><dd>{{ plan.databases.length }} 个</dd></div><div><dt>未收录资料库</dt><dd data-testid="recovery-missing">{{ plan.missing.length }} 个</dd></div><div><dt>首文保存记录</dt><dd>{{ plan.firstTextReceipts }} 条</dd></div><div><dt>未决任务与命令</dt><dd data-testid="recovery-unresolved">{{ plan.unresolvedTasks + plan.unresolvedCommands }} 项</dd></div></dl></article>
      <p v-if="plan.missing.length" class="recovery-notice">这份备份未包含全部资料库，演练只检查已收录部分。</p>
      <p v-if="plan.unresolvedTasks || plan.unresolvedCommands" class="recovery-notice">未决记录按原状态保留，不重新提交或转写。</p>
      <p v-if="manifest && !sourceReady" class="recovery-caption">请选择对应的原备份文件，再读回核对已有隔离副本。</p>
      <KdlButton v-if="manifest && sourceReady"  :disabled="busy" data-testid="recovery-new-attempt" @click="newAttempt">另建一次隔离演练</KdlButton>
      <KdlButton  data-testid="recovery-export" :disabled="busy" @click="download">导出演练报告</KdlButton></template>
      <p v-if="fault" class="recovery-fault" role="alert" data-testid="recovery-error">{{ fault }}</p>
    </div>
    <p class="recovery-caption recovery-boundary">隔离副本不会接管课堂，也不表示其他设备已停写。设备身份、采集占用和麦克风设置不会启用。</p>
    <footer><KdlButton tone="blue"  data-testid="recovery-restore" :disabled="busy || !plan || !sourceReady || !!manifest" @click="restore">创建隔离副本</KdlButton><KdlButton  data-testid="recovery-verify" :disabled="busy || !sourceReady || manifest?.status !== 'VERIFIED'" @click="verify">重新读回核对</KdlButton></footer>
  </section>
</template>
<style scoped>
.recovery-panel{display:flex;flex:1;min-height:0;flex-direction:column;gap:12px}.recovery-scroll{display:flex;flex:1;min-height:0;flex-direction:column;gap:12px;overflow:auto;overscroll-behavior:contain}.recovery-scroll h1{font-size:20px;margin:2px 0}.recovery-caption{font-size:12px;line-height:1.6;color:#536574;margin:0}.recovery-file{display:flex;flex-direction:column;gap:8px;font-size:14px;font-weight:600}.recovery-file input{max-width:100%;font:inherit;font-size:12px}.recovery-summary{background:white;border:1px solid #dce4ea;border-radius:14px;padding:12px}.recovery-summary strong{color:#248641;font-size:14px}.recovery-summary dl{display:grid;gap:8px;margin:12px 0 0;font-size:12px}.recovery-summary dl div{display:flex;justify-content:space-between;gap:10px}.recovery-summary dd{margin:0}.recovery-notice,.recovery-fault{font-size:12px;line-height:1.5;margin:0;color:#c93430}.recovery-panel footer{display:grid;gap:8px;flex:none}.recovery-panel footer button{width:100%;min-height:44px}.recovery-panel .is-blue{background:#155eef;color:white}.recovery-panel button:disabled{opacity:.55}.recovery-boundary{flex:none}
</style>
<style scoped>.recovery-history{display:flex;flex-direction:column;gap:8px}.recovery-history h2{font-size:14px;margin:0}.recovery-history button{text-align:left;font-size:12px}.recovery-summary[data-state=pending] strong{color:#155eef}.recovery-summary[data-state=failed] strong{color:#c93430}</style>
