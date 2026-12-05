import type { GuidanceContext, GuidanceState, GuidanceSuggestion } from '../types/guidance-store.ts';
import type { EvidenceSource } from '../types/online-evidence.ts';
import { createHash } from 'node:crypto';
import { guidanceCatalog } from "../../fusion/guidance-catalog.mjs";
import { observationPrompts, phaseTaskOrder } from "../../fusion/guidance-prompts.mjs";
import { validateSourceRef } from "../../fusion/online-evidence.mjs";





const canonical = (value: unknown): string => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

const hash = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex');

const copy = <T,>(value: T): T => structuredClone(value);

const phaseOf = (value: string) => value === 'P6' ? 'P5' : value;

const phaseMatches = (phases: string[], phase: string) => phases.some(value => phaseOf(value) === phase);

const validText = (value: unknown, limit: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !value.includes('\0');

const sourceOf = (id: string, version: number, text: string): EvidenceSource => ({ materialId: id, version, text, sha256: hash(text) });

const sameSource = (one: EvidenceSource | null | undefined, two: EvidenceSource) => one?.materialId === two.materialId && one.version === two.version && one.sha256 === two.sha256 && one.text === two.text;

const key = (subjectId: string, indicatorId: string) => JSON.stringify([subjectId, indicatorId]);

export function buildClassroomGuidanceContext({ classroom, memberId, materials = [], bundles = [], interviews = [], now = Date.now(), phase, opportunities = {}, syncKnown }: import("../types/guidance-store.ts").GuidanceProjectionInput & {
    classroom: import("../types/guidance-store.ts").GuidanceClassroom;
} = {} as import("../types/guidance-store.ts").GuidanceProjectionInput & {
    classroom: import("../types/guidance-store.ts").GuidanceClassroom;
}): GuidanceContext {
    const member = classroom?.members?.find(item => item.memberId === memberId);
    if (!member)
        throw Object.assign(Error('请先加入本课。'), { code: 'ONLINE_GUIDANCE_FORBIDDEN', status: 403 });
    const students =  (classroom as import("../types/guidance-store.ts").GuidanceClassroom).students || [], studentIds = new Set(students.map(item => item.id));
    const subjectIds = [...new Set((classroom.assignments || []).filter(item => item.memberId === memberId).map(item => item.studentId))].filter(id => studentIds.has(id)).sort();
    const catalogIds = new Set(guidanceCatalog.indicators.map(item => item.id));
    const indicatorIds = [...new Set(classroom.indicatorIds || [])].filter(id => catalogIds.has(id)).sort();
    const currentPhase = phaseOf(phase || member.stage || 'P0');
    const own = new Set(subjectIds), plan = new Set(indicatorIds), cells =  new Map() as Map<string, import("../types/guidance-store.ts").GuidanceCell>;
    for (const subjectId of subjectIds)
        for (const indicatorId of indicatorIds)
            cells.set(key(subjectId, indicatorId), { subjectId, indicatorId, involved: false, pending: false, sourceIds: [], source_refs: [] });
    const sources =  new Map() as Map<string, EvidenceSource>, refs =  new Map() as Map<string, import("../../contracts/collection-contracts.ts").SourceReference>, semantics =  [] as unknown[], seen = new Set();
    const pending = (subjects = subjectIds, indicators = indicatorIds) => {
        const targets = subjects, codes = indicators.length ? indicators : indicatorIds;
        for (const subjectId of targets)
            for (const indicatorId of codes) {
                const cell = cells.get(key(subjectId, indicatorId));
                if (cell)
                    cell.pending = true;
            }
    };

    function consume({ originalId, source, batch, potentialSubjects, ready, semantic }: {
        originalId: string;
        source: EvidenceSource;
        batch: import("../types/guidance-store.ts").GuidanceBatch | null | undefined;
        potentialSubjects: string[];
        ready: boolean;
        semantic: unknown;
    }) {
        semantics.push(semantic);
        if (seen.has(originalId))
            return;
        seen.add(originalId);
        if (!ready || !batch || batch.stale || !sameSource(batch.source, source)) {
            pending(potentialSubjects);
            return;
        }
        for (const unit of batch.units || []) {
            if (unit.status === 'rejected' || unit.sourceType === 'interviewer_question')
                continue;
            const validSubjects = (unit.subjectIds || []).filter(id => studentIds.has(id));
            const validIndicators = (unit.indicatorIds || []).filter(id => plan.has(id));
            if (!validSubjects.length || !unit.indicatorIds?.length || !unit.source_refs?.length || !unit.source_refs.every(ref => validateSourceRef(source, ref))) {
                pending(validSubjects.length ? validSubjects : potentialSubjects, validIndicators);
                continue;
            }
            if (!validSubjects.some(id => own.has(id)))
                continue;
            sources.set(source.materialId, source);
            for (const ref of unit.source_refs)
                refs.set(canonical(ref), copy(ref));
            for (const subjectId of validSubjects)
                for (const indicatorId of validIndicators) {
                    const cell = cells.get(key(subjectId, indicatorId));
                    if (!cell)
                        continue;
                    cell.involved = true;
                    if (!cell.sourceIds.includes(originalId))
                        cell.sourceIds.push(originalId);
                    for (const ref of unit.source_refs)
                        if (!cell.source_refs.some(saved => canonical(saved) === canonical(ref)))
                            cell.source_refs.push(copy(ref));
                }
        }
    }
    for (const material of materials.filter(item => item.classId === classroom.id && !item.revoked).sort((a, b) => a.id.localeCompare(b.id))) {
        const text = material.effectiveText ?? material.firstTranscript?.text ?? '', batch = bundles.find(item => item.materialId === material.id)?.current;
        const bundle = bundles.find(item => item.materialId === material.id);
        consume({ originalId: 'short:' + material.id, source: sourceOf(material.id, material.version, text), batch,
            potentialSubjects: material.studentIds?.length ? material.studentIds.filter(id => own.has(id)) : subjectIds, ready: material.audioReady === true && !!material.firstTranscript && !!text.trim(),
            semantic: ['short', material.id, material.version, hash(text), material.audioReady, bundle?.revision ?? null, bundle?.status ?? null, batch?.id ?? null, batch?.stale === true, batch?.units ?? null] });
    }
    for (const interview of interviews.filter(item => item.classId === classroom.id).sort((a, b) => a.id.localeCompare(b.id)))
        for (const turn of [...interview.turns || []].sort((a, b) => a.id.localeCompare(b.id))) {
            if (turn.revoked)
                continue;
            const text = turn.effectiveText ?? '', batch = turn.evidence?.current, source = sourceOf(turn.id, turn.version, text);
            const audioReady = !!turn.chunkIds?.length && turn.chunkIds.every(id => interview.chunks?.some(chunk => chunk.id === id && chunk.audioReady));
            consume({ originalId: 'interview:' + interview.id + ':' + turn.id, source, batch,
                potentialSubjects: subjectIds, ready: audioReady && !!(turn.firstFinal || turn.manualOriginal) && batch?.identityVersion === turn.identityVersion,
                semantic: ['interview', interview.id, turn.id, turn.version, hash(text), turn.identityVersion, audioReady, turn.evidence?.revision ?? 0, batch?.stale === true, batch?.units ?? null] });
        }
    // Presence is readiness, never a cache/request identity. Heartbeats alone must
    // not create new charged requests. Unknown uploads are not zero records.
    const transportKnown = typeof syncKnown === 'boolean' ? syncKnown : (classroom.members || []).every(item => {
        if (!item.observation?.startedAt && !classroom.captureLeases?.some(lease => lease.memberId === item.memberId && lease.active)
            && !materials.some(material => material.authorId === item.memberId)
            && !interviews.some(interview => interview.authorId === item.memberId))
            return true;
        const report = item.reportedState, age = now - Date.parse(report?.reportedAt as string);
        return report && Number.isFinite(age) && age >= 0 && age <= 60000 && report.pendingUploads === 0 && report.pendingProcessing === 0;
    });
    const values = [...cells.values()], excluded = new Set();
    for (const [cellKey, opportunity] of Object.entries(opportunities))
        if (['NOT_APPLICABLE', 'NO_OPPORTUNITY_YET', 'FUTURE_PHASE', 'MISSED_OPPORTUNITY'].includes(opportunity?.status as string))
            excluded.add(cellKey);

    const candidates: import("../types/guidance-store.ts").GuidanceCandidate[] = [];
    for (const subjectId of subjectIds)
        for (const task of guidanceCatalog.tasks) {
            if (!phaseMatches(task.promptPhases, currentPhase))
                continue;
            const codes = task.relatedIndicatorIds.filter(id => {
                const cell = cells.get(key(subjectId, id));
                return cell && !cell.involved && !cell.pending && !excluded.has(key(subjectId, id));
            });
            if (!codes.length)
                continue;
            const id = hash([subjectId, task.id, codes, currentPhase]).slice(0, 24);
            candidates.push({ id, taskId: task.id, subjectIds: [subjectId], indicatorIds: codes,
                condition: '仅当当前阶段自然出现对应观察机会时；缺记录不表示表现不足。', question: observationPrompts[task.id]!, phase: currentPhase });
        }
    const rank = phaseTaskOrder[currentPhase] || [];
    candidates.sort((a, b) => values.filter(cell => cell.subjectId === a.subjectIds[0] && cell.involved).length - values.filter(cell => cell.subjectId === b.subjectIds[0] && cell.involved).length
        || (rank.indexOf(a.taskId) < 0 ? 999 : rank.indexOf(a.taskId)) - (rank.indexOf(b.taskId) < 0 ? 999 : rank.indexOf(b.taskId)) || a.id.localeCompare(b.id));
    const coverage = subjectIds.map(subjectId => ({ subjectId, involved: values.filter(cell => cell.subjectId === subjectId && cell.involved).length,
        planned: indicatorIds.length, pending: values.filter(cell => cell.subjectId === subjectId && cell.pending && !cell.involved).length }));
    const inactive = member.observation?.state !== 'observing', notApplicable = !subjectIds.length || !indicatorIds.length;
    const intervals = (member.observation?.intervals || []).map(interval =>  [Date.parse(interval.startAt), interval.endAt === null ? now : Date.parse(interval.endAt)] as [
        number,
        number
    ])
        .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end >= start).sort((a, b) => a[0] - b[0]);

    const merged: [
        number,
        number
    ][] = [];
    for (const interval of intervals) {
        const prior = merged.at(-1);
        if (prior && interval[0] <= prior[1])
            prior[1] = Math.max(prior[1], interval[1]);
        else
            merged.push([...interval]);
    }
    const observationElapsedMs = merged.reduce((sum, [start, end]) => sum + Math.max(0, Math.min(now, end) - start), 0);
    const allInvolved = !notApplicable && values.every(cell => cell.involved);
    const binding = hash({ classId: classroom.id, memberId, phase: currentPhase, scope: { subjectIds, indicatorIds },
        assignments: (classroom.assignments || []).filter(item => own.has(item.studentId)).map(({ studentId, memberId, version }) => ({ studentId, memberId, version })).sort((a, b) => a.studentId.localeCompare(b.studentId)), semantics, opportunities });

    const context: Omit<GuidanceContext, "requestInput"> & {
        requestInput?: import("../types/guidance-store.ts").GuidanceRequestInput;
    } = { schema: 'kdl.classroom-guidance.context.v1', classId: classroom.id, memberId: memberId as string, phase: currentPhase, binding,
        scope: { subjectIds, indicatorIds }, cells: values, coverage, candidates, sources: [...sources.values()], source_refs: [...refs.values()], transportKnown,
        ready: !inactive && transportKnown && !notApplicable && !allInvolved && candidates.length > 0, inactive, notApplicable, allInvolved, observationElapsedMs,
        status: notApplicable ? 'not_applicable' : allInvolved ? 'all_involved' : !transportKnown || values.some(cell => cell.pending) ? 'pending' : 'gaps',
        notice: notApplicable ? '当前没有可统计的负责学生或计划指标。' : allInvolved ? '本课计划指标均已涉及' : !transportKnown ? '资料同步状态待核对，暂不将未取得材料当作缺记录。' : '提醒参考全课有效记录；不表示证据充分或个人覆盖分。' };
    const requestSources = context.sources.slice(-12), requestRefs = context.source_refs.filter(ref => requestSources.some(source => validateSourceRef(source, ref))).slice(-24);
    context.requestInput = { schema: 'kdl.classroom-guidance.input.v1', classId: context.classId, memberId: memberId as string, phase: currentPhase, binding, scope: copy(context.scope),
        candidates: candidates.slice(0, 12), context: { sources: requestSources.filter(source => requestRefs.some(ref => ref.record_id === source.materialId)), source_refs: requestRefs, coverage, notice: context.notice } };
    return  context as GuidanceContext;
}
const evaluationClaim = /证据(?:已经|已)?充分|总体(?:表现|能力|水平)|综合评[价分]|能力(?:强|弱|不足)|表现(?:差|不足)|不会(?:沟通|合作)|达到了?标准|不达标|fully sufficient|overall (?:ability|performance)|underperform/i;

