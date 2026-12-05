import { inspectRecord } from '../../../fusion/record-grammar.mjs';
import { digest } from '../../../data/value.mjs';
import { resultMatches } from '../../../fusion/source-event.mjs';
import { closeCollectionClass as closeFusionClass } from './close-classroom.ts';
import { fusionResultView, reviewableFusionJudgments } from '../../../fusion/result-view.mjs';
import { classroomProcessingProgress } from '../../../fusion/processing-progress.mjs';
import { coverageJudgments, evidenceCoverage } from '../../../fusion/evidence-coverage.mjs';
import { guidanceTasks, initialGuidance } from '../../../fusion/observation-guidance.mjs';
import { createM021RealController } from './observation-controller.ts';
import { createFusionSync } from './fusion-sync.ts';
import type { ClassroomController, ClassroomControllerOptions, ClassroomSnapshot, ClassroomSourceRecord, ControllerRawSource, FusionControllerApi, FusionPreparation, FusionRecordResult } from './controller-types.ts';
import type { FusionSourceEvent } from './sync-types.ts';
import type { ObservationControllerSnapshot } from './controller-types.ts';
import type { DerivedBinding } from './storage-repository-types.ts';

const labels: Record<string, string> = { awaiting_model_route: '原文已同步 · 分析服务尚未开启', awaiting_history: '正在补齐修订历史', analyzing: '分析中 · 可继续记录', analysis_failed: '分析未完成 · 原始记录已保存', analysis_outcome_unknown: '分析结果待核对 · 未自动重试', analysis_budget_exhausted: '本轮分析额度已用完 · 原始记录已保存' };
const codeOf = (error: unknown): string => error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : '';

/** Only a bound classroom needs the authenticated API. An unbound online-local
 * ledger remains readable without pretending that a partial API is complete. */
function requiredApi(provided: Partial<FusionControllerApi>): FusionControllerApi {
  function checked<T>(value: T | undefined): T { if (typeof value !== 'function') throw Error('FUSION_CONTROLLER_API_REQUIRED'); return value; }
  return { config: () => checked(provided.config)(), classDetails: input => checked(provided.classDetails)(input),
    postRecordEvents: input => checked(provided.postRecordEvents)(input), changes: input => checked(provided.changes)(input),
    record: input => checked(provided.record)(input), split: input => checked(provided.split)(input), review: input => checked(provided.review)(input), grantObserver: input => checked(provided.grantObserver)(input) };
}

/** Framework-free classroom business controller. Original source/grammar and
 * coverage rules remain shared pure code; there is one TS observation owner. */
