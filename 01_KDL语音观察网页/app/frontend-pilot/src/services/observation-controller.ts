import { createLocalTranscriptionController } from './local-transcription-controller.ts';
import { createM021ExportController } from './export-controller.ts';
import type { ObservationPending, ObservationSourceRecord } from './observation-view.ts';
import type { BusinessObservationController, ObservationControllerOptions, ObservationControllerSnapshot, RevisionType } from './controller-types.ts';

const reasons: Record<string, string> = { disabled: '原音已保存，转写连接未开启', queued: '等待转写', recognizing: '正在转写', saving: '正在保存文字',
  waiting: '等待前一条处理完成', failed: '识别未完成', unknown: '识别结果待核对', expired: '识别结果已过期', 'old-session': '上次识别结果待核对',
  offline: '连接中断，原音已保留', 'save-text-unknown': '文字保存结果待核对', abnormal: '录音需处理' };
const copy = <T>(value: T): T => structuredClone(value);

/** One framework-free observation projection for the local and online scenes.
 * Input animation ends after audio persistence, independently of background ASR. */
export function createM021RealController({ data, tasks, sessionId, context, exports: services, endSession, recorder, client, pollLimit, createCaptureController, captureScope, createTranscriptionCoordinator, createTranscriptionClient, createExportController = createM021ExportController }: ObservationControllerOptions): BusinessObservationController {
  const listeners = new Set<(state: ObservationControllerSnapshot) => void>(), interrupts = new Set<() => void>(), paintedAttempts = new Set<string>();
  let live = true, sessionBusy = false, ended = false, message = '', revisionRequest: string | null = null;
  const runtime = createLocalTranscriptionController({ data, tasks, sessionId, recorder, client, pollLimit, createCaptureController, captureScope, createTranscriptionCoordinator, createTranscriptionClient,
    capturePolicy: { instantCancel: true, onInterrupt: () => { for (const fn of interrupts) fn(); } } });
  const exports = createExportController({ sessionId, ...services, onChange: emit });
  function snapshot(): ObservationControllerSnapshot {
    const s = runtime.snapshot();
    const records: ObservationSourceRecord[] = s.records.map(r => ({ id: r.recordId, sequence: r.id, order: r.captureOrder, at: r.capturedAt,
      paintSourceId: s.captures.find(c => c.captureOrder === r.captureOrder && paintedAttempts.has(c.attempts.at(-1)?.id ?? ''))?.id,
      version: r.revisionHistory.length, rawText: r.rawText, editedText: r.editedText, revoked: r.revoked, source: r.textSource,
      hasAudio: r.demoAudioAvailable, durationMs: r.durationMs,
      history: r.revisionHistory.map(h => ({ at: h.at, text: h.type === 'edit' ? `修改：${h.before} → ${h.after}` : h.type === 'revoke' ? '撤销记录' : '恢复记录' })) }));
    const pending: ObservationPending[] = [];
    for (const c of s.captures) {
      const a = c.attempts.at(-1), t = c.transcription;
      if (!a || s.records.some(r => r.captureOrder === c.captureOrder) || a.status === 'recording' || s.cancelPending
        || ['saving', 'verifying'].includes(a.status) && !paintedAttempts.has(a.id)) continue;
      pending.push({ id: c.id, sequence: c.captureOrder, order: c.captureOrder, at: c.capturedAt,
        paintPhase: !paintedAttempts.has(a.id) ? null : ['saving', 'verifying'].includes(a.status) ? 'saving'
          : ['queued', 'recognizing', 'saving', 'waiting'].includes(t.state) ? 'transcribing'
          : ['interrupted', 'max-duration'].includes(a.status) ? 'review' : null,
        reason: a.status === 'unconfirmed' ? '原音保存结果待核对' : a.status === 'max-duration' ? '已到25秒上限，请核对原音后处理'
          : a.status === 'interrupted' ? '录音被中断，已取得的原音仍保留' : a.status === 'unplayable' ? '原音无法播放，请重录或确认手动输入'
          : a.status === 'unavailable' ? '未取得原音，请重录或确认手动输入' : t.error || reasons[t.state] || '请处理此条记录',
        hasAudio: a.playable && a.hasAudio, durationMs: a.durationMs,
        query: ['unknown', 'old-session', 'save-text-unknown'].includes(t.state) || a.status === 'unconfirmed',
        canRetry: a.status === 'unconfirmed' || ['failed', 'unknown', 'expired', 'offline', 'old-session', 'save-text-unknown'].includes(t.state),
        canManual: !['recording', 'saving', 'verifying', 'unconfirmed'].includes(a.status) && !['recognizing', 'saving', 'waiting'].includes(t.state),
        canRerecord: ['short', 'interrupted', 'max-duration', 'unavailable', 'unplayable'].includes(a.status) || t.state === 'failed' });
    }
    let playback: ObservationControllerSnapshot['playback'] = null;
    if (s.playback) {
      const c = s.captures.find(c => c.attempts.some(a => a.id === s.playback?.attemptId));
      const r = c && s.records.find(r => r.captureOrder === c.captureOrder);
      playback = c ? { id: r?.recordId ?? c.id, playing: s.playback.status === 'playing', progress: s.playback.progress } : null;
    }
    const busy = !!(sessionBusy || s.recovering || s.commitBusy || s.storageFault || s.occupancy !== 'free');
    const selectedRerecord = pending.some(p => p.canRerecord && p.id === s.selectedId), journalRecovery = !!s.recoveryCandidates.length;
    const recordingBlocked = s.playbackBusy || s.captureUnconfirmed || journalRecovery || (!selectedRerecord && pending.some(p => p.canRerecord));
    return { context: copy(context), sessionId, records, pending, busy, recordingBlocked, ended: ended || s.ended,
      message: message || s.message, playback, exports: exports.snapshot(), recoveryCandidates: s.recoveryCandidates,
      microphonePrepared: recorder?.isPrepared?.(), preparationBlocked: s.playbackBusy || !!s.captureUnconfirmed || journalRecovery,
      captureOwned: s.occupancy === 'free', sourceRecoveryNeeded: !!(s.captureUnconfirmed || s.storageFault || s.recordRevision.issue || journalRecovery),
      recoveryNeeded: s.storageFault || s.captureUnconfirmed || s.occupancy !== 'free' || !!s.recordRevision.issue || journalRecovery,
      endReason: s.captureUnconfirmed ? '录音保存或取消结果尚未核对，暂不能结束。' : runtime.endReason() };
  }
  function emit() { if (live) for (const fn of listeners) fn(snapshot()); }
  const unsubscribe = runtime.subscribe(() => emit()), unsubscribeReadiness = recorder?.subscribeReadiness?.(() => emit());
  async function revise(type: RevisionType, id: string, version: number, text?: string): Promise<true | { error: string }> {
    const s = runtime.snapshot();
    if (s.occupancy !== 'free' || sessionBusy || s.storageFault || s.recovering) return { error: '课堂暂不可修改，请重新检查。' };
    const issue = s.recordRevision.issue, key = JSON.stringify([type, id, version, text]);
    let result;
    if (issue) {
      if (issue.status === 'conflict') { await runtime.loadLatestRecord(issue.recordId); return { error: '已载入最新记录。请关闭窗口，核对最新文字后重新操作。' }; }
      if (revisionRequest !== key) {
        if (issue.status === 'result-unknown') await runtime.queryRecordOperation(issue.recordId);
        const next = runtime.snapshot().recordRevision.issue;
        if (next?.status === 'retry-ready') { await runtime.loadLatestRecord(issue.recordId); revisionRequest = null; }
        return { error: next?.status === 'result-unknown' ? '上一笔操作仍待核对，请稍后重试。' : '上一笔操作已核对，请关闭窗口，检查最新记录后再修改。' };
      }
      result = issue.status === 'retry-ready' ? await runtime.retryRecordOperation(id) : await runtime.queryRecordOperation(id);
    } else {
      revisionRequest = key;
      const input = { recordId: id, expectedRevisionCount: version, ...(type === 'edit' ? { text } : {}) };
      result = await (type === 'edit' ? runtime.editRecord(input) : type === 'revoke' ? runtime.revokeRecord(input) : runtime.restoreRecord(input));
    }
    if (result.status === 'saved') { revisionRequest = null; await runtime.idle(); return true; }
    const action = { edit: '保存', revoke: '撤销', restore: '恢复' }[type];
    return { error: result.status === 'retry-ready' ? `已核对：原操作未保存。再次点击${action}可重试同一操作。`
      : result.status === 'result-unknown' ? `${action}结果待核对。再次点击${action}查询原操作。`
      : result.status === 'conflict' ? '此记录已更新。再次点击可载入最新记录，本次操作尚未保存。' : '本次操作未完成，请核对记录后重试。' };
  }
  return { snapshot, subscribe(fn) { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); },
    capture: { async prepare() { await runtime.prepare(); if (runtime.snapshot().readiness !== 'ready' || recorder?.isPrepared?.() === false) throw Error('麦克风未就绪'); },
      adoptPrepared: () => runtime.adoptPrepared(),
      async begin() { const result = await runtime.beginReady(), s = runtime.snapshot(), attempt = s.captures.find(c => c.id === s.activeId)?.attempts.at(-1); if (attempt) paintedAttempts.add(attempt.id); return result; },
      cancel: () => runtime.cancelCurrent(),
      async finish(_token, _elapsed, outcome, reason) { await runtime.finishCurrent(reason === 'interrupted' ? 'interrupted' : outcome === 'review' ? 'review' : 'normal', 'page_hidden'); },
      interrupt: () => runtime.interrupt('page_hidden'), subscribeInterrupt(fn) { interrupts.add(fn); return () => interrupts.delete(fn); } },
    edit: (id, version, text) => revise('edit', id, version, text), revise: (id, version, restoring) => revise(restoring ? 'restore' : 'revoke', id, version),
    async manual(id, text, checked) { return await runtime.submitManual(id, text, checked) ? true : { error: runtime.snapshot().message }; },
    selectRerecord: id => runtime.selectRerecord(id), restoreCapture: key => runtime.restoreCapture(key), cancelRecovery: key => runtime.cancelRecovery(key), exportRecovery: key => runtime.exportRecovery(key),
    async retryRecognition(id) {
      const c = runtime.snapshot().captures.find(c => c.id === id);
      if (c?.attempts.at(-1)?.status === 'unconfirmed') { await runtime.retry(id); return !runtime.snapshot().captureUnconfirmed; }
      const query = ['unknown', 'old-session', 'save-text-unknown'].includes(c?.transcription.state ?? '');
      return await (query ? runtime.queryResult(id) : runtime.retryRecognition(id, true)) ? true : { error: runtime.snapshot().message };
    },
    async play(id) { const s = runtime.snapshot(), r = s.records.find(r => r.recordId === id), c = s.captures.find(c => r ? c.captureOrder === r.captureOrder : c.id === id), a = c?.attempts.at(-1); if (c && a) await runtime.play(c.id, a.id); },
    async end() { const reason = snapshot().endReason; if (reason) return { error: reason }; const result = await endSession(); if (!result) return { error: '结束状态尚未保存，请重新检查。' };
      recorder?.release?.(); await runtime.refresh(); ended = true; emit(); await exports.recover(); return true; },
    exportAction: id => exports.action(id), prepareCleanup: () => exports.prepareCleanup(),
    setSessionState(state) { sessionBusy = state.busy; ended = state.session?.status === 'ended'; runtime.setSessionBusy(state.busy, state.message); emit(); },
    async recover() { message = ''; const issue = runtime.snapshot().recordRevision.issue;
      if (issue?.status === 'result-unknown') await runtime.queryRecordOperation(issue.recordId);
      else if (issue && ['retry-ready', 'conflict'].includes(issue.status)) { await runtime.loadLatestRecord(issue.recordId); revisionRequest = null; }
      await runtime.recover(); if (runtime.snapshot().ended || ended) await exports.recover(); emit(); },
    async idle() { await runtime.idle(); }, drain: () => runtime.drain(),
    destroy() { live = false; unsubscribeReadiness?.(); unsubscribe(); exports.destroy(); runtime.destroy(); listeners.clear(); interrupts.clear(); },
  };
}
export const createObservationController = createM021RealController;
