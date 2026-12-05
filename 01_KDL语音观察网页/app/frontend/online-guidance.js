import { element } from './components.js';
import { phaseNames } from '../fusion/guidance-prompts.mjs';
import { readingPages, taskPanels } from './online-reading-layout.js';
import { mountTaskSurface } from './screen-motion.js';

const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
export function validateGuidanceView(value, classId, memberId) {
  if (!object(value) || value.schema !== 'kdl.guidance.v1' || value.classId !== classId || value.memberId !== memberId || !object(value.state))
    throw Object.assign(Error('课堂提醒的协议或来源无法核对，未显示该结果。'), { code: 'GUIDANCE_INVALID_RESPONSE' });
  return value;
}
export function guidanceAllowsRetry(value) {
  return value?.available !== false && value?.state?.status === 'failed' && value.state.retryAllowed === true
    && (!value.job || value.job.status === 'failed' && value.job.retryAllowed === true);
}
const outcomeUnknown = value => value?.state?.status === 'outcome_unknown' || value?.job?.status === 'outcome_unknown';
function requestFailure(status, value) {
  const details = object(value?.error) ? value.error : {}, code = typeof details.code === 'string' ? details.code : 'HTTP_' + status;
  const outcome = typeof details.outcome === 'string' ? details.outcome : '';
  return Object.assign(Error(details.message || ({ UNAUTHORIZED: '登录已失效，请重新进入。', ONLINE_GUIDANCE_FORBIDDEN: '请先加入本课。',
    ONLINE_GUIDANCE_OUTCOME_UNKNOWN: '上次提醒结果尚待核对，暂不重复提交。', ONLINE_GUIDANCE_BUSY: '课堂提醒正在处理，请稍后核对。' })[code]
    || '课堂提醒暂不可用，已保存的记录不受影响。'), { status, code, outcome, automaticRetry: false,
    uncertain: status >= 500 || ['unknown', 'outcome_unknown', 'result_unknown'].includes(outcome) || /(?:OUTCOME|RESULT)_UNKNOWN/.test(code) });
}

