import { createCaptureLock } from '../../../frontend/local-capture-lock.js';
import { assertOriginWriteAdmission, originWriteFence, registerOriginWriteBlocker } from './origin-write-fence.ts';
import { createAudioRecorder, recordingError, inspectRecordedAudio } from './recording/media-recorder.ts';
import { openCaptureJournal, createCaptureJournalWriter } from './capture-journal.ts';
import { createMediaOwner, bindMediaPlayback } from './media-ownership.ts';
import type { MediaPlaybackBinding } from './media-ownership.ts';
import type { ActiveRecording, RecordingEndReason, RecordedAudio, NativeRecordingTerminal, RecordedAudioMetadata } from './recording/types.ts';
import type { CaptureJournal, CaptureJournalBinding, CaptureJournalEntry, CaptureJournalWriter, CaptureJournalCandidate } from './capture-journal-types.ts';
import type { CaptureControllerOptions, CaptureDomainSnapshot, CaptureDisplayAttempt, CaptureRef, CaptureCommand, CaptureState, CaptureAttemptStatus, CaptureEmitOptions, CaptureRecoveryView } from './capture-types.ts';

const copy = <T>(value: T): T => structuredClone(value);
const op = () => crypto.randomUUID();
const drafts = (s: CaptureDomainSnapshot) => [...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])].sort((a, b) => a.captureOrder - b.captureOrder);
const failureCode = (error: unknown): string => error && typeof error === 'object' && 'code' in error ? String(error.code || '') : '';
const integrityError = (error: unknown) => /STORAGE_|DATABASE_|ENVELOPE_|SNAPSHOT_|CONTRACT_|JOURNAL_/.test(failureCode(error));
function captureRef(value: unknown): CaptureRef {
  if (!value || typeof value !== 'object' || !('draftId' in value) || typeof value.draftId !== 'string' || !('attemptId' in value) || typeof value.attemptId !== 'string') throw new Error('CAPTURE_REFERENCE_INVALID');
  return { draftId: value.draftId, attemptId: value.attemptId };
}
function attemptStatus(a: CaptureDisplayAttempt): CaptureAttemptStatus {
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
export function createCaptureController({ data, sessionId, recorder = createAudioRecorder(), lock = createCaptureLock(sessionId), playbackLock = createCaptureLock(sessionId), onSessionEnded = () => {}, policy = {}, scope, journal: injectedJournal, mediaOwner = recorder.mediaOwner ?? createMediaOwner({ kind: 'observation', label: '短观察录音' }) }: CaptureControllerOptions) {
  if (scope && scope.sessionId !== sessionId) throw new Error('JOURNAL_SCOPE_MISMATCH');
  const listeners = new Set<(state: CaptureState, options: CaptureEmitOptions) => void>();
  const state: CaptureState = { readiness: 'not_checked', occupancy: 'free', storageFault: false, recovering: true, ended: false,
    captures: [], activeId: null, selectedId: null, playback: null, playbackBusy: false, starting: false, message: '', sessionBusy: false,
    captureUnconfirmed: false, cancelPending: false, recoveryCandidates: [] };
  type Pending = { ref: CaptureRef; command: CaptureCommand; verify?: CaptureCommand; binding?: CaptureJournalBinding;
    seal?: { result: RecordedAudio; terminal: NativeRecordingTerminal; writer: CaptureJournalWriter };
    cancelWriter?: CaptureJournalWriter; retained?: RecordedAudio };
  let live = true, held = false, serial = 0;
  let preparing: Promise<void> | null = null, starting: Promise<void> | null = null, saving: Promise<void> | null = null, pending: Pending | null = null;
  let recording: ActiveRecording | null = null, recordingRef: CaptureRef | null = null, ticker: ReturnType<typeof setInterval> | undefined;
  let cancelRequested = false, beginIntent: CaptureCommand | null = null;
  let audio: HTMLAudioElement | null = null, audioUrl: string | null = null, playSerial = 0;
  let audioBinding: MediaPlaybackBinding | null = null;
  let playPoll: ReturnType<typeof setInterval> | undefined, playAcquiring: Promise<boolean> | null = null, playbackRelease = Promise.resolve();
  let journalPromise: Promise<CaptureJournal> | null = null, activeBinding: CaptureJournalBinding | null = null, writer: CaptureJournalWriter | null = null;
  let restoring: Promise<void> | null = null;
  let journalChecked = !scope;
  const entries = new Map<string, CaptureJournalEntry>(), blockedAttempts = new Set<string>();
  const getJournal = () => journalPromise ??= injectedJournal ? Promise.resolve(injectedJournal) : openCaptureJournal();
  const snapshot = () => copy({ ...state, captureUnconfirmed: !!beginIntent || !!pending,
    cancelPending: cancelRequested && (!!beginIntent || !!pending) });
  const emit = (message?: string, options: CaptureEmitOptions = {}) => { if (message !== undefined) state.message = message; if (live) for (const fn of listeners) fn(snapshot(), options); };
  const attemptView = (ref: CaptureRef | null) => state.captures.find(c => c.id === ref?.draftId)?.attempts.find(a => a.id === ref?.attemptId);
  function sync(value: CaptureDomainSnapshot) {
    state.ended = value.session.sessionStatus === 'ended';
    state.captures = (policy.captureItems?.(value) ?? drafts(value)).map(d => ({ id: d.draftId, captureOrder: d.captureOrder, capturedAt: Date.parse(d.capturedAt),
      attempts: d.attempts.map(a => ({ id: a.attemptId, capturedAt: Date.parse(a.startedAt ?? ''), startedAt: Date.parse(a.startedAt ?? ''),
        durationMs: a.durationMs ?? 0, status: attemptStatus(a), hasAudio: !!a.temporaryAudioKey && a.storageStatus === 'saved',
        playable: !!a.temporaryAudioKey && a.storageStatus === 'saved' && ['complete', 'partial'].includes(a.audioIntegrity ?? ''), reason: a.endReason })) }));
    policy.onSnapshot?.(value);
    if (state.ended && live) onSessionEnded();
  }
  const busy = () => !!starting || !!saving || !!preparing || !!recording || !!pending || !!beginIntent || !!restoring;
  const removeWriteBlocker = registerOriginWriteBlocker('capture/' + sessionId, () => busy() || state.storageFault
    ? [{ code: pending || beginIntent ? 'CAPTURE_SAVE_UNCONFIRMED' : 'CAPTURE_WRITER_BUSY' }] : []);
  const locked = () => !live || state.ended || state.sessionBusy || state.recovering || state.storageFault || state.occupancy !== 'free' || state.recoveryCandidates.length > 0 || policy.canOperate?.() === false;
  function canBegin() { return !originWriteFence().frozen && !locked() && !busy() && !state.playbackBusy && state.readiness === 'ready' && state.captures.every(c => policy.isResolved?.(c) || c.attempts.at(-1)?.status === 'pending' || c.id === state.selectedId); }
  function adoptPrepared() {
    if (locked() || busy() || !recorder.isPrepared?.()) return false;
    state.readiness = 'ready'; emit(''); return true;
  }
  async function claim() {
    let acquired;
    try { acquired = await lock.acquire(); }
    catch (error) {
      if (failureCode(error) !== 'LOCKS_UNAVAILABLE') throw error;
      const message = error instanceof Error ? error.message : '当前浏览器无法安全协调录音';
      state.occupancy = 'unknown'; state.occupancyMessage = message; emit(message); return false;
    }
    if (!acquired) { state.occupancy = 'other'; state.occupancyMessage = '此课堂正在另一页面录音、播放或保存，请回到该页面完成'; emit(state.occupancyMessage); return false; }
    state.occupancy = 'free'; return true;
  }
  async function executeKnown(command: CaptureCommand) {
    try { return await data.execute(sessionId, command); }
    catch (error) {
      // A failed response does not establish that the transaction failed.
      const receipt = await data.readOperation(sessionId, command.operationId);
      if (receipt) return receipt;
      throw error;
    }
  }
  async function hash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
  }
  function addMemoryCandidate() {
    const binding = pending?.binding ?? (!recording && recordingRef ? activeBinding : null);
    if (!binding || state.recoveryCandidates.some(item => item.attemptId === binding.attemptId)) return;
    const cancelled = cancelRequested || pending?.command.type === 'cancelCapture';
    state.recoveryCandidates.push({ key: `memory/${binding.attemptId}`, draftId: binding.draftId, attemptId: binding.attemptId,
      chunkCount: pending?.seal?.terminal.chunkCount ?? 0, byteLength: pending?.command.bytes?.byteLength ?? pending?.retained?.bytes.byteLength ?? 0,
      durationMs: pending?.command.metadata?.durationMs ?? pending?.retained?.metadata?.durationMs ?? 0,
      integrity: pending?.command.metadata?.audioIntegrity ?? pending?.retained?.metadata?.audioIntegrity ?? 'unknown',
      tailUnknown: !pending?.seal?.terminal.nativeStopObserved, cancelPending: cancelled, promoted: false,
      cancelable: !pending || pending.command.type === 'cancelCapture', status: cancelled ? 'cancel-pending' : 'available',
      message: '准备或保存结果尚未核对；当前页面保留原操作编号和已取得字节。请重新核对或下载私密备份，关闭页面可能丢失未落盘内容。' });
  }
  async function scanJournal() {
    if (!scope) return;
    journalChecked = false;
    const journal = await getJournal(), rows = await journal.list(scope), views: CaptureRecoveryView[] = [];
    entries.clear();
    for (const entry of rows) {
      entries.set(entry.key, entry);
      if (entry.restored || !['promoted', 'cancelled'].includes(entry.status)) blockedAttempts.add(entry.binding.attemptId);
      if (['promoted', 'cancelled'].includes(entry.status)) continue;
      let candidate: CaptureJournalCandidate | null = null, damaged = false;
      try { candidate = await journal.readCandidate(entry.binding); } catch { damaged = true; }
      const cancelled = entry.status === 'cancel-intent' || cancelRequested && activeBinding?.attemptId === entry.binding.attemptId;
      views.push({ key: entry.key, draftId: entry.binding.draftId, attemptId: entry.binding.attemptId,
        chunkCount: entry.chunkCount, byteLength: entry.byteLength, durationMs: entry.terminal?.metadata?.durationMs ?? entry.lastElapsedMs,
        integrity: damaged ? 'unknown' : entry.terminal?.metadata?.audioIntegrity ?? 'unknown', tailUnknown: candidate?.tailUnknown ?? true,
        cancelPending: cancelled, promoted: false, cancelable: !entry.saveIntent, status: damaged ? 'damaged' : cancelled ? 'cancel-pending' : 'available',
        message: damaged ? '临时原音分块无法完整核对，请导出私密救援包；不会作为完整原音入账。'
          : cancelled ? '此前已请求取消；请核对同一次取消，片段不会送去识别。'
          : candidate?.tailUnknown ? '只找到了已保存的分块，最后一段可能缺失；可明确恢复已有原音或导出救援包。'
          : '临时原音已找到，尚未确认写入正式观察库；明确恢复后不会自动识别。' });
    }
    state.recoveryCandidates = views;
    addMemoryCandidate();
    journalChecked = true;
  }
  function recoveryEntry(key: string): CaptureJournalEntry {
    const entry = entries.get(key);
    if (!entry || !scope || entry.binding.ownerId !== scope.ownerId || entry.binding.classId !== scope.classId || entry.binding.sessionId !== sessionId) throw new Error('JOURNAL_SCOPE_MISMATCH');
    return entry;
  }
  function recoveryAction(key: string, work: (journal: CaptureJournal, entry: CaptureJournalEntry) => Promise<void>): Promise<void> {
    if (!live || busy() || state.sessionBusy || state.occupancy !== 'free') return Promise.reject(new Error('CAPTURE_RECOVERY_BUSY'));
    const entry = recoveryEntry(key);
    restoring = (async () => {
      try {
        if (!await claim()) throw new Error('CAPTURE_RECOVERY_OWNER_REQUIRED');
        await work(await getJournal(), entry); sync(await data.read(sessionId)); state.storageFault = false;
      } catch (error) { emit('恢复操作尚未完成；已有原音和原操作编号仍保留，请重新核对或导出救援。'); throw error; }
      finally { try { await scanJournal(); } finally { if (lock.held) await lock.release(); restoring = null; emit(); } }
    })();
    return restoring;
  }
  function restoreCapture(key: string) {
    if (pending?.binding && (key === `memory/${pending.binding.attemptId}` || entries.get(key)?.binding.attemptId === pending.binding.attemptId)) {
      const id = pending.ref.draftId;
      return (async () => { await retry(id); if (pending) throw new Error('JOURNAL_SAVE_UNCONFIRMED'); })();
    }
    return recoveryAction(key, async (journal, entry) => {
      const binding = entry.binding;
      blockedAttempts.add(binding.attemptId); await journal.markRestoreIntent(binding);
      let candidate = await journal.readCandidate(binding);
      if (candidate.cancelled || !candidate.bytes.byteLength) throw new Error('JOURNAL_RECOVERY_NO_AUDIO');
      let metadata: RecordedAudioMetadata;
      if (candidate.entry.saveIntent) metadata = candidate.entry.saveIntent.metadata;
      else if (candidate.entry.terminal?.metadata) metadata = candidate.entry.terminal.metadata;
      else {
        const inspection = await inspectRecordedAudio(candidate.bytes, candidate.entry.mimeType);
        metadata = { mimeType: candidate.entry.mimeType, fileExtension: candidate.entry.mimeType.includes('webm') ? 'webm' : candidate.entry.mimeType.includes('ogg') ? 'ogg' : candidate.entry.mimeType.includes('mp4') ? 'm4a' : 'bin',
          durationMs: Math.max(1, Math.round(candidate.entry.lastElapsedMs)), endReason: 'unclean_shutdown_detected', audioIntegrity: inspection.playable ? 'partial' : 'unplayable' };
        const writerId = op(); await journal.claimWriter(binding, writerId);
        await journal.seal(binding, { nativeStopObserved: false, chunkCount: candidate.entry.chunkCount, endReason: 'unclean_shutdown_detected', elapsedMs: metadata.durationMs,
          mimeType: metadata.mimeType, byteLength: candidate.bytes.byteLength, sha256: candidate.sha256, metadata }, writerId);
        candidate = await journal.readCandidate(binding);
      }
      await journal.freezeSaveIntent(binding, { metadata, byteLength: candidate.bytes.byteLength, sha256: candidate.sha256 });
      const ref = { draftId: binding.draftId, attemptId: binding.attemptId };
      await executeKnown({ type: 'stageCapturedAudio', operationId: binding.stageOperationId, ...ref, bytes: candidate.bytes, metadata });
      await executeKnown({ type: 'verifyAudio', operationId: binding.verifyOperationId, ...ref });
      await data.readAttemptAudio(sessionId, ref.draftId, ref.attemptId); await journal.markPromoted(binding, data);
      emit('已恢复核对通过的原音，未自动送去识别；请试听并手动处理。', { settled: true });
    });
  }
  function cancelRecovery(key: string) {
    if (activeBinding && (key === `memory/${activeBinding.attemptId}` || entries.get(key)?.binding.attemptId === activeBinding.attemptId)) return cancelCurrent();
    return recoveryAction(key, async (journal, entry) => {
      const binding = entry.binding; blockedAttempts.add(binding.attemptId); await journal.requestCancel(binding);
      await executeKnown({ type: 'cancelCapture', operationId: binding.cancelOperationId, draftId: binding.draftId, attemptId: binding.attemptId });
      await journal.markCancelled(binding, data); emit('已核对原取消操作，临时片段不会送去识别。');
    });
  }
  async function exportRecovery(key: string): Promise<Blob> {
    const memory = pending?.binding && (key === `memory/${pending.binding.attemptId}` || entries.get(key)?.binding.attemptId === pending.binding.attemptId) ? pending : null;
    const binding = memory?.binding ?? (activeBinding && key === `memory/${activeBinding.attemptId}` ? activeBinding : recoveryEntry(key).binding);
    let durable: unknown;
    try { durable = JSON.parse(await (await getJournal()).exportPrivate(binding).then(blob => blob.text())); }
    catch { durable = { unavailable: true, message: '持久分块暂时无法读取；当前页面中已保留的字节另列。' }; }
    const retainedChunks = [];
    if (activeBinding?.attemptId === binding.attemptId && writer) for (const chunk of writer.pendingBlobs()) {
      const bytes = new Uint8Array(await chunk.blob.arrayBuffer()); let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
      retainedChunks.push({ sequence: chunk.sequence, elapsedMs: chunk.elapsedMs, mimeType: chunk.mimeType, byteLength: bytes.byteLength, sha256: await hash(bytes), base64: btoa(binary) });
    }
    const memoryBytes = memory?.command.bytes ?? memory?.retained?.bytes;
    if (!memoryBytes) return new Blob([JSON.stringify({ format: 'kdl.private-short-capture-rescue.v1', boundary: 'private original chunks; not a formal ledger or confirmed export batch', binding, durable, retainedChunks })], { type: 'application/json' });
    let binary = ''; for (const byte of memoryBytes) binary += String.fromCharCode(byte);
    return new Blob([JSON.stringify({ format: 'kdl.private-short-capture-rescue.v1', boundary: 'private retained bytes; not a formal ledger or confirmed export batch',
      binding, durable, retainedChunks, retainedMemory: { byteLength: memoryBytes.byteLength, sha256: await hash(memoryBytes),
        base64: btoa(binary), metadata: memory?.command.metadata ?? memory?.retained?.metadata, terminal: memory?.seal?.terminal ?? null } })], { type: 'application/json' });
  }
  async function recoverUnderLock(beforeBegin = false) {
    // beginCapture/rerecord verifies all original bytes transactionally before
    // opening the encoder. Its preceding recovery scan needs the envelope only.
    let value = beforeBegin && data.readMetadata ? await data.readMetadata(sessionId) : await data.read(sessionId);
    await scanJournal();
    const active = value.session.activeCapture;
    if (active && ['recording', 'saving'].includes(active.phase) && !state.recoveryCandidates.some(item => item.draftId === active.draftId && item.attemptId === active.currentAttemptId)) {
      await executeKnown({ type: policy.recoverCommand ?? 'recover', operationId: op() }); value = await data.read(sessionId);
    }
    sync(value); state.storageFault = false; return value;
  }
  function stopPlayback() {
    const ticket = ++playSerial; clearInterval(playPoll); playPoll = undefined;
    const binding = audioBinding; audioBinding = null;
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); audio = null; }
    if (audioUrl) URL.revokeObjectURL(audioUrl); audioUrl = null; state.playback = null;
    const acquisition = playAcquiring;
    playbackRelease = playbackRelease.then(async () => { await binding?.dispose(); await Promise.resolve(acquisition).catch(() => false); await playbackLock.release();
      if (ticket === playSerial) { state.playbackBusy = false; emit(); }
    });
    return playbackRelease;
  }
  async function prepare() {
    assertOriginWriteAdmission();
    if (locked() || busy()) return;
    const ticket = ++serial; state.readiness = 'requesting'; emit('请在浏览器中允许使用麦克风');
    preparing = (async () => {
      try {
        // Warming the microphone after pause must preserve the playback position.
        await (state.playback?.status === 'paused' ? playbackRelease : stopPlayback());
        if (!await claim()) return;
        const value = await recoverUnderLock();
        if (value.session.sessionStatus !== 'observing') return;
        if (!recorder.mediaOwner) await mediaOwner.acquire({ yieldWarm: true });
        const input = await recorder.prepare(() => live && ticket === serial, () => { state.readiness = 'checking'; emit('正在检查录音设备…'); });
        if (live && ticket === serial) { state.readiness = 'ready'; emit(input?.label ? `麦克风已准备好（${input.label}）` : '麦克风已准备好'); }
      } catch (error) {
        if (live && ticket === serial) { state.readiness = failureCode(error) || 'unavailable'; state.storageFault = integrityError(error); emit(String(recordingError(error).message)); }
      } finally { if (!recorder.mediaOwner) await mediaOwner.release(); if (lock.held) await lock.release(); if (state.readiness === 'requesting') state.readiness = 'not_checked'; preparing = null; emit(); }
    })();
    return preparing;
  }
  async function savePending() {
    const bundle = pending;
    if (!bundle || !lock.held) return;
    const a = attemptView(bundle.ref); state.activeId = bundle.ref.draftId;
    if (a) a.status = 'saving'; emit('正在保存原音…');
    try {
      if (bundle.binding && bundle.command.type === 'cancelCapture') {
        const journal = await getJournal(); await journal.create(bundle.binding); await journal.requestCancel(bundle.binding);
      }
      if (bundle.cancelWriter) { await bundle.cancelWriter.retryPending(); await bundle.cancelWriter.drain(); }
      if (bundle.binding && bundle.command.type === 'stageCapturedAudio' && !bundle.seal) throw new Error('JOURNAL_TERMINAL_MISSING');
      if (bundle.seal && bundle.binding) {
        await bundle.seal.writer.retryPending();
        await bundle.seal.writer.seal(bundle.seal.result, bundle.seal.terminal);
        const journal = await getJournal();
        if (bundle.seal.result.metadata && !(await journal.readCandidate(bundle.binding)).promoted) await journal.freezeSaveIntent(bundle.binding, { metadata: bundle.seal.result.metadata,
          byteLength: bundle.seal.result.bytes.byteLength, sha256: await hash(bundle.seal.result.bytes) });
      }
      // Read first; then replay only the original command ID and original bytes.
      await data.read(sessionId);
      await executeKnown(bundle.command);
      if (bundle.command.type === 'stageCapturedAudio') {
        if (a) a.status = 'verifying'; emit('正在核对原音…');
        if (!bundle.verify) throw new Error('CAPTURE_VERIFY_INTENT_MISSING');
        await executeKnown(bundle.verify);
        await data.readAttemptAudio(sessionId, bundle.ref.draftId, bundle.ref.attemptId);
      }
      if (bundle.binding) {
        const journal = await getJournal();
        if (bundle.command.type === 'cancelCapture') await journal.markCancelled(bundle.binding, data);
        else if (bundle.command.type === 'stageCapturedAudio') await journal.markPromoted(bundle.binding, data);
        if (!(await journal.readCandidate(bundle.binding)).entry.restored) blockedAttempts.delete(bundle.ref.attemptId);
      }
      pending = null; await scanJournal(); sync(await data.read(sessionId)); state.activeId = null;
      if (activeBinding?.attemptId === bundle.ref.attemptId) { activeBinding = null; writer = null; }
      state.storageFault = false;
      recorder.setCaptureBusy?.(false);
      if (!recorder.mediaOwner) await mediaOwner.release();
      await lock.release();
      emit(bundle.command.type === 'cancelCapture' ? '录音已取消' : attemptView(bundle.ref)?.status === 'pending' ? '原音已保存，等待转写；可继续录下一条' : '片段需处理，已保留取得的原音', { settled: true });
    } catch (error) {
      if (a) a.status = 'unconfirmed'; state.activeId = null;
      if (bundle.binding) await scanJournal().catch(() => {});
      // Keep both the exact bytes and the exclusive lease until retry is resolved.
      emit(bundle.command.type === 'cancelCapture' ? '取消结果待确认，请重试取消；当前片段不会送去识别。' : '保存结果待确认，请重新核对；未保存内容在关闭页面后可能丢失。');
    }
  }
  function unavailable(ref: CaptureRef) {
    if (scope && activeBinding?.attemptId === ref.attemptId) {
      recording = null; recordingRef = ref;
      saving = scanJournal().catch(() => { state.storageFault = true; addMemoryCandidate(); }).then(() => { emit('录音没有完成，已保留原操作编号和临时分块；请核对取消或导出救援。'); }).finally(() => { saving = null; emit(); });
      return saving;
    }
    pending = { ref, command: { type: 'captureUnavailable', operationId: op(), ...ref, endReason: 'start_failed' } };
    saving = savePending().finally(() => { saving = null; emit(); }); return saving;
  }
  async function discard(ref: CaptureRef) {
    clearInterval(ticker); ticker = undefined;
    const native = recording; recording = null; recordingRef = null;
    const binding = activeBinding?.attemptId === ref.attemptId ? activeBinding : undefined;
    pending ??= { ref, command: { type: 'cancelCapture', operationId: binding?.cancelOperationId ?? op(), ...ref }, binding,
      ...(binding && writer ? { cancelWriter: writer } : {}) };
    const bundle = pending;
    if (native) bundle.retained = await native.stop('user_cancelled');
    await savePending();
  }
  function begin() {
    if (!canBegin()) return false;
    const selected = state.selectedId, ticket = ++serial;
    activeBinding = null; writer = null;
    held = true; cancelRequested = false; state.starting = true; const playbackStopped = stopPlayback(); emit('正在开始录音…');
    starting = (async () => {
      let stream: MediaStream | null = null, ref: CaptureRef | null = null;
      try {
        await playbackStopped;
        if (!await claim()) return;
        const value = await recoverUnderLock(true);
        if (!held || !live || ticket !== serial || value.session.sessionStatus !== 'observing') return;
        const current = value.session.activeCapture;
        if (current && (current.draftId !== selected || current.phase !== 'awaiting_user_choice')) { emit('请先处理已有的异常音频片段'); return; }
        await mediaOwner.acquire({ yieldWarm: true });
        if (!held || !live || ticket !== serial) return;
        recorder.setCaptureBusy?.(true); mediaOwner.setYieldable(null);
        stream = await recorder.open(() => held && live && ticket === serial);
        if (!held || !live || ticket !== serial) return;
        const selectedPending = value.session.pendingCaptures.find(d => d.draftId === selected);
        const selectedDraft = current || selectedPending;
        const command: CaptureCommand = selectedDraft ? { type: 'rerecord', operationId: op(), draftId: selectedDraft.draftId, attemptId: current?.currentAttemptId ?? selectedDraft.selectedAttemptId ?? undefined } : { type: 'beginCapture', operationId: op() };
        if (policy.instantCancel) beginIntent = command;
        const result = await executeKnown(command); beginIntent = null; ref = captureRef(result.result); sync(result.snapshot);
        if (scope) {
          const binding = { ...scope, ...ref, beginOperationId: command.operationId, stageOperationId: op(), verifyOperationId: op(), cancelOperationId: op() };
          activeBinding = binding; recordingRef = ref;
          const journal = await getJournal(); await journal.create(binding);
          const writerId = op(); await journal.claimWriter(activeBinding, writerId);
          writer = createCaptureJournalWriter(journal, activeBinding, { writerId, isCurrent: () => lock.held,
            onFault: () => { stop('recorder_error'); policy.onInterrupt?.('recorder_error'); emit('临时分块保存失败，已停止录音并保留取得的尾块；请保留页面并重新核对或下载备份。'); } });
        }
        if (!held || !live || ticket !== serial) { if (cancelRequested && policy.instantCancel) await discard(ref); else await unavailable(ref); return; }
        recordingRef = ref;
        const captureWriter = writer;
        recording = recorder.start(stream, { maxDurationMs: value.configSnapshot.maxCaptureDurationMs, waitForStart: !!policy.instantCancel,
          ...(captureWriter ? { timesliceMs: 1000, onChunk: chunk => captureWriter.enqueue(chunk) } : {}),
          onInterrupt: reason => { if (cancelRequested && policy.instantCancel) return; stop(reason); policy.onInterrupt?.(reason); } }); stream = null;
        if (policy.instantCancel) await recording.ready;
        if (cancelRequested || !held || !live || ticket !== serial) {
          if (cancelRequested && policy.instantCancel) await discard(ref);
          else if (!saving && !pending) { state.starting = false; stop('page_hidden'); }
          return;
        }
        state.selectedId = null; state.activeId = ref.draftId; state.starting = false;
        const a = attemptView(ref); if (!a) throw new Error('CAPTURE_ATTEMPT_MISSING');
        a.startedAt = recording.startedAt; a.durationMs = 0; a.status = 'recording';
        emit('录音开始');
        ticker = setInterval(() => { if (recording && a.status === 'recording') { a.durationMs = recording.duration(); emit(undefined, { clock: true }); } }, 80);
      } catch (error) {
        if (ref && !saving && !pending) { if (cancelRequested && policy.instantCancel) await discard(ref); else await unavailable(ref); }
        else { state.readiness = 'not_checked'; state.storageFault = integrityError(error); emit(String(recordingError(error).message)); }
      } finally {
        recorder.closeStream(stream); state.starting = false;
        if (!recording && !pending && !beginIntent && !activeBinding) {
          recorder.setCaptureBusy?.(false);
          if (!recorder.mediaOwner) await mediaOwner.release();
        }
        if (!recording && !pending && !beginIntent && lock.held) await lock.release();
        starting = null; emit();
      }
    })();
    return true;
  }
  function stop(reason: RecordingEndReason | 'release' | 'max-duration' | 'interrupted' = 'released') {
    held = false;
    if (cancelRequested && policy.instantCancel) return false;
    if (state.starting && !(policy.instantCancel && recording)) { emit('操作已松开，未开始的录音不会自动补录'); return true; }
    const current = recording, ref = recordingRef;
    if (!current || !ref || attemptView(ref)?.status !== 'recording') return false;
    clearInterval(ticker); ticker = undefined;
    reason = reason === 'release' ? 'released' : reason === 'max-duration' ? 'max_duration_reached' : reason === 'interrupted' ? 'user_cancelled' : reason;
    const a = attemptView(ref)!; a.durationMs = current.duration(); a.status = 'saving'; state.activeId = ref.draftId;
    const completed = current.stop(reason);
    emit('正在保存原音…', { revealLatest: true });
    saving = (async () => {
      const result = await completed; recording = null; recordingRef = null;
      const binding = activeBinding?.attemptId === ref.attemptId ? activeBinding : undefined;
      if (result.bytes.byteLength && result.metadata) {
        a.durationMs = result.metadata.durationMs;
        pending = { ref, command: { type: 'stageCapturedAudio', operationId: binding?.stageOperationId ?? op(), ...ref, bytes: result.bytes, metadata: result.metadata },
          verify: { type: 'verifyAudio', operationId: binding?.verifyOperationId ?? op(), ...ref }, binding,
          ...(writer && current.terminal ? { seal: { result, terminal: current.terminal, writer } } : {}) };
        if (binding && !pending.seal) { emit('原音终止状态尚未核对，已保留当前页面音频，请使用救援与重新核对。'); return; }
      } else if (binding) { await unavailable(ref); return; }
      else pending = { ref, command: { type: 'captureUnavailable', operationId: op(), ...ref, endReason: 'recorder_error' } };
      await savePending();
    })().catch(async () => { recording = null; recordingRef = null; a.status = 'unconfirmed'; await scanJournal().catch(() => {}); emit('音频处理未完成，当前页面中的内容已保留，请重新检查。'); }).finally(() => { saving = null; emit(); });
    return true;
  }
  async function retry(id: string) {
    if (!pending || pending.ref.draftId !== id || starting || saving || preparing) return;
    const bundle = pending;
    saving = (async () => {
      if (bundle.binding && bundle.command.type === 'stageCapturedAudio') {
        blockedAttempts.add(bundle.ref.attemptId); await (await getJournal()).markRestoreIntent(bundle.binding);
      }
      await savePending();
    })().finally(() => { saving = null; emit(); });
    return saving;
  }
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
    if (activeBinding) {
      blockedAttempts.add(activeBinding.attemptId);
      try {
        if (!lock.held && !await claim()) throw new Error('CAPTURE_RECOVERY_OWNER_REQUIRED');
        const journal = await getJournal(); await journal.create(activeBinding); await journal.requestCancel(activeBinding);
      }
      catch (error) { await scanJournal().catch(() => {}); emit('已停止采音，但取消意图尚未成功保存；请保留页面重试取消或下载备份。'); throw error; }
    }
    await preparing; await starting;
    if ((recordingRef || pending || beginIntent) && !lock.held && !await claim()) throw new Error('请先恢复当前课堂的操作权限。');
    if (beginIntent) {
      const known = await data.readOperation(sessionId, beginIntent.operationId);
      if (known) {
        recordingRef = captureRef(known.result); sync(known.snapshot);
        if (scope && !activeBinding) {
          const binding = { ...scope, ...recordingRef, beginOperationId: beginIntent.operationId, stageOperationId: op(), verifyOperationId: op(), cancelOperationId: op() };
          const journal = await getJournal(); await journal.create(binding); activeBinding = binding; await journal.requestCancel(binding);
        }
      }
      beginIntent = null;
    }
    if (recordingRef) saving = discard(recordingRef).finally(() => { saving = null; emit(); });
    await saving;
    if (pending?.command.type === 'cancelCapture') await retry(pending.ref.draftId);
    if (pending) throw new Error('取消结果尚未确认，请重试。');
    state.activeId = null; emit();
  }
  async function finishCurrent(outcome: 'normal' | 'review' | 'interrupted' = 'normal', reason: RecordingEndReason = 'released') {
    if (policy.instantCancel && outcome === 'normal' && recording && (recording.elapsed?.() ?? recording.duration()) < 800) return cancelCurrent();
    stop(outcome === 'review' ? 'max_duration_reached' : outcome === 'interrupted' ? reason : 'released');
    await saving;
    if (pending || beginIntent || state.recoveryCandidates.length) throw new Error('保存结果待确认，请使用记录上的核对操作。');
  }
  function selectRerecord(id: string) {
    const c = state.captures.find(c => c.id === id);
    if (locked() || busy() || !c || policy.isResolved?.(c) || (!policy.canRerecord?.(c) && !['short', 'interrupted', 'max-duration', 'unavailable', 'unplayable'].includes(c.attempts.at(-1)?.status ?? ''))) return false;
    stopPlayback(); state.selectedId = id; emit(`为音频片段 ${c.captureOrder} 重新录音，请按住下方按钮`); return true;
  }
  function cancelRerecord() { if (!busy()) { state.selectedId = null; emit('已取消重录准备，原异常仍待处理'); } }
  async function play(id: string, attemptId: string) {
    if (locked() || busy()) return;
    const selected = state.captures.find(c => c.id === id)?.attempts.find(a => a.id === attemptId);
    if (!selected?.hasAudio || !selected.playable) return;
    if (state.playback?.attemptId === attemptId && state.playback.status === 'playing' && audio) {
      const ticket = playSerial, stopped = audioBinding?.stop();
      clearInterval(playPoll); playPoll = undefined; state.playback.status = 'paused';
      playbackRelease = playbackRelease.then(async () => { await stopped; await playbackLock.release(); });
      await playbackRelease;
      if (live && ticket === playSerial) { state.playbackBusy = false; emit('播放已暂停'); }
      return;
    }
    const resume = state.playback?.attemptId === attemptId && state.playback.status === 'paused' && audio;
    const released = !resume ? stopPlayback() : playbackRelease;
    const ticket = ++playSerial; state.playbackBusy = true;
    state.playback = { attemptId, status: 'loading', progress: resume ? state.playback!.progress : 0 }; emit('正在读取原音…');
    try {
      await released;
      if (!live || ticket !== playSerial || busy()) { if (ticket === playSerial) await stopPlayback(); return; }
      const acquisition = playbackLock.acquire(); playAcquiring = acquisition;
      const acquired = await acquisition;
      if (playAcquiring === acquisition) playAcquiring = null;
      if (!live || ticket !== playSerial) return; // stopPlayback owns the queued release.
      if (!acquired) { state.playback = null; state.playbackBusy = false; state.occupancy = 'other'; state.occupancyMessage = '此课堂正在另一页面录音、播放或保存，请回到该页面完成'; emit(state.occupancyMessage); return; }
      if (!resume) {
        const saved = await data.readAttemptAudio(sessionId, id, attemptId);
        if (!live || ticket !== playSerial) return;
        audioUrl = URL.createObjectURL(new Blob([saved.bytes], { type: saved.attempt.mimeType })); audio = new Audio(audioUrl);
        audioBinding = bindMediaPlayback(audio, { label: '观察原音回听' });
      }
      const player = audio; if (!player) return;
      const update = () => { if (ticket !== playSerial || !state.playback || player.paused) return; const total = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : selected.durationMs / 1000;
        state.playback = { attemptId, status: 'playing', progress: Math.min(.999, total > 0 ? player.currentTime / total : 0) }; emit('正在播放原音', { playback: true }); };
      player.onended = () => { if (ticket === playSerial) { stopPlayback(); emit('播放结束'); } };
      player.onerror = () => { if (ticket === playSerial) { stopPlayback(); state.playback = { attemptId, status: 'failed', progress: 0 }; emit('原音播放失败，请重试'); } };
      await audioBinding?.play();
      if (ticket !== playSerial || !live) { player.pause(); return; }
      update(); playPoll = setInterval(update, 80);
    } catch (error) {
      if (ticket === playSerial) { stopPlayback(); state.playback = { attemptId, status: 'failed', progress: 0 }; state.storageFault = integrityError(error); emit('原音读取或播放失败，请重新检查'); }
    }
  }
  function interrupt(reason: RecordingEndReason = 'page_hidden') {
    held = false; serial++; recorder.cancelPreparation?.(); stop(reason);
    const playbackStopped = stopPlayback(); state.readiness = 'not_checked'; emit();
    return (async () => { for (let i = 0; i < 5 && (starting || saving || preparing); i++) await Promise.allSettled([starting, saving, preparing].filter(Boolean)); recorder.release?.(); await mediaOwner.release(); await playbackStopped; })();
  }
  async function recover() {
    if (starting || saving || preparing || recording || restoring) return;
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
    if (state.recoveryCandidates.length) return '还有临时原音需要明确恢复或取消，暂不能结束';
    if (state.occupancy !== 'free') return '请先完成另一页面中的录音或保存';
    if (busy()) return '正在录音或保存，暂不能结束';
    if (state.captures.some(c => c.attempts.at(-1)?.status !== 'pending')) return '还有异常音频待处理，暂不能结束';
    return state.captures.length ? `还有 ${state.captures.length} 段音频待转写，暂不能结束` : '';
  }
  return { snapshot, prepare, adoptPrepared, begin, beginReady, cancelCurrent, finishCurrent, stop, retry, play, recover, interrupt, selectRerecord, cancelRerecord, checkOccupancy, endReason, canBegin,
    restoreCapture, cancelRecovery, exportRecovery,
    canSubmit(ref: CaptureRef) { return live && journalChecked && !state.storageFault && !blockedAttempts.has(ref.attemptId); },
    async refresh() { if (!busy()) { sync(await data.read(sessionId)); emit(); } },
    subscribe(fn: (state: CaptureState, options: CaptureEmitOptions) => void) { listeners.add(fn); fn(snapshot(), {}); return () => listeners.delete(fn); },
    setEnded(value: boolean) { state.ended = value; emit(); },
    setSessionBusy(value: boolean, message?: string) { state.sessionBusy = value; emit(message || undefined); },
    async idle() { for (let i = 0; i < 5 && (starting || saving || preparing || restoring); i++) await Promise.allSettled([starting, saving, preparing, restoring].filter(Boolean)); },
    destroy() { void interrupt('page_unloading').then(async () => { if (!injectedJournal && journalPromise) (await journalPromise).close(); removeWriteBlocker(); }).catch(() => {}); live = false; listeners.clear(); },
  };
}
