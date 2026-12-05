import { ApiError, object } from '../contracts.ts';
import type { Classroom, Member } from '../contracts.ts';
import type { GuidanceCommands } from './guidance-commands.ts';

export interface GuidanceSuggestion {
  question?: string; action?: string; condition?: string; subjectIds?: string[]; indicatorIds?: string[];
  source_refs?: { quote: string; record_id: string; raw_revision: number; start: number; end: number }[];
}
export interface OnlineGuidanceView {
  schema: 'kdl.guidance.v1'; classId: string; memberId: string; available?: boolean; status?: string;
  current?: GuidanceSuggestion | null; fallback?: GuidanceSuggestion | null;
  state: { status?: string; retryAllowed?: boolean; current?: GuidanceSuggestion | null; fallback?: GuidanceSuggestion | null;
    stageReminder?: { question: string; stage: string; notificationKey?: string } | null;
    stageStatus?: { frequency?: { status?: string } } };
  context?: { notice?: string; phase?: string; status?: string; scope?: { subjectIds: string[] };
    coverage?: { subjectId: string; involved: number; planned: number; pending: number }[] };
  job?: { status?: string; retryAllowed?: boolean } | null;
}
function validSuggestion(value: unknown) {
  if (value === null || value === undefined) return true;
  return object(value) && ['question','action','condition'].every(k => value[k] === undefined || typeof value[k] === 'string')
    && ['subjectIds','indicatorIds'].every(k => value[k] === undefined || Array.isArray(value[k]) && value[k].every(v => typeof v === 'string'))
    && (value.source_refs === undefined || Array.isArray(value.source_refs) && value.source_refs.every(ref => object(ref)
      && typeof ref.quote === 'string' && typeof ref.record_id === 'string' && Number.isSafeInteger(ref.raw_revision)
      && Number.isSafeInteger(ref.start) && Number.isSafeInteger(ref.end) && Number(ref.start) >= 0 && Number(ref.end) >= Number(ref.start)));
}
export function validateOnlineGuidance(value: unknown, classId: string, memberId: string): OnlineGuidanceView {
  const fail = () => { throw new ApiError('课堂提醒的协议或来源无法核对，未显示该结果。', 0, 'GUIDANCE_INVALID_RESPONSE', true); };
  if (!object(value) || value.schema !== 'kdl.guidance.v1' || value.classId !== classId || value.memberId !== memberId || !object(value.state)) return fail();
  const state = value.state, reminder = state.stageReminder, stage = state.stageStatus, context = value.context;
  if (![value.current,value.fallback,state.current,state.fallback].every(validSuggestion)
    || [value.status,state.status].some(status => status !== undefined && typeof status !== 'string')
    || state.retryAllowed !== undefined && typeof state.retryAllowed !== 'boolean'
    || reminder !== undefined && reminder !== null && (!object(reminder) || typeof reminder.question !== 'string' || typeof reminder.stage !== 'string' || reminder.notificationKey !== undefined && typeof reminder.notificationKey !== 'string')
    || stage !== undefined && (!object(stage) || stage.frequency !== undefined && (!object(stage.frequency) || stage.frequency.status !== undefined && typeof stage.frequency.status !== 'string'))
    || value.job !== undefined && value.job !== null && (!object(value.job) || value.job.status !== undefined && typeof value.job.status !== 'string' || value.job.retryAllowed !== undefined && typeof value.job.retryAllowed !== 'boolean')
    || context !== undefined && (!object(context) || ['notice','phase'].some(k => context[k] !== undefined && typeof context[k] !== 'string')
      || context.scope !== undefined && (!object(context.scope) || !Array.isArray(context.scope.subjectIds) || !context.scope.subjectIds.every(v => typeof v === 'string'))
      || context.coverage !== undefined && (!Array.isArray(context.coverage) || !context.coverage.every(row => object(row) && typeof row.subjectId === 'string'
        && ['involved','planned','pending'].every(k => Number.isSafeInteger(row[k]) && Number(row[k]) >= 0))))) return fail();
  return value as unknown as OnlineGuidanceView;
}
export const guidanceAllowsRetry = (value: OnlineGuidanceView | null) => value?.available !== false && value?.state.status === 'failed' && value.state.retryAllowed === true
  && (!value.job || value.job.status === 'failed' && value.job.retryAllowed === true);
