import { createObservationService } from '../../data/observation-service.mjs';
import { same } from '../../data/value.mjs';
const TEXT = '  虚构：黄三说："好"\n随后传球。  ';
export const bytes = new TextEncoder().encode('M010 FICTIONAL NON-AUDIO TEST BYTES');
export const metadata = { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: 1200, endReason: 'released', audioIntegrity: 'complete' };
export function assert(condition, label) { if (!condition) throw new Error(`M010 assertion: ${label}`); }
export async function rejects(action, expected) {
  try { await action(); } catch (error) { assert(error.code === expected, `expected ${expected}, received ${error.code ?? error.message}`); return; }
  throw new Error(`Expected rejection: ${expected}`);
}
export function harness(store, sid = 'm010-fictional') {
  let id = 0;
  const service = createObservationService(store);
  const command = async (type, extra = {}) => {
    // Test producer takes a generation token at request dispatch. Explicit tokens
    // can simulate callbacks arriving late from a previous request.
    let generation = {};
    if (['asrProgress','asrResult','asrFailure'].includes(type)) {
      const s = await service.read(sid);
      const d = [...s.session.pendingCaptures,...(s.session.activeCapture ? [s.session.activeCapture] : [])].find(d=>d.draftId===extra.draftId);
      generation = { expectedAsrGeneration: d?.errorHistory.length ?? 0 };
    }
    return service.execute(sid, { type, operationId: `operation-${++id}`, ...generation, ...extra });
  };
  const begin = async () => (await command('beginCapture')).result;
  const capture = async (m = metadata) => {
    const ref = await begin();
    await command('stageAudio', { ...ref, bytes, metadata: m });
    await command('verifyAudio', ref); return ref;
  };
  const start = async () => {
    await service.create(sid, { observer: '虚构观察者', observationTarget: '虚构黄3' }, 'create');
    await command('start');
  };
  return { service, sid, command, begin, capture, start };
}
export const scenarios = [
  { name: '空会话、背景锁定与课堂隔离', async run(store) {
    const h = harness(store); await h.service.create(h.sid, { observer: ' 测试 ', observationTarget: ' 黄3 ' }, 'create');
    let s = await h.service.read(h.sid); assert(s.session.sessionStatus === 'not_started' && !s.session.endEligibility.canEnd, 'not started');
    await h.command('start');
    await rejects(() => h.command('start'), 'SESSION_ALREADY_STARTED');
    await rejects(() => h.command('start', { observationContext: {} }), 'UNKNOWN_COMMAND_FIELD');
    await h.service.create('other-class', { observer: '另一个虚构观察者', observationTarget: '蓝1' }, 'create');
    s = await h.service.read(h.sid); assert(s.observationContext.observer === ' 测试 ', 'preserve context exactly');
    assert((await h.service.read('other-class')).session.sessionStatus === 'not_started', 'session isolation');
    assert(s.session.recorderReadinessStatus === 'not_checked', 'no fake device readiness');
  } },
  { name: '保存回读前阻止下一条，结果按3/1/2返回仍依次归档', async run(store) {
    const h = harness(store); await h.start(); const first = await h.begin();
    await h.command('stageAudio', { ...first, bytes, metadata });
    assert((await h.service.read(h.sid)).session.activeCapture.phase === 'saving', 'write alone is not verified');
    await rejects(() => h.command('beginCapture'), 'FRONT_CAPTURE_BUSY');
    await rejects(() => h.command('asrResult', { ...first, text: '不得提前识别' }), 'ASR_RESULT_NOT_EXPECTED');
    await h.command('verifyAudio', first); const second = await h.capture(), third = await h.capture();
    await h.command('asrResult', { ...third, text: '虚构第三条' });
    assert((await h.service.read(h.sid)).records.length === 0, 'third waits');
    await h.command('asrResult', { ...first, text: TEXT });
    assert((await h.service.read(h.sid)).records.length === 1, 'only first archived');
    await h.command('asrResult', { ...second, text: '虚构第二条' });
    const s = await h.service.read(h.sid);
    assert(same(s.records.map(r => r.captureOrder), [1,2,3]) && s.records[0].rawText === TEXT, 'ordered verbatim records');
    assert(same(await h.service.readAudio(h.sid, s.records[0].audioId), bytes), 'formal bytes roundtrip');
  } },
  { name: '命令重试只生效一次，操作编号不能用于不同内容', async run(store) {
    const h = harness(store); await h.start();
    const cmd = { type: 'beginCapture', operationId: 'same-operation' };
    const a = await h.service.execute(h.sid, cmd), b = await h.service.execute(h.sid, cmd);
    assert(b.replayed && same(a.result, b.result), 'begin idempotency');
    await rejects(() => h.service.execute(h.sid, { ...cmd, type: 'end' }), 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT');
    await h.command('stageAudio', { ...a.result, bytes, metadata }); await h.command('verifyAudio', a.result);
    const archive = { type: 'asrResult', operationId: 'archive-once', ...a.result, text: TEXT, expectedAsrGeneration:0 };
    await h.service.execute(h.sid, archive); await h.service.execute(h.sid, archive);
    assert((await h.service.read(h.sid)).records.length === 1, 'no repeated archive');
    await rejects(() => h.service.execute(h.sid, { ...archive, text: '覆盖' }), 'OPERATION_ID_REUSED_WITH_DIFFERENT_INPUT');
  } },
  { name: '修改/撤销/恢复保持原话并阻止陈旧编辑', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.capture();
    await h.command('asrResult', { ...ref, text: TEXT });
    const recordId = (await h.service.read(h.sid)).records[0].recordId;
    await h.command('edit', { recordId, expectedRevisionCount: 0, text: '虚构黄3传球' });
    await rejects(() => h.command('edit', { recordId, expectedRevisionCount: 0, text: '旧页面覆盖' }), 'STALE_RECORD_REVISION');
    await h.command('revoke', { recordId, expectedRevisionCount: 1 });
    await rejects(() => h.command('edit', { recordId, expectedRevisionCount: 2, text: '不允许' }), 'RESTORE_BEFORE_EDIT');
    await h.command('restore', { recordId, expectedRevisionCount: 2 });
    const r = (await h.service.read(h.sid)).records[0];
    assert(r.rawText === TEXT && r.editedText === '虚构黄3传球' && !r.revoked && r.revisionHistory.length === 3, 'history');
  } },
  { name: '无原音手打必须确认，且永久保留缺失标记', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.begin();
    await h.command('captureUnavailable', { ...ref, endReason: 'start_failed' });
    await rejects(() => h.command('manualText', { ...ref, text: TEXT, confirmed: false }), 'MANUAL_CONFIRMATION_REQUIRED');
    await h.command('manualText', { ...ref, text: TEXT, confirmed: true });
    const s = await h.service.read(h.sid), r = s.records[0];
    assert(r.audioId === null && s.audioAssets.length === 0 && r.reviewReasons.includes('audio_evidence_missing'), 'no fake asset');
    await h.command('edit', { recordId: r.recordId, expectedRevisionCount: 0, text: '修订' });
    assert((await h.service.read(h.sid)).records[0].audioEvidenceStatus === 'missing_from_capture', 'missing flag survives');
  } },
  { name: '过短与中断不进入识别队列，手打与重录保留证据', async run(store) {
    const h = harness(store); await h.start();
    const short = await h.capture({ ...metadata, durationMs: 799 });
    assert((await h.service.read(h.sid)).session.pendingCaptures.length === 0, 'short not queued');
    await h.command('manualText', { ...short, text: '虚构过短手打', confirmed: true });
    const interrupted = await h.capture({ ...metadata, endReason: 'page_hidden', audioIntegrity: 'partial', durationMs: null });
    const next = (await h.command('rerecord', interrupted)).result;
    await rejects(() => h.command('stageAudio', { ...interrupted, bytes, metadata }), 'STALE_CAPTURE');
    await h.command('stageAudio', { ...next, bytes, metadata }); await h.command('verifyAudio', next);
    await h.command('asrResult', { ...next, text: TEXT });
    const s = await h.service.read(h.sid), history = s.records[1].captureAttemptHistory;
    assert(s.records[0].manualEntryReason === 'audio_too_short' && history.length === 2
      && history[0].temporaryAudioDisposition === 'retained_pending_cleanup', 'rerecord trace');
    const view = await store.read(h.sid);
    assert(view.blobs.has(`temp/${h.sid}/${interrupted.attemptId}`), 'old bytes remain');
    const partial = await h.capture({ ...metadata, endReason: 'pointer_cancelled', audioIntegrity: 'partial' });
    await h.command('manualText', { ...partial, text: '虚构中断手打', confirmed: true });
    assert((await h.service.read(h.sid)).records[2].captureStatus === 'interrupted', 'manual interrupted evidence');
  } },
  { name: '25秒受控结束保留技术复核标记', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.capture({ ...metadata, durationMs: 25000, endReason: 'max_duration_reached' });
    await h.command('asrResult', { ...ref, text: TEXT });
    const r = (await h.service.read(h.sid)).records[0]; assert(r.needsReview && r.reviewReasons.includes('max_duration_reached'), 'max duration review');
  } },
  { name: '后台识别失败阻止结束，重试保留异常历史', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.capture();
    await h.command('asrProgress', { ...ref, status: 'processing' });
    await h.command('asrFailure', { ...ref, errorCode: 'Future.Provider:Error-13' });
    await rejects(() => h.command('end'), 'UNFINISHED_OBSERVATIONS');
    await rejects(() => h.command('asrResult', { ...ref, text: '失败后的迟到结果' }), 'ASR_RESULT_NOT_EXPECTED');
    await h.command('retryAsr', ref);
    await rejects(() => h.command('asrResult', { ...ref, text:'旧请求迟到', expectedAsrGeneration:0 }), 'STALE_ASR_GENERATION');
    await h.command('asrResult', { ...ref, text: TEXT });
    const s = await h.service.read(h.sid);
    assert(s.records[0].errorHistory.length === 2 && s.records[0].errorHistory[0].code === 'Future.Provider:Error-13', 'unknown code retained');
    await h.command('end'); await h.command('recover');
    assert((await h.service.read(h.sid)).session.sessionStatus === 'ended', 'remains ended');
    await rejects(() => h.command('beginCapture'), 'SESSION_NOT_OBSERVING');
    const record = (await h.service.read(h.sid)).records[0];
    await rejects(() => h.command('edit', { recordId: record.recordId, expectedRevisionCount: record.revisionHistory.length, text: '结束后不可修改' }), 'SESSION_NOT_EDITABLE');
    await rejects(() => h.command('revoke', { recordId: record.recordId, expectedRevisionCount: record.revisionHistory.length }), 'SESSION_NOT_EDITABLE');
    await rejects(() => h.command('restore', { recordId: record.recordId, expectedRevisionCount: record.revisionHistory.length }), 'SESSION_NOT_EDITABLE');
  } },
  { name: '恢复未完成采集与处理中识别，不伪造原文', async run(store) {
    const h = harness(store); await h.start(); const queued = await h.capture();
    await h.command('asrProgress', { ...queued, status: 'uploading' }); const interrupted = await h.begin();
    await h.command('recover'); let s = await h.service.read(h.sid);
    assert(s.session.activeCapture.phase === 'awaiting_user_choice' && s.session.pendingCaptures[0].phase === 'asr_failed_waiting_action'
      && s.records.length === 0, 'unclean recovery blocks');
    await h.command('manualText', { ...interrupted, text: '虚构手打第二条', confirmed: true });
    assert((await h.service.read(h.sid)).records.length === 0, 'manual waits behind earlier ASR');
    await h.command('retryAsr', queued); await h.command('asrResult', { ...queued, text: TEXT });
    s = await h.service.read(h.sid); assert(s.records.length === 2 && s.records[1].textSource === 'manual', 'both flushed in order');
  } },
  { name: '保存已提交但尚未回读时恢复，实际核验后进入队列', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.begin();
    await h.command('stageAudio', { ...ref, bytes, metadata }); await h.command('recover');
    const s = await h.service.read(h.sid);
    assert(!s.session.activeCapture && s.session.pendingCaptures.length === 1 && s.records.length === 0, 'verified recovery no transcript');
  } },
  { name: '原始证据篡改被存储提交拒绝', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.capture(); await h.command('asrResult', { ...ref, text: TEXT });
    const { envelope } = await store.read(h.sid);
    const changed = structuredClone(envelope); changed.version++; changed.snapshot.records[0].rawText = '被覆盖';
    await rejects(() => store.commit(h.sid, envelope.version, changed), 'IMMUTABLE_EVIDENCE_CHANGED');
    assert((await h.service.read(h.sid)).records[0].rawText === TEXT, 'trusted prior unchanged');
  } },
  { name: '失败提交回滚，重试不重复编号', async run(store) {
    const h = harness(store); await h.start(); const ref = await h.begin(); const before = await h.service.read(h.sid);
    const broken = { read: id => store.read(id), commit: (sid,v,e,additions) => store.commit(sid,v,e,[...additions,...additions]) };
    const service = createObservationService(broken);
    const cmd = { type: 'stageAudio', operationId: 'same-save', ...ref, bytes, metadata };
    let failed = false; try { await service.execute(h.sid, cmd); } catch { failed = true; }
    assert(failed && same(await h.service.read(h.sid), before), 'whole transaction rollback');
    assert((await store.read(h.sid)).blobs.size === 0, 'no orphan bytes after aborted transaction');
    await h.service.execute(h.sid, cmd); await h.command('verifyAudio', ref);
    assert((await h.service.read(h.sid)).session.pendingCaptures.length === 1, 'retry once');
  } }
];
