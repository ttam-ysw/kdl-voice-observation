import { element } from './components.js';

export const captureLabels = { recording: '正在录音', saving: '正在保存原音…', verifying: '正在核对原音…', pending: '原音已保存 · 待转写', short: '录音过短 · 需重新录音', interrupted: '录音中断 · 需处理', 'max-duration': '达到单条时长上限 · 需复核', unavailable: '未取得原音', unplayable: '音频无法播放 · 需处理', 'save-error': '原音尚未保存', unconfirmed: '保存结果待确认' };
const seconds = ms => `${(ms / 1000).toFixed(1)} 秒`;
const durationText = ms => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const clock = ms => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
const makeButton = (text, id, fn, cls = 'obs-secondary-button') => { const b = element('button', { text, type: 'button', className: `obs-button ${cls}`, testId: id, 'data-press': 'normal' }); b.addEventListener('click', fn); return b; };

/** Shared audio UI: effects come from the supplied controller, never from the DOM. */
export function createCaptureView({ controller, context, shell, list, summary, contextLabel, undo, redo, end, recorder, recordButton, recordText, recordingLabel, recorderHelp, foot, recordViewport, animateNew, playbackButton, updatePlaybackButton, announce, beforeBeginCapture = () => true }) {
  const cards = new Map();
  let state, pointer = null, heldKey = null, lastMessage = '', previousCount = 0, previousRecording = false, followThroughSave = false;
  shell.classList.add('audio-observation'); foot.hidden = true; undo.disabled = redo.disabled = true;
  const feedback = element('p', { className: 'capture-feedback', testId: 'capture-feedback', tabindex: '0' });
  const secondary = element('div', { className: 'capture-secondary' });
  const cancel = makeButton('取消重录', 'cancel-rerecord', () => controller.cancelRerecord());
  const recheck = makeButton('重新检查', 'capture-recheck', () => state.occupancy !== 'free' ? controller.checkOccupancy() : controller.recover());
  secondary.append(cancel, recheck); recorder.append(feedback, secondary);
  const empty = element('div', { className: 'obs-empty', testId: 'capture-empty' });
  empty.append(element('h2', { text: '等待第一条观察' }), element('p', { text: '准备好后，按住下方按钮记录一条观察。' }));
  function row(c, a) {
    const root = element('div', { className: 'capture-attempt', 'data-attempt-id': a.id });
    const info = element('p', { className: 'capture-attempt-info' });
    const status = element('p', { className: 'obs-pending-title', 'data-attempt-status': '' });
    const controls = element('div', { className: 'obs-pending-actions capture-actions' });
    const play = playbackButton({ id: a.id }, () => controller.play(c.id, a.id));
    play.dataset.testid = `audio-play-${a.id}`;
    const player = element('div', { className: 'obs-player' });
    const track = element('div', { className: 'obs-play-track', role: 'progressbar', 'aria-label': `音频片段 ${c.captureOrder} 原音播放进度`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' });
    const fill = element('span', { className: 'obs-play-fill' });
    const duration = element('span', { className: 'obs-duration', text: durationText(a.durationMs) });
    track.append(fill); player.append(play, track, duration);
    const playbackStatus = element('span', { className: 'capture-playback-state' });
    const retry = makeButton('重试保存', `audio-retry-${a.id}`, () => controller.retry(c.id), 'obs-primary-button');
    const redo = makeButton('重新录音', `audio-rerecord-${a.id}`, () => { if (controller.selectRerecord(c.id)) recordButton.focus({ preventScroll: true }); });
    const note = element('p', { className: 'capture-attempt-note' });
    controls.append(playbackStatus, retry, redo); root.append(info, status, player, controls, note);
    return { root, info, status, controls, player, track, fill, duration, play, playbackStatus, retry, redo, note };
  }
  function card(c) {
    const root = element('article', { className: 'obs-pending-card audio-capture-card', 'data-motion-key': c.captureOrder, 'data-capture-id': c.id, testId: `audio-capture-${c.captureOrder}`, tabindex: '-1' });
    const body = element('div', { className: 'obs-pending-content' });
    const heading = element('strong', { className: 'obs-pending-meta', text: `音频片段 ${c.captureOrder} · ${clock(c.capturedAt)}` });
    const current = element('div');
    const history = element('details', { className: 'capture-history' });
    const toggle = element('summary', { text: '查看录音尝试' }); history.append(toggle);
    body.append(heading, current, history); root.append(body);
    return { root, current, history, rows: new Map() };
  }
  function render(next = controller.snapshot(), options = {}) {
    state = next;
    const active = state.captures.find(c => c.id === state.activeId)?.attempts.at(-1);
    const recording = active?.status === 'recording';
    recordingLabel.hidden = !recording;
    if (recording) recordingLabel.textContent = `录音中 · ${seconds(active.durationMs)}`;
    if (options.clock) return;
    const busy = state.captures.some(c => ['recording', 'saving', 'verifying'].includes(c.attempts.at(-1).status));
    const hardLock = state.ended || state.sessionBusy || state.recovering || state.storageFault || state.occupancy !== 'free';
    const preparing = ['requesting', 'checking'].includes(state.readiness);
    shell.dataset.state = recording ? 'recording' : active?.status || state.readiness;
    contextLabel.textContent = `${context.observer} · ${context.target}`;
    summary.textContent = `记录 0 · 待处理音频 ${state.captures.length}`;
    summary.dataset.pendingCount = state.captures.length;
    recorder.dataset.recording = String(recording);
    recordButton.disabled = hardLock || preparing || (!recording && (busy || (state.readiness === 'ready' && !controller.canBegin())));
    recordButton.setAttribute('aria-pressed', String(recording));
    recordText.textContent = state.recovering ? '正在恢复…' : hardLock ? '暂不可录音' : preparing ? '正在准备…' : state.starting ? '正在开始录音…' : state.readiness !== 'ready' ? (state.readiness === 'not_checked' ? '准备录音' : '重新准备') : active?.status === 'saving' ? '原音保存中…' : active?.status === 'verifying' ? '正在核对…' : state.selectedId ? '按住重新录音' : !recording && !controller.canBegin() ? '请先处理片段' : '按住说话';
    if (state.starting && !hardLock) recordButton.disabled = false;
    recordButton.setAttribute('aria-label', state.readiness === 'ready' ? '按住说话，松开结束' : recordText.textContent);
    recorderHelp.textContent = recording ? '' : state.readiness !== 'ready' ? '准备时将短暂检查麦克风，检查音频不计入观察。' : state.selectedId ? `为音频片段 ${state.captures.find(c => c.id === state.selectedId)?.captureOrder} 重新录音` : '文字转写将在后续开放';
    recorderHelp.hidden = hardLock;
    const reason = controller.endReason();
    // Keep the unavailable reason reachable to keyboard and assistive technology.
    end.disabled = state.ended; end.setAttribute('aria-disabled', String(!!reason || state.ended)); end.title = reason;
    end.setAttribute('aria-describedby', 'capture-end-reason');
    feedback.id = 'capture-end-reason';
    feedback.textContent = state.storageFault ? '本机原音数据不完整，暂时无法继续' : state.occupancy === 'other' ? state.occupancyMessage || '此课堂正在另一页面录音或保存，请回到该页面完成' : state.occupancy === 'unknown' ? state.occupancyMessage || '正在确认课堂占用状态，暂不可录音或恢复' : state.message || reason;
    feedback.dataset.tone = state.storageFault || state.occupancy !== 'free' ? 'error' : 'info';
    feedback.hidden = !state.storageFault && state.occupancy === 'free' && !state.recovering && (['录音开始', '录音准备完成，请重新按住按钮说话', '原音已保存，等待转写；可继续录下一条', '播放结束', '播放已暂停'].includes(state.message) || !state.message);
    cancel.hidden = !state.selectedId || busy; recheck.hidden = !state.storageFault && state.occupancy === 'free'; recheck.disabled = state.recovering;
    secondary.hidden = cancel.hidden && recheck.hidden;
    const focus = document.activeElement, focusId = focus?.dataset?.testid;
    const scroll = list.scrollTop;
    const visibleCaptures = state.captures.filter(c => c.attempts.length > 1 || c.attempts.at(-1).status !== 'recording');
    if (!visibleCaptures.length) { if (!empty.isConnected) list.replaceChildren(empty); }
    else {
      empty.remove();
      for (const c of visibleCaptures) {
        let view = cards.get(c.id);
        if (!view) { view = card(c); cards.set(c.id, view); list.append(view.root); if (previousCount && !state.recovering) animateNew(view.root); }
        const last = c.attempts.at(-1);
        view.root.dataset.captureStatus = last.status;
        view.root.classList.toggle('obs-pending-card--error', ['save-error', 'unconfirmed'].includes(last.status));
        view.history.hidden = c.attempts.length < 2;
        for (const [index, a] of c.attempts.entries()) {
          let r = view.rows.get(a.id); if (!r) { r = row(c, a); view.rows.set(a.id, r); }
          const target = a === last ? view.current : view.history;
          if (r.root.parentElement !== target) target.append(r.root);
          r.info.textContent = `${c.attempts.length > 1 ? `第 ${index + 1} 次 · ` : ''}${seconds(a.durationMs)}${a !== last ? ` · ${clock(a.capturedAt)}` : ''}`;
          r.status.textContent = captureLabels[a.status] || '等待处理'; r.status.dataset.attemptStatus = a.status;
          const persisted = a.hasAudio && !['recording', 'saving', 'verifying', 'unconfirmed', 'save-error'].includes(a.status);
          r.play.hidden = !persisted || !a.playable; r.play.disabled = busy || hardLock;
          r.player.hidden = r.play.hidden;
          const p = state.playback?.attemptId === a.id ? state.playback : null;
          const progress = Math.max(0, Math.min(1, p?.progress || 0));
          r.track.setAttribute('aria-label', `音频片段 ${c.captureOrder} 第 ${index + 1} 次原音播放进度`);
          r.track.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
          r.track.setAttribute('aria-valuetext', `${seconds(progress * a.durationMs)}，总时长 ${seconds(a.durationMs)}`);
          r.fill.style.transform = `scaleX(${progress})`;
          r.duration.textContent = durationText(a.durationMs);
          updatePlaybackButton(r.play, a.id, p?.status === 'playing');
          r.play.setAttribute('aria-label', `${p?.status === 'playing' ? '暂停' : '播放'}音频片段 ${c.captureOrder} 第 ${index + 1} 次原音`);
          r.playbackStatus.textContent = p?.status === 'loading' ? '正在读取原音…' : p?.status === 'failed' ? '读取失败，请重试' : '';
          r.playbackStatus.hidden = !r.playbackStatus.textContent;
          r.retry.hidden = a !== last || !['save-error', 'unconfirmed'].includes(a.status); r.retry.disabled = busy || hardLock;
          r.retry.textContent = a.status === 'unconfirmed' ? '重新核对' : '重试保存';
          r.redo.hidden = a !== last || !['short', 'interrupted', 'max-duration', 'unavailable', 'unplayable'].includes(a.status); r.redo.disabled = busy || hardLock;
          r.controls.hidden = r.playbackStatus.hidden && r.retry.hidden && r.redo.hidden;
          r.note.textContent = a.status === 'save-error' ? '未保存内容在关闭页面后可能丢失。' : a.status === 'max-duration' ? '已保留实际时长和上限复核原因。' : ['short', 'interrupted', 'unavailable', 'unplayable'].includes(a.status) ? '手动输入将在后续开放。旧尝试会保留。' : '';
          r.note.hidden = !r.note.textContent;
        }
      }
      for (const [id, c] of cards) if (!state.captures.some(item => item.id === id)) { c.root.remove(); cards.delete(id); }
    }
    recordViewport.fit(); list.scrollTop = scroll;
    if (options.revealLatest) followThroughSave = true;
    if (options.revealLatest || (options.settled && followThroughSave) || list.dataset.following) { const last = list.lastElementChild; if (options.revealLatest && last && !last.classList.contains('obs-new-card')) animateNew(last); recordViewport.reveal(); }
    if (options.settled) followThroughSave = false;
    previousCount = state.captures.length;
    if (previousRecording && !recording) { const oldPointer = pointer; pointer = null; heldKey = null; if (oldPointer !== null && recordButton.hasPointerCapture?.(oldPointer)) recordButton.releasePointerCapture(oldPointer); }
    previousRecording = recording;
    if (focusId && (!focus.isConnected || focus.hidden)) (shell.querySelector(`[data-testid="${focusId}"]`) || recordButton).focus({ preventScroll: true });
    if (state.message !== lastMessage && !options.playback) { announce(state.message); lastMessage = state.message; }
  }
  const down = event => { if (event.button !== 0 || pointer !== null || heldKey !== null || state.readiness !== 'ready' || !beforeBeginCapture()) return; event.preventDefault(); if (controller.begin()) { pointer = event.pointerId; recordButton.setPointerCapture?.(pointer); } };
  const up = event => { if (event.pointerId !== pointer) return; controller.stop(); pointer = null; };
  const cancelled = event => { if (pointer !== null) { controller.stop(event?.type === 'lostpointercapture' ? 'pointer_capture_lost' : 'pointer_cancelled'); pointer = null; } };
  const click = () => { if (state.readiness !== 'ready') void controller.prepare(); };
  const keydown = event => { if (state.readiness !== 'ready' || ![' ', 'Enter'].includes(event.key)) return; event.preventDefault(); if (event.repeat || heldKey !== null || pointer !== null || !beforeBeginCapture()) return; if (controller.begin()) heldKey = event.key; };
  const keyup = event => { if (event.key === heldKey) { event.preventDefault(); controller.stop(); heldKey = null; } };
  const blur = () => { if (heldKey !== null || pointer !== null) { controller.interrupt('user_cancelled'); pointer = null; heldKey = null; } };
  const hidden = () => { if (document.hidden) { controller.interrupt('page_hidden'); pointer = null; heldKey = null; } };
  const events = { pointerdown: down, pointerup: up, pointercancel: cancelled, lostpointercapture: cancelled, click, keydown, keyup, blur };
  const cancelFollow = () => { followThroughSave = false; };
  list.addEventListener('pointerdown', cancelFollow, { passive: true }); list.addEventListener('wheel', cancelFollow, { passive: true });
  for (const [name, fn] of Object.entries(events)) recordButton.addEventListener(name, fn);
  window.addEventListener('blur', blur); document.addEventListener('visibilitychange', hidden);
  const unsubscribe = controller.subscribe(render);
  return { render, requestEnd() { const reason = controller.endReason(); if (reason) { feedback.hidden = false; feedback.textContent = reason; announce(reason); return false; } return true; },
    destroy() { unsubscribe(); list.removeEventListener('pointerdown', cancelFollow); list.removeEventListener('wheel', cancelFollow); for (const [name, fn] of Object.entries(events)) recordButton.removeEventListener(name, fn); window.removeEventListener('blur', blur); document.removeEventListener('visibilitychange', hidden); } };
}
