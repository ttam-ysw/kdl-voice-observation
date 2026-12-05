import { withCollectionWrite } from './writer-maintenance.mjs';
// Authoritative persistence and existing in-process worker ownership.
// The legacy entry re-exports this one generated module; no second worker is created.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, chmodSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve } from 'node:path';
import { validateUnits } from '../../fusion/online-evidence.mjs';
import { guidanceCatalog } from '../../fusion/guidance-catalog.mjs';
import { EvidenceError, EVIDENCE_PROTOCOL } from './evidence-api.mjs';
import { createTaskExecution } from './task-execution.mjs';

const required: (value: unknown, code?: string) => asserts value = (value, code = 'INVALID'): asserts value => { if (!value)
    throw new EvidenceError(code); };

const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);

const fields = (value: unknown, keys: string[], mandatory: string[] = keys): value is Record<string, unknown> =>  (value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key)) && mandatory.every(key => Object.hasOwn(value, key))) as boolean;

const canonical = (value: unknown): string => JSON.stringify(value, (_key: string, item: unknown): unknown => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, (item as Record<string, unknown>)[key]])) : item);

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

const clone = <T,>(value: T): T => structuredClone(value);
const modelKeys = ['provider', 'requestedModel', 'actualModel', 'ruleHash', 'promptVersion', 'requestHash', 'usage'];

const liveWorkers: Set<string> = new Set();

