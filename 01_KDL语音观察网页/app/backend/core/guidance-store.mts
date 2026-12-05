import { withCollectionWrite } from './writer-maintenance.mjs';
// Authoritative persistence and existing in-process worker ownership.
// The legacy entry re-exports this one generated module; no second worker is created.
import type { GuidanceJob, GuidanceState, GuidanceStoreOptions } from '../types/guidance-store.ts';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve } from 'node:path';
import { buildClassroomGuidanceContext, initialClassroomGuidanceState, reduceClassroomGuidance, validateClassroomGuidance } from './classroom-guidance.mjs';
import { GuidanceError, GUIDANCE_SCHEMA } from './guidance-api.mjs';
import { reduceClassroomStage } from './stage-guidance.mjs';
import { createTaskExecution } from './task-execution.mjs';




const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);

const need: (value: unknown, code?: string) => asserts value = (value, code = 'INVALID'): asserts value => { if (!value)
    throw new GuidanceError(code); };

const copy = <T,>(value: T): T => structuredClone(value);

const canonical = (value: unknown): string => JSON.stringify(value, (_key: string, item: unknown): unknown => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, (item as Record<string, unknown>)[key]])) : item);
const liveWorkers: Set<string> = new Set();

function ownerAlive(owner: import("../types/guidance-store.ts").GuidanceOwner | null | undefined) {
    if (!owner?.id || !Number.isSafeInteger(owner.pid) || owner.pid <= 0)
        return false;
    if (owner.pid === process.pid)
        return liveWorkers.has(owner.id);
    try {
        process.kill(owner.pid, 0);
        return true;
    }
    catch (error) {
        return  ((error) as NodeJS.ErrnoException).code !== 'ESRCH';
    }
}

