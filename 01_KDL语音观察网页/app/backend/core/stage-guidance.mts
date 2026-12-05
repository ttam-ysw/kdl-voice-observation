import type { StageState, FrequencyResult, FrequencyWindow } from '../types/guidance-store.ts';
import type { ClassMember } from '../../contracts/collection-contracts.ts';
import { createHash } from 'node:crypto';
import { validateSourceRef } from "../../fusion/online-evidence.mjs";




const MINUTE: number = 60000, phaseOf =  ( phase: string) => phase === 'P6' ? 'P5' : phase;

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

const date = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;

const fresh = (member: Partial<ClassMember>, now: number) => {
    const age = now - date(member.reportedState?.reportedAt);
    return Number.isFinite(age) && age >= 0 && age <= MINUTE;
};

function intervals(member: Partial<ClassMember>, now: number): [
    number,
    number
][] | null {
    const raw = member.observation?.intervals;
    if (!Array.isArray(raw))
        return null;
    const parsed = raw.map(value =>  [date(value.startAt), value.endAt === null ? now : date(value.endAt)] as [
        number,
        number
    ]);
    if (parsed.some(([start, end]) => !Number.isFinite(start) || !Number.isFinite(end) || end < start))
        return null;

    const merged: [
        number,
        number
    ][] = [];
    for (const range of parsed.sort((a, b) => a[0] - b[0])) {
        const last = merged.at(-1);
        if (last && range[0] <= last[1])
            last[1] = Math.max(last[1], range[1]);
        else
            merged.push([...range]);
    }
    return merged;
}

const overlap = (ranges: [
    number,
    number
][], start: number, end: number) => ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(end, b) - Math.max(start, a)), 0);

export function calculateClassroomFrequency({ classroom, materials = [], bundles = [], now = Date.now() }: import("../types/guidance-store.ts").StageInput): FrequencyResult {
    const endAt = date(classroom.plannedEndAt);
    if (!Number.isFinite(endAt))
        return { status: 'disabled', reason: 'missing_planned_end', notice: '未设置预计结束时间，倒数 13 分钟提醒未启用。' };
    const remainingMs = endAt - now;
    if (remainingMs > 13 * MINUTE)
        return { status: 'not_due', reason: 'more_than_13_minutes', remainingMs };
    const firstStart = now - 10 * MINUTE, split = now - 5 * MINUTE;

    const windows: [FrequencyWindow, FrequencyWindow] = [{ startAt: firstStart, endAt: split, personMs: 0, count: 0, materialIds: [] },
        { startAt: split, endAt: now, personMs: 0, count: 0, materialIds: [] }];

    const unknown = (reason: string): FrequencyResult => ({ status: 'unknown', reason, remainingMs, notice: '比赛观察频率未确定，继续保留当前阶段。' });
    const observerIds = [];
    for (const member of classroom.members || []) {
        const ranges = intervals(member, now);
        if (!ranges)
            return unknown('unknown_observation_intervals');
        const spans = windows.map(window => overlap(ranges, window.startAt, window.endAt));
        if (!spans.some(Boolean)) {
            if (member.observation?.startedAt && !ranges.length)
                return unknown('unknown_observation_intervals');
            continue;
        }
        if (!fresh(member, now) ||  (member.reportedState as NonNullable<ClassMember["reportedState"]>).pendingUploads !== 0 ||  (member.reportedState as NonNullable<ClassMember["reportedState"]>).pendingProcessing !== 0)
            return unknown('unknown_sync_or_presence');
        observerIds.push(member.memberId);
        spans.forEach((span, index) => { windows[index]!.personMs += span; });
    }
    if (windows.some(window => window.personMs <= 0))
        return unknown('insufficient_observation_intervals');
    const seen = new Set();
    for (const material of materials.filter(item => item.classId === classroom.id && !item.revoked)) {
        if (seen.has(material.id))
            continue;
        seen.add(material.id);
        const capturedAt = date(material.captureStartedAt);
        if (!Number.isFinite(capturedAt))
            return unknown('missing_capture_time');
        if (capturedAt < firstStart || capturedAt >= now)
            continue;
        if (!['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6'].includes(material.stageAtCapture as string))
            return unknown('missing_capture_stage');
        if (!material.audioReady || !material.firstTranscript)
            return unknown('pending_original');
        const bundle = bundles.find(item => item.materialId === material.id), batch = bundle?.current;
        const text = material.effectiveText ?? material.firstTranscript.text ?? '';
        if (bundle?.status !== 'complete' || !batch || batch.stale || batch.source?.version !== material.version
            || batch.source.materialId !== material.id || batch.source.text !== text || batch.source.sha256 !== sha(text))
            return unknown('pending_current_classification');
        const units = (batch.units || []).filter(unit => unit.status !== 'rejected' && unit.sourceType !== 'interviewer_question');
        if (units.some(unit => !unit.subjectIds?.length || !unit.indicatorIds?.length || !unit.source_refs?.length
            || !unit.source_refs.every(ref => validateSourceRef(batch.source, ref))))
            return unknown('uncertain_classification');
        if (material.stageAtCapture !== 'P3' || !units.length)
            continue;
        const member = classroom.members.find(item => item.memberId === material.authorId), ranges = member && intervals(member, now);
        if (!ranges || !ranges.some(([start, end]) => capturedAt >= start && capturedAt < end))
            return unknown('capture_outside_known_observation');
        const window = windows[capturedAt < split ? 0 : 1];
        window.count++;
        window.materialIds.push(material.id);
    }
    for (const window of windows)
        window.ratePerPersonMinute = window.count / (window.personMs / MINUTE);
    const enough = windows[0].count >= 5;
    const decreased = enough &&  windows[1].ratePerPersonMinute as number <=  (windows[0].ratePerPersonMinute as number) * 0.5;
    return { status: decreased ? 'decreased' : enough ? 'stable' : 'insufficient', reason: decreased ? 'at_least_50_percent_drop' : enough ? 'no_50_percent_drop' : 'previous_window_under_5',
        remainingMs, observerIds, windows, decreaseFraction:  windows[0].ratePerPersonMinute as number > 0 ? 1 -  (windows[1].ratePerPersonMinute as number) /  (windows[0].ratePerPersonMinute as number) : null };
}