export function validateClassroomGuidance(result: unknown, context: GuidanceContext): GuidanceSuggestion {
    // Loose property access is unchanged; only the checks below establish fields.
    const candidate =  result as Record<string, unknown> | null | undefined;
    if (!candidate || !validText(candidate.question, 300) || !validText(candidate.condition, 300) || evaluationClaim.test(candidate.question)
        || !Array.isArray(candidate.subjectIds) || !candidate.subjectIds.length || !Array.isArray(candidate.indicatorIds) || !candidate.indicatorIds.length
        || new Set(candidate.subjectIds).size !== candidate.subjectIds.length || new Set(candidate.indicatorIds).size !== candidate.indicatorIds.length
        || !Array.isArray(candidate.source_refs) || candidate.source_refs.length > 8 || context.requestInput.context.sources.length > 0 && candidate.source_refs.length === 0)
        throw Error('提醒格式或范围不正确。');
    const allowed = context.requestInput.candidates.find(allowed =>  (candidate.subjectIds as unknown[]).every(id => allowed.subjectIds.includes(id as string)) &&  (candidate.indicatorIds as unknown[]).every(id => allowed.indicatorIds.includes(id as string)));
    if (!allowed)
        throw Error('提醒对象、指标或阶段已不适用。');
    for (const ref of  candidate.source_refs as unknown[]) {
        const source = context.requestInput.context.sources.find(source => source.materialId ===  (ref as Record<string, unknown>).record_id);
        if (!source || !validateSourceRef(source, ref) || !context.requestInput.context.source_refs.some(saved => canonical(saved) === canonical(ref)))
            throw Error('提醒引用不属于当前有效来源。');
    }
    if (candidate.condition !== allowed.condition)
        throw Error('提醒须保留适用条件。');
    const model = Object.fromEntries(['provider', 'requestedModel', 'actualModel', 'promptVersion', 'ruleHash', 'requestHash', 'usage'].filter(field => Object.hasOwn(candidate.model || {}, field)).map(field => [field, copy( (candidate.model as Record<string, unknown>)[field])]));
    if (Object.keys(model).length && model.provider !== 'deepseek')
        throw Error('提醒供应商不符合当前设置。');
    return { id: hash([context.binding, candidate.question, candidate.condition, candidate.subjectIds, candidate.indicatorIds, candidate.source_refs]).slice(0, 32),
        candidateId: allowed.id, origin: 'model', question: candidate.question.trim(), condition: candidate.condition.trim(), subjectIds: copy(candidate.subjectIds as string[]), indicatorIds: copy(candidate.indicatorIds as string[]),
        source_refs: copy(candidate.source_refs as import("../../contracts/collection-contracts.ts").SourceReference[]), phase: context.phase, binding: context.binding, model };
}