function openClassroomGuidanceStoreOwned({ directory, onlineClassrooms, onlineMaterials, onlineEvidence, onlineInterviews, advisor, now = Date.now, ...executionOptions }: GuidanceStoreOptions = {}): import("../types/guidance-store.ts").GuidanceStore {
    const executionState = createTaskExecution(executionOptions);
    need(Number(process.versions.node.split('.')[0]) >= 24 && isAbsolute(directory || '')
        && typeof onlineClassrooms?.classDetails === 'function' && typeof onlineMaterials?.list === 'function');
    const location = resolve((directory) as string), root = parse(location).root;
    let ancestor = root;
    for (const part of relative(root, location).split(/[\\/]/).filter(Boolean)) {
        ancestor = join(ancestor, part);
        try {
            const info = lstatSync(ancestor);
            need(info.isDirectory() && !info.isSymbolicLink());
        }
        catch (error) {
            if ( ((error) as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
    }
    mkdirSync(location, { recursive: true, mode: 0o700 });
    const path = join(location, 'classroom-guidance.sqlite');
    for (const target of [path, path + '-wal', path + '-shm', path + '-journal']) {
        try {
            const info = lstatSync(target);
            need(info.isFile() && !info.isSymbolicLink());
        }
        catch (error) {
            if ( ((error) as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
    }
    const db = new DatabaseSync(path);
    if (process.platform !== 'win32')
        chmodSync(path, 0o600);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS guidance_states(class_id TEXT NOT NULL,actor_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(class_id,actor_id));
    CREATE TABLE IF NOT EXISTS guidance_jobs(id TEXT PRIMARY KEY,class_id TEXT NOT NULL,actor_id TEXT NOT NULL,binding TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS guidance_jobs_scope ON guidance_jobs(class_id,actor_id,binding);
    CREATE TABLE IF NOT EXISTS guidance_receipts(class_id TEXT NOT NULL,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,PRIMARY KEY(class_id,actor_id,operation_id));`);
    let closed = false, worker =  (null) as Promise<void> | null;
    const owner = { id: randomUUID(), pid: process.pid }, at = () => new Date(now()).toISOString();
    const available = () => {
        try {
            return !closed && executionState.available('classroom_guidance', () => typeof advisor?.generateClassroomGuidance === 'function'
                && (typeof advisor.available === 'function' ? advisor.available('classroom_guidance') === true : advisor.available === true));
        }
        catch {
            return false;
        }
    };
    function transact<T>(action: () => T): T {
 return withCollectionWrite(location, () => {
        let begun = false;
        try {
            db.exec('BEGIN IMMEDIATE');
            begun = true;
            const result = action();
            db.exec('COMMIT');
            begun = false;
            return result;
        }
        catch (error) {
            if (begun)
                db.exec('ROLLBACK');
            if ( ((error) as NodeJS.ErrnoException).code === 'ERR_SQLITE_ERROR' && /locked|busy/i.test( ((error) as Error).message))
                throw new GuidanceError('BUSY');
            throw error;
        }
    
 });
}
    const readState = (actor: string, classId: string): GuidanceState => {
        // Historical SQLite JSON keeps its existing trusted-storage boundary; these
        // annotations do not add deep validation or convert any persisted fields.
        const row =  (db.prepare('SELECT data FROM guidance_states WHERE class_id=? AND actor_id=?').get(classId, actor)) as import("../types/guidance-store.ts").GuidanceDataRow | undefined;
        return row ?  ((JSON.parse((row.data) as string)) as unknown) as GuidanceState : initialClassroomGuidanceState();
    };
    const saveState = (actor: string, classId: string, state: GuidanceState) => db.prepare('INSERT INTO guidance_states VALUES(?,?,?) ON CONFLICT(class_id,actor_id) DO UPDATE SET data=excluded.data').run(classId, actor, JSON.stringify(state));
    const saveJob = (job: GuidanceJob) => db.prepare('UPDATE guidance_jobs SET status=?,data=? WHERE id=?').run(job.status, JSON.stringify(job), job.id);
    const ownsRunning = (jobId: string): boolean => {
        const row = db.prepare('SELECT data FROM guidance_jobs WHERE id=?').get(jobId);
        if (!row) return false;
        const live = JSON.parse(row.data as string) as GuidanceJob;
        return live.status === 'running' && live.owner?.id === owner.id && live.owner.pid === owner.pid;
    };
    function context(actor: string, classId: string) {
        need(!closed && id(actor) && id(classId));
        const classroom =  ((onlineClassrooms) as NonNullable<GuidanceStoreOptions["onlineClassrooms"]>).classDetails(actor, classId).classroom;
        need(classroom?.id === classId && classroom.members.some(item => item.memberId === actor), 'FORBIDDEN');
        const materials =  ((onlineMaterials) as NonNullable<GuidanceStoreOptions["onlineMaterials"]>).list(actor, classId).materials;
        const bundles = onlineEvidence?.list(actor, classId).bundles || [];
        const interviews = onlineInterviews?.list(actor, classId).interviews || [];
        const projection = buildClassroomGuidanceContext({ classroom, memberId: actor, materials, bundles, interviews, now: now() });
        const member = classroom.members.find(item => item.memberId === actor);
        const recording =  ((member) as NonNullable<typeof member>).reportedState?.recording === true || classroom.captureLeases?.some(lease => lease.active && lease.memberId === actor)
            || interviews.some(interview => interview.authorId === actor && interview.state === 'recording');
        return { ...projection, recording, stageInput: { classroom, memberId: actor, materials, bundles, now: now(), recording } };
    }
    const currentJob = (actor: string, classId: string, binding: string, requestKey?: string): GuidanceJob | null => {
        const rows =  (db.prepare('SELECT data FROM guidance_jobs WHERE class_id=? AND actor_id=? AND binding=? ORDER BY rowid DESC').all(classId, actor, binding)) as import("../types/guidance-store.ts").GuidanceDataRow[];
        return rows.map(row =>  ((JSON.parse((row.data) as string)) as unknown) as GuidanceJob).find(job => !requestKey || job.requestKey === requestKey) || null;
    };
    function view(actor: string, classId: string): import("../types/guidance-store.ts").GuidanceView {
        const current = context(actor, classId), saved = readState(actor, classId), result = reduceClassroomGuidance(saved, { type: 'refresh' }, current, { now: now(), recording: current.recording });
        const stage = reduceClassroomStage(saved.stage, current.stageInput);
        const job = currentJob(actor, classId, current.binding);
        return { schema: GUIDANCE_SCHEMA, classId, memberId: actor,
            state: { current: result.suggestion, status: job?.status || (available() ? 'system' : 'unavailable'), notice: result.notice,
                notificationKey: !current.recording ? result.suggestion?.id ?? null : null,
                retryAllowed: job?.status === 'failed', automaticRetry: false, history: copy(result.state.history),
                stageReminder: stage.stageReminder, stageStatus: stage.stageStatus },
            context: { binding: current.binding, phase: current.phase, scope: copy(current.scope), coverage: result.coverage,
                status: current.status, recording: !!current.recording, notice: result.notice }, available: available(),
            job: job ? { id: job.id, binding: job.binding, status: job.status, createdAt: job.createdAt, finishedAt: job.finishedAt || null, errorCode: job.errorCode || null,
                retryAllowed: job.status === 'failed', automaticRetry: false } : null,
            evidenceScope: 'classroom_reminders_only', personalScoreChanged: false };
    }
    function enqueue(actor: string, classId: string, action: string = 'refresh') {
        const current = context(actor, classId), old = readState(actor, classId);
        const latest = currentJob(actor, classId, current.binding);
        if (['next', 'retry'].includes(action) && latest?.status === 'outcome_unknown')
            throw new GuidanceError('OUTCOME_UNKNOWN');
        if (action === 'next' && latest?.status === 'failed')
            throw new GuidanceError('RETRY_REQUIRED');
        if (['next', 'retry'].includes(action) && ['queued', 'running'].includes((latest?.status) as string))
            throw new GuidanceError('BUSY');
        const next = reduceClassroomGuidance(old, { type: action === 'next' ? 'next' : 'refresh' }, current, { now: now(), recording: current.recording });
        next.state.stage = reduceClassroomStage(old.stage, current.stageInput, action).state;
        saveState(actor, classId, next.state);
        if (action === 'keep-stage')
            return false;
        if (!current.ready || !available())
            return false;
        // A timer expiring may change the eligible candidate set, but is not a new
        // semantic event or permission to repeat an already attempted request.
        if (action === 'refresh' && latest && ['queued', 'running', 'completed', 'failed', 'outcome_unknown'].includes(latest.status))
            return false;
        if (action === 'next' && current.recording)
            return false;
        const candidates = current.requestInput.candidates.filter(candidate => (next.state.cooldowns[candidate.id] || 0) <= next.state.elapsedMs);
        if (!candidates.length)
            return false;
        const requestKey = createHash('sha256').update(canonical([current.binding, candidates.map(candidate => candidate.id)])).digest('hex');
        const previous = currentJob(actor, classId, current.binding, requestKey);
        if (previous) {
            if (previous.status === 'outcome_unknown') {
                if (action === 'retry')
                    throw new GuidanceError('OUTCOME_UNKNOWN');
                return false;
            }
            if (previous.status === 'failed' && action !== 'retry')
                return false;
            if (['queued', 'running', 'completed'].includes(previous.status))
                return false;
        }
        else if (action === 'retry')
            throw new GuidanceError('CONFLICT');
        const job: GuidanceJob = { id: randomUUID(), classId, actor, binding: current.binding, status: 'queued', createdAt: at(), finishedAt: null,
            requestKey, errorCode: null, retryOf: previous?.id ?? null, input: { ...copy(current.requestInput), candidates } };
        db.prepare('INSERT INTO guidance_jobs VALUES(?,?,?,?,?,?)').run(job.id, classId, actor, job.binding, job.status, JSON.stringify(job));
        return true;
    }
    function pump() {
        if (worker || !available() || !executionState.canClaim())
            return worker;
        worker = Promise.resolve().then(async () => {
            while (available() && executionState.canClaim()) {
                const job = transact(() => {
                    if (!executionState.canClaim()) return null;
                    const row =  (db.prepare("SELECT data FROM guidance_jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get()) as import("../types/guidance-store.ts").GuidanceDataRow | undefined;
                    if (!row)
                        return null;
                    const job =  ((JSON.parse((row.data) as string)) as unknown) as GuidanceJob;
                    job.status = 'running';
                    job.owner = owner;
                    job.startedAt = at();
                    saveJob(job);
                    return job;
                });
                if (!job)
                    break;
                try {
                    let fresh = context(job.actor, job.classId);
                    if (!fresh.ready || fresh.binding !== job.binding) {
                        job.status = 'stale';
                        job.finishedAt = at();
                        saveJob(job);
                        continue;
                    }
                    const answer = await  ((advisor) as NonNullable<GuidanceStoreOptions["advisor"]>).generateClassroomGuidance({ jobId: job.id, ...copy(job.input) });
                    if (closed)
                        break;
                    fresh = context(job.actor, job.classId);
                    // Presence becoming stale is not a semantic change. Keep the returned
                    // result instead of relabelling a paid attempt as an unsent stale job.
                    if (fresh.binding !== job.binding) {
                        job.status = 'stale';
                        job.finishedAt = at();
                        transact(() => { if (ownsRunning(job.id)) saveJob(job); });
                        continue;
                    }
                    const bounded = { ...fresh, requestInput: job.input };
                    validateClassroomGuidance(answer, bounded);
                    transact(() => {
                        if (!ownsRunning(job.id)) return;
                        const prior = readState(job.actor, job.classId), result = reduceClassroomGuidance(prior, { type: 'result', result: answer }, bounded, { now: now(), recording: fresh.recording });
                        saveState(job.actor, job.classId, result.state);
                        job.status = 'completed';
                        job.finishedAt = at();
                        saveJob(job);
                    });
                }
                catch (error) {
                    if (closed)
                        break;
                    transact(() => {
                    if (!ownsRunning(job.id)) return;
                    job.status =  ((error) as {
                        uncertain?: unknown;
                    } | null | undefined)?.uncertain === true ||  ((error) as {
                        outcomeUnknown?: unknown;
                    } | null | undefined)?.outcomeUnknown === true ||  ((error) as {
                        code?: unknown;
                    } | null | undefined)?.code === 'ADVISOR_OUTCOME_UNKNOWN' ? 'outcome_unknown' : 'failed';
                    job.errorCode = /^[A-Z][A-Z0-9_]{0,79}$/.test( ((error) as {
                        code?: string;
                    } | null | undefined)?.code || '') ?  ((error) as {
                        code: string;
                    }).code : 'GUIDANCE_REQUEST_FAILED';
                    job.finishedAt = at();
                    saveJob(job);
                    });
                }
            }
        }).finally(() => { worker = null; });
        return worker;
    }
    if (executionState.role !== 'enqueue-only') transact(() => {
        for (const row of  (db.prepare("SELECT data FROM guidance_jobs WHERE status='running'").all()) as import("../types/guidance-store.ts").GuidanceDataRow[]) {
            const job =  ((JSON.parse((row.data) as string)) as unknown) as GuidanceJob;
            if (ownerAlive(job.owner))
                continue;
            job.status = 'outcome_unknown';
            job.errorCode = 'WORKER_INTERRUPTED';
            job.finishedAt = at();
            saveJob(job);
        }
    });
    if (executionState.role !== 'enqueue-only') liveWorkers.add(owner.id);
    const idle = async () => { while (worker) await worker; };
    const execution: import('./task-execution.mjs').TaskExecutionController = {
        role: executionState.role,
        start() { if (executionState.role === 'worker') { executionState.start(); void pump(); } },
        async drainQueued() { await pump(); await idle(); },
        stopClaiming() { executionState.stopClaiming(); },
        idle,
    };
    return {
        execution,
        get: view,
        execute(actor, input) {
            // This aliases the same unknown object; original key/field checks follow.
            const request =  (input) as Record<string, unknown> | null | undefined;
            need(request && Object.keys(request).every(key => ['schema', 'operationId', 'classId', 'action'].includes(key)) && request.schema === GUIDANCE_SCHEMA
                && id(request.operationId) && id(request.classId) && ['refresh', 'next', 'retry', 'keep-stage'].includes((request.action) as string));
            transact(() => {
                context(actor, (request.classId) as string);
                const signature = canonical(request), receipt =  (db.prepare('SELECT signature FROM guidance_receipts WHERE class_id=? AND actor_id=? AND operation_id=?').get((request.classId) as string, actor, (request.operationId) as string)) as Pick<import("../types/guidance-store.ts").GuidanceReceiptRow, "signature"> | undefined;
                if (receipt) {
                    need(receipt.signature === signature, 'CONFLICT');
                    return;
                }
                enqueue(actor, (request.classId) as string, (request.action) as string);
                db.prepare('INSERT INTO guidance_receipts VALUES(?,?,?,?)').run((request.classId) as string, actor, (request.operationId) as string, signature);
            });
            if (request.action !== 'keep-stage')
                pump();
            return view(actor, (request.classId) as string);
        },
        schedule(actor, classId) { const queued = transact(() => enqueue(actor, classId)); pump(); return queued; },
        idle,
        close() {
            if (closed)
                return;
            execution.stopClaiming();
            if (executionState.role !== 'enqueue-only') transact(() => {
                for (const row of  (db.prepare("SELECT data FROM guidance_jobs WHERE status='running'").all()) as import("../types/guidance-store.ts").GuidanceDataRow[]) {
                    const job =  ((JSON.parse((row.data) as string)) as unknown) as GuidanceJob;
                    if (job.owner?.id !== owner.id)
                        continue;
                    job.status = 'outcome_unknown';
                    job.errorCode = 'WORKER_INTERRUPTED';
                    job.finishedAt = at();
                    saveJob(job);
                }
            });
            closed = true;
            liveWorkers.delete(owner.id);
            db.close();
        },
    };
}

export function openClassroomGuidanceStore(options: NonNullable<Parameters<typeof openClassroomGuidanceStoreOwned>[0]> = {}): ReturnType<typeof openClassroomGuidanceStoreOwned> {
 return withCollectionWrite(options.directory ?? '', () => openClassroomGuidanceStoreOwned(options));
}