export function reduceClassroomStage(previous: StageState | null | undefined, { classroom, memberId, materials = [], bundles = [], now = Date.now(), recording = false }: import("../types/guidance-store.ts").StageInput, action: string = 'refresh'): import("../types/guidance-store.ts").StageResult {
    const state = structuredClone(previous || { phase: null, enteredAt: null, majority: null, keptMajorityStage: null, handledCompetitionRound: 0, handledEnding: null });
    const member = classroom.members.find(item => item.memberId === memberId), phase = phaseOf(member?.stage || 'P0');
    const observing = member?.observation?.state === 'observing';
    // This is the first trusted server observation of a transition. Never invent
    // elapsed stage time before the persistent tracker existed.
    if (phase !== state.phase) {
        state.phase = phase;
        state.enteredAt = now;
        state.handledCompetitionRound = 0;
        state.handledEnding = null;
    }
    const active = classroom.members.filter(item => item.observation?.state === 'observing' && fresh(item, now));
    const counts =  new Map() as Map<string, number>;
    for (const item of active)
        counts.set(phaseOf(item.stage), (counts.get(phaseOf(item.stage)) || 0) + 1);
    const target = [...counts].find(([_phase, count]) => count >= 4 && 2 * count > active.length)?.[0] || null;
    const m = target ? counts.get(target) : 0;
    if (!target)
        state.majority = null;
    else {
        if (state.majority?.target !== target ||  state.majority.validUntil as number < now)
            state.majority = { target, since: now };
        // Earliest expiry is conservative: no unnoticed offline gap can satisfy 8s.
        state.majority.validUntil = Math.min(...active.map(item => date( (item.reportedState as NonNullable<ClassMember["reportedState"]>).reportedAt) + MINUTE));
        state.majority.N = active.length;
        state.majority.m = m;
        state.majority.memberIds = active.filter(item => phaseOf(item.stage) === target).map(item => item.memberId).sort();
    }
    const qualified = target && now -  (state.majority as NonNullable<StageState["majority"]>).since >= 8000;
    if (qualified && state.keptMajorityStage && target !== state.keptMajorityStage)
        state.keptMajorityStage = null;
    const ranges = intervals(member || {}, now);
    const elapsedMs = phase === 'P3' && ranges ? overlap(ranges, state.enteredAt as number, now) : 0;
    const round = Math.floor(elapsedMs / (12 * MINUTE));
    const frequency = phase === 'P3' ? calculateClassroomFrequency({ classroom, materials, bundles, now }) : { status: 'not_applicable' as const, reason: 'not_in_competition' };

    let reminder: import("../types/guidance-store.ts").StageReminder | null = null;
    if (observing && qualified && target !== phase && state.keptMajorityStage !== target)
        reminder = {
            id: `majority-${target}-${ (state.majority as NonNullable<StageState["majority"]>).since}`, stage: target as string, reason: 'majority', question: '同课多数观察员已进入另一个阶段，要切换吗？', source: structuredClone(state.majority as NonNullable<StageState["majority"]>)
        };
    else if (observing && phase === 'P3' && frequency.status === 'decreased' && state.handledEnding !== state.enteredAt)
        reminder = {
            id: `ending-${state.enteredAt}`, stage: 'P5', reason: 'ending_frequency', question: '课堂已接近结束，比赛观察频率下降，现在进入课末整理了吗？', source: structuredClone(frequency)
        };
    else if (observing && phase === 'P3' && round > state.handledCompetitionRound)
        reminder = {
            id: `competition-${state.enteredAt}-${round}`, stage: 'P4', reason: 'competition_12min', question: '本轮比赛观察已满 12 分钟，现在进入中场休息了吗？', source: { enteredAt: state.enteredAt, elapsedMs, round }
        };
    if (action === 'keep-stage' && reminder && !recording) {
        if (reminder.reason === 'majority')
            state.keptMajorityStage = reminder.stage;
        if (reminder.reason === 'competition_12min')
            state.handledCompetitionRound = round;
        if (reminder.reason === 'ending_frequency')
            state.handledEnding = state.enteredAt;
        reminder = null;
    }
    if (recording)
        reminder = null;
    if (reminder)
        reminder.notificationKey = reminder.id;
    return { state, stageReminder: reminder, stageStatus: {
            majority: state.majority ? { ...structuredClone(state.majority), qualified: !!qualified, keptStage: state.keptMajorityStage } : { N: active.length, m: 0, target: null, qualified: false, keptStage: state.keptMajorityStage },
            competition: { status: phase !== 'P3' ? 'not_applicable' : ranges ? 'tracking' : 'unknown', enteredAt: state.enteredAt, elapsedMs,
                nextAfterMs: phase === 'P3' ? Math.max(0, (state.handledCompetitionRound + 1) * 12 * MINUTE - elapsedMs) : null }, frequency
        } };
}
