import { guidanceCatalog } from './guidance-catalog.mjs';
import { coverageKey } from './evidence-coverage.mjs';
import { observationPrompts, phaseTaskOrder } from './guidance-prompts.mjs';

export const opportunityLabels = Object.freeze({ UNKNOWN: '机会待确认', NOT_APPLICABLE: '本课不适用',
  FUTURE_PHASE: '后续阶段再看', NO_OPPORTUNITY_YET: '尚无观察机会', AVAILABLE: '当前有机会', MISSED_OPPORTUNITY: '本次未能观察' });
const need = (condition, message) => { if (!condition) throw Error(message); };
const codes = new Set(guidanceCatalog.indicators.map(i => i.id));
export const initialGuidance = () => ({ schema: 'kdl.guidance.v1', revision: 0, phase: null, epoch: 0,
  round: 1, paused: false, elapsedMs: 0, clockAt: null, history: [], opportunities: {}, focus: [],
  cooldowns: {}, sufficiency: {}, activeTask: null });
export function observationClock(state, now = Date.now()) {
  return state.elapsedMs + (!state.paused && state.clockAt != null ? Math.max(0, now - state.clockAt) : 0);
}
export function opportunityFor(state, subjectId, code) {
  const saved = state.opportunities[coverageKey(subjectId, code)];
  if (saved?.status === 'NOT_APPLICABLE') return saved;
  return saved?.epoch === state.epoch ? saved : { status: 'UNKNOWN', reason: '', epoch: state.epoch };
}

// Commands are committed against the latest IndexedDB revision. Scope changes
// expire opportunities but preserve evidence, reasons and the complete history.
export function changeGuidance(previous, command, context, now = Date.now()) {
  const state = structuredClone(previous || initialGuidance());
  need(context?.actor && context.role === 'teacher', '仅本课教师可保存观察设置。');
  need(Number.isFinite(now), '时间不可用，请刷新。');
  need(command.expectedRevision === state.revision, '观察设置已在其他页面更新，请重新打开后保存。');
  const subject = id => need(context.subjects.some(s => s.id === id), '对象不在本课观察名单中。');
  const code = value => need(codes.has(value), '指标不可用。');
  const reason = value => { need(typeof value === 'string' && value.trim().length > 0 && value.length <= 500, '请填写简短原因（不超过500字）。'); return value.trim(); };
  state.elapsedMs = observationClock(state, now); state.clockAt = state.phase && !state.paused ? now : null;
  switch (command.type) {
    case 'phase':
      need(!context.ended, '课堂已结束，可继续查看证据。');
      need(guidanceCatalog.phases.some(p => p.id === command.phase), '请选择课堂阶段。');
      if (state.phase !== command.phase || command.nextRound === true) {
        if (command.nextRound === true) state.round++;
        state.phase = command.phase; state.epoch++; state.activeTask = null;
        state.clockAt = state.paused ? null : now;
      }
      break;
    case 'pause':
      need(!context.ended, '课堂已结束。');
      need(typeof command.paused === 'boolean', '暂停状态无效。');
      state.paused = command.paused; state.clockAt = state.paused || !state.phase ? null : now; break;
    case 'focus':
      need(Array.isArray(command.codes) && command.codes.length <= codes.size, '请选择关注指标。');
      command.codes.forEach(code); state.focus = [...new Set(command.codes)]; break;
    case 'opportunity': {
      subject(command.subjectId); code(command.code);
      need(!!state.phase && !context.ended, '请先选择课堂阶段。');
      need(Object.hasOwn(opportunityLabels, command.status), '机会状态无效。');
      const why = reason(command.reason);
      const restrictions = [...(context.coverage.cells.find(c => c.subjectId === command.subjectId && c.code === command.code)?.restrictedBasis || [])].sort();
      if (command.status === 'AVAILABLE') need(JSON.stringify(command.checkedRestrictions || []) === JSON.stringify(restrictions),
        '限制观察条件的记录已更新，请重新打开本项核对后再确认当前有机会。');
      state.opportunities[coverageKey(command.subjectId, command.code)] = {
        status: command.status, reason: why, epoch: state.epoch, phase: state.phase, round: state.round,
        at: now, actor: context.actor,
        // If a limiting context arrives later, an older AVAILABLE setting
        // cannot keep urging collection until the teacher rechecks conditions.
        checkedRestrictions: restrictions,
      }; break;
    }
    case 'sufficient': {
      subject(command.subjectId); code(command.code);
      const key = coverageKey(command.subjectId, command.code), cell = context.coverage.cells.find(c => c.key === key);
      need(cell?.canConfirm && cell.basis.length > 0, '需要当前已同步、经教师确认的可评价证据。');
      need(JSON.stringify(command.basis) === JSON.stringify(cell.basis), '证据已更新，请重新核对后再确认充分。');
      state.sufficiency[key] = { scope: 'class', reason: reason(command.reason), actor: context.actor, at: now,
        basis: [...cell.basis], ruleVersion: guidanceCatalog.version }; break;
    }
    case 'clearSufficient':
      subject(command.subjectId); code(command.code);
      delete state.sufficiency[coverageKey(command.subjectId, command.code)]; break;
    case 'skip': case 'dismiss': case 'defer': case 'observe': {
      subject(command.subjectId);
      const task = guidanceTasks(context.coverage, state, { ended: context.ended, now }).candidates
        .find(t => t.subjectId === command.subjectId && t.id === command.taskId);
      need(task, '提醒条件已变化，请重新查看当前任务。');
      if (command.type === 'dismiss') {
        state.dismissed ??= {};
        state.dismissed[task.key] = state.epoch;
      } else state.cooldowns[task.key] = state.elapsedMs + 10 * 60 * 1000;
      state.lastSubject = task.subjectId;
      state.activeTask = null;
      if (command.type === 'observe') state.activeTask = { id: task.id, subjectId: task.subjectId,
        title: task.title, action: task.action, codes: task.codes, epoch: state.epoch,
        sourceCount: context.coverage.sourceCount };
      break;
    }
    case 'clearTask': state.activeTask = null; break;
    case 'restoreSuggestions':
      need(!context.ended, '课堂已结束。');
      for (const [key, epoch] of Object.entries(state.dismissed || {}))
        if (epoch === state.epoch) delete state.dismissed[key];
      break;
    default: throw Error('未知观察设置操作。');
  }
  state.revision++;
  state.history.push({ type: command.type, at: now, actor: context.actor, phase: state.phase,
    round: state.round, epoch: state.epoch, detail: structuredClone({ ...command, expectedRevision: undefined }) });
  return state;
}