export async function createFusionLiveController({ classroom, runtime, exportServices, microphone, api: suppliedApi = {}, derived, guidanceStore, endSession, createCaptureController, captureScope, createTranscriptionCoordinator, createTranscriptionClient, createExportController, createSync = createFusionSync, closeClass = closeFusionClass, isCurrent = () => true }: ClassroomControllerOptions): Promise<ClassroomController> {
  const api = requiredApi(suppliedApi);
  const subjects = classroom.subjects ? structuredClone(classroom.subjects)
    : await Promise.all(classroom.selected.map(async name => ({ name, id: 'sub-' + (await digest(new TextEncoder().encode(name.trim()))).value.slice(0, 32) })));
  const id = classroom.id, listeners = new Set<(value: ClassroomSnapshot) => void>(), observationListeners = new Set<(value: ObservationControllerSnapshot) => void>();
  const real = createM021RealController({ data: runtime.data, tasks: runtime.tasks, sessionId: id,
    context: { observer: classroom.observer, target: classroom.observationTarget ?? classroom.selected.join('、') },
    exports: exportServices, recorder: microphone, endSession, pollLimit: 400, createCaptureController, captureScope, createTranscriptionCoordinator, createTranscriptionClient, createExportController });
  let binding: DerivedBinding | null;
  try {
    await real.recover(); binding = await derived.readBinding(id);
    if (!isCurrent()) throw Object.assign(Error('当前账号或课堂已变化，原有资料仍保留。'), { code: 'FUSION_SCOPE_CHANGED' });
  } catch (error) {
    // The caller cannot dispose a controller whose construction never returned.
    // Settle admitted work before releasing its classroom owner and resources.
    try { await real.drain(); } finally { real.destroy(); }
    throw error;
  }
  let alive = true, role = '', cursor = 0, message = '', timer: ReturnType<typeof setTimeout> | undefined, modelRoute = 'disabled', lastPoll = 0;
  let supportsSplit = false, supportsAutomatic = false, syncState: 'pending' | 'unavailable' | 'current' = 'pending', lastSyncedAt: string | null = null;
  let supportedIndicators: string[] = [], guidanceState = initialGuidance(), guidanceError = '';
  if (guidanceStore) try { guidanceState = await guidanceStore.read(id); } catch (error) { guidanceError = error instanceof Error ? error.message : String(error); }
  let sourceSignatures = new Map<string, string>(), running = Promise.resolve(), sourceGeneration = 0, closeComplete = false;
  const preparation = (event: FusionSourceEvent): FusionPreparation => {
    const g = inspectRecord(event.effective_text, subjects);
    return { recordId: event.record_id, expectedEventId: event.event_id, kind: g.kind, units: g.units, checks: g.checks, subjectId: g.units.length ? null : g.subjectId };
  };
  const transport = { postRecordEvents(batch: { classId: string; events: FusionSourceEvent[] }) {
    const latest = new Map<string, FusionSourceEvent>();
    for (const e of batch.events) if (!latest.has(e.record_id) || (latest.get(e.record_id)?.source_revision ?? -1) < e.source_revision) latest.set(e.record_id, e);
    return api.postRecordEvents({ ...batch, ...(supportsAutomatic && role === 'teacher' ? { preparations: [...latest.values()].filter(e => !e.revoked).map(preparation) } : {}) });
  } };
  const results = new Map<string, FusionRecordResult>(), sync = createSync({ observation: runtime.data, derived, transport, isCurrent });
  const base = () => real.snapshot(), localIds = () => new Set(base().records.map(r => r.id));
  function remoteRecords(): ControllerRawSource[] {
    const own = localIds();
    return [...results.values()].filter(r => !own.has(r.record_id) && !r.derived_from).map(r => ({ id: r.record_id, sequence: r.source?.capture_order ?? '—', at: r.source?.captured_at ?? new Date(0).toISOString(),
      rawText: r.source?.effective_text ?? '', editedText: null, revoked: !!r.source?.revoked, version: r.source_revision, source: '同课成员', hasAudio: false, durationMs: 0, history: [], remote: true }));
  }
  function recordView(r: ControllerRawSource, supplied?: FusionRecordResult): ClassroomSourceRecord {
    const result = supplied ?? results.get(r.id), analysis = fusionResultView(result), { judgments } = analysis;
    const subjectNames = [...new Set((result?.judgments ?? []).map(j => subjects.find(s => s.id === (j.review?.teacher_subject_id ?? j.subject_id))?.name).filter((name): name is string => name !== undefined))];
    const splitSubject = subjects.find(s => s.id === result?.derived_from?.subject_id);
    if (!subjectNames.length && splitSubject) subjectNames.push(splitSubject.name);
    const matchedSubject = subjects.find(s => s.id === (!result?.split?.stale && result?.split?.subjectId));
    if (!subjectNames.length && matchedSubject) subjectNames.push(matchedSubject.name);
    const children = (result?.children ?? []).map(child => {
      if (!child.derived_from || !child.source) throw Error('FUSION_DERIVED_SOURCE_REQUIRED');
      return recordView({ id: child.record_id, sequence: String(r.sequence).padStart(3, '0') + '-' + child.derived_from.ordinal, at: r.at, rawText: child.source.effective_text,
        editedText: null, revoked: r.revoked, version: child.source_revision, history: [], remote: false, isDerived: true, parentId: r.id, parentSequence: r.sequence, originalText: r.rawText, hasAudio: false }, child);
    });
    return { ...r, capturedAt: r.at, sourceVersion: r.isDerived ? results.get(r.parentId ?? '')?.source_revision : result?.source_revision ?? r.version + 1, children, eventId: result?.event_id, split: result?.split,
      grammar: supportsSplit && !r.isDerived ? inspectRecord(r.editedText ?? r.rawText, subjects) : null,
      subjectNames: children.length ? [] : subjectNames, subject: r.remote ? '同课其他成员' : classroom.selected.join('、'),
      at: new Date(r.at).toLocaleTimeString('zh-CN', { hour12: false }), history: r.history.map(h => h.text), judgments,
      scopeNote: analysis.scopeNote, unrelatedIndicators: analysis.unrelatedIndicators, modelDiagnostics: analysis.modelDiagnostics, coverageJudgments: coverageJudgments(result),
      processing: { sourceReady: result?.history_complete === true, state: result?.analysis_state, expectedIndicators: result?.supported_indicators || [], returnedIndicators: (result?.judgments || []).map(j => j.indicator_id) },
      revision: `${r.version}:${result?.event_id ?? ''}:${result?.split?.version ?? 0}:${judgments.map(j => j.reviewVersion).join(',')}`,
      status: analysis.status ?? result?.analysis_state ?? 'awaiting_sync',
      statusText: (children.length ? `已拆分为 ${children.length} 条 · 在详情中分别复核` : '') || analysis.statusText || (result ? result.analysis_state === 'awaiting_model_route'
        ? ({ enabled: '原文已同步 · 排队分析中', credentials_required: '原文已同步 · 分析服务待配置', expired: '本轮服务连接已到期 · 原始记录已保存', budget_exhausted: labels.analysis_budget_exhausted } as Record<string, string>)[modelRoute] || labels.awaiting_model_route
        : labels[result.analysis_state] ?? '原文已同步 · 等待分析结果' : message || classroom.unsyncedNotice || '原文已保存 · 等待同步'),
      canEdit: !r.remote && !r.isDerived && !base().ended, canReview: role === 'teacher' };
  }
  function snapshot(): ClassroomSnapshot {
    const s = base(), sourceRecords = [...s.records, ...remoteRecords()].map(r => recordView(r));
    const progress = classroomProcessingProgress({ sourceRecords, pendingCaptures: s.pending, subjects, modelRoute, syncState, lastSyncedAt });
    const view = { sourceRecords, classId: binding?.classId, classTitle: classroom.title, observer: classroom.observer,
      subject: classroom.selected.join('、'), subjects, ended: s.ended, endReason: s.endReason, records: sourceRecords.flatMap(r => r.children.length ? r.children : [r]), role, message, progress,
      supportedIndicators, guidanceState, guidanceAvailable: !!guidanceStore && !guidanceError, guidanceError };
    const coverage = evidenceCoverage(view, guidanceState), guidance = guidanceTasks(coverage, guidanceState, { ended: s.ended });
    return { ...view, coverage, guidance };
  }
  const observationSnapshot = (): ObservationControllerSnapshot => { const s = base(); return { ...s, ended: false,
    recordingBlocked: s.ended || s.recordingBlocked, preparationBlocked: s.ended || s.preparationBlocked, records: [...s.records, ...remoteRecords().map(r => ({ ...r, revoked: !!r.revoked, source: r.source ?? '', durationMs: r.durationMs ?? 0 }))] }; };
  function emit() { if (!alive) return; for (const fn of observationListeners) fn(observationSnapshot()); for (const fn of listeners) fn(snapshot()); }
  function enqueue(fn: () => Promise<void>): Promise<void> {
    const task = running.then(fn);
    running = task.catch(error => { syncState = 'unavailable'; message = codeOf(error) === 'FUSION_CONFLICT' ? '原文或复核已更新，请刷新后再确认。' : '同步暂不可用 · 本机原始记录已保留'; emit(); });
    return task;
  }
  async function refresh() {
    if (!binding?.enabled || !alive) return;
    const config = await api.config(), details = await api.classDetails({ classId: binding.classId });
    modelRoute = config.modelRoute ?? 'disabled'; supportsSplit = config.features?.recordSplit === true; supportsAutomatic = config.features?.autoPreparation === true;
    if (!(config.supportedRuleHashes ?? [config.ruleHash]).includes(binding.ruleHash) || details.localSessionId !== id) throw Error('课堂绑定或规则版本不一致，已停止同步。');
    role = details.role; supportedIndicators = details.supportedIndicators || details.supported_indicators || (binding.ruleHash === config.ruleHash ? config.supportedIndicators ?? [] : ['U031']);
    if (guidanceStore) try { guidanceState = await guidanceStore.read(id); guidanceError = ''; } catch (error) { guidanceError = error instanceof Error ? error.message : String(error); }
    const generation = sourceGeneration;
    await sync.flush(id);
    const local = new Map((await sync.currentSource(id)).map(e => [e.record_id, e]));
    let page;
    do {
      page = await api.changes({ classId: binding.classId, after: cursor });
      for (const recordId of new Set(page.changes.map(c => c.record_id))) {
        const value = await api.record({ classId: binding.classId, recordId }), event = local.get(recordId);
        if (value.derived_from) { const parentId = value.derived_from.parent_id, parent = await api.record({ classId: binding.classId, recordId: parentId });
          if (generation !== sourceGeneration) return;
          if (!local.has(parentId) || local.get(parentId)?.event_id === parent.event_id) results.set(parentId, parent); continue; }
        if (generation !== sourceGeneration) return;
        if (!event || event.event_id === value.event_id) { value.judgments = event ? value.judgments.filter(j => resultMatches(event, j)) : value.judgments; results.set(recordId, value); }
        else results.delete(recordId);
      }
      cursor = page.next_cursor;
    } while (page.has_more);
    if (supportsAutomatic && role === 'teacher') for (const [recordId, value] of results) {
      if (generation !== sourceGeneration) return;
      if (value.derived_from || !value.history_complete || value.source?.revoked || value.split && !value.split.stale) continue;
      if (!value.source) throw Error('FUSION_SOURCE_REQUIRED');
      const plan = preparation(value.source);
      results.set(recordId, await api.split({ classId: binding.classId, recordId, expectedEventId: value.event_id, expectedVersion: value.split?.version || 0, automatic: true,
        kind: plan.kind, units: plan.units, checks: plan.checks, subjectId: plan.subjectId }));
    }
    if (base().ended && !closeComplete) { await closeClass({ data: runtime.data, sessionId: id, derived, createSync, isCurrent, memberId: classroom.observer }); closeComplete = true; }
    syncState = 'current'; lastSyncedAt = new Date().toISOString(); message = ''; emit();
  }
  function schedule() { if (!alive || timer) return; timer = setTimeout(() => { timer = undefined; void enqueue(refresh).catch(() => {}); }, 250); }
  const unsubscribe = real.subscribe(s => { const next = new Map(s.records.map(r => [r.id, JSON.stringify([r.version, r.revoked])]));
    const changed = [...new Set([...sourceSignatures.keys(), ...next.keys()])].filter(id => sourceSignatures.get(id) !== next.get(id));
    if (changed.length) { syncState = 'pending'; sourceSignatures = next; sourceGeneration++; for (const id of changed) results.delete(id); schedule(); } emit(); });
  if (binding) try { const config = await api.config(), details = await api.classDetails({ classId: binding.classId });
    if (!(config.supportedRuleHashes ?? [config.ruleHash]).includes(binding.ruleHash) || details.localSessionId !== id) throw Error('FUSION_CLASS_BINDING_MISMATCH');
    role = details.role; await enqueue(refresh);
  } catch { message = '课堂同步待恢复 · 本机原始记录可继续查看'; }
  const poller = setInterval(() => { if (!globalThis.document?.hidden && (listeners.size > 0 || Date.now() - lastPoll >= 15000)) { lastPoll = Date.now(); schedule(); } }, 2000);
  function checkedRecord(recordId: string, version?: number) { const r = base().records.find(r => r.id === recordId); if (!r || base().ended || version !== undefined && version !== r.version) throw Error('记录已更新或课堂已结束，请关闭详情后重新核对。'); return r; }
  return { snapshot, subscribe(fn) { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); },
    async updateGuidance(command) { if (!guidanceStore) throw Error('本机观察设置不可用；原有录音仍可继续。');
      try { guidanceState = await guidanceStore.change(id, command, () => { const current = snapshot(); return { actor: classroom.observer, role, subjects, ended: current.ended, coverage: current.coverage }; }); guidanceError = ''; emit(); return true; }
      catch (error) { try { guidanceState = await guidanceStore.read(id); } catch {} emit(); throw error; } },
    observation: { ...real, snapshot: observationSnapshot, subscribe(fn) { observationListeners.add(fn); fn(observationSnapshot()); return () => observationListeners.delete(fn); },
      edit(recordId, version, text) { checkedRecord(recordId, version); return real.edit(recordId, version, text); }, revise(recordId, version, restoring) { checkedRecord(recordId, version); return real.revise(recordId, version, restoring); } },
    exportController: real,
    async edit(recordId, text, version) { const r = checkedRecord(recordId, version); return real.edit(recordId, r.version, text); },
    async revoke(recordId, version) { const r = checkedRecord(recordId, version); return real.revise(recordId, r.version, false); },
    async restore(recordId) { const r = checkedRecord(recordId); return real.revise(recordId, r.version, true); },
    async split(recordId, version, body) { await enqueue(async () => { const current = snapshot().sourceRecords.find(r => r.id === recordId);
      if (role !== 'teacher' || !binding || !current || current.version !== version || !body.expectedEventId || current.eventId !== body.expectedEventId) throw Error('原文或同步状态已变化，请刷新后再核对拆分。');
      const subjectId = body.units?.length ? null : inspectRecord(current.editedText ?? current.rawText, subjects).subjectId;
      results.set(recordId, await api.split({ classId: binding.classId, recordId, ...body, subjectId })); emit(); }); return true; },
    async review(recordId, revision, choices) { await enqueue(async () => { const current = snapshot().records.find(r => r.id === recordId), parentId = current?.parentId;
      const result = parentId ? results.get(parentId)?.children?.find(c => c.record_id === recordId) : results.get(recordId);
      if (role !== 'teacher' || !binding || !current || current.revision !== revision || !result) throw Error('候选判断已变化，请关闭详情重新核对。');
      for (const j of reviewableFusionJudgments(result, choices)) { const choice = choices[j.judgment_id]; if (choice === undefined) throw Error('FUSION_REVIEW_CHOICE_REQUIRED');
        await api.review({ classId: binding.classId, judgmentId: j.judgment_id, expectedEventId: result.event_id, expectedReviewVersion: j.review_version, decision: 'accept',
          teacherDirection: typeof choice === 'string' ? choice : choice.direction, teacherSubjectId: typeof choice === 'string' ? j.review?.teacher_subject_id ?? j.subject_id : choice.subjectId ?? j.review?.teacher_subject_id ?? j.subject_id }); }
      const refreshId = parentId || recordId; results.set(refreshId, await api.record({ classId: binding.classId, recordId: refreshId })); emit(); }); return true; },
    async end() { const result = await real.end(); if (result !== true) return result; void enqueue(refresh).catch(() => {}); return true; },
    retry: () => enqueue(refresh), refresh: () => enqueue(refresh),
    async grant(memberId) { if (role !== 'teacher' || !binding) throw Error('只有本课教师可以授权。'); return api.grantObserver({ classId: binding.classId, memberId }); },
    destroy() { alive = false; clearTimeout(timer); clearInterval(poller); unsubscribe(); real.destroy(); listeners.clear(); observationListeners.clear(); },
  };
}
