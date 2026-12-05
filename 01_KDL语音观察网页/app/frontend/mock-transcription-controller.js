import { createCaptureController } from './capture-controller.js';
import { createMockCaptureAdapter } from './mock-capture-adapter.js';

// UI fixtures only. No provider client, audio bytes or browser storage exist here.
export const transcriptionScenarios = [
  ['home', '首页 → 连续录音与入账'], ['normal', '从录音准备开始'], ['queued', '等待识别'], ['recognizing', '识别中，可继续录音'],
  ['out-of-order', '后录先返回，按顺序入账'], ['failed', '识别明确失败'], ['unknown', '结果未知，可查询'], ['expired', '原请求已过期，谨慎重试'],
  ['late', '重录与迟到结果'], ['missing', '无原音，确认手动输入'], ['short', '录音过短'], ['interrupted', '录音中断'], ['max-duration', '达到25秒上限'], ['unplayable', '原音不可播放'],
  ['offline', '断网且尚未发送'], ['disabled', '转写服务未启用'], ['old-session', '旧课堂不自动上传'], ['save-text-unknown', '文字保存结果待核对'],
  ['recovery', '模拟重开后的恢复'], ['other-page', '另一页面正在处理'], ['many', '多条记录与列表滚动'], ['ended', '全部处理后结束'],
];
export const transcriptionLabels = {
  queued: '原音已保存 · 等待识别', recognizing: '正在识别 · 可继续录音', saving: '正在保存文字…', waiting: '文字已收到 · 等待前序处理',
  archived: '已入账', failed: '识别失败 · 请处理', unknown: '识别结果待确认 · 原音已保存', expired: '原请求已过期 · 结果未知',
  querying: '正在查询原请求…', offline: '等待连接 · 原音已保存', disabled: '原音已保存 · 转写暂不可用',
  'old-session': '原音已保存 · 尚未授权转写', 'save-text-unknown': '文字保存结果待确认',
};
const texts = ['黄三第一次没有接到球。', '不是黄三失误，是蓝三没有接稳。', '黄三没有传球，不对，是蓝三没有传球。'];
const clone = value => structuredClone(value);
const stable = ['archived', 'waiting'];
const editable = ['failed', 'unknown', 'expired', 'offline', 'disabled', 'old-session', 'abnormal'];