// A compact entry keeps the observation canvas fixed; details use the same
// one-screen reading surfaces as shared evidence. Recording never moves this cue.
export function createOnlineGuidance({ classId, getCsrfToken, getClassroom, getMemberId, setPhase, isBusy, fetcher = fetch, host, acquireSound, commands }) {
  const root = element('section', { className: 'online-guidance', testId: 'online-guidance', 'aria-label': '课堂提醒' });
  const phase = element('select', { testId: 'online-guidance-phase', 'aria-label': '当前课堂阶段' });
  for (const [value, text] of Object.entries(phaseNames)) phase.append(element('option', { value, text }));
  const cue = element('button', { type: 'button', className: 'online-guidance-cue', testId: 'online-guidance-current' });
  root.append(phase, cue);
  let snapshot = null, snapshotKey = null, shown = null, error = '', fetching = false, destroyed = false, dialog = null, closingDialog = null,
    sound = null, soundArmed = false, lastAnnounced = null, requestController = null, refreshQueued = false, lastFailure = null, denied = false;
  const pendingWrites = new Map();
  const hasPending = () => commands ? commands.hasPending() : [...pendingWrites.values()].some(intent => intent.memberId === getMemberId());
  const oscillators = new Set(), soundLeases = new Set();
  const scopeKey = () => {
    const classroom = getClassroom(), memberId = getMemberId(), member = classroom.members.find(item => item.memberId === memberId);
    return JSON.stringify([classId, memberId, member?.stage, member?.observation.state,
      (classroom.assignments || []).filter(row => row.memberId === memberId).map(row => [row.studentId, row.version]).sort(),
      [...(classroom.plannedIndicatorIds || classroom.indicatorIds || [])].sort()]);
  };
  const stopSound = () => { for (const oscillator of oscillators) { try { oscillator.disconnect(); oscillator.stop(); } catch {} } oscillators.clear(); for (const lease of soundLeases) void lease.release(); soundLeases.clear(); };
  const question = value => value?.question || value?.action || '';
  const current = value => value?.state?.current ?? value?.current ?? value?.state?.fallback ?? value?.fallback ?? null;
  const identity = value => value ? JSON.stringify([question(value), value.subjectIds, value.indicatorIds, value.source_refs]) : null;
  const quiet = () => destroyed || isBusy() || document.hidden;
  function armSound() {
    soundArmed = true;
    try { const Audio = window.AudioContext || window.webkitAudioContext; if (Audio) { sound ??= new Audio(); void sound.resume().catch(() => {}); } } catch {}
  }
  async function notify() {
    if (!soundArmed || quiet() || sound?.state !== 'running') return;
    let mediaLease;
    try { mediaLease = await acquireSound?.(); if (quiet()) { await mediaLease?.release(); return; }
      const oscillator = sound.createOscillator(), volume = sound.createGain();
      volume.gain.setValueAtTime(0, sound.currentTime); volume.gain.linearRampToValueAtTime(.035, sound.currentTime + .015);
      volume.gain.exponentialRampToValueAtTime(.001, sound.currentTime + .12); oscillator.frequency.value = 660;
      oscillator.connect(volume); volume.connect(sound.destination); oscillator.start(); oscillator.stop(sound.currentTime + .14);
      if (mediaLease) soundLeases.add(mediaLease);
      oscillators.add(oscillator); oscillator.onended = () => { oscillators.delete(oscillator); oscillator.disconnect(); volume.disconnect(); soundLeases.delete(mediaLease); void mediaLease?.release(); };
    } catch { await mediaLease?.release(); }
  }
  root.addEventListener('pointerdown', armSound); root.addEventListener('keydown', armSound);
  function render() {
    if (destroyed) return;
    const classroom = getClassroom(), member = classroom.members.find(item => item.memberId === getMemberId());
    phase.disabled = cue.disabled = denied || isBusy() || fetching || member?.observation.state !== 'observing';
    if (isBusy()) {
      stopSound();
      if (snapshotKey !== scopeKey()) { shown = null; cue.textContent = '记录具体发生的事'; cue.title = cue.textContent; cue.setAttribute('aria-label', '查看课堂提醒：' + cue.textContent); }
      return;
    }
    phase.value = member?.stage || 'P0';
    const visible = snapshotKey === scopeKey() ? snapshot : null;
    shown = current(visible);
    const stageReminder = visible?.state?.stageReminder;
    const id = stageReminder?.notificationKey || identity(shown);
    if (id && id !== lastAnnounced) { if (lastAnnounced !== null) notify(); lastAnnounced = id; }
    const text = error || stageReminder?.question || question(shown) || visible?.context?.notice || '记录具体发生的事';
    cue.textContent = text; cue.title = text;
    cue.setAttribute('aria-label', '查看课堂提醒：' + text);
    root.dataset.status = error ? 'unavailable' : snapshot?.state?.status || snapshot?.status || 'basic';
  }
  async function request(action = null) {
    if (destroyed) return;
    if (fetching) { if (!action || action === 'refresh') refreshQueued = true; return; }
    const key = scopeKey(), memberId = getMemberId(), prior = pendingWrites.get(key);
    // Refreshing uncertain work is a read, never a new provider submission.
    if (hasPending() || outcomeUnknown(snapshotKey === key ? snapshot : null)) action = null;
    if (action === 'retry' && !guidanceAllowsRetry(snapshotKey === key ? snapshot : null)) {
      error = '当前状态不允许重试，请先刷新核对。'; render(); return;
    }
    const intent = action && !commands ? { memberId, body: { schema: 'kdl.guidance.v1', operationId: crypto.randomUUID(), classId, action },
      beforeJobId: snapshotKey === key ? snapshot?.job?.id : null } : null;
    if (intent) pendingWrites.set(key, intent);
    requestController = new AbortController();
    const timeout = setTimeout(() => requestController?.abort(), 15000);
    fetching = true; render();
    try {
      let response, value;
      if (commands) value = await commands.request(action, { signal: requestController.signal, isCurrent: () => !destroyed && key === scopeKey() });
      else {
      try { response = await fetcher(action ? '/api/online/guidance' : '/api/online/guidance?classId=' + classId, {
        method: action ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: requestController.signal,
        headers: { 'x-kdl-request': '1', ...(action ? { 'content-type': 'application/json', 'x-csrf-token': getCsrfToken() } : {}) },
        ...(intent ? { body: JSON.stringify(intent.body) } : {}) }); }
      catch { throw Object.assign(Error('课堂提醒连接未完成，请核对当前状态，已保存的记录不受影响。'), { status: 0, code: 'NETWORK_UNCERTAIN', outcome: 'unknown', uncertain: !!intent, automaticRetry: false }); }
      if (destroyed) return;
      if (key !== scopeKey()) { refreshQueued = true; return; }
      try { value = await response.json(); } catch { if (!response.ok) throw requestFailure(response.status, null); throw Object.assign(Error('课堂提醒响应无法核对，暂不重复提交。'), { code: 'GUIDANCE_INVALID_RESPONSE', uncertain: !!intent, automaticRetry: false }); }
      if (destroyed) return;
      if (key !== scopeKey()) { refreshQueued = true; return; }
      if (!response.ok) throw requestFailure(response.status, value);
      }
      if (destroyed) return;
      if (key !== scopeKey()) { refreshQueued = true; return; }
      validateGuidanceView(value, classId, memberId);
      const classroom = getClassroom(), member = classroom.members.find(row => row.memberId === memberId);
      if (value.context && (value.context.phase !== (member?.stage === 'P6' ? 'P5' : member?.stage) || JSON.stringify([...(value.context.scope?.subjectIds || [])].sort())
        !== JSON.stringify((classroom.assignments || []).filter(row => row.memberId === memberId).map(row => row.studentId).sort()))) return;
      snapshot = value; snapshotKey = key; denied = false; lastFailure = null;
      if (intent || prior && value.job?.id && value.job.id !== prior.beforeJobId && !outcomeUnknown(value)) pendingWrites.delete(key);
      error = hasPending() ? '上次提交结果尚待核对，已读取当前状态，暂不重复提交。' : '';
      return value;
    } catch (cause) {
      if (!destroyed && key === scopeKey()) {
        lastFailure = cause;
        if (intent && cause.status && cause.status < 500 && !cause.uncertain) pendingWrites.delete(key);
        if ([401, 403, 404].includes(cause.status)) { snapshot = shown = null; snapshotKey = null; denied = true; }
        error = cause.message || '课堂提醒暂不可用，已保存的记录不受影响。';
      }
    }
    finally { clearTimeout(timeout); fetching = false; requestController = null; render();
      if (refreshQueued && !destroyed) { refreshQueued = false; queueMicrotask(() => { void request(hasPending() ? null : 'refresh'); }); }
    }
  }
  async function close() {
    const active = dialog; if (!active) return; dialog = null; closingDialog = active;
    await active.motion.close(); active.motion.destroy(); active.element.close(); active.element.remove();
    if (closingDialog === active) closingDialog = null;
    if (!destroyed) cue.focus({ preventScroll: true });
  }
  function details() {
    if (quiet() || dialog || closingDialog) return;
    const detailKey = scopeKey();
    const stillCurrent = () => !quiet() && detailKey === scopeKey();
    if (snapshotKey !== scopeKey()) { snapshot = null; shown = null; }
    const surface = element('dialog', { className: 'online-dialog online-guidance-dialog', testId: 'online-guidance-dialog', 'aria-label': '课堂提醒详情' });
    const title = element('h2', { text: '课堂提醒' });
    const advice = element('section'), sources = element('section'), state = element('section'), modelState = element('section'), stageState = element('section');
    advice.append(readingPages([question(shown) || '记录具体发生的事', shown?.condition].filter(Boolean).join('\n'), { key: 'online-guidance-question', chars: 100 }));
    const refs = shown?.source_refs || [];
    sources.append(readingPages(refs.length ? refs.map((ref, i) => `${i + 1}.「${ref.quote}」\n来源 ${ref.record_id} · 版本 ${ref.raw_revision} · 字符 ${ref.start}–${ref.end}`).join('\n\n')
      : '当前为基础观察提示，没有新增证据来源。', { key: 'online-guidance-sources', chars: 85 }));
    const status = snapshot?.state?.status || snapshot?.status;
    const labels = { queued: '正在等待生成', running: '正在更新建议', failed: guidanceAllowsRetry(snapshot) ? '更新失败，可手动重试' : '更新失败，当前不可重新提交', outcome_unknown: '上次请求结果待核对，请勿重复提交', completed: '建议已更新', unavailable: '模型未启用，使用基础提示' };
    modelState.append(readingPages(error || labels[status] || '建议仅供选择，不改变已有记录和指标分类。', { key: 'online-guidance-status', chars: 85 }));
    const next = element('button', { type: 'button', className: 'online-button', testId: 'online-guidance-next', text: '换一条' });
    next.disabled = fetching || hasPending() || outcomeUnknown(snapshot) || ['running', 'queued', 'failed'].includes(status);
    next.onclick = () => { void close().then(() => { if (stillCurrent()) return request('next'); }); };
    modelState.append(next);
    if (guidanceAllowsRetry(snapshot) && !hasPending()) { const retry = element('button', { type: 'button', className: 'online-button', testId: 'online-guidance-retry', text: '重试生成' });
      retry.onclick = () => { void close().then(() => { if (stillCurrent()) return request('retry'); }); }; modelState.append(retry); }
    const stageReminder = snapshot?.state?.stageReminder;
    const frequency = snapshot?.state?.stageStatus?.frequency;
    stageState.append(readingPages(stageReminder?.question || (frequency?.status === 'unavailable' || frequency?.status === 'unknown'
      ? '当前无阶段切换建议。比赛频率资料未齐，课末提醒暂未确定。' : '当前无阶段切换建议。'), { key: 'online-guidance-stage-copy', chars: 85 }));
    if (stageReminder) {
      const accept = element('button', { type: 'button', className: 'online-button', testId: 'online-guidance-stage-accept', text: '切换到' + (phaseNames[stageReminder.stage] || stageReminder.stage) });
      accept.onclick = () => { void close().then(async () => {
        if (!stillCurrent()) return;
        try { await setPhase(stageReminder.stage); error = ''; await request('refresh'); }
        catch { error = '阶段尚未保存，请稍后重试。'; render(); }
      }); };
      const keep = element('button', { type: 'button', className: 'online-button', testId: 'online-guidance-stage-keep', text: '保持当前阶段' });
      keep.onclick = () => { void close().then(() => { if (stillCurrent()) return request('keep-stage'); }); };
      stageState.append(accept, keep);
    }
    state.append(taskPanels([{ label: '模型状态', node: modelState, tone: 'blue' }, { label: '阶段提醒', node: stageState, tone: 'red' }],
      { key: 'online-guidance-status-tabs', state: { index: stageReminder ? 1 : 0 } }).element);
    const tasks = taskPanels([{ label: '建议', node: advice, tone: 'green' }, { label: '依据', node: sources, tone: 'blue' }, { label: '状态', node: state, tone: 'red' }], { key: 'online-guidance-tabs', state: { index: stageReminder ? 2 : 0 } });
    const back = element('button', { type: 'button', className: 'online-button', text: '返回观察', testId: 'online-guidance-back' }); back.onclick = () => { void close(); };
    surface.append(title, tasks.element, back); host.append(surface); surface.showModal();
    dialog = { element: surface, motion: mountTaskSurface(surface, cue) };
    surface.addEventListener('cancel', event => { event.preventDefault(); void close(); });
  }
  cue.onclick = details;
  phase.onchange = async () => {
    if (quiet() || fetching) return;
    const selectedPhase = phase.value;
    fetching = true; render();
    try { await setPhase(selectedPhase); error = ''; } catch { error = '阶段尚未保存，请稍后重试。'; }
    finally { fetching = false; render(); }
    await request('refresh');
  };
  render();
  return { element: root, refresh: () => request('refresh'), read: () => request(), render, get lastError() { return lastFailure; },
    destroy() { destroyed = true; requestController?.abort(); stopSound();
      for (const active of [dialog, closingDialog]) if (active) { active.motion.destroy(); active.element.close(); active.element.remove(); }
      pendingWrites.clear(); dialog = closingDialog = null; void sound?.close().catch(() => {}); root.remove(); } };
}
