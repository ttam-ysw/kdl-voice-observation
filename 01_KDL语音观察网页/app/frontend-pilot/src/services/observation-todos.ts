import type { Classroom } from '../contracts.ts';
import type { LocalCueTask, LocalSnapshot } from '../local-contracts.ts';
import { guidanceScope } from './online-guidance-view.ts';
import type { GuidanceDisplayState } from './online-guidance-view.ts';

export interface ObservationTodo {
  id: string;
  title: string;
  action: 'record' | 'review';
  recordId?: string;
  done: boolean;
}

/** One instance per mounted workspace. Tasks are projections, never writes to the ledger. */
export function createObservationTodoModel() {
  let scope = '', localRules = '', firstIssued = false;
  let localTask: LocalCueTask | undefined;
  let onlineTarget: { subjectId: string; count: number; row: ObservationTodo } | undefined;
  let review: ObservationTodo | undefined;
  const key = (...parts: unknown[]) => JSON.stringify([scope, ...parts]);

  function enter(next: string) {
    if (next === scope) return;
    scope = next;
    localTask = onlineTarget = review = undefined;
    firstIssued = false;
    localRules = '';
  }

  function addLedgerRows(rows: ObservationTodo[], snapshot?: LocalSnapshot) {
    if (!snapshot || snapshot.ended) return rows;
    const sources = snapshot.sourceRecords ?? snapshot.records;
    const hasSource = sources.some(record => !record.revoked && !record.isDerived && !record.remote);
    if (!hasSource && !rows.some(row => row.action === 'record' && !row.done)) firstIssued = true;
    if (firstIssued && (hasSource || !rows.some(row => row.action === 'record' && !row.done))) {
      rows.push({id: key('first'), title:'保存本机第一条课堂观察', action:'record', done:hasSource});
    }

    if (snapshot.role !== 'teacher') { review = undefined; return rows; }
    const progress = snapshot.progress;
    const records = new Map(snapshot.records.filter(record => !record.revoked).map(record => [record.id, record]));
    const actionable = (id: string) => {
      const record = records.get(id);
      return record?.canReview === true && !!record.judgments?.length;
    };
    const previous = review && progress?.rows.find(row => row.id === review?.recordId);
    if (review && records.has(review.recordId!)) {
      if (progress?.syncState !== 'current' || previous && !['reviewed','no_candidates'].includes(previous.stage)) {
        rows.push(review);
        return rows;
      }
      if (previous?.stage === 'reviewed') rows.push({...review, done:true});
    }
    review = undefined;
    if (progress?.syncState !== 'current') return rows;
    const target = progress.rows.find(row => row.canOpen && actionable(row.id) && ['needs_subject','needs_review'].includes(row.stage));
    if (target) {
      const title = target.stage === 'needs_subject' ? `确认第 ${target.sequence} 条的观察对象` : `复核第 ${target.sequence} 条的对象与指标`;
      review = { id:key('review', target.id), recordId:target.id, action:'review', title, done:false };
      rows.push(review);
    }
    return rows;
  }

  function local(snapshot: LocalSnapshot): ObservationTodo[] {
    enter(JSON.stringify(['local', snapshot.classId, snapshot.observer, snapshot.role]));
    if (snapshot.ended) return [];
    const rules = snapshot.guidanceState;
    // Explicit changes of stage, exclusions, pause and focus may replace a suggestion.
    const ruleKey = JSON.stringify([rules?.revision, snapshot.subjects.map(subject => subject.id).sort()]);
    if (ruleKey !== localRules) localTask = undefined;
    localRules = ruleKey;
    const rows: ObservationTodo[] = [];
    if (!rules?.paused && (snapshot.guidanceAvailable || localTask)) {
      const row = (task: LocalCueTask, done: boolean): ObservationTodo => ({
        id:key('local-task', rules?.epoch, task.key, task.codes), title:`${task.subjectName} · ${task.action}`, action:'record', done
      });
      if (localTask && snapshot.coverage.syncCurrent && !snapshot.guidanceError) {
        const held = localTask;
        const cells = snapshot.coverage.cells.filter(cell => cell.subjectId === held.subjectId && held.codes?.includes(cell.code));
        const satisfied = cells.some(cell => cell.confirmedCount > 0);
        if (satisfied) rows.push(row(held, true));
        if (satisfied || !snapshot.guidance?.candidates.some(task => task.key === held.key)
          && !cells.some(cell => cell.uncertain || cell.needsReview)) localTask = undefined;
      }
      localTask ??= snapshot.guidance?.tasks.find(task => task.codes?.length && !rows.some(item => item.id === row(task, true).id));
      if (localTask) rows.push(row(localTask, false));
    }
    return addLedgerRows(rows, snapshot);
  }

  function online(display: GuidanceDisplayState, classroom: Classroom, memberId: string, snapshot?: LocalSnapshot): ObservationTodo[] {
    enter(guidanceScope(classroom, memberId));
    const member = classroom.members.find(row => row.memberId === memberId);
    if (classroom.status !== 'open' || member?.observation.state !== 'observing' || display.denied || snapshot?.ended) {
      enter('');
      return [];
    }
    const rows: ObservationTodo[] = [], view = display.value, context = view?.context;
    const assigned = classroom.assignments.filter(item => item.memberId === memberId).map(item => item.studentId);
    const ready = !display.error && !display.pending && view?.classId === classroom.id && view.memberId === memberId
      && context?.phase === (member.stage === 'P6' ? 'P5' : member.stage)
      && JSON.stringify([...(context.scope?.subjectIds ?? [])].sort()) === JSON.stringify([...assigned].sort())
      && (context.status === 'gaps' || context.status === 'all_involved');
    const coverage = ready && context.coverage?.every(item => item.involved + item.pending <= item.planned)
      ? context.coverage : undefined;
    const suggestion = view?.state.current ?? view?.current ?? view?.state.fallback ?? view?.fallback;
    // The online API certifies counts per student. Word the task at that same granularity.
    if (coverage) {
      if (onlineTarget) {
        const prior = coverage.find(item => item.subjectId === onlineTarget!.subjectId);
        if (prior && prior.involved >= onlineTarget.count) {
          rows.push({...onlineTarget.row, done:true});
          onlineTarget = undefined;
        } else if (prior && !prior.pending && (prior.involved + 1 < onlineTarget.count || !suggestion?.subjectIds?.includes(prior.subjectId))) {
          onlineTarget = undefined;
        }
      }
      if (!onlineTarget) {
        const target = coverage.find(item => assigned.includes(item.subjectId) && suggestion?.subjectIds?.includes(item.subjectId)
          && item.involved < item.planned && !item.pending);
        const student = classroom.students.find(item => item.id === target?.subjectId);
        if (target && student) {
          const count = target.involved + 1;
          onlineTarget = {subjectId:student.id, count, row:{id:key('plan',student.id,count), action:'record',
            title:`为${student.name}补充第 ${count} 项计划指标资料`, done:false}};
        }
      }
    }
    if (onlineTarget) rows.push(onlineTarget.row);
    return addLedgerRows(rows, snapshot);
  }
  return { local, online };
}
