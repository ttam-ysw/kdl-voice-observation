import { randomUUID } from 'node:crypto';
import { ASR_LIMITS } from '../../config/asr.mjs';
import { createFairGate } from "./asr-fair-gate.mjs";
import { CONTRACT_VERSION, AsrError, fail, safeError, validateMetadata, identity, generationKey, sha256, containsSecret } from "./asr-contract.mjs";
import type { AsrDrainStatus, AsrStoredJob, JobRecord } from '../types/asr-jobs.ts';

const terminal: Set<import("../types/asr-jobs.ts").JobState> = new Set(['succeeded', 'failed', 'cancelled']);

export function createJobManager({ configuration, validateAudio, transcribe, now = () => performance.now(), limits = ASR_LIMITS, onProgress, team = false, beforeDispatch = () => { }, decodeConcurrency, journal, wallNow = Date.now }: import("../types/asr-jobs.ts").JobManagerOptions): import("../types/asr-jobs.ts").JobManager {
    const decoderGate = decodeConcurrency ? createFairGate({ concurrency: decodeConcurrency, queueLength: limits.concurrency }) : null;
    const instanceId = randomUUID();

    const jobs: Map<string, import("../types/asr-jobs.ts").JobRecord> = new Map();

    const clientIds: Map<string, string> = new Map();

    const generations: Map<string, string> = new Map();

    const queue: import("../types/asr-jobs.ts").JobRecord[] = [];
    let active = 0;

    const activeOwners: Set<string> = new Set();

    let lastOwner: string | null = null;
    let closed = false;
    let draining = false, persistenceFault = false, closeRequested = false;
    const pendingPersistence = new Map<string, AsrStoredJob>();
    const secrets = [configuration.apiKey, configuration.clientToken];
    let sequence = 0;
    function drainStatus(): AsrDrainStatus {
        return { durable: Boolean(journal), accepting: !closed && !draining && !persistenceFault,
            draining, drained: draining && active === 0 && queue.length === 0 && pendingPersistence.size === 0,
            active, queued: queue.length, pendingPersistence: pendingPersistence.size, ownerHeld: journal?.held ?? false, closed };
    }
    function stored(job: JobRecord): AsrStoredJob {
        const at = Math.max(job.createdAtWall ?? wallNow(), wallNow());
        job.createdAtWall ??= at; job.updatedAtWall = at;
        job.expiresAtWall ??= at + limits.resultTtlMs;
        return { ticket: job.ticket, metadata: job.metadata, fingerprint: job.fingerprint, owner: job.owner,
            clientKey: job.clientKey, generationKey: job.generationKey, state: job.state, outcome: job.outcome,
            createdAt: job.createdAtWall, updatedAt: at, expiresAt: job.expiresAtWall,
            ...(job.error ? { error: job.error } : {}), ...(job.result ? { result: job.result } : {}),
            ...(job.audioEvidence ? { audioEvidence: job.audioEvidence } : {}) };
    }
    function persist(job: JobRecord): boolean {
        if (!journal) return true;
        const record = stored(job); pendingPersistence.set(job.ticket, record);
        try { journal.write(record); pendingPersistence.delete(job.ticket); return true; }
        catch { persistenceFault = true; return false; }
    }
    function requireCommitted(job: JobRecord): void {
        if (journal && pendingPersistence.has(job.ticket)) fail('ASR_DISABLED', 'unknown');
    }
    function finishDurableClose(): void {
        if (!journal || !closeRequested || closed || active !== 0 || pendingPersistence.size !== 0) return;
        journal.close(); closed = true; clearInterval(interval); decoderGate?.close();
    }
    function flushPersistence(): AsrDrainStatus {
        if (journal && journal.held) for (const [ticket, record] of pendingPersistence) {
            try { journal.write(record); pendingPersistence.delete(ticket); }
            catch { persistenceFault = true; break; }
        }
        finishDurableClose(); return drainStatus();
    }
    // Diagnostics never expose job capabilities, classroom identity, audio or text.

    function progress(job: import("../types/asr-jobs.ts").JobRecord, stage: import("../types/asr-jobs.ts").JobStage, code?: string) {
        if (!onProgress)
            return;
        const time = now(), metric = job.metric;
        if (metric.stage !== stage) {
            metric.timings[metric.stage] = (metric.timings[metric.stage] ?? 0) + Math.max(0, time - metric.since);
            metric.stage = stage;
            metric.since = time;
        }
        try {
            onProgress(Object.freeze({ sequence: metric.sequence, stage,
                elapsedMs: Math.round(Math.max(0, time - metric.created)),
                timings: Object.freeze(Object.fromEntries(Object.entries(metric.timings).map(([k, v]) => [k, Math.round(v)]))),
                inputDurationMs: job.metadata.durationMs, inputBytes: job.metadata.byteLength,
                measuredDurationMs: job.audioEvidence?.measuredDurationMs ?? null,
                // Only run() reports succeeded, after it has assigned the checked result.
                outputCharacters: stage === 'succeeded' ? [... (job.result as import("../types/asr-providers.ts").ProviderResult).text.replace(/\s/gu, '')].length : null,
                usageDurationSeconds: stage === 'succeeded' ?  (job.result as import("../types/asr-providers.ts").ProviderResult).usageDurationSeconds ?? null : null,
                ...(code ? { code } : {}) }));
        }
        catch { /* Monitoring cannot fail transcription. */ }
    }
    function sweep() {
        // A recovery record is never a cache entry. Retain identities/results
        // until an explicit future archive policy, bounded by journal capacity.
        if (journal) return;
        for (const [ticket, job] of jobs) {
            if ((terminal.has(job.state) || job.state === 'reserved') && now() >= job.expiresAt) {
                // Identity/ticket mappings and transcript references expire together; no durable storage.
                job.result = undefined;
                if (job.state === 'reserved')
                    progress(job, 'expired');
                jobs.delete(ticket);
                clientIds.delete(job.clientKey);
                generations.delete(job.generationKey);
            }
        }
    }

    function get(ticket: string): import("../types/asr-jobs.ts").JobRecord {
        sweep();
        const job = jobs.get(ticket);
        if (!job)
            fail('JOB_UNKNOWN_OR_EXPIRED', 'unknown');
        return job;
    }

    function snapshot(job: import("../types/asr-jobs.ts").JobRecord): import("../types/asr-jobs.ts").JobSnapshot {
        requireCommitted(job);
        return { version: CONTRACT_VERSION, instanceId: journal ? job.metadata.instanceId : instanceId, ticket: job.ticket, ...identity(job.metadata),
            state: job.state, outcome: job.outcome, automaticRetry: false,
            expiresInMs: Math.max(0, Math.ceil(job.expiresAt - now())),
            ...(job.error ? { error: { code: job.error } } : {}),
            ...(job.audioEvidence ? { audio: job.audioEvidence } : {}),
            ...(job.result ? { result: job.result } : {}) };
    }

    function finish(job: import("../types/asr-jobs.ts").JobRecord, state: "succeeded" | "failed" | "cancelled", error?: AsrError) {
        job.state = state;
        job.error = error?.code;
        job.outcome = error?.outcome ?? 'responded';
        job.expiresAt = now() + limits.resultTtlMs;
        if (journal) job.expiresAtWall = Math.max(job.createdAtWall ?? wallNow(), wallNow()) + limits.resultTtlMs;
        clearTimeout(job.queueTimer);
        job.bytes?.fill(0);
        job.bytes = undefined;
        if (persist(job)) progress(job, state, job.error);
    }

    async function run(job: import("../types/asr-jobs.ts").JobRecord) {
        active++;
        if (team)
            activeOwners.add(job.owner);
        job.state = 'validating';
        progress(job, decoderGate ? 'waiting-decoder' : 'validating');
        clearTimeout(job.queueTimer);

        let audio: import("../types/asr-audio.ts").ValidatedAudio | undefined;
        try {
            if (!persist(job)) { finish(job, 'failed', new AsrError('ASR_DISABLED', 'not_sent')); return; }
            const release = await decoderGate?.take(job.owner, job.controller.signal);
            try {
                if (job.controller.signal.aborted)
                    throw new AsrError('CANCELLED');
                progress(job, 'validating');
                // submit() owns these bytes; validating cancellation restores them until run() releases them.
                audio = await validateAudio(job.bytes as Buffer, job.metadata, configuration, job.controller.signal);
            }
            finally {
                release?.();
            }
            job.bytes?.fill(0);
            job.bytes = undefined;
            if (job.controller.signal.aborted)
                throw new AsrError('CANCELLED');
            if (journal && (draining || persistenceFault)) throw new AsrError('CANCELLED', 'not_sent');
            job.audioEvidence = audio.evidence;
            beforeDispatch(job.owner);
            job.state = 'processing';
            job.outcome = 'unknown';
            // A crash after this durable fence is unknown even if no HTTP bytes
            // escaped. Conservatism here prevents a second paid submission.
            if (!persist(job)) { finish(job, 'failed', new AsrError('ASR_DISABLED', 'not_sent')); return; }
            progress(job, 'processing');
            const result = await transcribe(audio, job.controller.signal, { owner: job.owner });
            // Cancellation can mutate the record while transcribe is awaiting its result.
            if (job.controller.signal.aborted ||  job.state as import("../types/asr-jobs.ts").JobState === 'cancelled')
                return;
            if (!result || typeof result.text !== 'string' || !result.text.trim())
                throw new AsrError('UPSTREAM_INVALID', 'responded');
            if (containsSecret(result, secrets))
                throw new AsrError('SENSITIVE_RESPONSE', 'responded');
            job.result = result;
            finish(job, 'succeeded');
        }
        catch (error) {
            if ( job.state as import("../types/asr-jobs.ts").JobState !== 'cancelled')
                finish(job, 'failed', safeError(error, job.outcome));
        }
        finally {
            audio?.bytes.fill(0);
            audio = undefined;
            job.bytes?.fill(0);
            job.bytes = undefined;
            active--;
            if (team)
                activeOwners.delete(job.owner);
            finishDurableClose();
            pump();
        }
    }
    function pump() {
        while (!closed && !draining && !persistenceFault && active < limits.concurrency && queue.length) {
            let index = 0;
            if (team) {
                index = queue.findIndex(job => !activeOwners.has(job.owner) && job.owner !== lastOwner);
                if (index < 0)
                    index = queue.findIndex(job => !activeOwners.has(job.owner));
                if (index < 0)
                    break;
            }
            const [job] = queue.splice(index, 1);
            lastOwner = job.owner;
            if (job.state === 'queued')
                void run(job);
        }
    }

    function reserve(input: unknown, owner: string = ''): import("../types/asr-jobs.ts").JobSnapshot {
        if (closed || draining || persistenceFault)
            fail('ASR_DISABLED');
        sweep();
        const metadata = validateMetadata(input, instanceId);
        if (containsSecret(metadata, secrets))
            fail('INVALID_REQUEST');
        const fingerprint = sha256(JSON.stringify(metadata));
        const clientKey = JSON.stringify([owner, metadata.asrJobId]);
        const ownGeneration = JSON.stringify([owner, generationKey(metadata)]);
        const previousTicket = clientIds.get(clientKey);
        if (previousTicket) {
            // sweep() deletes job and identity mappings together, and reservation writes both together.
            const previous =  jobs.get(previousTicket) as import("../types/asr-jobs.ts").JobRecord;
            if (previous.fingerprint !== fingerprint)
                fail('IDENTITY_CONFLICT');
            return snapshot(previous);
        }
        if (generations.has(ownGeneration))
            fail('IDENTITY_CONFLICT');
        if (team && [...jobs.values()].filter(job => job.owner === owner && !terminal.has(job.state)).length >= 3)
            fail('BUSY');
        if (team && [...jobs.values()].filter(job => job.owner === owner && (!journal || !terminal.has(job.state))).length >= 60)
            fail('CAPACITY_REACHED');
        if (journal ? jobs.size >= journal.capacity || [...jobs.values()].filter(job => !terminal.has(job.state)).length >= limits.maxJobs : jobs.size >= limits.maxJobs)
            fail('CAPACITY_REACHED');
        const ticket = randomUUID();
        // metric is assigned immediately below, before this record is published or observed.
        const job =  { ticket, metadata, fingerprint, owner, clientKey, generationKey: ownGeneration, state: 'reserved', outcome: 'not_sent',
            expiresAt: now() + limits.resultTtlMs, controller: new AbortController() } as import("../types/asr-jobs.ts").JobRecord;
        const created = now();
        job.metric = { sequence: ++sequence, created, since: created, stage: 'reserved', timings: {} };
        jobs.set(ticket, job);
        clientIds.set(clientKey, ticket);
        generations.set(ownGeneration, ticket);
        if (!persist(job)) fail('ASR_DISABLED', 'unknown');
        progress(job, 'reserved');
        return snapshot(job);
    }

    function submit(ticket: string, bytes: Buffer): import("../types/asr-jobs.ts").JobSnapshot {
        const job = get(ticket);
        if (journal && (closed || draining || persistenceFault)) fail('ASR_DISABLED', 'not_sent');
        if (bytes.length !== job.metadata.byteLength || sha256(bytes) !== job.metadata.sourceSha256)
            fail('HASH_MISMATCH');
        if (job.state !== 'reserved')
            return snapshot(job); // Same content never forwards twice.
        if (closed)
            fail('ASR_DISABLED');
        if (queue.length >= limits.queueLength)
            fail('BUSY');
        job.bytes = Buffer.from(bytes);
        job.state = 'queued';
        if (!persist(job)) { finish(job, 'failed', new AsrError('ASR_DISABLED', 'not_sent')); fail('ASR_DISABLED', 'unknown'); }
        progress(job, 'queued');
        job.queueTimer = setTimeout(() => {
            if (job.state !== 'queued')
                return;
            const index = queue.indexOf(job);
            if (index >= 0)
                queue.splice(index, 1);
            finish(job, 'failed', new AsrError('QUEUE_TIMEOUT'));
        }, limits.queueTimeoutMs);
        job.queueTimer.unref?.();
        queue.push(job);
        pump();
        return snapshot(job);
    }
    function beginDrain(): AsrDrainStatus {
        draining = true;
        // Do not dispatch any additional queued item. Its original quota mark,
        // if any, remains spent; this is not an authorization refund.
        for (const job of [...jobs.values()]) if (job.state === 'reserved' || job.state === 'queued') {
            const index = queue.indexOf(job); if (index >= 0) queue.splice(index, 1);
            finish(job, 'failed', new AsrError('CANCELLED', 'not_sent'));
        }
        return drainStatus();
    }
    async function drain({ timeoutMs = 5000 }: { timeoutMs?: number } = {}): Promise<AsrDrainStatus> {
        if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 3600000) fail('INVALID_REQUEST');
        beginDrain(); const deadline = performance.now() + timeoutMs;
        for (;;) {
            const status = flushPersistence();
            if (status.drained) return status;
            if (performance.now() >= deadline) fail('BUSY', 'unknown');
            await new Promise<void>(resolve => setTimeout(resolve, Math.min(10, Math.max(1, deadline - performance.now()))));
        }
    }

    function cancel(ticket: string): import("../types/asr-jobs.ts").JobSnapshot {
        const job = get(ticket);
        if (!terminal.has(job.state)) {
            const outcome = job.state === 'processing' ? 'unknown' : 'not_sent';
            job.controller.abort();
            const index = queue.indexOf(job);
            if (index >= 0)
                queue.splice(index, 1);
            // Decoder may still be reading its input until close: its run() finally owns those bytes.
            const bytes = job.state === 'validating' ? job.bytes : undefined;
            if (bytes)
                job.bytes = undefined;
            finish(job, 'cancelled', new AsrError('CANCELLED', outcome));
            if (bytes)
                job.bytes = bytes;
        }
        return snapshot(job);
    }
    const interval = setInterval(sweep, Math.min(limits.resultTtlMs, 1000));
    interval.unref?.();
    if (journal) {
        try {
            if (!journal.held) throw Error('ASR_JOURNAL_CLOSED');
            for (const record of journal.readAll()) {
                if (containsSecret(record, secrets)) throw Error('ASR_JOURNAL_SENSITIVE');
                const time = now(), job: JobRecord = { ticket: record.ticket, metadata: record.metadata, fingerprint: record.fingerprint,
                    owner: record.owner, clientKey: record.clientKey, generationKey: record.generationKey, state: record.state, outcome: record.outcome,
                    expiresAt: time + Math.max(0, record.expiresAt - wallNow()), controller: new AbortController(),
                    createdAtWall: record.createdAt, updatedAtWall: record.updatedAt, expiresAtWall: record.expiresAt,
                    metric: { sequence: ++sequence, created: time, since: time, stage: record.state, timings: {} },
                    ...(record.error ? { error: record.error } : {}), ...(record.result ? { result: record.result } : {}),
                    ...(record.audioEvidence ? { audioEvidence: record.audioEvidence } : {}) };
                if (jobs.has(job.ticket) || clientIds.has(job.clientKey) || generations.has(job.generationKey)) throw Error('ASR_JOURNAL_INVALID');
                jobs.set(job.ticket, job); clientIds.set(job.clientKey, job.ticket); generations.set(job.generationKey, job.ticket);
                if (!terminal.has(job.state)) {
                    const outcome = job.state === 'processing' ? 'unknown' : 'not_sent';
                    finish(job, 'failed', new AsrError('INSTANCE_CHANGED', outcome));
                    if (pendingPersistence.size) throw Error('ASR_JOURNAL_INVALID');
                }
            }
        } catch (error) { clearInterval(interval); decoderGate?.close(); journal.close(); throw error; }
    }
    return {
        instanceId, reserve, submit, cancel, durable: Boolean(journal), beginDrain, drainStatus, drain, flushPersistence,
        assertOwner(ticket, owner) { if (get(ticket).owner !== owner)
            fail('UNAUTHORIZED'); },
        uploadStarted(ticket) { const job = get(ticket); if (job.state === 'reserved' && job.metric.stage !== 'uploading')
            progress(job, 'uploading'); },
        uploadFailed(ticket, error) { const job = jobs.get(ticket); if (job?.state === 'reserved')
            progress(job, 'upload-failed', safeError(error).code); },
        query: (ticket) => snapshot(get(ticket)),
        uploadMetadata: (ticket) => get(ticket).metadata,
        stats: () => ({ retainedJobs: jobs.size, active, queued: queue.length }),
        close() {
            if (journal) { beginDrain(); closeRequested = true; finishDurableClose(); return; }
            closed = true;
            clearInterval(interval);
            for (const job of jobs.values()) {
                if (!terminal.has(job.state))
                    cancel(job.ticket);
                job.result = undefined;
            }
            jobs.clear();
            clientIds.clear();
            generations.clear();
            queue.length = 0;
            decoderGate?.close();
        },
    };
}
