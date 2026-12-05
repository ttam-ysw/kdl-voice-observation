// UI orchestration only. The adapter owns device, save/read and playback effects.
// M012's current host supplies a fictitious memory adapter, never a recorder.
export function createCaptureController({ adapter, initial = {}, now = Date.now, policy = {} }) {
  const listeners = new Set();
  let live = true, generation = 0, nextId = 0, ticker = null, playGeneration = 0;
  const state = { readiness: 'not_checked', occupancy: 'free', storageFault: false, recovering: false, ended: false, captures: [], activeId: null, selectedId: null, playback: null, message: '', ...structuredClone(initial) };
  const latest = capture => capture.attempts.at(-1);
  const find = id => state.captures.find(c => c.id === id);
  const active = () => find(state.activeId);
  const working = () => state.captures.some(c => ['recording', 'saving', 'verifying'].includes(latest(c).status));
  const locked = () => state.ended || state.sessionBusy || state.occupancy !== 'free' || state.storageFault || state.recovering;
  const snapshot = () => structuredClone(state);
  const emit = (message, options = {}) => { if (!live) return; if (message !== undefined) state.message = message; for (const fn of listeners) fn(snapshot(), options); };
  const valid = ticket => live && ticket === generation;
  function stopPlayback() { playGeneration++; adapter.stopPlayback?.(); state.playback = null; }
  function canBegin() {
    if (locked() || state.readiness !== 'ready' || working()) return false;
    return !state.captures.some(c => latest(c).status !== 'pending' && c.id !== state.selectedId && !policy.isResolved?.(c));
  }
  async function prepare() {
    if (locked() || working() || ['requesting', 'checking'].includes(state.readiness)) return;
    const ticket = generation; state.readiness = 'requesting'; emit('请在浏览器中允许使用麦克风');
    try {
      await adapter.requestPermission(); if (!valid(ticket)) return;
      state.readiness = 'checking'; emit('正在检查录音设备…');
      await adapter.selfCheck(); if (!valid(ticket)) return;
      state.readiness = 'ready'; emit('录音准备完成，请重新按住按钮说话');
    } catch (error) { if (valid(ticket)) { state.readiness = error.code || 'unavailable'; emit(error.message); } }
  }
  function begin() {
    if (!canBegin()) return false;
    stopPlayback();
    let capture = find(state.selectedId);
    if (!capture) { const order = state.captures.reduce((n, c) => Math.max(n, c.captureOrder), 0) + 1; capture = { id: `capture-${++nextId}-${order}`, captureOrder: order, capturedAt: now(), attempts: [] }; state.captures.push(capture); }
    const attempt = { id: `${capture.id}-attempt-${capture.attempts.length + 1}`, capturedAt: now(), startedAt: now(), durationMs: 0, status: 'recording', hasAudio: false, playable: false };
    capture.attempts.push(attempt); state.activeId = capture.id; state.selectedId = null;
    emit('录音开始');
    ticker = setInterval(() => { if (!live || latest(capture) !== attempt || attempt.status !== 'recording') return; attempt.durationMs = now() - attempt.startedAt; if (attempt.durationMs >= 25000) stop('max-duration'); else emit(undefined, { clock: true }); }, 80);
    return true;
  }
  async function save(capture, attempt, verifyOnly = false) {
    const ticket = generation;
    attempt.status = verifyOnly ? 'verifying' : 'saving'; state.activeId = capture.id; emit();
    try {
      if (!verifyOnly) await adapter.save(attempt);
      if (!valid(ticket)) return;
      attempt.status = 'verifying'; emit('正在核对原音…');
      await adapter.verify(attempt);
      if (!valid(ticket)) return;
      attempt.status = attempt.outcome; state.activeId = null;
      emit(attempt.status === 'pending' ? '原音已保存，等待转写；可继续录下一条' : '片段需处理，已保留取得的原音', { settled: true });
    } catch (error) {
      if (!valid(ticket)) return;
      attempt.status = error.code === 'unconfirmed' ? 'unconfirmed' : 'save-error'; state.activeId = null; emit(error.message);
    }
  }
  function stop(reason = 'release') {
    const capture = active(), attempt = capture && latest(capture);
    if (!attempt || attempt.status !== 'recording') return false;
    clearInterval(ticker); ticker = null;
    attempt.durationMs = now() - attempt.startedAt;
    // The mock supplies explicit fixture metadata; no synthetic bytes are persisted here.
    Object.assign(attempt, adapter.finish({ ...attempt, reason }));
    attempt.reason = reason;
    attempt.outcome = !attempt.hasAudio ? 'unavailable' : !attempt.playable ? 'unplayable' : reason === 'max-duration' ? 'max-duration' : reason !== 'release' ? 'interrupted' : attempt.durationMs < 800 ? 'short' : 'pending';
    if (!attempt.hasAudio) { attempt.status = 'unavailable'; state.activeId = null; emit('未取得原音，请重新录音', { revealLatest: true }); }
    else { attempt.status = 'saving'; emit('正在保存原音…', { revealLatest: true }); void save(capture, attempt); }
    return true;
  }
  function selectRerecord(id) {
    const c = find(id); if (locked() || working() || !c || policy.isResolved?.(c) || (['pending', 'save-error', 'unconfirmed'].includes(latest(c).status) && !policy.canRerecord?.(c))) return false;
    stopPlayback(); state.selectedId = id; emit(`为音频片段 ${c.captureOrder} 重新录音，请按住下方按钮`); return true;
  }
  function cancelRerecord() { if (working()) return; state.selectedId = null; emit('已取消重录准备，原异常仍待处理'); }
  function retry(id) {
    const c = find(id); if (!c || locked() || working()) return;
    const a = latest(c); if (!['save-error', 'unconfirmed'].includes(a.status)) return;
    return save(c, a, a.status === 'unconfirmed');
  }
  async function play(id, attemptId) {
    const c = find(id), a = c?.attempts.find(item => item.id === attemptId);
    if (locked() || working() || !a?.hasAudio || !a.playable || ['save-error', 'saving', 'verifying', 'unconfirmed'].includes(a.status)) return;
    const wasPlaying = state.playback?.attemptId === a.id;
    stopPlayback(); if (wasPlaying) { emit('播放已暂停'); return; }
    const ticket = playGeneration;
    state.playback = { attemptId: a.id, status: 'loading', progress: 0 }; emit('正在读取原音…');
    try {
      await adapter.play(a, progress => { if (!live || ticket !== playGeneration) return; state.playback = progress >= 1 ? null : { attemptId: a.id, status: 'playing', progress }; emit(progress < 1 ? '正在播放原音' : '播放结束', { playback: true }); });
      if (live && ticket === playGeneration) emit('播放结束');
    } catch (error) { if (live && ticket === playGeneration) { state.playback = { attemptId: a.id, status: 'failed', progress: 0 }; emit(error.message); } }
  }
  function interrupt() {
    stop('interrupted'); stopPlayback();
    if (['requesting', 'checking'].includes(state.readiness)) { generation++; state.readiness = 'not_checked'; }
    emit('录音已停止；未完成的片段需要处理');
  }
  async function recover() {
    if (state.occupancy !== 'free') { emit('请先确认另一页面已完成录音或保存'); return; }
    stop('interrupted'); stopPlayback(); clearInterval(ticker); ticker = null;
    const ticket = ++generation; state.recovering = true; state.readiness = 'not_checked'; state.selectedId = null; emit('正在读取本机课堂…');
    try {
      const result = await adapter.recover(snapshot()); if (!valid(ticket)) return;
      state.captures = result.captures; state.storageFault = false; state.activeId = null;
      state.recovering = false; emit('课堂已恢复；录音前请重新准备设备');
    } catch (error) { if (valid(ticket)) { state.storageFault = true; state.recovering = false; emit(error.message); } }
  }
  async function checkOccupancy() { if (state.ended || working()) return; state.occupancy = await adapter.checkOccupancy(state.occupancy); emit(state.occupancy === 'free' ? '占用已解除，请重新检查课堂后准备录音' : '此课堂仍在另一页面录音或保存'); }
  function endReason() {
    if (state.sessionBusy) return '正在保存课堂状态，请稍候';
    if (state.recovering) return '正在读取课堂，暂不能结束';
    if (state.storageFault) return '本机原音数据不完整，暂时无法继续';
    if (state.occupancy !== 'free') return '请先完成另一页面中的录音或保存';
    if (working()) return '正在录音或保存，暂不能结束';
    if (state.captures.some(c => latest(c).status !== 'pending')) return '还有异常音频待处理，暂不能结束';
    return state.captures.length ? `还有 ${state.captures.length} 段音频待转写，暂不能结束` : '';
  }
  return { snapshot, prepare, begin, stop, retry, play, recover, interrupt, selectRerecord, cancelRerecord, checkOccupancy, endReason, canBegin,
    subscribe(fn) { listeners.add(fn); fn(snapshot(), {}); return () => listeners.delete(fn); },
    setEnded(ended) { state.ended = ended; emit(); },
    setSessionBusy(busy, message) { state.sessionBusy = busy; emit(message || undefined); },
    destroy() { if (!live) return; live = false; generation++; clearInterval(ticker); stopPlayback(); adapter.destroy?.(); listeners.clear(); },
  };
}
