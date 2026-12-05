import { createCaptureLock } from './local-capture-lock.js';
import { createAudioRecorder, recordingError } from '../recording/media-recorder.mjs';

const copy = value => structuredClone(value);
const op = () => crypto.randomUUID();
const drafts = s => [...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])].sort((a, b) => a.captureOrder - b.captureOrder);
const findAttempt = (s, ref) => drafts(s).find(d => d.draftId === ref.draftId)?.attempts.find(a => a.attemptId === ref.attemptId);
const integrityError = error => /STORAGE_|DATABASE_|ENVELOPE_|SNAPSHOT_|CONTRACT_/.test(error?.code || '');
function attemptStatus(a) {
  if (a.storageStatus === 'saving') return 'verifying';
  if (a.storageStatus === 'saved') {
    if (a.audioIntegrity === 'unplayable') return 'unplayable';
    if (a.endReason === 'max_duration_reached') return 'max-duration';
    if (a.fallbackReason === 'audio_too_short') return 'short';
    if (a.fallbackReason) return 'interrupted';
    return 'pending';
  }
  return a.phase === 'recording' ? 'recording' : 'unavailable';
}

/** Real capture controller implementing the accepted view's adapter-neutral interface. */
export function createLocalCaptureController({ data, sessionId, recorder = createAudioRecorder(), lock = createCaptureLock(sessionId), playbackLock = createCaptureLock(sessionId), onSessionEnded = () => {}, policy = {} }) {
  const listeners = new Set();
  const state = { readiness: 'not_checked', occupancy: 'free', storageFault: false, recovering: true, ended: false,
    captures: [], activeId: null, selectedId: null, playback: null, starting: false, message: '', sessionBusy: false };
  let live = true, held = false, serial = 0, preparing = null, starting = null, saving = null, pending = null;
  let recording = null, recordingRef = null, ticker = null, stored = null;
  let cancelRequested = false, beginIntent = null;
  let audio = null, audioUrl = null, playSerial = 0, playPoll = null, playAcquiring = null, playbackRelease = Promise.resolve();
  const snapshot = () => copy({ ...state, captureUnconfirmed: !!beginIntent || !!pending,
    cancelPending: cancelRequested && (!!beginIntent || !!pending) });
  const emit = (message, options = {}) => { if (message !== undefined) state.message = message; if (live) for (const fn of listeners) fn(snapshot(), options); };
  const attemptView = ref => state.captures.find(c => c.id === ref?.draftId)?.attempts.find(a => a.id === ref?.attemptId);
  function sync(value) {
    stored = value; state.ended = value.session.sessionStatus === 'ended';
    state.captures = (policy.captureItems?.(value) ?? drafts(value)).map(d => ({ id: d.draftId, captureOrder: d.captureOrder, capturedAt: Date.parse(d.capturedAt),
      attempts: d.attempts.map(a => ({ id: a.attemptId, capturedAt: Date.parse(a.startedAt), startedAt: Date.parse(a.startedAt),
        durationMs: a.durationMs ?? 0, status: attemptStatus(a), hasAudio: !!a.temporaryAudioKey && a.storageStatus === 'saved',
        playable: !!a.temporaryAudioKey && a.storageStatus === 'saved' && ['complete', 'partial'].includes(a.audioIntegrity), reason: a.endReason })) }));
    policy.onSnapshot?.(value);
    if (state.ended && live) onSessionEnded();
  }
  const busy = () => !!starting || !!saving || !!preparing || !!recording || !!pending || !!beginIntent;
  const locked = () => !live || state.ended || state.sessionBusy || state.recovering || state.storageFault || state.occupancy !== 'free' || policy.canOperate?.() === false;
  function canBegin() { return !locked() && !busy() && state.readiness === 'ready' && state.captures.every(c => policy.isResolved?.(c) || c.attempts.at(-1).status === 'pending' || c.id === state.selectedId); }
  function adoptPrepared() {
    if (locked() || busy() || !recorder.isPrepared?.()) return false;
    state.readiness = 'ready'; emit(''); return true;
  }
  async function claim() {
    let acquired;
    try { acquired = await lock.acquire(); }
    catch (error) {
      if (error.code !== 'LOCKS_UNAVAILABLE') throw error;
      state.occupancy = 'unknown'; state.occupancyMessage = error.message; emit(error.message); return false;
    }
    if (!acquired) { state.occupancy = 'other'; state.occupancyMessage = '此课堂正在另一页面录音、播放或保存，请回到该页面完成'; emit(state.occupancyMessage); return false; }
    state.occupancy = 'free'; return true;
  }
  async function executeKnown(command) {
    try { return await data.execute(sessionId, command); }
    catch (error) {
      // A failed response does not establish that the transaction failed.
      const receipt = await data.readOperation(sessionId, command.operationId);
      if (receipt) return receipt;
      throw error;
    }
  }
  async function recoverUnderLock() {
    let value = await data.read(sessionId);
    const active = value.session.activeCapture;
    if (['recording', 'saving'].includes(active?.phase)) {
      await executeKnown({ type: policy.recoverCommand ?? 'recover', operationId: op() }); value = await data.read(sessionId);
    }
    sync(value); state.storageFault = false; return value;
  }
  function stopPlayback() {
    playSerial++; clearInterval(playPoll); playPoll = null;
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); audio = null; }
    if (audioUrl) URL.revokeObjectURL(audioUrl); audioUrl = null; state.playback = null;
    const acquisition = playAcquiring;
    playbackRelease = playbackRelease.then(async () => { await Promise.resolve(acquisition).catch(() => false); await playbackLock.release(); });
    return playbackRelease;
  }
  async function prepare() {
    if (locked() || busy()) return;
    const ticket = ++serial; state.readiness = 'requesting'; emit('请在浏览器中允许使用麦克风');
    preparing = (async () => {
      try {
        await stopPlayback();
        if (!await claim()) return;
        const value = await recoverUnderLock();
        if (value.session.sessionStatus !== 'observing') return;
        const input = await recorder.prepare(() => live && ticket === serial, () => { state.readiness = 'checking'; emit('正在检查录音设备…'); });
        if (live && ticket === serial) { state.readiness = 'ready'; emit(input?.label ? `录音准备完成：${input.label}。请重新按住按钮说话` : '录音准备完成，请重新按住按钮说话'); }
      } catch (error) {
        if (live && ticket === serial) { state.readiness = error.code || 'unavailable'; state.storageFault = integrityError(error); emit(recordingError(error).message); }
      } finally { if (lock.held) await lock.release(); if (state.readiness === 'requesting') state.readiness = 'not_checked'; preparing = null; emit(); }
    })();
    return preparing;
  }
  async function savePending() {
    const bundle = pending;
    if (!bundle || !lock.held) return;
    const a = attemptView(bundle.ref); state.activeId = bundle.ref.draftId;
    if (a) a.status = 'saving'; emit('正在保存原音…');
    try {
      // Read first; then replay only the original command ID and original bytes.
      await data.read(sessionId);
      await executeKnown(bundle.command);
      if (bundle.command.type === 'stageCapturedAudio') {
        if (a) a.status = 'verifying'; emit('正在核对原音…');
        await executeKnown(bundle.verify);
        await data.readAttemptAudio(sessionId, bundle.ref.draftId, bundle.ref.attemptId);
      }
      sync(await data.read(sessionId)); pending = null; state.activeId = null;
      state.storageFault = false;
      await lock.release();
      emit(bundle.command.type === 'cancelCapture' ? '录音已取消' : attemptView(bundle.ref)?.status === 'pending' ? '原音已保存，等待转写；可继续录下一条' : '片段需处理，已保留取得的原音', { settled: true });
    } catch (error) {
      if (a) a.status = 'unconfirmed'; state.activeId = null;
      // Keep both the exact bytes and the exclusive lease until retry is resolved.
      emit(bundle.command.type === 'cancelCapture' ? '取消结果待确认，请重试取消；当前片段不会送去识别。' : '保存结果待确认，请重新核对；未保存内容在关闭页面后可能丢失。');
    }
  }
  function unavailable(ref) {
    pending = { ref, command: { type: 'captureUnavailable', operationId: op(), ...ref, endReason: 'start_failed' } };
    saving = savePending().finally(() => { saving = null; emit(); }); return saving;
  }
  async function discard(ref) {
    clearInterval(ticker); ticker = null;
    const native = recording; recording = null; recordingRef = null;
    if (native) await native.stop('user_cancelled');
    pending ??= { ref, command: { type: 'cancelCapture', operationId: op(), ...ref } };
    await savePending();
  }
  function begin() {
    if (!canBegin()) return false;
    const selected = state.selectedId, ticket = ++serial;
    held = true; cancelRequested = false; state.starting = true; const playbackStopped = stopPlayback(); emit('正在开始录音…');
    starting = (async () => {
      let stream = null, ref = null;
      try {
        await playbackStopped;
        if (!await claim()) return;
        const value = await recoverUnderLock();
        if (!held || !live || ticket !== serial || value.session.sessionStatus !== 'observing') return;
        const current = value.session.activeCapture;
        if (current && (current.draftId !== selected || current.phase !== 'awaiting_user_choice')) { emit('请先处理已有的异常音频片段'); return; }
        stream = await recorder.open(() => held && live && ticket === serial);
        if (!held || !live || ticket !== serial) return;
        const selectedPending = value.session.pendingCaptures.find(d => d.draftId === selected);
        const command = current || selectedPending ? { type: 'rerecord', operationId: op(), draftId: (current || selectedPending).draftId, attemptId: current?.currentAttemptId ?? selectedPending.selectedAttemptId } : { type: 'beginCapture', operationId: op() };
        if (policy.instantCancel) beginIntent = command;
        const result = await executeKnown(command); beginIntent = null; ref = result.result; sync(result.snapshot);
        if (!held || !live || ticket !== serial) { if (cancelRequested && policy.instantCancel) await discard(ref); else await unavailable(ref); return; }
        recordingRef = ref;
        recording = recorder.start(stream, { maxDurationMs: value.configSnapshot.maxCaptureDurationMs, waitForStart: !!policy.instantCancel,
          onInterrupt: reason => { if (cancelRequested && policy.instantCancel) return; stop(reason); policy.onInterrupt?.(reason); } }); stream = null;
        if (policy.instantCancel) await recording.ready;
        if (cancelRequested || !held || !live || ticket !== serial) {
          if (cancelRequested && policy.instantCancel) await discard(ref);
          else if (!saving && !pending) { state.starting = false; stop('page_hidden'); }
          return;
        }
        state.selectedId = null; state.activeId = ref.draftId; state.starting = false;
        const a = attemptView(ref); a.startedAt = recording.startedAt; a.durationMs = 0; a.status = 'recording';
        emit('录音开始');
        ticker = setInterval(() => { if (recording && a.status === 'recording') { a.durationMs = recording.duration(); emit(undefined, { clock: true }); } }, 80);
      } catch (error) {
        if (ref && !saving && !pending) { if (cancelRequested && policy.instantCancel) await discard(ref); else await unavailable(ref); }
        else { state.readiness = 'not_checked'; state.storageFault = integrityError(error); emit(recordingError(error).message); }
      } finally {
        recorder.closeStream(stream); state.starting = false;
        if (!recording && !pending && !beginIntent && lock.held) await lock.release();
        starting = null; emit();
      }
    })();
    return true;
  }
  function stop(reason = 'released') {
    held = false;
    if (cancelRequested && policy.instantCancel) return false;
    if (state.starting && !(policy.instantCancel && recording)) { emit('操作已松开，未开始的录音不会自动补录'); return true; }
    const current = recording, ref = recordingRef;
    if (!current || attemptView(ref)?.status !== 'recording') return false;
    clearInterval(ticker); ticker = null;
    reason = reason === 'release' ? 'released' : reason === 'max-duration' ? 'max_duration_reached' : reason === 'interrupted' ? 'user_cancelled' : reason;
    const a = attemptView(ref); a.durationMs = current.duration(); a.status = 'saving'; state.activeId = ref.draftId;
    const completed = current.stop(reason);
    emit('正在保存原音…', { revealLatest: true });
    saving = (async () => {
      const result = await completed; recording = null; recordingRef = null;
      if (result.bytes.byteLength && result.metadata) {
        a.durationMs = result.metadata.durationMs;
        pending = { ref, command: { type: 'stageCapturedAudio', operationId: op(), ...ref, bytes: result.bytes, metadata: result.metadata },
          verify: { type: 'verifyAudio', operationId: op(), ...ref } };
      } else pending = { ref, command: { type: 'captureUnavailable', operationId: op(), ...ref, endReason: 'recorder_error' } };
      await savePending();
    })().catch(() => { a.status = 'unconfirmed'; emit('音频处理未完成，当前页面中的内容已保留，请重新检查。'); }).finally(() => { saving = null; emit(); });
    return true;
  }
  async function retry(id) { if (!pending || pending.ref.draftId !== id || starting || saving || preparing) return; saving = savePending().finally(() => { saving = null; emit(); }); return saving; }
  async function beginReady() {
    if (!begin()) throw new Error('当前不能开始录音，请先处理待办或重新准备。');
    await starting;
    if (!recording?.active || state.starting) throw new Error(state.message || '录音未开始，请重新准备。');
    return { startedAt: recording.monotonicStartedAt ?? performance.now() };
  }
  async function cancelCurrent() {
    if (!policy.instantCancel) return;
    cancelRequested = true; held = false; serial++; recorder.cancelPreparation?.();
    if (recording) void recording.stop('user_cancelled');
    await preparing; await starting;
    if ((recordingRef || pending || beginIntent) && !lock.held && !await claim()) throw new Error('请先恢复当前课堂的操作权限。');
    if (beginIntent) {
      const known = await data.readOperation(sessionId, beginIntent.operationId);
      if (known) { recordingRef = known.result; sync(known.snapshot); }
      beginIntent = null;
    }
    if (recordingRef) saving = discard(recordingRef).finally(() => { saving = null; emit(); });
    await saving;
    if (pending?.command.type === 'cancelCapture') await retry(pending.ref.draftId);
    if (pending) throw new Error('取消结果尚未确认，请重试。');
    state.activeId = null; emit();
  }
  async function finishCurrent(outcome = 'normal', reason = 'released') {
    if (policy.instantCancel && outcome === 'normal' && recording && (recording.elapsed?.() ?? recording.duration()) < 800) return cancelCurrent();
    stop(outcome === 'review' ? 'max_duration_reached' : outcome === 'interrupted' ? reason : 'released');
    await saving;
    if (pending || beginIntent) throw new Error('保存结果待确认，请使用记录上的核对操作。');
  }
  function selectRerecord(id) {
    const c = state.captures.find(c => c.id === id);
    if (locked() || busy() || !c || policy.isResolved?.(c) || (!policy.canRerecord?.(c) && !['short', 'interrupted', 'max-duration', 'unavailable', 'unplayable'].includes(c.attempts.at(-1).status))) return false;
    stopPlayback(); state.selectedId = id; emit(`为音频片段 ${c.captureOrder} 重新录音，请按住下方按钮`); return true;
  }
  function cancelRerecord() { if (!busy()) { state.selectedId = null; emit('已取消重录准备，原异常仍待处理'); } }
  async function play(id, attemptId) {
    if (locked() || busy()) return;
    const selected = state.captures.find(c => c.id === id)?.attempts.find(a => a.id === attemptId);
    if (!selected?.hasAudio || !selected.playable) return;
    if (state.playback?.attemptId === attemptId && state.playback.status === 'playing' && audio) {
      audio.pause(); clearInterval(playPoll); playPoll = null; state.playback.status = 'paused'; emit('播放已暂停'); return;
    }
    const resume = state.playback?.attemptId === attemptId && state.playback.status === 'paused' && audio;
    const released = !resume ? stopPlayback() : Promise.resolve();
    const ticket = playSerial; state.playback = { attemptId, status: 'loading', progress: resume ? state.playback.progress : 0 }; emit('正在读取原音…');
    try {
      if (!resume) {
        await released;
        if (!live || ticket !== playSerial || busy()) return;
        const acquisition = playbackLock.acquire(); playAcquiring = acquisition;
        const acquired = await acquisition;
        if (playAcquiring === acquisition) playAcquiring = null;
        if (!live || ticket !== playSerial) return; // stopPlayback owns the queued release.
        if (!acquired) { state.playback = null; state.occupancy = 'other'; state.occupancyMessage = '此课堂正在另一页面录音、播放或保存，请回到该页面完成'; emit(state.occupancyMessage); return; }
        const saved = await data.readAttemptAudio(sessionId, id, attemptId);
        if (!live || ticket !== playSerial) return;
        audioUrl = URL.createObjectURL(new Blob([saved.bytes], { type: saved.attempt.mimeType })); audio = new Audio(audioUrl);
      }
      const player = audio;
      const update = () => { if (ticket !== playSerial || !state.playback || player.paused) return; const total = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : selected.durationMs / 1000;
        state.playback = { attemptId, status: 'playing', progress: Math.min(.999, total > 0 ? player.currentTime / total : 0) }; emit('正在播放原音', { playback: true }); };
      player.onended = () => { if (ticket === playSerial) { stopPlayback(); emit('播放结束'); } };
      player.onerror = () => { if (ticket === playSerial) { stopPlayback(); state.playback = { attemptId, status: 'failed', progress: 0 }; emit('原音播放失败，请重试'); } };
      await player.play();
      if (ticket !== playSerial || !live) { player.pause(); return; }
      update(); playPoll = setInterval(update, 80);
    } catch (error) {
      if (ticket === playSerial) { stopPlayback(); state.playback = { attemptId, status: 'failed', progress: 0 }; state.storageFault = integrityError(error); emit('原音读取或播放失败，请重新检查'); }
    }
  }
  function interrupt(reason = 'page_hidden') {
    held = false; serial++; recorder.cancelPreparation?.(); stop(reason); recorder.release?.(); stopPlayback(); state.readiness = 'not_checked'; emit();
  }
  async function recover() {
    if (starting || saving || preparing || recording) return;
    if (beginIntent) {
      if (cancelRequested) return cancelCurrent();
      const known = await data.readOperation(sessionId, beginIntent.operationId);
      beginIntent = null;
      if (known) sync(known.snapshot);
    }
    if (pending) return retry(pending.ref.draftId);
    const playbackStopped = stopPlayback(); state.recovering = true; state.readiness = 'not_checked'; state.selectedId = null; emit('正在读取本机课堂…');
    try {
      await playbackStopped;
      if (await claim()) await recoverUnderLock();
      else sync(await data.read(sessionId)); // Read-only: never recover another owner's active capture.
    } catch (error) { state.storageFault = true; emit('本机原音数据无法核对，暂时无法继续，请重新检查。'); }
    finally { if (lock.held) await lock.release(); state.recovering = false; emit(); }
  }
  async function checkOccupancy() { if (!busy()) await recover(); }
  function endReason() {
    if (state.sessionBusy) return '正在保存课堂状态，请稍候';
    if (state.recovering) return '正在读取课堂，暂不能结束';
    if (state.storageFault) return '本机原音数据不完整，暂时无法继续';
    if (state.occupancy !== 'free') return '请先完成另一页面中的录音或保存';
    if (busy()) return '正在录音或保存，暂不能结束';
    if (state.captures.some(c => c.attempts.at(-1).status !== 'pending')) return '还有异常音频待处理，暂不能结束';
    return state.captures.length ? `还有 ${state.captures.length} 段音频待转写，暂不能结束` : '';
  }
  return { snapshot, prepare, adoptPrepared, begin, beginReady, cancelCurrent, finishCurrent, stop, retry, play, recover, interrupt, selectRerecord, cancelRerecord, checkOccupancy, endReason, canBegin,
    async refresh() { if (!busy()) { sync(await data.read(sessionId)); emit(); } },
    subscribe(fn) { listeners.add(fn); fn(snapshot(), {}); return () => listeners.delete(fn); },
    setEnded(value) { state.ended = value; emit(); },
    setSessionBusy(value, message) { state.sessionBusy = value; emit(message || undefined); },
    async idle() { for (let i = 0; i < 5 && (starting || saving || preparing); i++) await Promise.allSettled([starting, saving, preparing].filter(Boolean)); },
    destroy() { interrupt('page_unloading'); live = false; listeners.clear(); },
  };
}
