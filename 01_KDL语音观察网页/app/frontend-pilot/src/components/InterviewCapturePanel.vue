<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { computed } from 'vue';
import type { InterviewCaptureAction, InterviewCaptureView } from '../services/interview-surfaces.ts';
import { localInterviewClock } from '../local-interview.ts';
const props = defineProps<InterviewCaptureView & { layout?: 'card' | 'timeline' }>(), emit = defineEmits<{ action: [name: InterviewCaptureAction] }>();
const phase = computed(() => props.capture?.phase ?? props.session?.status ?? 'idle');
const recording = computed(() => phase.value === 'recording');
const starting = computed(() => phase.value === 'starting');
const settling = computed(() => ['saving', 'pausing', 'stopping'].includes(phase.value));
// A queued chunk is normal while its transaction commits. Recovery controls
// belong to an actual failure or a retained, inactive capture.
const recovery = computed(() => !!props.capture?.canRetrySave && (!recording.value && !settling.value
  || !!props.capture.error || props.capture.liveTranscription?.status === 'unknown' && props.capture.liveTranscription.canRetrySave));
const ended = computed(() => ['stopped', 'completed'].includes(phase.value) || props.session?.status === 'stopped');
const hasSegments = computed(() => !!props.session?.segments.length);
const readOnlyNote = computed(() => props.capture?.error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE' ? '旧访谈仅供查看；原音仍可回听或导出，新建访谈可继续记录。' : '');
const diagnosticText = computed(() => {
  const value = props.capture?.failureDiagnostic; if (!value) return '';
  const stages = { audio_hash: '原音读取校验', audio_write: '原音写入', audio_readback: '原音读回', session_write: '访谈记录写入', session_readback: '访谈记录读回', capture_finalize: '录音收尾' };
  return '失败环节：' + stages[value.stage] + ' · ' + (value.nativeName || value.code);
});
const failureText = computed(() => {
  const value = props.error || props.capture?.error || '';
  if (!/^[A-Z][A-Z0-9_]+$/.test(value)) return value;
  if (value === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE') return '旧访谈转写音频无法读取。已保存原音已核验，可回听或导出；请新建访谈继续记录。原记录保留。';
  if (value.includes('LOCKS_UNAVAILABLE')) return '当前浏览器不能安全协调录音设备，可先查看或导出已有原音。';
  if (value.includes('OWNED') || value.includes('BUSY')) return '设备或访谈正被其他操作占用，请先完成原页面的操作。';
  if (value === 'INTERVIEW_STORAGE_QUOTA') return '本机存储空间不足。请保留此页，先导出尚未保存的原音，再释放空间并重试保存。';
  if (value === 'INTERVIEW_PAGE_HIDDEN' || value.includes('INTERRUPTED') || value === 'INTERVIEW_MICROPHONE_ENDED') return '录音已中断，已保存部分保留。请核对后点击继续录音。';
  if (value.includes('STORAGE') || value.includes('SAVE') || value.includes('READBACK')) return '原音尚未确认保存。请保留此页，重试保存或导出尚未保存原音。';
  return '录音或保存状态仍待核对。已有原音保留，请先重试保存或返回原页面核对。';
});
const label = computed(() => ({ idle: '准备访谈', ready: '准备访谈', starting: '正在准备麦克风', recording: '正在录音', paused: '已暂停', interrupted: '中断待恢复', saving: '正在保存', pausing: '正在暂停', stopping: '正在保存', stopped: '访谈已结束', completed: '访谈已结束', save_failed: '保存待处理' } as Record<string,string>)[phase.value] ?? '状态待核对');
const note = computed(() => recovery.value && props.capture?.pendingCount ? '有原音等待保存，请保留此页面并重试。' : settling.value ? '正在保存原音，请稍候。' : recording.value ? '原音持续保存到本机；暂停后可继续同一次访谈。' : phase.value === 'interrupted' ? '已恢复已保存部分；中断尾音待核对，继续录音需主动点击。' : ended.value ? '本次访谈已保存；可回听或新建访谈。' : !props.canRecord ? '本次观察已完成，可回听与整理已有访谈。' : '原音保存与访谈结束分别记录；可回听核对。');
// Do not flip a persistent status for the normal 200 ms write queue.
const savedLabel = computed(() => starting.value ? '请等到显示「录音中」再说话' : recovery.value || props.capture?.error ? '原音待核对' : recording.value ? '原音持续保存' : settling.value || props.capture?.pendingCount ? '原音保存中' : (props.capture?.savedChunkCount ?? props.session?.chunkCount ?? 0) > 0 ? '本机原音已保存' : '原音保存在本机');
</script>
<template><section class="interview-recorder-card" :class="{'timeline-recorder':layout==='timeline'}" :data-phase="phase" data-testid="interview-recorder" data-interview-capture-owner="vue" aria-label="访谈录音"><div class="interview-recorder-summary"><p class="interview-status" data-testid="interview-status" role="status" :data-saved-chunks="capture?.savedChunkCount??0">{{layout==='timeline'&&recording?'录音中':label}}</p><p class="interview-timer" data-testid="interview-timer" aria-label="录音时长">{{layout==='timeline'?localInterviewClock(capture?.durationMs??session?.durationMs).padStart(5,'0'):localInterviewClock(capture?.durationMs??session?.durationMs)}}</p><span v-if="layout==='timeline'" class="timeline-save-label" :data-attention="recovery||!!capture?.error">{{savedLabel}}</span></div><div class="interview-controls">
<KdlButton v-if="starting" tone="blue" priority="primary" data-testid="interview-starting" disabled aria-busy="true">正在准备麦克风…</KdlButton>
<KdlButton v-if="!starting&&!recording&&!settling&&!ended&&!hasSegments" tone="red" priority="primary" data-testid="interview-start" :disabled="busy||!canRecord||!!capture?.readOnly||!!capture?.pendingCount||!!capture?.canRetrySave" @click="emit('action','start')">{{layout==='timeline'?'开始访谈':'开始'}}</KdlButton>
<KdlButton v-if="recording" tone="blue" data-testid="interview-pause" :disabled="busy" @click="emit('action','pause')"><span v-if="layout==='timeline'" aria-hidden="true">Ⅱ</span> 暂停</KdlButton>
<KdlButton v-if="!starting&&!recording&&!settling&&!ended&&hasSegments" tone="red" priority="primary" data-testid="interview-resume" :disabled="busy||!canRecord||!!capture?.readOnly||!!capture?.pendingCount||!!capture?.canRetrySave" @click="emit('action','resume')">{{layout==='timeline'?'继续访谈':'继续'}}</KdlButton>
<KdlButton v-if="!ended&&hasSegments&&!capture?.readOnly" tone="neutral" data-testid="interview-stop" :disabled="busy||settling" :aria-label="layout==='timeline'?'结束访谈并保存原音':undefined" @click="emit('action','stop')"><span v-if="layout==='timeline'" aria-hidden="true">■</span> {{layout==='timeline'?'结束访谈':'停止并保存'}}</KdlButton>
<KdlButton v-if="recovery"  data-testid="interview-retry-save" :disabled="busy||settling" @click="emit('action','retrySave')">重试保存</KdlButton>
<KdlButton v-if="recovery&&capture?.pendingCount"  data-testid="interview-export-pending" :disabled="busy" @click="emit('action','exportPending')">导出尚未保存原音</KdlButton></div>
<p v-if="layout!=='timeline'||readOnlyNote||recovery||phase==='interrupted'||ended||!canRecord" class="interview-muted interview-save-state">{{readOnlyNote||note}}</p><p v-if="failureText" class="interview-error" role="alert">{{failureText}}<small v-if="diagnosticText" class="interview-failure-diagnostic" data-testid="interview-failure-diagnostic">{{diagnosticText}}</small></p></section></template>
<style scoped>
.interview-recorder-card{grid-template-columns:minmax(70px,1fr) minmax(0,2fr)}
.interview-controls{min-width:0;max-width:210px;justify-self:end;flex-wrap:wrap}
.interview-error{grid-column:1/-1;overflow-wrap:anywhere}
.interview-failure-diagnostic{display:block;margin-top:4px;font-size:11px}
.timeline-recorder{display:contents}
.timeline-recorder .interview-recorder-summary{order:2;display:flex;flex-direction:row;align-items:center;gap:12px;min-height:46px;border-bottom:1px solid #dce1e5;margin:0 0 12px;flex:none}
.timeline-recorder .interview-status{display:flex;align-items:center;gap:5px;margin:0;color:#c93430;font-size:12px;white-space:nowrap}
.timeline-recorder .interview-status::before{content:'';width:6px;height:6px;background:currentColor;border-radius:50%}
.timeline-recorder .interview-timer{font-size:22px;font-weight:650;letter-spacing:.4px;font-variant-numeric:tabular-nums;line-height:1.3;margin:0;color:#18232d}
.timeline-save-label{margin-left:auto;font-size:11px;color:#248641;text-align:right}.timeline-save-label[data-attention=true]{color:#c93430}
.timeline-recorder .interview-controls{order:8;display:grid;grid-template-columns:1.15fr 1fr;gap:10px;max-width:none;width:100%;margin:0;padding:12px 0 max(8px,env(safe-area-inset-bottom));flex:none}
.timeline-recorder .interview-controls>button{min-height:48px;border-radius:14px;font-size:14px}
.timeline-recorder .interview-controls>button[data-testid=interview-start],.timeline-recorder .interview-controls>button[data-testid=interview-resume],.timeline-recorder .interview-controls>button[data-testid=interview-pause]{background:#155eef;color:#fff;border-color:#155eef}
.timeline-recorder .interview-controls>button[data-testid=interview-start],.timeline-recorder .interview-controls>button[data-testid=interview-starting]:only-child{grid-column:1/-1}
.timeline-recorder .interview-controls>button[data-testid=interview-stop]{color:#c93430;border:1px solid #edbeba;background:#fff}
.timeline-recorder .interview-save-state,.timeline-recorder .interview-error{order:3;flex:none;margin:0 0 8px;font-size:12px;line-height:1.5;max-height:100px;overflow:auto}
@media(max-height:650px){.timeline-recorder .interview-recorder-summary{min-height:36px;margin-bottom:6px}.timeline-recorder .interview-controls{padding-top:6px}.timeline-recorder .interview-error{max-height:70px}}
</style>

<style scoped>.timeline-recorder:not([data-phase=recording]):not([data-phase=starting]) .interview-status{color:#73858d}.timeline-recorder[data-phase=recording] .interview-status::before{animation:record-breathe 1.8s ease-in-out infinite}@keyframes record-breathe{50%{box-shadow:0 0 0 5px #c9343010}}@media(prefers-reduced-motion:reduce){.interview-status::before{animation:none!important}}</style>