export const guidanceOutcomeUnknown = (value: OnlineGuidanceView | null) => ['unknown','outcome_unknown'].includes(value?.state.status ?? '') || ['unknown','outcome_unknown'].includes(value?.job?.status ?? '');
export function guidanceScope(classroom: Classroom, memberId: string) {
  const member = classroom.members.find(row => row.memberId === memberId);
  const extensions: unknown = classroom;
  const planned = object(extensions) && Array.isArray(extensions.plannedIndicatorIds) && extensions.plannedIndicatorIds.every(id => typeof id === 'string') ? extensions.plannedIndicatorIds : classroom.indicatorIds;
  const versions = object(extensions) && Array.isArray(extensions.assignmentVersions) ? extensions.assignmentVersions.filter(row => object(row) && typeof row.studentId === 'string' && Number.isSafeInteger(row.version)).map(row => [row.studentId,row.version]).sort() : [];
  return JSON.stringify([classroom.id,memberId,member?.stage,member?.observation.state,
    classroom.assignments.filter(row => row.memberId === memberId).map(row => [row.studentId,object(row) && typeof row.version === 'number' ? row.version : null]).sort(), [...planned].sort(), versions]);
}
export interface GuidanceDisplayState { value: OnlineGuidanceView | null; error: string; busy: boolean; denied: boolean; pending: boolean; }
/** Presentation coordination only. The durable command service is the sole
 * request owner; coalesced background refreshes are reads, never a paid replay. */
export function createOnlineGuidanceView(options: { commands: GuidanceCommands; getClassroom(): Classroom; getMember(): Member | null; isCurrent(): boolean;
  isBusy(): boolean; isVisible?(): boolean; notify?(): void; timeoutMs?: number }) {
  const initial = options.getMember(); if (!initial) throw Error('课堂提醒尚未登录。');
  const actor = { id: initial.id, role: initial.role }, classId = options.getClassroom().id;
  let alive = true, invalidated = false, value: OnlineGuidanceView | null = null, error = '', busy = false, denied = false, snapshotKey = '', announced: string | null = null;
  let presented: OnlineGuidanceView | null = null, presentedKey = '';
  let requestController: AbortController | null = null, queuedRead = false;
  const listeners = new Set<(state: GuidanceDisplayState) => void>();
  const key = () => guidanceScope(options.getClassroom(), actor.id);
  function current() {
    const member = options.getMember();
    if (!options.isCurrent() || member?.id !== actor.id || member.role !== actor.role || options.getClassroom().id !== classId) invalidated = true;
    return alive && !invalidated;
  }
  function snapshot(): GuidanceDisplayState {
    const valid = current(), scope = key();
    if (valid && !options.isBusy()) { presented = snapshotKey === scope ? value : null; presentedKey = scope; }
    return { value: valid && presentedKey === scope ? presented : null, error, busy, denied, pending: options.commands.hasPending() };
  }
  const emit = () => { if (alive) { const state = snapshot(); for (const listener of listeners) listener(state); } };
  async function request(action: string | null = null) {
    if (!current()) return;
    if (busy) { if (!action || action === 'refresh') queuedRead = true; return; }
    if (options.commands.hasPending() || guidanceOutcomeUnknown(snapshot().value)) action = null;
    if (action === 'retry' && !guidanceAllowsRetry(snapshot().value)) { error = '当前状态不允许重试，请先刷新核对。'; emit(); return; }
    const scope = key(), abort = new AbortController(); requestController = abort; busy = true; emit();
    const timer = setTimeout(() => abort.abort(), options.timeoutMs ?? 15000);
    try {
      const next = validateOnlineGuidance(await options.commands.request(action, { signal: abort.signal, isCurrent: () => current() && scope === key() }), classId, actor.id);
      if (!current() || scope !== key()) return;
      const classroom = options.getClassroom(), member = classroom.members.find(row => row.memberId === actor.id), expectedPhase = member?.stage === 'P6' ? 'P5' : member?.stage;
      if (next.context?.phase !== undefined && next.context.phase !== expectedPhase || next.context?.scope && JSON.stringify([...next.context.scope.subjectIds].sort()) !== JSON.stringify(classroom.assignments.filter(row => row.memberId === actor.id).map(row => row.studentId).sort())) return;
      value = next; snapshotKey = scope; denied = false; error = options.commands.hasPending() ? '上次提交结果尚待核对，已读取当前状态，暂不重复提交。' : '';
      const suggestion = next.state.current ?? next.current ?? next.state.fallback ?? next.fallback;
      const identity = next.state.stageReminder?.notificationKey ?? (suggestion ? JSON.stringify([suggestion.question ?? suggestion.action,suggestion.subjectIds,suggestion.indicatorIds,suggestion.source_refs]) : null);
      if (identity && identity !== announced) { if (announced !== null && !options.isBusy() && options.isVisible?.() !== false) { try { options.notify?.(); } catch {} } announced = identity; }
      return next;
    } catch (cause) {
      if (current() && scope === key()) {
        if (object(cause) && [401,403,404].includes(Number(cause.status))) { value = null; snapshotKey = ''; denied = true; }
        error = cause instanceof Error ? cause.message : '课堂提醒暂不可用，已保存的记录不受影响。';
      }
    } finally {
      clearTimeout(timer); if (requestController === abort) requestController = null; busy = false; emit();
      if (queuedRead && current()) { queuedRead = false; queueMicrotask(() => { void request(); }); }
    }
  }
  return { snapshot, request, read: () => request(), refresh: () => request('refresh'),
    render: emit, subscribe(listener: (state: GuidanceDisplayState) => void) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    destroy() { alive = false; requestController?.abort(); listeners.clear(); value = null; queuedRead = false; } };
}