export function guidanceTasks(coverage, state, { ended = false, recording = false, now = Date.now() } = {}) {
  const clock = observationClock(state, now), tasks = [], focus = new Set(state.focus);
  const scoped = coverage.cells.filter(c => c.supported && (!focus.size || focus.has(c.code)));
  const pendingContext = scoped.filter(c => guidanceCatalog.indicators.find(i => i.id === c.code)?.promptPhases.includes(state.phase)
    && opportunityFor(state, c.subjectId, c.code).status === 'UNKNOWN');
  if (ended || recording || state.paused || !state.phase || !coverage.syncCurrent)
    return { tasks, candidates: [], pendingContext: pendingContext.length, quiet: true };
  const eligible = scoped.filter(c => !c.uncertain && !c.needsReview && !c.confirmedCount
    && ['UNKNOWN', 'AVAILABLE'].includes(opportunityFor(state, c.subjectId, c.code).status)
    && (c.restrictedBasis || []).every(basis => opportunityFor(state, c.subjectId, c.code).checkedRestrictions?.includes(basis))
    && guidanceCatalog.indicators.find(i => i.id === c.code)?.promptPhases.includes(state.phase));
  for (const subjectId of [...new Set(eligible.map(c => c.subjectId))]) {
    const selected = new Set();
    for (const task of guidanceCatalog.tasks) {
      const key = JSON.stringify([subjectId, task.id]);
      if (!task.promptPhases.includes(state.phase) || (state.cooldowns[key] || 0) > clock
        || state.dismissed?.[key] === state.epoch) continue;
      const cells = eligible.filter(c => c.subjectId === subjectId && task.relatedIndicatorIds.includes(c.code) && !selected.has(c.code));
      if (!cells.length) continue;
      cells.forEach(c => selected.add(c.code));
      tasks.push({ ...task, key, subjectId, subjectName: cells[0].subjectName,
        action: observationPrompts[task.id], conditional: true, codes: cells.map(c => c.code),
        opportunityKnown: cells.some(c => opportunityFor(state, subjectId, c.code).status === 'AVAILABLE') });
    }
  }
  // Prefer less-observed subjects. A skip rotates to another subject when
  // possible, without asserting any change in opportunity or coverage.
  const order = phaseTaskOrder[state.phase] || [];
  const rank = id => order.includes(id) ? order.indexOf(id) : order.length + guidanceCatalog.tasks.findIndex(t => t.id === id);
  tasks.sort((a, b) => Number(a.subjectId === state.lastSubject) - Number(b.subjectId === state.lastSubject)
    || (coverage.observationCounts?.[a.subjectId] || 0) - (coverage.observationCounts?.[b.subjectId] || 0)
    || Number(b.opportunityKnown) - Number(a.opportunityKnown) || rank(a.id) - rank(b.id));
  return { tasks: tasks.slice(0, 1), candidates: tasks, pendingContext: pendingContext.length, quiet: false };
}