export const initialClassroomGuidanceState = (): GuidanceState => ({ schema: 'kdl.classroom-guidance.state.v1', current: null, history: [], prepared: null,
    cooldowns: {}, elapsedMs: 0, clockAt: null, lastNotifiedId: null });

export function guidanceIsValid(suggestion: GuidanceSuggestion | null | undefined, context: GuidanceContext) {
    return !!suggestion && !context.inactive && !context.notApplicable && !context.allInvolved && suggestion.phase === context.phase
        && suggestion.subjectIds?.every(id => context.scope.subjectIds.includes(id)) && suggestion.indicatorIds?.every(id => context.scope.indicatorIds.includes(id))
        && suggestion.subjectIds.every(subjectId => suggestion.indicatorIds.every(indicatorId => {
            const cell = context.cells.find(cell => cell.subjectId === subjectId && cell.indicatorId === indicatorId);
            return cell && !cell.involved && !cell.pending;
        })) && (suggestion.source_refs || []).every(ref => context.sources.some(source => validateSourceRef(source, ref)))
        && context.candidates.some(candidate => suggestion.subjectIds.every(id => candidate.subjectIds.includes(id)) && suggestion.indicatorIds.every(id => candidate.indicatorIds.includes(id)));
}

export function reduceClassroomGuidance(previous: GuidanceState | null | undefined, event: import("../types/guidance-store.ts").GuidanceEvent, context: GuidanceContext, { now = Date.now(), recording = false, saving = false }: {
    now?: number;
    recording?: boolean;
    saving?: boolean;
} = {}) {
    const state = copy(previous || initialClassroomGuidanceState()), before = state.current?.id;
    state.elapsedMs = context.observationElapsedMs;
    state.clockAt = context.inactive ? null : now;

    const archive = (reason: string) => { if (state.current)
        state.history.push({ ...state.current, replacedAt: now, reason }); state.current = null; };
    const hardInvalid = state.current && (context.inactive || state.current.phase !== context.phase || !state.current.subjectIds?.every(id => context.scope.subjectIds.includes(id)));
    if (!guidanceIsValid(state.current, context) && (!(recording || saving) || hardInvalid))
        archive('condition_changed');
    if (state.prepared && !guidanceIsValid(state.prepared, context))
        state.prepared = null;
    if (event?.type === 'next' && !recording && !saving && state.current) {
        state.cooldowns[state.current.candidateId] = state.elapsedMs + 600000;
        archive('deferred');
    }
    if (event?.type === 'result') {
        const suggestion = validateClassroomGuidance(event.result, context);
        if (guidanceIsValid(suggestion, context))
            state.prepared = suggestion;
    }
    // The initial deterministic placeholder may acquire the requested wording at
    // a safe boundary; an already valid model card never changes on refresh.
    if (!recording && !saving && state.current?.origin === 'system' && state.prepared?.candidateId === state.current.candidateId
        && (state.cooldowns[state.prepared.candidateId] || 0) <= state.elapsedMs) {
        archive('model_ready');
        state.current = state.prepared;
        state.prepared = null;
    }
    if (!state.current && !recording && !saving && !context.inactive && context.transportKnown) {
        if (state.prepared && (state.cooldowns[state.prepared.candidateId] || 0) <= state.elapsedMs) {
            state.current = state.prepared;
            state.prepared = null;
        }
        else {
            const candidate = context.candidates.find(candidate => (state.cooldowns[candidate.id] || 0) <= state.elapsedMs);
            if (candidate)
                state.current = { ...copy(candidate), id: 'basic-' + candidate.id, candidateId: candidate.id, origin: 'system', source_refs: [], binding: context.binding };
        }
    }
    if (event?.type === 'notify' && !recording && !saving && state.current)
        state.lastNotifiedId = state.current.id;
    const notify = !!state.current && state.current.id !== state.lastNotifiedId && state.current.id !== before && !recording && !saving;
    return { state, suggestion: copy(state.current), notify, changed: state.current?.id !== before, notice: context.notice, coverage: copy(context.coverage) };
}