function ownerAlive(owner: import("../types/evidence-store.ts").EvidenceWorkerOwner | null | undefined) {
    if (!owner || !identifier(owner.id) || !Number.isSafeInteger(owner.pid) || owner.pid <= 0)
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

function modelMetadata(value: unknown): import("../types/evidence-store.ts").EvidenceModelMetadata {
    required(value && typeof value === 'object' && !Array.isArray(value));
    const fields =  (value) as Record<string, unknown>;
    const result = Object.fromEntries(modelKeys.filter(key => Object.hasOwn(fields, key)).map(key => [key, fields[key]]));
    required(result.provider === 'deepseek' && JSON.stringify(result).length <= 16384);
    return  ((clone(result)) as unknown) as import("../types/evidence-store.ts").EvidenceModelMetadata;
}

function openEvidenceStoreOwned({ directory, onlineClassrooms, onlineMaterials, classifier, now = Date.now, ...executionOptions }: import("../types/evidence-store.ts").EvidenceStoreOptions = {}): import("../types/evidence-store.ts").EvidenceStore {
    const executionState = createTaskExecution(executionOptions);
    required(Number(process.versions.node.split('.')[0]) >= 24 && isAbsolute(directory ?? '')
        && typeof onlineClassrooms?.classDetails === 'function' && typeof onlineMaterials?.material === 'function');
    const location = resolve((directory) as string), root = parse(location).root;
    let ancestor = root;
    for (const part of relative(root, location).split(/[\\/]/).filter(Boolean)) {
        ancestor = join(ancestor, part);
        try {
            const info = lstatSync(ancestor);
            required(info.isDirectory() && !info.isSymbolicLink());
        }
        catch (error) {
            if ( ((error) as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
    }
    mkdirSync(location, { recursive: true, mode: 0o700 });
    const path = join(location, 'online-evidence.sqlite');
    for (const candidate of [path, path + '-wal', path + '-shm', path + '-journal']) {
        try {
            const info = lstatSync(candidate);
            required(info.isFile() && !info.isSymbolicLink());
        }
        catch (error) {
            if ( ((error) as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
    }
    const database = new DatabaseSync(path);
    if (process.platform !== 'win32')
        chmodSync(path, 0o600);
    database.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS evidence_heads(material_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, current_batch_id TEXT);
    CREATE TABLE IF NOT EXISTS evidence_batches(id TEXT PRIMARY KEY, material_id TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL,
      UNIQUE(material_id,revision));
    CREATE TABLE IF NOT EXISTS evidence_receipts(material_id TEXT NOT NULL, actor_id TEXT NOT NULL, operation_id TEXT NOT NULL,
      signature TEXT NOT NULL, PRIMARY KEY(material_id,actor_id,operation_id));
    CREATE TABLE IF NOT EXISTS evidence_jobs(id TEXT PRIMARY KEY, material_id TEXT NOT NULL, actor_id TEXT NOT NULL,
      status TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS evidence_jobs_material ON evidence_jobs(material_id);`);
    let closed = false, worker =  (null) as Promise<void> | null, workRequested = false;
    const workerOwner = { id: randomUUID(), pid: process.pid };
    const timestamp = () => new Date(now()).toISOString();
    const available = () => {
        try {
            return !closed && executionState.available('shared_evidence_classification', () => typeof classifier?.classify === 'function'
                && (typeof classifier.available === 'function' ? classifier.available() === true : classifier.available === true));
        }
        catch {
            return false;
        }
    };
    const head = (materialId: string): import("../types/evidence-store.ts").EvidenceHeadRow =>  (database.prepare('SELECT revision,current_batch_id FROM evidence_heads WHERE material_id=?').get(materialId)) as import("../types/evidence-store.ts").EvidenceHeadRow | undefined ?? { revision: 0, current_batch_id: null };
    function transaction<T>(action: () => T): T {
 return withCollectionWrite(location, () => {
        let begun = false;
        try {
            database.exec('BEGIN IMMEDIATE');
            begun = true;
            const value = action();
            database.exec('COMMIT');
            begun = false;
            return value;
        }
        catch (error) {
            if (begun)
                database.exec('ROLLBACK');
            const failure =  (error) as NodeJS.ErrnoException;
            if (failure.code === 'ERR_SQLITE_ERROR' && /locked|busy/i.test(failure.message))
                throw new EvidenceError('BUSY');
            throw error;
        }
    
 });
}
    function access(actor: string, materialId: string, write: boolean = false): import("../types/evidence-store.ts").EvidenceContext {
        required(identifier(materialId));
        const material =  ((onlineMaterials) as import("../types/evidence-store.ts").EvidenceMaterialsPort).material(actor, materialId);
        const account =  ((onlineClassrooms) as import("../types/evidence-store.ts").EvidenceClassroomPort).profile(actor), classroom =  ((onlineClassrooms) as import("../types/evidence-store.ts").EvidenceClassroomPort).classDetails(actor, material.classId).classroom;
        required(classroom.members.some(item => item.memberId === actor), 'FORBIDDEN');
        if (write)
            required(actor === material.authorId || account.role === 'admin', 'FORBIDDEN');
        const text = material.effectiveText ?? material.firstTranscript?.text ?? '';
        const source = { materialId, version: material.version, text, sha256: sha(text) };
        return { material, classroom, source, ready: material.audioReady === true && Boolean(material.firstTranscript) && /\S/.test(text) };
    }
    const sameSource = (a: import("../types/online-evidence.ts").EvidenceSource | null | undefined, b: import("../types/online-evidence.ts").EvidenceSource) => a?.materialId === b.materialId && a?.version === b.version && a?.sha256 === b.sha256;
    function checkedUnits(units: unknown, context: import("../types/evidence-store.ts").EvidenceContext, origin: "human" | "model") {
        try {
            return validateUnits(units, { source: context.source, students: context.classroom.students,
                indicatorIds: guidanceCatalog.indicators.map(item => item.id), origin, durationMs: context.material.source.durationMs });
        }
        catch {
            throw new EvidenceError('INVALID');
        }
    }
    // Persisted payloads retain the existing trust boundary: JSON.parse is not deep schema validation.
    function stored<T>(text: string): T { const value =  (JSON.parse(text)) as unknown; return  (value) as T; }
    const jobsFor = (materialId: string): import("../types/evidence-store.ts").EvidenceJob[] =>  (((database.prepare('SELECT payload FROM evidence_jobs WHERE material_id=? ORDER BY rowid').all(materialId)) as unknown) as import("../types/evidence-store.ts").EvidencePayloadRow[]).map(row => stored(row.payload));
    const saveJob = (job: import("../types/evidence-store.ts").EvidenceJob) => database.prepare('UPDATE evidence_jobs SET status=?,payload=? WHERE id=?').run(job.status, JSON.stringify(job), job.id);
    const ownsRunning = (jobId: string): boolean => {
        const row = database.prepare('SELECT payload FROM evidence_jobs WHERE id=?').get(jobId);
        if (!row) return false;
        const live = stored<import('../types/evidence-store.ts').EvidenceJob>(row.payload as string);
        return live.status === 'running' && live.owner?.id === workerOwner.id && live.owner.pid === workerOwner.pid;
    };
    function publicJob(job: import("../types/evidence-store.ts").EvidenceJob): import("../types/evidence-store.ts").PublicEvidenceJob {
        return { id: job.id, materialId: job.materialId, actorId: job.actorId, sourceVersion: job.source.version,
            sourceHash: job.source.sha256, status: job.status, createdAt: job.createdAt, startedAt: job.startedAt,
            completedAt: job.completedAt, lastError: job.lastError, retryOf: job.retryOf };
    }
    function bundle(actor: string, materialId: string): import("../types/evidence-store.ts").StoredBundle {
        const context = access(actor, materialId), currentHead = head(materialId);
        const history =  (((database.prepare('SELECT payload FROM evidence_batches WHERE material_id=? ORDER BY revision').all(materialId)) as unknown) as import("../types/evidence-store.ts").EvidencePayloadRow[]).map(row =>  (stored(row.payload)) as import("../types/evidence-store.ts").EvidenceBatch);
        let current = history.find(item => item.id === currentHead.current_batch_id && sameSource(item.source, context.source)) ?? null;
        const jobs = jobsFor(materialId), latest = jobs.filter(job => sameSource(job.source, context.source)).at(-1);
        const activeStatus = ( ({ queued: 'queued', running: 'running', failed: 'failed', outcome_unknown: 'unknown' }) as Partial<Record<string, import("../types/evidence-store.ts").EvidenceBundleStatus>>)[ (latest?.status) as string];
        const status = current ? 'complete' : activeStatus ?? (history.length ? 'stale' : available() ? 'idle' : 'unavailable');
        const projected = history.map(item => ({ ...item, stale: item.id !== current?.id }));
        current = projected.find(item => item.id === current?.id) ?? null;
        return { protocol: EVIDENCE_PROTOCOL, materialId, revision: currentHead.revision, status, available: available(),
            current: clone((current) as import("../types/evidence-store.ts").ProjectedEvidenceBatch | null), history: clone(projected), jobs: jobs.map(publicJob) };
    }
    function appendBatch(context: import("../types/evidence-store.ts").EvidenceContext, { origin, actorId, units, model = null, reason = '', select = true }: import("../types/evidence-store.ts").AppendEvidenceInput) {
        const currentHead = head(context.source.materialId), revision = currentHead.revision + 1;
        const batch = { id: 'evidence-batch-' + randomUUID(), revision, source: clone(context.source), origin, actorId,
            createdAt: timestamp(), units, model, reason };
        database.prepare('INSERT INTO evidence_batches(id,material_id,revision,payload) VALUES(?,?,?,?)')
            .run(batch.id, context.source.materialId, revision, JSON.stringify(batch));
        database.prepare(`INSERT INTO evidence_heads(material_id,revision,current_batch_id) VALUES(?,?,?)
      ON CONFLICT(material_id) DO UPDATE SET revision=excluded.revision,current_batch_id=excluded.current_batch_id`)
            .run(context.source.materialId, revision, select ? batch.id : currentHead.current_batch_id);
        return batch;
    }
    
    function validateRequest(input: unknown, kind: 'revise'): asserts input is import('../types/evidence-store.ts').EvidenceReviseInput;
    function validateRequest(input: unknown, kind: 'classify'): asserts input is import('../types/evidence-store.ts').EvidenceClassifyInput;
    function validateRequest(input: unknown, kind: "revise" | "classify") {
        const keys = kind === 'revise' ? ['operationId', 'expectedSourceVersion', 'expectedRevision', 'units', 'reason']
            : ['operationId', 'expectedSourceVersion', 'expectedRevision', 'retry'];
        required(fields(input, keys, kind === 'revise' ? keys.slice(0, 4) : keys.slice(0, 3)) && identifier(input.operationId)
            && Number.isSafeInteger(input.expectedSourceVersion) &&  (input.expectedSourceVersion) as number >= 1
            && Number.isSafeInteger(input.expectedRevision) &&  (input.expectedRevision) as number >= 0
            && (input.reason === undefined || typeof input.reason === 'string' && input.reason.length <= 2000 && !input.reason.includes('\0'))
            && (input.retry === undefined || typeof input.retry === 'boolean'));
    }
    function receipt(actor: string, materialId: string, input: import("../types/evidence-store.ts").EvidenceClassifyInput, kind: "revise" | "classify") {
        const signature = canonical({ kind, input });
        const row =  (database.prepare('SELECT signature FROM evidence_receipts WHERE material_id=? AND actor_id=? AND operation_id=?').get(materialId, actor, input.operationId)) as import("../types/evidence-store.ts").EvidenceReceiptRow | undefined;
        if (row) {
            required(row.signature === signature, 'CONFLICT');
            return true;
        }
        return false;
    }
    function saveReceipt(actor: string, materialId: string, input: import("../types/evidence-store.ts").EvidenceClassifyInput, kind: "revise" | "classify") {
        database.prepare('INSERT INTO evidence_receipts(material_id,actor_id,operation_id,signature) VALUES(?,?,?,?)')
            .run(materialId, actor, input.operationId, canonical({ kind, input }));
    }
    
    function enqueue(actor: string, materialId: string, input: null, automatic: true): boolean;
    function enqueue(actor: string, materialId: string, input: import('../types/evidence-store.ts').EvidenceClassifyInput, automatic?: false): boolean;
    function enqueue(actor: string, materialId: string, input: import("../types/evidence-store.ts").EvidenceClassifyInput | null, automatic: boolean = false) {
        const context = access(actor, materialId, true), currentHead = head(materialId);
        if (automatic && (!available() || !context.ready))
            return false;
        required(available(), 'UNAVAILABLE');
        required(context.ready, 'NOT_READY');
        if (!automatic) {
            if (receipt(actor, materialId, (input) as import("../types/evidence-store.ts").EvidenceClassifyInput, 'classify'))
                return false;
            const requested =  (input) as import("../types/evidence-store.ts").EvidenceClassifyInput;
            required(requested.expectedSourceVersion === context.source.version && requested.expectedRevision === currentHead.revision, 'CONFLICT');
        }
        const latest = jobsFor(materialId).filter(job => sameSource(job.source, context.source)).at(-1);
        if (latest) {
            if (automatic)
                return false;
            required(latest.status !== 'outcome_unknown', 'OUTCOME_UNKNOWN');
            if (latest.status === 'failed')
                required( ((input) as import("../types/evidence-store.ts").EvidenceClassifyInput).retry === true, 'RETRY_REQUIRED');
            else {
                required(!((input) as import("../types/evidence-store.ts").EvidenceClassifyInput).retry, 'CONFLICT');
                saveReceipt(actor, materialId, (input) as import("../types/evidence-store.ts").EvidenceClassifyInput, 'classify');
                return false;
            }
        }
        else if (!automatic)
            required(!((input) as import("../types/evidence-store.ts").EvidenceClassifyInput).retry, 'CONFLICT');
        // Do not automatically replace an observer's manual evidence for this source.
        if (automatic && currentHead.current_batch_id) {
            const current = database.prepare('SELECT payload FROM evidence_batches WHERE id=?').get(currentHead.current_batch_id);
            if (current) {
                const batch =  (stored((current.payload) as string)) as import("../types/evidence-store.ts").EvidenceBatch;
                if (batch.origin === 'human' && sameSource(batch.source, context.source))
                    return false;
            }
        }
        const job: import("../types/evidence-store.ts").EvidenceJob = { id: 'evidence-job-' + randomUUID(), materialId, actorId: actor, source: clone(context.source),
            baselineBatchId: currentHead.current_batch_id, status: 'queued', createdAt: timestamp(), startedAt: null, completedAt: null,
            lastError: null, retryOf: latest?.id ?? null };
        database.prepare('INSERT INTO evidence_jobs(id,material_id,actor_id,status,payload) VALUES(?,?,?,?,?)').run(job.id, materialId, actor, job.status, JSON.stringify(job));
        if (!automatic)
            saveReceipt(actor, materialId, (input) as import("../types/evidence-store.ts").EvidenceClassifyInput, 'classify');
        return true;
    }
    async function runNext() {
        if (!available() || !executionState.canClaim())
            return false;
        let job: import("../types/evidence-store.ts").EvidenceJob | undefined;
        let context: import("../types/evidence-store.ts").EvidenceContext | null | undefined;
        transaction(() => {
            if (!executionState.canClaim())
                return;
            const row =  (database.prepare("SELECT payload FROM evidence_jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get()) as import("../types/evidence-store.ts").EvidencePayloadRow | undefined;
            if (!row)
                return;
            const selected =  (stored((row.payload) as string)) as import("../types/evidence-store.ts").EvidenceJob;
            job = selected;
            try {
                context = access(selected.actorId, selected.materialId, true);
                if (!sameSource(context.source, selected.source) || !context.ready || head(selected.materialId).current_batch_id !== selected.baselineBatchId) {
                    selected.status = 'superseded';
                    selected.completedAt = timestamp();
                    selected.lastError = 'SOURCE_OR_EVIDENCE_CHANGED';
                    saveJob(selected);
                    context = null;
                    return;
                }
                selected.status = 'running';
                selected.owner = workerOwner;
                selected.startedAt = timestamp();
                saveJob(selected);
            }
            catch {
                selected.status = 'failed';
                selected.completedAt = timestamp();
                selected.lastError = 'ACCESS_OR_SOURCE_UNAVAILABLE';
                saveJob(selected);
                context = null;
            }
        });
        if (!job)
            return false;
        if (!context)
            return true;
        const activeJob = job, activeContext = context;
        try {
            // The injected adapter must reserve the existing budget before sending.
            // This store creates no budget and cannot enable a provider by itself.
            const result = await  ((classifier) as import("../types/evidence-store.ts").EvidenceClassifierPort).classify({ material: clone(activeContext.material), classroom: clone(activeContext.classroom), source: clone(activeContext.source), jobId: activeJob.id });
            if (closed)
                return false;
            const units = checkedUnits(result?.units, activeContext, 'model'), model = modelMetadata(result?.model ??  ((classifier) as import("../types/evidence-store.ts").EvidenceClassifierPort).metadata);
            transaction(() => {
                if (!ownsRunning(activeJob.id))
                    return;
                let selected = false;
                try {
                    const current = access(activeJob.actorId, activeJob.materialId, true);
                    selected = sameSource(current.source, activeContext.source)
                        && head(activeJob.materialId).current_batch_id === activeJob.baselineBatchId;
                }
                catch { /* Preserve returned evidence as history only. */ }
                appendBatch(activeContext, { origin: 'model', actorId: activeJob.actorId, units, model, select: selected });
                activeJob.status = selected ? 'completed' : 'superseded';
                activeJob.completedAt = timestamp();
                activeJob.lastError = selected ? null : 'SOURCE_OR_EVIDENCE_CHANGED';
                saveJob(activeJob);
            });
        }
        catch (error) {
            if (closed)
                return false;
            transaction(() => {
                if (!ownsRunning(activeJob.id))
                    return;
                const failure =  (error) as {
                    code?: unknown;
                    outcomeUnknown?: unknown;
                    outcome?: unknown;
                };
                const code = typeof failure.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(failure.code) ? failure.code : 'PROVIDER_RESULT_UNKNOWN';
                activeJob.status = failure.outcomeUnknown === true || failure.outcome === 'unknown' || /UNKNOWN|TIMEOUT|INTERRUPTED/.test(code) ? 'outcome_unknown' : 'failed';
                activeJob.lastError = code;
                activeJob.completedAt = timestamp();
                saveJob(activeJob);
            });
        }
        return true;
    }
    function pump() {
        if (closed || !executionState.canClaim())
            return;
        workRequested = true;
        if (worker)
            return;
        worker = Promise.resolve().then(async () => {
            do {
                workRequested = false;
                while (!closed && await runNext()) { }
            } while (!closed && workRequested);
        }).catch(() => { })
            .finally(() => { worker = null; if (!closed && workRequested)
            pump(); });
    }
    // A restarted process cannot know whether a running provider request was billed.
    if (executionState.role !== 'enqueue-only') transaction(() => {
        for (const row of database.prepare("SELECT payload FROM evidence_jobs WHERE status='running'").all()) {
            const job =  (stored((row.payload) as string)) as import("../types/evidence-store.ts").EvidenceJob;
            if (ownerAlive(job.owner))
                continue;
            job.status = 'outcome_unknown';
            job.completedAt = timestamp();
            job.lastError = 'WORKER_INTERRUPTED';
            saveJob(job);
        }
    });
    if (executionState.role !== 'enqueue-only') liveWorkers.add(workerOwner.id);
    const idle = async () => { while (worker) await worker; };
    const execution: import('./task-execution.mjs').TaskExecutionController = {
        role: executionState.role,
        start() { if (executionState.role === 'worker') { executionState.start(); pump(); } },
        async drainQueued() { pump(); await idle(); },
        stopClaiming() { executionState.stopClaiming(); workRequested = false; },
        idle,
    };
    if (executionState.role === 'inline') pump();
    return {
        execution,
        read: bundle,
        list(actor, classId) {
            const materials =  ((onlineMaterials) as import("../types/evidence-store.ts").EvidenceMaterialsPort).list(actor, classId).materials;
            return { protocol: EVIDENCE_PROTOCOL, classId, bundles: materials.map(material => bundle(actor, material.id)) };
        },
        revise(actor, materialId, input) {
            validateRequest(input, 'revise');
            transaction(() => {
                const context = access(actor, materialId, true);
                required(context.ready, 'NOT_READY');
                if (receipt(actor, materialId, input, 'revise'))
                    return;
                required(input.expectedSourceVersion === context.source.version && input.expectedRevision === head(materialId).revision, 'CONFLICT');
                const units = checkedUnits(input.units, context, 'human');
                appendBatch(context, { origin: 'human', actorId: actor, units, reason: input.reason ?? '' });
                saveReceipt(actor, materialId, input, 'revise');
            });
            return bundle(actor, materialId);
        },
        classify(actor, materialId, input) {
            validateRequest(input, 'classify');
            transaction(() => enqueue(actor, materialId, input));
            pump();
            return bundle(actor, materialId);
        },
        schedule(actor, materialId) {
            if (!available())
                return false;
            const queued = transaction(() => enqueue(actor, materialId, null, true));
            if (queued)
                pump();
            return queued;
        },
        idle,
        close() {
            if (closed)
                return;
            execution.stopClaiming();
            closed = true;
            if (executionState.role !== 'enqueue-only') transaction(() => {
                for (const row of database.prepare("SELECT payload FROM evidence_jobs WHERE status='running'").all()) {
                    const job =  (stored((row.payload) as string)) as import("../types/evidence-store.ts").EvidenceJob;
                    if (job.owner?.id !== workerOwner.id)
                        continue;
                    job.status = 'outcome_unknown';
                    job.completedAt = timestamp();
                    job.lastError = 'WORKER_INTERRUPTED';
                    saveJob(job);
                }
            });
            liveWorkers.delete(workerOwner.id);
            database.close();
        },
    };
}

export function openEvidenceStore(options: NonNullable<Parameters<typeof openEvidenceStoreOwned>[0]> = {}): ReturnType<typeof openEvidenceStoreOwned> {
 return withCollectionWrite(options.directory ?? '', () => openEvidenceStoreOwned(options));
}