export function createMockTranscriptionController({ scenario = 'normal', delay = 300 } = {}) {
  let alive = true, base, captureState, restored = false, recovering = false, notice = '', commitBusy = false;
  let online = scenario !== 'offline', enabled = scenario !== 'disabled';
  const jobs = new Map(), listeners = new Set(), timers = new Map();
  const stats = { submissions: 0, queries: 0, ignoredResults: 0 };
  const schedule = (fn, ms = delay) => { const timer = setTimeout(() => { timers.delete(timer); if (alive) fn(); }, ms); timers.set(timer, true); };
  const firstState = { queued: 'queued', recognizing: 'recognizing', 'out-of-order': 'recognizing', failed: 'failed', unknown: 'unknown', expired: 'expired', late: 'unknown', offline: 'offline', disabled: 'disabled', 'old-session': 'old-session', 'save-text-unknown': 'save-text-unknown', recovery: 'unknown', many: 'archived', ended: 'archived' };
  const abnormalities = { missing: 'unavailable', short: 'short', interrupted: 'interrupted', 'max-duration': 'max-duration', unplayable: 'unplayable' };
  const fixture = createMockCaptureAdapter({ scenario: abnormalities[scenario] || (scenario === 'other-page' ? 'other-page' : firstState[scenario] ? 'saved' : 'prepare'), delay });
  if (firstState[scenario]) {
    fixture.initial.captures = fixture.initial.captures.slice(0, ['out-of-order', 'recovery', 'many', 'ended'].includes(scenario) ? 2 : 1);
    if (scenario === 'many') {
      const seed = fixture.initial.captures[0];
      fixture.initial.captures = Array.from({ length: 16 }, (_, i) => { const c = clone(seed); c.id = `fixture-${i + 1}`; c.captureOrder = i + 1; c.capturedAt += i * 8000; c.attempts[0].id = `${c.id}-attempt-1`; return c; });
    }
    for (const [i, c] of fixture.initial.captures.entries()) {
      const state = scenario === 'out-of-order' && i === 1 ? 'waiting' : scenario === 'recovery' && i === 0 ? 'archived' : firstState[scenario];
      jobs.set(c.id, { state, attemptId: c.attempts.at(-1).id, generation: 1, sequence: state === 'archived' ? i + 1 : null,
        rawText: ['archived', 'waiting', 'save-text-unknown'].includes(state) ? texts[i % 3] : null, source: 'asr', missingAudio: false,
        history: state === 'failed' ? ['第1次识别：未收到有效文字'] : state === 'unknown' || state === 'expired' ? ['第1次识别：已发送，结果待确认'] : [], error: state === 'failed' ? '服务未返回有效文字。原音已保留。' : '' });
    }
  }
  if (scenario === 'other-page') fixture.initial.occupancyMessage = '此课堂正在另一页面处理，请回到该页面完成';
  const latest = c => c.attempts.at(-1);
  const getCapture = id => captureState?.captures.find(c => c.id === id);
  const blocked = () => !alive || commitBusy || recovering || captureState?.sessionBusy || captureState?.ended || captureState?.occupancy !== 'free' || captureState?.storageFault || captureState?.captures.some(c => ['recording', 'saving', 'verifying'].includes(latest(c).status));
  function snapshot() {
    const s = clone(captureState || {});
    s.captures ||= [];
    s.captures = s.captures.map(c => ({ ...c, transcription: clone(jobs.get(c.id) || { state: 'abnormal', history: [] }) }));
    s.recordCount = s.captures.filter(c => c.transcription.state === 'archived').length;
    s.pendingCount = s.captures.length - s.recordCount;
    s.recovering = s.recovering || recovering;
    s.message = notice || s.message;
    s.commitBusy = commitBusy; s.restored = restored; s.stats = clone(stats);
    return s;
  }
  function emit(options = {}) { if (alive) for (const fn of listeners) fn(snapshot(), options); }
  function archiveInOrder() {
    let sequence = 0;
    for (const c of captureState.captures) {
      const job = jobs.get(c.id);
      if (!job || !stable.includes(job.state)) break;
      sequence++;
      if (job.state === 'waiting') { job.state = 'archived'; job.sequence = sequence; job.history.push('首次原文已入账'); notice = `第 ${sequence} 条原文已入账`; }
    }
  }
  function valid(id, attemptId, generation) { const job = jobs.get(id); return alive && job?.attemptId === attemptId && job.generation === generation && !stable.includes(job.state); }
  function receive(id, attemptId, generation, text) {
    if (!valid(id, attemptId, generation)) { stats.ignoredResults++; return; }
    const job = jobs.get(id); job.state = 'saving'; job.rawText = text; emit();
    schedule(() => { if (!valid(id, attemptId, generation)) { stats.ignoredResults++; return; } job.state = 'waiting'; archiveInOrder(); emit(); }, delay * 2);
  }
  function submit(id) {
    const c = getCapture(id), job = jobs.get(id);
    if (!c || !job || !['queued', 'offline'].includes(job.state) || captureState.occupancy !== 'free' || recovering || captureState.ended) return;
    if (!enabled) { job.state = 'disabled'; emit(); return; }
    if (!online) { job.state = 'offline'; emit(); return; }
    job.state = 'recognizing'; job.history.push(`第${job.generation}次识别：已发送（模拟）`); stats.submissions++;
    const { attemptId, generation } = job; emit();
    schedule(() => receive(id, attemptId, generation, texts[(c.captureOrder - 1) % 3]), c.captureOrder % 2 ? 3400 : 1200);
  }
  base = createCaptureController({ ...fixture, policy: {
    isResolved: c => stable.includes(jobs.get(c.id)?.state),
    canRerecord: c => editable.includes(jobs.get(c.id)?.state),
  } });
  const unsubscribe = base.subscribe((s, options) => {
    captureState = s;
    if (options.clock) { emit(options); return; }
    for (const c of s.captures) {
      const a = latest(c), old = jobs.get(c.id);
      if (!old || old.attemptId !== a.id) {
        jobs.set(c.id, { state: 'abnormal', attemptId: a.id, generation: (old?.generation || 0) + 1, rawText: null, sequence: null, source: 'asr', missingAudio: false, history: old ? [...old.history, '重新录音：旧请求不再入账'] : [] });
      }
      const job = jobs.get(c.id);
      if (a.status === 'pending' && job.state === 'abnormal') { job.state = 'queued'; schedule(() => submit(c.id)); }
    }
    emit(options);
  });
  function endReason() {
    const s = snapshot();
    if (blocked()) return s.occupancy !== 'free' ? '此课堂正在另一页面处理，暂不能结束' : '正在录音、保存或恢复，暂不能结束';
    if (s.selectedId) return '请完成或取消重新录音，暂不能结束';
    return s.pendingCount ? `还有 ${s.pendingCount} 条待处理，请完成后再结束` : '';
  }
  function canBegin() { return !commitBusy && !recovering && base.canBegin(); }
  function retryRecognition(id, confirmed = false) {
    const job = jobs.get(id); if (blocked() || !job || !['failed', 'expired', 'unknown'].includes(job.state)) return false;
    if (['expired', 'unknown'].includes(job.state) && !confirmed) return false;
    job.generation++; job.rawText = null; job.state = 'queued'; job.error = ''; job.history.push('用户确认重新识别'); notice = ''; emit(); schedule(() => submit(id)); return true;
  }
  function queryResult(id) {
    const c = getCapture(id), job = jobs.get(id); if (blocked() || !c || !['unknown', 'save-text-unknown'].includes(job.state)) return false;
    const local = job.state === 'save-text-unknown'; job.state = 'querying'; stats.queries++; notice = ''; emit();
    const { attemptId, generation } = job;
    schedule(() => {
      if (!valid(id, attemptId, generation)) return;
      if (scenario === 'expired') { job.state = 'expired'; emit(); }
      else receive(id, attemptId, generation, local ? job.rawText : texts[(c.captureOrder - 1) % 3]);
    }, delay * 3);
    return true;
  }
  function submitManual(id, text, confirmedMissing) {
    const c = getCapture(id), job = jobs.get(id), a = c && latest(c);
    if (blocked() || !c || !job || !editable.includes(job.state) || !text.trim() || text.length > 2000) return false;
    if ((!a.hasAudio || !a.playable) && !confirmedMissing) return false;
    job.generation++; job.state = 'saving'; job.rawText = text; job.source = 'manual'; job.missingAudio = !a.hasAudio || !a.playable;
    job.history.push(job.missingAudio ? '用户确认无可播放原音手动输入' : '用户确认手动输入首次原文');
    commitBusy = true; notice = '正在保存手动输入…'; emit();
    schedule(() => { commitBusy = false; job.state = 'waiting'; archiveInOrder(); emit(); }, delay * 2); return true;
  }
  async function recover() {
    if (blocked() || captureState.selectedId) return;
    notice = '正在恢复本机课堂…'; recovering = true;
    for (const job of jobs.values()) {
      if (['recognizing', 'querying'].includes(job.state)) { job.generation++; job.state = 'unknown'; }
      if (job.state === 'saving') { job.generation++; job.state = 'save-text-unknown'; }
    }
    emit(); await base.recover(); if (!alive) return;
    recovering = false; restored = true; notice = '已恢复原音、文字和待处理事项；录音前请重新准备设备'; emit();
    // Query existing jobs only; never re-submit an unknown result on recovery.
    for (const [id, job] of jobs) if (['unknown', 'save-text-unknown'].includes(job.state)) queryResult(id);
  }
  function advanceFixture() {
    if (blocked()) return;
    online = true;
    if (scenario === 'disabled' || scenario === 'old-session') { notice = '此场景保持未授权状态；演示不会启用真实转写'; emit(); return; }
    for (const [id, job] of jobs) {
      if (['queued', 'offline'].includes(job.state)) submit(id);
      else if (job.state === 'recognizing') receive(id, job.attemptId, job.generation, texts[(getCapture(id).captureOrder - 1) % 3]);
    }
  }
  const api = {
    snapshot, subscribe(fn) { listeners.add(fn); fn(snapshot(), {}); return () => listeners.delete(fn); },
    prepare: () => { notice = ''; return base.prepare(); }, canBegin,
    begin: () => { if (!canBegin()) return false; notice = ''; return base.begin(); }, stop: base.stop, interrupt: base.interrupt, retry: base.retry, play: base.play,
    selectRerecord(id) { if (blocked() || !editable.includes(jobs.get(id)?.state)) return false; notice = ''; return base.selectRerecord(id); },
    cancelRerecord: base.cancelRerecord, checkOccupancy: base.checkOccupancy,
    endReason, retryRecognition, queryResult, submitManual, recover, advanceFixture,
    releaseOwner: () => { fixture.adapter.releaseFixtureOwner(); return base.checkOccupancy(); },
    simulateLate() { const [id, job] = [...jobs][0] || []; if (job) { receive(id, 'obsolete-attempt', 0, '此迟到结果不得入账'); notice = '旧请求结果已忽略，当前原文和尝试保持不变'; emit(); } },
    setSessionBusy: base.setSessionBusy, setEnded: base.setEnded,
    destroy() { alive = false; unsubscribe(); base.destroy(); for (const timer of timers.keys()) clearTimeout(timer); timers.clear(); listeners.clear(); },
  };
  return api;
}
