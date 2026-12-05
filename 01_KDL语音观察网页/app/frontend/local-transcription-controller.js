import { createLocalCaptureController } from './local-capture-controller.js';
import { createCaptureLock } from './local-capture-lock.js';
import { createTranscriptionCoordinator } from '../transcription/coordinator.mjs';
import { createTranscriptionClient } from '../transcription/http-client.mjs';
import { transcriptionFailureMessage } from './transcription-failure-message.js';
import { createRecordRevisionController } from './record-revision-controller.js';

export function createLocalTranscriptionController({ data, tasks, sessionId, recorder, client, onSessionEnded, capturePolicy = {}, pollLimit,
  createCaptureController: captureFactory = createLocalCaptureController, captureScope,
  createTranscriptionCoordinator: transcriptionFactory = createTranscriptionCoordinator,
  createTranscriptionClient: clientFactory = createTranscriptionClient }) {
  const ownership = createCaptureLock(sessionId), listeners = new Set();
  let live = true, starting = false, cache = [], current = null, signature = '', refreshTail = Promise.resolve(), action = null, message = '', revisions = null;
  let draining = false, drainPromise = null;
  const lease = () => ({ get held() { return ownership.held; }, acquire: async () => ownership.held, release: async () => {} });
  const engine = transcriptionFactory({ data, tasks, client: client ?? clientFactory(), sessionId, pollLimit, isOwner: () => ownership.held,
    canSubmit: ref => capture?.canSubmit?.(ref) !== false });
  const items = s => [...s.records.map(r => cache.find(d => d.finalizeId === r.finalizeId)).filter(Boolean),
    ...s.session.pendingCaptures, ...(s.session.activeCapture ? [s.session.activeCapture] : [])].sort((a,b) => a.captureOrder-b.captureOrder);
  const capture = captureFactory({ data, sessionId, recorder, lock: lease(), playbackLock: lease(), onSessionEnded, scope: captureScope,
    policy: { ...capturePolicy, captureItems: items, recoverCommand: 'recoverCapture', canOperate: () => !draining && ownership.held && !action && !engine.view.fault && !engine.view.busy,
      isResolved: c => current?.records.some(r => r.captureOrder === c.captureOrder),
      canRerecord: c => current?.session.pendingCaptures.some(d => d.draftId === c.id && d.phase === 'asr_failed_waiting_action'),
      onSnapshot: value => { current = value; void engine.observe(value).catch(() => { message = '任务信息保存待核对，请重新检查。'; emit(); }); },
    } });
  async function refreshData() {
    if (!live) return;
    const read = await data.readCaptures(sessionId); cache = read.captures; current = read.snapshot;
    await capture.refresh(); emit();
  }
  revisions = createRecordRevisionController({ data, sessionId, refresh: refreshData, onChange: () => emit() });
  function recordView(record, value) {
    const asset = value.audioAssets?.find(item => item.recordId === record.recordId);
    return {
      id: record.sequence, recordId: record.recordId, captureOrder: record.captureOrder, capturedAt: record.capturedAt,
      durationMs: asset?.durationMs ?? 0, rawText: record.rawText, editedText: record.editedText, revoked: record.revoked,
      textSource: record.textSource, reviewReasons: [...record.reviewReasons],
      demoAudioAvailable: record.audioEvidenceStatus === 'present_local', audioEvidenceStatus: record.audioEvidenceStatus,
      revisionHistory: record.revisionHistory.map(item => ({
        revisionId: item.revisionId, type: item.action, at: item.occurredAt,
        ...(item.action === 'edit' ? { before: item.beforeText, after: item.afterText } : {}),
      })),
    };
  }
  function snapshot() {
    const s = capture.snapshot(), v = engine.view, value = v.snapshot ?? current;
    s.occupancy = ownership.held ? 'free' : 'other'; s.occupancyMessage = '此课堂正在另一页面处理，请回到原页面或重新检查';
    s.recovering ||= starting; s.commitBusy = draining || Boolean(action) || v.busy; s.storageFault ||= v.fault;
    s.draining = draining;
    s.records = value?.records.map(record => recordView(record, value)) ?? [];
    s.recordCount = s.records.length; s.activeRecordCount = s.records.filter(record => !record.revoked).length;
    s.pendingCount = (value?.session.pendingCaptures.length ?? 0) + (value?.session.activeCapture ? 1 : 0);
    s.recordRevision = revisions?.snapshot() ?? { busy: null, issue: null, message: '' };
    s.commitBusy = s.commitBusy || Boolean(s.recordRevision.busy);
    s.message = s.recordRevision.message || message || v.message || s.message;
    for (const c of s.captures) {
      const record = value?.records.find(r => r.captureOrder === c.captureOrder), draft = value && [...value.session.pendingCaptures, ...(value.session.activeCapture ? [value.session.activeCapture] : [])].find(d => d.draftId === c.id);
      const t = v.tasks.filter(t => t.draftId === c.id && t.attemptId === c.attempts.at(-1)?.id).at(-1);
      const a = c.attempts.at(-1);
      let state = 'abnormal';
      if (record) state = 'archived';
      else if (draft?.phase === 'ready_to_archive') state = 'waiting';
      else if (draft?.selectedAttemptId) {
        state = t ? ({ eligible: v.ready ? 'queued' : 'disabled', reserving: 'recognizing', uploading: 'recognizing', processing: 'recognizing',
          responded: 'saving', completed: 'waiting', 'failure-received': 'unknown', failed: 'failed', unknown: 'unknown', expired: 'expired',
          unsent: t.error === 'ASR_DISABLED' ? 'disabled' : 'offline', 'save-text-unknown': 'save-text-unknown', obsolete: 'failed' }[t.state] ?? 'unknown') : 'old-session';
        if (!t && !v.ready) state = 'disabled';
      } else if (t?.state === 'manual-received') state = 'save-text-unknown';
      const history = [...(record?.errorHistory ?? draft?.errorHistory ?? []).map(e => `${e.eventType === 'raised' ? '发生' : '已处理'}：${e.code}`),
        ...v.tasks.filter(t => t.draftId === c.id && (t.error || t.state === 'obsolete')).map(t => t.state === 'obsolete' ? '旧识别任务已停止入账' : `识别请求：${t.error}`)];
      c.transcription = { state, attemptId: a.id, generation: t?.generation ?? 0, sequence: record?.sequence ?? null,
        rawText: record?.rawText ?? draft?.rawText ?? null, source: record?.textSource ?? draft?.textSource ?? null,
        missingAudio: record?.reviewReasons.includes('audio_evidence_missing') || (!a.hasAudio && a.status === 'unavailable') || a.status === 'unplayable', history,
        unplayable: record?.audioEvidenceStatus === 'present_unplayable',
        error: state === 'failed' ? transcriptionFailureMessage(t?.error) : null };
    }
    return s;
  }
  function emit(options = {}) { if (live) for (const fn of listeners) fn(snapshot(), options); }
  const unCapture = capture.subscribe((_s, options) => emit(options));
  const unEngine = engine.subscribe(() => {
    const v = engine.view, next = JSON.stringify([v.snapshot, v.tasks.map(t => [t.id,t.state]),v.ready,v.fault]);
    if (next !== signature) {
      signature = next;
      refreshTail = refreshTail.then(refreshData)
        .catch(() => { message = '本机数据无法核对，请重新检查。'; emit(); });
    } else emit();
  });
  const online = () => { void engine.reconnect()?.catch(() => { message = '连接恢复尚未完成，请重新检查。'; emit(); }); };
  globalThis.addEventListener?.('online', online);
  async function recover() {
    if (draining || starting || action) return; starting = true; message = ''; emit();
    try {
      if (!ownership.held) await ownership.acquire();
      const saved = await data.readCaptures(sessionId); cache = saved.captures; current = saved.snapshot;
      // Recover only abandoned front capture; background requests keep their launch generation.
      await capture.recover(); await engine.start(); await refreshTail;
    } catch { message = '本机课堂恢复未完成，请重新检查。'; }
    finally { starting = false; emit(); }
  }
  function perform(work, after = () => {}) {
    if (draining || action || !ownership.held || !live || snapshot().storageFault) return false;
    message = '';
    action = Promise.resolve().then(work).then(() => true).catch(error => {
      message = error.code === 'MANUAL_VERSION_REQUIRED' ? '旧课堂保留原格式；这种手打情形请在新课堂中使用，原有数据已保留。'
        : error.code === 'FIRST_TEXT_SAVE_PENDING' ? '已有结果正在核对保存，请先核对原任务，再修改文字；原音和已收到的文字已保留。'
        : error.code === 'TASK_BUSY' ? '当前任务尚未处理完，请先核对；原音与已收到的文字会保留。'
        : error.code === 'TRANSCRIPTION_UNAVAILABLE' ? '转写服务尚未授权或未连接，原音已保留。' : '本次操作尚未完成，请重新检查；已有原音和原文已保留。';
      return false;
    }).then(async accepted => { action = null; await engine.refresh().catch(() => {}); await refreshTail; if (accepted) after(); emit(); return accepted; });
    emit(); return action;
  }
  function endReason() {
    const s = snapshot();
    if (s.ended) return '课堂已经结束';
    if (s.occupancy !== 'free') return '此课堂正在另一页面处理';
    if (s.recovering || s.sessionBusy || s.commitBusy || s.storageFault || s.activeId || s.starting) return '当前录音、保存或恢复尚未完成';
    return s.pendingCount ? `还有 ${s.pendingCount} 条待处理，暂不能结束` : '';
  }
  return { ...capture, snapshot, recover, checkOccupancy: recover, endReason,
    canBegin: () => !action && capture.canBegin(), begin: () => !action && capture.begin(),
    retryRecognition: (id, confirmed) => perform(() => engine.retry(id, confirmed)),
    queryResult: id => perform(async () => { engine.query(id); await engine.idle(); }),
    selectRerecord(id) { const accepted = perform(async () => { await engine.stopOld(id); await refreshTail; await capture.refresh(); }, () => capture.selectRerecord(id)); return accepted !== false; },
    submitManual: (id, text, confirmed) => perform(() => engine.manual(id, text, confirmed)),
    editRecord: input => revisions.edit(input), revokeRecord: input => revisions.revoke(input), restoreRecord: input => revisions.restore(input),
    loadLatestRecord: recordId => revisions.loadLatest(recordId), queryRecordOperation: recordId => revisions.queryOriginal(recordId), retryRecordOperation: recordId => revisions.retryOriginal(recordId),
    subscribe(fn) { listeners.add(fn); fn(snapshot(), {}); return () => listeners.delete(fn); },
    async idle() { await capture.idle(); await engine.idle(); await action; await refreshTail; },
    drain() {
      if (drainPromise) return drainPromise;
      draining = true;
      // Freeze ASR admission first: waiting for capture.idle() before this
      // would allow a completing request to dispatch another queued recording.
      const engineDrain = engine.drain();
      drainPromise = (async () => {
        await capture.idle(); await action; await engineDrain;
        for (;;) {
          const tail = refreshTail; await tail; await capture.idle();
          if (tail === refreshTail) return;
        }
      })();
      emit(); return drainPromise;
    },
    destroy() { live = false; revisions.destroy(); globalThis.removeEventListener?.('online', online); unCapture(); unEngine(); capture.destroy(); engine.destroy(); listeners.clear(); void capture.idle().finally(() => ownership.release()); },
  };
}
