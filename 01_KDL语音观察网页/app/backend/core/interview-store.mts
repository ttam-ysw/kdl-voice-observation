import { indicatorQuestions } from '../../contracts/interview-question-bank.ts';
import { validateMetadata } from './asr-contract.mjs';
import { withCollectionWrite } from './writer-maintenance.mjs';
// Authoritative interview persistence and existing in-process job ownership.
// The compatibility entry re-exports this one compiled module; no worker is duplicated.
import type { InterviewStoreOptions, StoredInterview, StoredTurn, InterviewView, InterviewAccess, WorkerOwner, BaseOutline, InterviewChunk, InterviewAudioReference, ClassificationJob, FollowupJob, FollowupInput, SavedFollowup, FollowupResult, StoredVoiceprint, ProviderEvent, SpeakerGroup, ChunkRow, StoredInterviewRow, InterviewStore, ClassificationInput } from '../types/interview-store.ts';
import type { Classroom } from '../../contracts/collection-contracts.ts';
type ClassroomWithPlan = Classroom & { plannedIndicatorIds?: string[] };
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { InterviewError, INTERVIEW_SCHEMA, INTERVIEW_LIMITS } from './interview-api.mjs';
import { guidanceCatalog } from '../../fusion/guidance-catalog.mjs';
import { validateSourceRef, validateUnits } from '../../fusion/online-evidence.mjs';
import { createTaskExecution } from './task-execution.mjs';
import { inspectSavedSpeech, qualityMethod, type QualitySource, type AcousticReading } from './interview-quality.mjs';
import { createInterviewSpeech, readInterviewPcmWav } from './interview-speech.mjs';
import { createInterviewStream } from './interview-stream.mjs';
import type { InterviewSpeechHost } from '../types/interview-speech.ts';
import { pcmWaveBytes } from '../../contracts/interview-stream-contracts.ts';
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const copy = <T,>(value: T): T => structuredClone(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const text = (value: unknown, limit: number = 65536): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 1000 && value.every(id) && new Set(value).size === value.length;
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && value as number >= 0;
const mediaTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const date = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const plain = (value: unknown): value is Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value)) as boolean;
const fields = (value: unknown, allowed: readonly string[], required: readonly string[] = allowed): value is Record<string, unknown> => plain(value) && Object.keys(value).every(key => allowed.includes(key)) && required.every(key => Object.hasOwn(value, key));
function need(value: unknown, code: string = 'INVALID'): asserts value { if (!value)
    throw new InterviewError(code); }
const canonical = (value: unknown): string => JSON.stringify(value, (_key: string, item: unknown): unknown => plain(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const sourceTypes = ['observer_description', 'unknown', 'student_self_report', 'peer_report', 'interviewer_question'];
// A second store connection must not treat the first connection's live request as
// a restart. Other processes are conservatively considered alive on access denial.
const liveWorkers: Set<string> = new Set();
function ownerAlive(owner: WorkerOwner | null | undefined) {
    if (!owner || !id(owner.id) || !Number.isSafeInteger(owner.pid) || owner.pid <= 0)
        return false;
    if (owner.pid === process.pid)
        return liveWorkers.has(owner.id);
    try {
        process.kill(owner.pid, 0);
        return true;
    }
    catch (error) {
        return ( error as {
            code?: string;
        }).code !== 'ESRCH';
    }
}
const baseQuestions: BaseOutline["questions"] = [{ id: 'detail', question: '请说一次刚才发生的具体情况。', indicatorIds: [] },
    { id: 'action', question: '当时你做了什么？', indicatorIds: [] }, { id: 'context', question: '接下来发生了什么？', indicatorIds: [] }, ...indicatorQuestions];
function checkedPath(path: string, directory: boolean = false) {
    let current = path;
    while (true) {
        try {
            const info = lstatSync(current);
            need(!info.isSymbolicLink() && (current === path ? directory ? info.isDirectory() : info.isFile() : info.isDirectory()));
        }
        catch (error) {
            if (( error as {
                code?: string;
            }).code !== 'ENOENT')
                throw error;
        }
        const parent = dirname(current);
        if (parent === current)
            return;
        current = parent;
    }
}
function openInterviewStoreOwned({ directory, onlineClassrooms, classifier = null, advisor = null, asrJournal, speechProvider, now = Date.now, ...executionOptions }: InterviewStoreOptions = {}): InterviewStore {
    const executionState = createTaskExecution(executionOptions);
    need(typeof directory === 'string' && isAbsolute(directory) && onlineClassrooms?.materialContext && onlineClassrooms?.classDetails);
    directory = resolve(directory);
    checkedPath(directory, true);
    mkdirSync(directory, { recursive: true });
    const path = join(directory, 'online-interviews.sqlite');
    for (const suffix of ['', '-wal', '-shm', '-journal'])
        checkedPath(path + suffix);
    const db = new DatabaseSync(path);
    let closed = false;
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS interviews(id TEXT PRIMARY KEY,class_id TEXT NOT NULL,author_id TEXT NOT NULL,data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS interviews_class ON interviews(class_id);
    CREATE TABLE IF NOT EXISTS interview_chunks(interview_id TEXT NOT NULL,id TEXT NOT NULL,sequence INTEGER NOT NULL,metadata TEXT NOT NULL,audio BLOB,
      PRIMARY KEY(interview_id,id),UNIQUE(interview_id,sequence));
    CREATE TABLE IF NOT EXISTS interview_receipts(actor TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(actor,operation_id));
    CREATE TABLE IF NOT EXISTS interview_voiceprints(id TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS interview_outline(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS interview_provider_events(interview_id TEXT NOT NULL,event_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(interview_id,event_id));
    CREATE TABLE IF NOT EXISTS interview_classification_jobs(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,turn_id TEXT NOT NULL,
      binding TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS interview_followup_jobs(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,binding TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL);`);
    const workerOwner = { id: randomUUID(), pid: process.pid };
    if (executionState.role !== 'enqueue-only') transact(() => {
        for (const table of ['interview_classification_jobs', 'interview_followup_jobs'])
            for (const item of db.prepare(`SELECT data FROM ${table} WHERE status='running'`).all()) {
                const data = storedJob(item.data);
                if (ownerAlive(data.owner))
                    continue;
                data.status = 'unknown';
                data.errorCode = 'CLASSIFICATION_INTERRUPTED';
                db.prepare(`UPDATE ${table} SET status=?,data=? WHERE id=?`).run(data.status, JSON.stringify(data), data.id);
            }
    });
    if (executionState.role !== 'enqueue-only') liveWorkers.add(workerOwner.id);
    const at = () => new Date(now()).toISOString();
    const row = (interviewId: string): StoredInterviewRow | undefined => db.prepare('SELECT * FROM interviews WHERE id=?').get(interviewId) as StoredInterviewRow | undefined;
    const save = (session: StoredInterview) => db.prepare('UPDATE interviews SET data=? WHERE id=?').run(JSON.stringify(session), session.id);
    // Overview/metadata reads must never materialize the complete interview BLOBs.
    const chunks = (interviewId: string): ChunkRow[] => db.prepare('SELECT c.interview_id,c.id,c.sequence,c.metadata,CASE WHEN c.audio IS NOT NULL OR b.sequence IS NOT NULL THEN zeroblob(0) ELSE NULL END AS audio FROM interview_chunks c LEFT JOIN interview_stream_blocks b ON b.interview_id=c.interview_id AND b.sequence=c.sequence WHERE c.interview_id=? ORDER BY c.sequence').all(interviewId) as unknown as ChunkRow[];
    function chunkBytes(part: ChunkRow): Uint8Array | null {
        if (part.audio !== null) return part.audio;
        const raw = db.prepare('SELECT pcm,metadata FROM interview_stream_blocks WHERE interview_id=? AND sequence=?').get(part.interview_id,part.sequence);
        if (!raw) return null;
        const header = JSON.parse(String(raw.metadata)) as { sha256: string };
        need(hash(raw.pcm as Uint8Array) === header.sha256,'CORRUPT');
        return pcmWaveBytes(raw.pcm as Uint8Array);
    }
    function transact<T>(fn: () => T): T {
 return withCollectionWrite(directory as string, () => {
        let started = false;
        try {
            db.exec('BEGIN IMMEDIATE');
            started = true;
            const value = fn();
            db.exec('COMMIT');
            return value;
        }
        catch (error) {
            if (started)
                db.exec('ROLLBACK');
            // node:sqlite reports lock contention as ERR_SQLITE_ERROR with errcode 5/6.
            // Bound the wait like the other collection stores; callers retry manually.
            if (String(( error as {
                code?: string;
            }).code).includes('BUSY') || String(( error as {
                code?: string;
            }).code).includes('LOCKED')
                || ( error as {
                    code?: string;
                }).code === 'ERR_SQLITE_ERROR' && ([5, 6].includes(( error as {
                    errcode: number;
                }).errcode & 0xff) || /locked|busy/i.test(( error as {
                    message: string;
                }).message)))
                throw new InterviewError('BUSY');
            throw error;
        }
    
 });
}
    function context(actor: string, classId: unknown): InterviewAccess {
        need(id(classId));
        if (onlineClassrooms?.captureContext) return onlineClassrooms.captureContext(actor, classId);
        const access = (onlineClassrooms as NonNullable<InterviewStoreOptions["onlineClassrooms"]>).materialContext(actor, classId);
        return { ...access, classroom: (onlineClassrooms as NonNullable<InterviewStoreOptions["onlineClassrooms"]>).classDetails(actor, classId).classroom };
    }
    function readable(actor: string, classId: unknown, interviewId: unknown) {
        need(id(interviewId));
        const access = context(actor, classId), found = row(interviewId);
        need(found && found.class_id === classId, 'NOT_FOUND');
        return { access, session: storedSession(found.data) };
    }
    function editable(actor: string, session: StoredInterview, access: InterviewAccess) { need(session.authorId === actor || access.actor.role === 'admin', 'FORBIDDEN'); }
    function activeLease(actor: string, access: InterviewAccess, deviceId: unknown, captureId: unknown) {
        const member = access.members.find(item => item.memberId === actor);
        const lease = access.captureLeases.find(item => item.captureId === captureId);
        need(member?.observation.state === 'observing' && access.status !== 'closed' && lease?.active
            && lease.memberId === actor && lease.deviceId === deviceId, 'FORBIDDEN');
        need(lease.studentIds.every(studentId => access.classroom.assignments.some(item => item.studentId === studentId && item.memberId === actor)), 'FORBIDDEN');
        return lease;
    }
    function identity(value: unknown, access: InterviewAccess): import("../../contracts/collection-contracts.ts").InterviewIdentity {
        if (value === null)
            return null;
        need(plain(value));
        if (value.kind === 'unrelated') {
            need(fields(value, ['kind']));
            return { kind: 'unrelated' };
        }
        need(fields(value, ['kind', 'id']) && id(value.id) && ['member', 'student'].includes(value.kind as string));
        const entry = value.kind === 'member' ? access.classroom.members.find(item => item.memberId === value.id)
            : access.classroom.students.find(item => item.id === value.id);
        need(entry, 'INVALID');
        return copy(value) as import("../../contracts/collection-contracts.ts").InterviewIdentity;
    }
    function audit(session: StoredInterview, actor: string, action: string, before: unknown, after: unknown) { session.history.push({ at: at(), actor, action, before: copy(before), after: copy(after) }); }
    function source(turn: StoredTurn): import("../types/online-evidence.ts").EvidenceSource { return { materialId: turn.id, version: turn.version, text: turn.effectiveText, sha256: hash(turn.effectiveText) }; }
    const available = () => {
        if (closed)
            return false;
        return executionState.available('shared_evidence_classification', () => {
            if (typeof classifier?.classify !== 'function') return false;
            return typeof classifier.available === 'function' ? classifier.available() === true : classifier.available === true;
        });
    };
    const jobs = (interviewId: string): ClassificationJob[] => db.prepare('SELECT data FROM interview_classification_jobs WHERE interview_id=? ORDER BY rowid').all(interviewId).map(item => storedClassification(item.data));
    const eligible = (turn: StoredTurn | null | undefined): turn is StoredTurn => !!(turn?.firstFinal?.text || turn?.manualOriginal?.text) && text(turn.effectiveText) && turn.chunkIds?.length > 0;
    function contextTurns(session: StoredInterview, turn: StoredTurn) {
        const index = session.turns.findIndex(item => item.id === turn.id);
        return session.turns.slice(Math.max(0, index - 2), index + 3).filter(item => item.id !== turn.id)
            .map(item => ({ turnId: item.id, text: item.effectiveText, identity: copy(item.identity), source: source(item) }));
    }
    function jobBinding(session: StoredInterview, turn: StoredTurn) {
        return canonical({ textVersion: turn.version, identityVersion: turn.identityVersion,
            contextTurns: contextTurns(session, turn), sourceSha256: hash(turn.effectiveText) });
    }
    function invalidateChangedContext(session: StoredInterview) {
        for (const turn of session.turns)
            if (turn.evidence.current?.origin === 'model'
                && turn.evidence.current.contextBinding !== jobBinding(session, turn))
                turn.evidence.current.stale = true;
    }
    function view(session: StoredInterview,derivedOnly=false): InterviewView {
        const result = copy(session) as InterviewView;
        if(derivedOnly){
            // This endpoint is only a derived-text projection. It never reads or
            // expands the per-200ms audio index into the polling/UI response.
            const totals=db.prepare('SELECT COUNT(*) AS count,COALESCE(MAX(sequence),0) AS last,COALESCE(SUM(sample_count),0) AS samples,COALESCE(MAX(start_sample+sample_count),0) AS end FROM interview_stream_blocks WHERE interview_id=?').get(session.id)!;
            result.chunks=[];result.chunkCount=Number(totals.count);result.byteLength=Number(totals.samples)*2;result.durationMs=Number(totals.end)/16;
            result.missingSequences=[];result.missingSequenceRanges=[];result.missingSequenceCount=Math.max(Number(totals.last),session.lastSequence??0)-result.chunkCount;
            result.pendingAudioChunkIds=[];result.truncated=result.state==='interrupted';
            const seals=db.prepare('SELECT segment_id FROM interview_stream_seals WHERE interview_id=?').all(session.id);
            result.completeAudio=result.state==='completed'&&integer(result.lastSequence)&&result.lastSequence>0&&result.lastSequence===result.chunkCount&&session.segments.every(segment=>seals.some(row=>row.segment_id===segment.id));
        }else{
        const raw = chunks(session.id);
        result.chunks = raw.map(item => ({ ...storedChunk(item.metadata), audioReady: item.audio !== null }));
        result.chunkCount = result.chunks.length;
        result.byteLength = result.chunks.reduce((sum, item) => sum + item.byteLength, 0);
        result.durationMs = result.chunks.reduce((maximum, item) => Math.max(maximum, item.endMs), 0);
        const last = result.chunks.reduce((maximum, item) => Math.max(maximum, item.sequence), result.lastSequence ?? 0);
        result.missingSequences = [];
        result.missingSequenceRanges = [];
        result.missingSequenceCount = 0;
        let previous = 0;
        for (const sequence of [...result.chunks.map(item => item.sequence), last + 1]) {
            if (sequence > previous + 1) {
                const start = previous + 1, end = sequence - 1;
                result.missingSequenceRanges.push({ start, end });
                result.missingSequenceCount += end - start + 1;
                for (let missing = start; missing <= end && result.missingSequences.length < 1000; missing++)
                    result.missingSequences.push(missing);
            }
            previous = sequence;
        }
        result.pendingAudioChunkIds = result.chunks.filter(item => !item.audioReady).map(item => item.id);
        result.truncated = result.state === 'interrupted';
        result.completeAudio = result.state === 'completed' && integer(result.lastSequence) && last > 0
            && !result.missingSequences.length && !result.pendingAudioChunkIds.length;
        }
        const hasAudio = derivedOnly ? result.chunkCount > 0 : result.chunks.some(chunk => chunk.audioReady);
        const digitalSilence=result.completeAudio && session.audioSurvey?.status==='ready'
          && session.audioSurvey.lastSequence===result.chunkCount && session.audioSurvey.sampleCount>0 && session.audioSurvey.peak===0;
        const confirmedSpeech = session.turns.some(turn => turn.readings?.at(-1)?.speech === true || (turn.quality?.effectiveVoiceMs ?? 0)>0);
        result.countStatus = !hasAudio ? 'no_audio' : session.speechReview ? (session.speechReview.heard ? 'counted' : 'excluded') : confirmedSpeech ? 'counted' : digitalSilence ? 'excluded' : 'pending';
        result.turns = result.turns.map(turn => {
            if(derivedOnly)delete turn.readings;
            return {...turn,source:source(turn)};
        });
        result.providerEvents = derivedOnly?[]:db.prepare('SELECT data FROM interview_provider_events WHERE interview_id=? ORDER BY rowid').all(session.id)
            .map(item => storedProviderEvent(item.data));
        result.classificationJobs = jobs(session.id);
        result.classifierAvailable = available();
        for (const turn of result.turns) {
            const current = result.classificationJobs.filter(job => job.turnId === turn.id && job.binding === jobBinding(session, turn)).at(-1);
            turn.classificationStatus = current?.status ?? (eligible(turn) ? available() ? 'idle' : 'unavailable' : 'waiting_source');
        }
        const labels: Map<string, SpeakerGroup> = new Map();
        for (const turn of result.turns) {
            if (turn.identity || !turn.speakerLabel)
                continue;
            const group = labels.get(turn.speakerLabel) ?? { speakerLabel: turn.speakerLabel, turnIds: [], validSegments: 0, effectiveVoiceMs: 0 };
            group.turnIds.push(turn.id);
            if (!/(:unknown$|^unknown$|待确认声音)/i.test(turn.speakerLabel) && turn.audio && turn.quality?.clear === true
                && turn.quality.overlap === false && turn.quality.stable === true && turn.quality.effectiveVoiceMs > 0
                && !collides(result.turns, turn)) {
                group.validSegments++;
                group.effectiveVoiceMs += turn.quality.effectiveVoiceMs;
            }
            labels.set(turn.speakerLabel, group);
        }
        result.pendingSpeakers = [...labels.values()].map(group => ({ ...group,
            deferred: result.deferredSpeakerLabels.includes(group.speakerLabel),
            promptReady: group.validSegments >= 3 && group.effectiveVoiceMs >= 10000 && !result.deferredSpeakerLabels.includes(group.speakerLabel) }));
        result.followup = followupView(session);
        result.advisorAvailable = advisorAvailable();
        return result;
    }
    function collides(turns: StoredTurn[], target: StoredTurn) {
        const span = target.audio;
        return !!span && turns.some(other => other.id!==target.id && other.audio && other.audio.startMs<span.endMs && other.audio.endMs>span.startMs);
    }
    // Yield between durable blocks. No microphone, network calls, or new write
    // transaction during analysis. Re-read the source before attaching a result.
    const qualityTasks = new Map<string,Promise<void>>();
    const yieldIO = () => new Promise<void>(resolve => setImmediate(resolve));
    function queueQuality(session:StoredInterview) {
        if (closed || qualityTasks.has(session.id)) return;
        // A rollback reader may append its older method. On return to this
        // version, remeasure the saved source and append; retain both histories.
        const candidates = session.turns.filter(turn=>turn.firstFinal && turn.audio && turn.chunkIds.length && turn.readings?.at(-1)?.method!==qualityMethod && (!turn.quality || !!turn.readings?.length));
        if(!candidates.length)return;
        const previousIds = new Set(session.turns.map(t=>t.id));
        const work = (async()=>{
            for(const turn of candidates){
                await yieldIO(); if(closed)return;
                const span=turn.audio!;
                // Longer/invalid references remain available for human review.
                if(span.endMs-span.startMs>60000 || turn.chunkIds.length>1000)continue;
                const parts:Uint8Array[]=[], sources:QualitySource[]=[];
                let cursor=Math.round(span.startMs*16);
                try {
                    for(const chunkId of turn.chunkIds){
                        await yieldIO(); if(closed)return;
                        const found=db.prepare('SELECT * FROM interview_chunks WHERE interview_id=? AND id=?').get(session.id,chunkId) as unknown as ChunkRow | undefined;
                        if(!found)break;
                        const meta=storedChunk(found.metadata), bytes=chunkBytes(found);
                        if(!bytes || meta.mimeType!=='audio/wav' || hash(bytes)!==meta.sha256)break;
                        const pcm=readInterviewPcmWav(bytes), start=Math.round(meta.startMs*16), end=Math.round(meta.endMs*16);
                        if(pcm.length!==2*(end-start) || start>cursor || end<=cursor)break;
                        const next=Math.min(end,Math.round(span.endMs*16));
                        parts.push(pcm.subarray((cursor-start)*2,(next-start)*2));cursor=next;
                        sources.push({id:chunkId,sha256:meta.sha256,startMs:meta.startMs,endMs:meta.endMs});
                    }
                    if(cursor!==Math.round(span.endMs*16) || sources.length!==turn.chunkIds.length)continue;
                    const reading:AcousticReading={...await inspectSavedSpeech(Buffer.concat(parts),/[\p{L}\p{N}]/u.test(turn.firstFinal!.text)),method:qualityMethod,sources,startMs:span.startMs,endMs:span.endMs};
                    if(closed)return;
                    transact(()=>{
                        const found=row(session.id);if(!found)return;
                        const latest=storedSession(found.data), target=latest.turns.find(t=>t.id===turn.id);
                        if(!target || target.readings?.at(-1)?.method===qualityMethod || canonical([target.audio,target.chunkIds,target.firstFinal])!==canonical([turn.audio,turn.chunkIds,turn.firstFinal]))return;
                        if(collides(latest.turns,target))reading.overlap=true;
                        (target.readings??=[]).push(reading);
                        target.quality={clear:reading.clear,overlap:reading.overlap,stable:reading.stable,effectiveVoiceMs:reading.effectiveVoiceMs};
                        latest.revision++;save(latest);
                    });
                } catch { /* A partial source, maintenance lock or undecodable original stays pending. */ }
            }
        })().finally(()=>{
            qualityTasks.delete(session.id);
            if(closed)return;
            const found=row(session.id);
            if(found){const latest=storedSession(found.data);if(latest.turns.some(t=>!previousIds.has(t.id)))queueQuality(latest);}
        });
        qualityTasks.set(session.id,work);
    }
    // A visit without ASR also gets measurements of the saved originals. Scan
    // one bounded page at a time after capture and never infer speech from RMS.
    const surveys = new Map<string,Promise<void>>();
    function queueSurvey(session:StoredInterview){
        if(closed || session.state!=='completed' || !session.lastSequence || surveys.has(session.id))return;
        if(session.audioSurvey?.method==='pcm-survey-v1' && (session.audioSurvey.status==='unsupported' || session.audioSurvey.lastSequence===session.lastSequence || (session.audioSurvey.status==='partial' && session.audioSurvey.sourceRevision===session.revision)))return;
        const end=session.lastSequence;
        const work=(async()=>{
            const summary={sourceRevision:session.revision,method:'pcm-survey-v1',lastSequence:0,sampleCount:0,clippedSamples:0,quietSamples:0,peak:0,sourceDigest:'',status:'ready' as 'ready'|'partial'|'unsupported'};
            for(let seq=1;seq<=end;seq++){
                await yieldIO(); if(closed)return;
                const item=db.prepare('SELECT * FROM interview_chunks WHERE interview_id=? AND sequence=?').get(session.id,seq) as unknown as ChunkRow|undefined;
                if(!item){summary.status='partial';break;}
                const meta=storedChunk(item.metadata),bytes=chunkBytes(item);
                if(!bytes||hash(bytes)!==meta.sha256){summary.status='partial';break;}
                if(meta.mimeType!=='audio/wav'){summary.status='unsupported';break;}
                const pcm=readInterviewPcmWav(bytes), samples=new DataView(pcm.buffer,pcm.byteOffset,pcm.byteLength);
                if(Math.abs(pcm.length/32-(meta.endMs-meta.startMs))>1){summary.status='partial';break;}
                for(let i=0;i<pcm.length;i+=2){
                    const level=Math.abs(samples.getInt16(i,true));
                    summary.peak=Math.max(summary.peak,level);
                    if(level<80)summary.quietSamples++;
                    if(level>=32700)summary.clippedSamples++;
                }
                summary.sourceDigest=hash(canonical([summary.sourceDigest,seq,meta.id,meta.sha256,meta.startMs,meta.endMs]));
                summary.sampleCount+=pcm.length/2;summary.lastSequence=seq;
            }
            transact(()=>{
                const found=row(session.id);if(!found)return;
                const latest=storedSession(found.data);
                if(latest.state!=='completed'||latest.lastSequence!==end || canonical(latest.audioSurvey)===canonical(summary))return;
                latest.audioSurvey=summary;save(latest);
            });
        })().catch(()=>{/* Busy, unsupported encodings and invalid blocks cannot certify silence. */}).finally(()=>{surveys.delete(session.id);});
        surveys.set(session.id,work);
    }
    function availableAudio(session: StoredInterview, chunkIds: unknown): InterviewChunk[] {
        need(ids(chunkIds) && chunkIds.length > 0);
        const selected = chunkIds.map(chunkId => db.prepare('SELECT * FROM interview_chunks WHERE interview_id=? AND id=?').get(session.id, chunkId) as ChunkRow | undefined);
        need(selected.every(item => item !== undefined), 'NOT_READY');
        // The preceding availability check establishes every selected BLOB.
        for (const item of selected as (ChunkRow & {
            audio: Uint8Array;
        })[]) {
            const meta = storedChunk(item.metadata);
            const bytes=chunkBytes(item); need(bytes,'NOT_READY');
            need(hash(bytes) === meta.sha256 && bytes.length === meta.byteLength, 'CORRUPT');
        }
        return (selected as ChunkRow[]).map(item => storedChunk(item.metadata));
    }
    function audioReference(session: StoredInterview, chunkIds: unknown, value: unknown, method: "manual" | "asr" = 'manual'): InterviewAudioReference | null {
        // New canonical visits allow manually entered text with no claimed
        // sound source. Do not attach the entire growing recording merely to
        // satisfy the legacy chunk requirement; legacy contracts stay intact.
        if (method === 'manual' && value === null && Array.isArray(chunkIds) && chunkIds.length === 0
            && db.prepare('SELECT 1 FROM interview_stream_blocks WHERE interview_id=? LIMIT 1').get(session.id)) return null;
        const selected = availableAudio(session, chunkIds);
        if (value === null)
            return null;
        need(fields(value, ['startMs', 'endMs', 'method']) && value.method === method && mediaTime(value.startMs)
            && mediaTime(value.endMs) && value.endMs > value.startMs);
        const ordered = selected.slice().sort((a, b) => a.startMs - b.startMs);
        let cursor = value.startMs;
        for (const item of ordered)
            if (item.startMs <= cursor && item.endMs > cursor)
                cursor = item.endMs;
        need(cursor >= value.endMs);
        return copy(value) as unknown as InterviewAudioReference;
    }
    function baseOutline(): BaseOutline { const item = db.prepare('SELECT data FROM interview_outline WHERE id=1').get(); return item ? storedOutline(item.data) : { version: 0, questions: copy(baseQuestions), history: [] }; }
    function outline(questions: unknown): string[] { need(Array.isArray(questions) && questions.length <= 100 && questions.every(item => text(item, 1000))); return copy(questions); }
    function apply(actor: string, action: string, p: unknown): import("../../contracts/collection-contracts.ts").InterviewCommandResponse {
        need(plain(p) && id(p.classId));
        const access = context(actor, p.classId);
        if (action === 'saveBaseOutline') {
            need(fields(p, ['classId', 'expectedVersion', 'questions']) && access.actor.role === 'admin', 'FORBIDDEN');
            const current = baseOutline();
            need(p.expectedVersion === current.version, 'CONFLICT');
            need(Array.isArray(p.questions) && p.questions.length <= 100 && p.questions.every(item => fields(item, ['id', 'question', 'indicatorIds', 'enabled'], ['id', 'question', 'indicatorIds']) && (item.enabled === undefined || typeof item.enabled === 'boolean')
                && id(item.id) && text(item.question, 1000) && ids(item.indicatorIds) && item.indicatorIds.every(value => guidanceCatalog.indicators.some(rule => rule.id === value))));
            need(new Set(p.questions.map(item => item.id)).size === p.questions.length);
            const updated = { version: current.version + 1, questions: copy(p.questions), history: [...current.history, { actor, at: at(), questions: current.questions }] };
            db.prepare('INSERT INTO interview_outline VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(updated));
            return { schema: INTERVIEW_SCHEMA, outline: updated };
        }
        if (action === 'voiceprint')
            return voiceprint(actor, access, p);
        need(id(p.interviewId));
        if (action === 'create') {
            need(fields(p, ['classId', 'interviewId', 'deviceId', 'localSessionId', 'captureId', 'segmentId', 'startedAt', 'outline', 'outlineVersion'], ['classId', 'interviewId', 'deviceId', 'localSessionId', 'captureId', 'segmentId', 'startedAt'])
                && [p.deviceId, p.localSessionId, p.captureId, p.segmentId].every(id) && date(p.startedAt));
            const lease = activeLease(actor, access, p.deviceId, p.captureId);
            const observation = (access.members.find(item => item.memberId === actor) as import("../../contracts/collection-contracts.ts").ClassMember).observation;
            need(!observation.localSessionId || observation.localSessionId === p.localSessionId, 'CONFLICT');
            need(!row(p.interviewId) && !db.prepare('SELECT data FROM interviews WHERE author_id=?').all(actor)
                .some(item => {
                const other = storedSession(item.data);
                return other.state === 'recording'
                    || other.segments.some(segment => segment.captureId === p.captureId);
            }), 'CONFLICT');
            const template = baseOutline();
            need(p.outlineVersion === undefined || (Array.isArray(p.outline) && (p.outlineVersion === null || (integer(p.outlineVersion) && p.outlineVersion <= template.version))));
            const sourceVersion=p.outlineVersion===undefined && !p.outline ? template.version : p.outlineVersion;
            const sourceQuestions=typeof sourceVersion!=='number' ? undefined : sourceVersion===template.version ? template.questions : template.history[sourceVersion]?.questions;
            const matchesClass=(item:BaseOutline['questions'][number])=>item.enabled!==false && (!item.indicatorIds.length || item.indicatorIds.some(id=>access.classroom.indicatorIds.includes(id)));
            const snapshot=sourceQuestions?.filter(matchesClass);
            const session: StoredInterview = { id: p.interviewId, classId: p.classId, authorId: actor, deviceId: p.deviceId as string, localSessionId: p.localSessionId as string,
                state: 'recording', revision: 1, contextVersion: 0, createdAt: p.startedAt, updatedAt: at(), completedAt: null, lastSequence: null,
                transcriptionStatus: 'not_connected', segments: [{ id: p.segmentId as string, captureId: p.captureId as string, startedAt: p.startedAt, endedAt: null,
                        studentIds: copy(lease.studentIds) }], turns: [], speakerBindings: {}, deferredSpeakerLabels: [], history: [],
                outlineRevision: 0, outline: p.outline ? outline(p.outline) : (snapshot??[]).map(item=>item.question),
                ...(snapshot && typeof sourceVersion==='number' ? {baseOutlineSnapshot:{version:sourceVersion,questions:snapshot}} : {}), baseOutlineVersion: p.outlineVersion === null ? null : (p.outlineVersion ?? template.version) };
            db.prepare('INSERT INTO interviews VALUES(?,?,?,?)').run(session.id, session.classId, actor, JSON.stringify(session));
            return { schema: INTERVIEW_SCHEMA, interview: view(session) };
        }
        const { session } = readable(actor, p.classId, p.interviewId);
        editable(actor, session, access);
        if (action === 'reviewSpeech') {
            need(fields(p,['classId','interviewId','expectedRevision','heard','chunkId','sha256']) && typeof p.heard==='boolean' && id(p.chunkId));
            need(session.state!=='recording' && p.expectedRevision===(session.speechReview?.revision??0),'CONFLICT');
            const [chunk]=availableAudio(session,[p.chunkId]);need(chunk?.sha256===p.sha256,'CONFLICT');
            if(!p.heard)need(view(session).completeAudio,'NOT_READY');
            need(session.speechReview || !session.turns.some(t=>(t.quality?.effectiveVoiceMs??0)>0),'CONFLICT');
            const after={revision:(session.speechReview?.revision??0)+1,heard:p.heard,actor,at:at(),chunkId:chunk.id,sha256:chunk.sha256};
            audit(session,actor,action,session.speechReview??null,after);session.speechReview=after;
        }
        else if (action === 'classify') {
            need(fields(p, ['classId', 'interviewId', 'turnId', 'retry'], ['classId', 'interviewId', 'turnId'])
                && (p.retry === undefined || p.retry === true));
            const turn = session.turns.find(item => item.id === p.turnId);
            need(eligible(turn), 'NOT_READY');
            need(turn.evidence.current?.origin !== 'human', 'CONFLICT');
            need(available(), 'UNAVAILABLE');
            enqueue(session, turn, actor, p.retry === true);
            return { schema: INTERVIEW_SCHEMA, interview: view(session) };
        }
        else if (action === 'followup') {
            need(fields(p, ['classId', 'interviewId', 'retry'], ['classId', 'interviewId']) && (p.retry === undefined || p.retry === true));
            need(advisorAvailable(), 'UNAVAILABLE');
            enqueueFollowup(session, p.retry === true);
            return { schema: INTERVIEW_SCHEMA, interview: view(session) };
        }
        else if (action === 'setState') {
            need(fields(p, ['classId', 'interviewId', 'state', 'captureId', 'segmentId', 'at', 'lastSequence'], ['classId', 'interviewId', 'state', 'at'])
                && ['recording', 'paused', 'interrupted', 'completed'].includes(p.state as string) && date(p.at));
            const previous = session.state;
            if (p.state === 'recording') {
                need(actor === session.authorId && ['paused', 'interrupted'].includes(previous) && id(p.captureId) && id(p.segmentId), 'CONFLICT');
                const lease = activeLease(actor, access, session.deviceId, p.captureId);
                need(!session.segments.some(item => item.id === p.segmentId || item.captureId === p.captureId), 'CONFLICT');
                need(!db.prepare('SELECT data FROM interviews WHERE author_id=? AND id<>?').all(actor, session.id)
                    .some(item => storedSession(item.data).segments.some(segment => segment.captureId === p.captureId)), 'CONFLICT');
                session.segments.push({ id: p.segmentId, captureId: p.captureId, startedAt: p.at, endedAt: null, studentIds: copy(lease.studentIds) });
            }
            else {
                need(previous !== 'completed', 'CONFLICT');
                const segment = session.segments.at(-1) as StoredInterview["segments"][number];
                segment.endedAt ??= p.at;
                if (p.state === 'completed')
                    session.completedAt = p.at;
            }
            if (p.lastSequence !== undefined) {
                need(integer(p.lastSequence));
                session.lastSequence = p.lastSequence;
            }
            session.state = p.state as import("../../contracts/collection-contracts.ts").InterviewState;
            audit(session, actor, action, previous, p.state);
        }
        else if (action === 'registerChunk') {
            need(actor === session.authorId, 'FORBIDDEN');
            need(fields(p, ['classId', 'interviewId', 'chunk']));
            const c = p.chunk;
            need(fields(c, ['id', 'interviewId', 'segmentId', 'sequence', 'segmentSequence', 'startMs', 'endMs', 'capturedAt', 'mimeType', 'byteLength', 'sha256', 'durationMethod'])
                && id(c.id) && c.interviewId === session.id && id(c.segmentId) && integer(c.sequence) && c.sequence > 0
                && integer(c.segmentSequence) && c.segmentSequence > 0 && mediaTime(c.startMs) && mediaTime(c.endMs) && c.endMs >= c.startMs
                && date(c.capturedAt) && typeof c.mimeType === 'string' && /^(audio\/(webm|ogg|mp4|mpeg|wav)|video\/webm)([\t ]*;[\t ]*codecs[\t ]*=[\t ]*(?:[A-Za-z0-9.,_-]+|"[A-Za-z0-9.,_ -]+"))?$/.test(c.mimeType)
                && integer(c.byteLength) && c.byteLength > 0 && c.byteLength <= INTERVIEW_LIMITS.audioBytes && /^[a-f0-9]{64}$/.test(c.sha256 as string)
                && c.durationMethod === 'capture_clock');
            const segment = session.segments.find(item => item.id === c.segmentId);
            need(segment, 'CONFLICT');
            const lease = access.captureLeases.find(item => item.captureId === segment.captureId);
            need(lease && lease.memberId === session.authorId && lease.deviceId === session.deviceId, 'FORBIDDEN');
            const existing = db.prepare('SELECT metadata FROM interview_chunks WHERE interview_id=? AND id=?').get(session.id, c.id);
            if (existing) {
                need(canonical(storedChunk(existing.metadata)) === canonical(c), 'CONFLICT');
                return { schema: INTERVIEW_SCHEMA, interview: view(session) };
            }
            const other = chunks(session.id).map(item => storedChunk(item.metadata));
            need(!other.some(item => item.sequence === c.sequence || item.segmentId === c.segmentId && item.segmentSequence === c.segmentSequence
                || item.startMs < (c.endMs as number) && c.startMs as number < item.endMs), 'CONFLICT');
            db.prepare('INSERT INTO interview_chunks(interview_id,id,sequence,metadata) VALUES(?,?,?,?)').run(session.id, c.id, c.sequence, JSON.stringify(c));
        }
        else if (action === 'addManualTurn') {
            need(fields(p, ['classId', 'interviewId', 'turnId', 'text', 'speakerLabel', 'chunkIds', 'audio'])
                && id(p.turnId) && text(p.text) && text(p.speakerLabel, 120) && !['__proto__', 'constructor', 'prototype'].includes(p.speakerLabel));
            need(!session.turns.some(item => item.id === p.turnId), 'CONFLICT');
            const audio = audioReference(session, p.chunkIds, p.audio);
            session.turns.push({ id: p.turnId, version: 2, origin: 'manual', firstFinal: null,
                manualOriginal: { text: p.text, actor, at: at() }, effectiveText: p.text, speakerLabel: p.speakerLabel,
                identity: copy(session.speakerBindings[p.speakerLabel] ?? null), identityVersion: 0, chunkIds: copy(p.chunkIds as string[]), audio,
                quality: null, history: [], evidence: { revision: 0, current: null, history: [] } });
        }
        else if (action === 'addAsrTurn') {
            need(actor === session.authorId, 'FORBIDDEN');
            need(fields(p, ['classId','interviewId','turnId','speakerLabel','chunkIds','ticket','metadata','audioBase64'])
                && id(p.turnId) && text(p.speakerLabel, 120) && !['__proto__','constructor','prototype'].includes(p.speakerLabel)
                && typeof p.ticket === 'string' && typeof p.audioBase64 === 'string' && p.audioBase64.length <= 400000);
            need(asrJournal, 'NOT_READY');
            const job = asrJournal.readJob(p.ticket); need(job && job.owner === actor, 'FORBIDDEN');
            const metadata = validateMetadata(p.metadata, job.metadata.instanceId);
            need(job.state === 'succeeded' && job.result && text(job.result.text, 10000), 'NOT_READY');
            need(canonical(job.metadata) === canonical(metadata) && metadata.sessionId === session.id
                && metadata.stopReason === 'segment-boundary' && metadata.mimeType === 'audio/wav'
                && metadata.retryNumber === 0 && metadata.expectedAsrGeneration === 0
                && p.turnId === 'turn-' + metadata.draftId && metadata.sourceAttemptId === metadata.draftId + '-audio'
                && metadata.asrJobId === metadata.draftId + '-asr', 'CONFLICT');
            const bytes = Buffer.from(p.audioBase64, 'base64');
            need(bytes.toString('base64') === p.audioBase64 && bytes.length === metadata.byteLength && hash(bytes) === metadata.sourceSha256, 'CONFLICT');
            need(!session.turns.some(item => item.id === p.turnId), 'CONFLICT');
            const original = availableAudio(session, p.chunkIds);
            need(original.length > 0 && new Set(original.map(part => part.segmentId)).size === 1, 'CONFLICT');
            // Add the extension only when a new trusted ASR source is actually committed.
            db.exec("CREATE TABLE IF NOT EXISTS interview_asr_sources(turn_id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,ticket TEXT NOT NULL UNIQUE,metadata TEXT NOT NULL,audio BLOB NOT NULL,first_text TEXT NOT NULL);");
            db.prepare('INSERT INTO interview_asr_sources VALUES(?,?,?,?,?,?)').run(p.turnId, session.id, p.ticket, JSON.stringify(metadata), bytes, job.result.text);
            const saved = db.prepare('SELECT audio,first_text FROM interview_asr_sources WHERE turn_id=?').get(p.turnId);
            need(saved?.audio instanceof Uint8Array && hash(saved.audio) === metadata.sourceSha256 && saved.first_text === job.result.text, 'CORRUPT');
            session.turns.push({ id: p.turnId, version: 2, origin: 'asr', firstFinal: { text: job.result.text, provider: 'collection-asr', eventId: p.ticket, at: at() },
                manualOriginal: null, effectiveText: job.result.text, speakerLabel: p.speakerLabel,
                identity: copy(session.speakerBindings[p.speakerLabel] ?? null), identityVersion: 0, chunkIds: copy(p.chunkIds as string[]), audio: null,
                quality: null, history: [], evidence: { revision: 0, current: null, history: [] } });
        }
        else if (action === 'reviseTurn') {
            need(fields(p, ['classId', 'interviewId', 'turnId', 'expectedVersion', 'text']) && text(p.text));
            const turn = session.turns.find(item => item.id === p.turnId);
            need(turn, 'NOT_FOUND');
            need(turn.version === p.expectedVersion, 'CONFLICT');
            turn.history.push({ action, actor, at: at(), version: turn.version, text: turn.effectiveText });
            turn.version++;
            turn.effectiveText = p.text;
            if (turn.evidence.current) {
                turn.evidence.current.stale = true;
            }
        }
        else if (action === 'bindSpeaker') {
            need(fields(p, ['classId', 'interviewId', 'turnIds', 'identity', 'expectedIdentityVersions', 'speakerLabel'], ['classId', 'interviewId', 'turnIds', 'identity', 'expectedIdentityVersions']) && ids(p.turnIds) && p.turnIds.length > 0 && plain(p.expectedIdentityVersions));
            const bound = identity(p.identity, access);
            if (p.speakerLabel !== undefined) {
                need(text(p.speakerLabel, 120) && !['__proto__', 'prototype', 'constructor'].includes(p.speakerLabel));
                need(!Object.hasOwn(session.speakerBindings, p.speakerLabel), 'CONFLICT');
                need(p.turnIds.every(turnId => session.turns.find(item => item.id === turnId)?.speakerLabel === p.speakerLabel));
                session.speakerBindings[p.speakerLabel] = bound;
            }
            for (const turnId of p.turnIds) {
                const turn = session.turns.find(item => item.id === turnId);
                need(turn, 'NOT_FOUND');
                need(turn.identityVersion === p.expectedIdentityVersions[turnId], 'CONFLICT');
                turn.history.push({ action, actor, at: at(), identityVersion: turn.identityVersion, identity: copy(turn.identity) });
                turn.identity = copy(bound);
                turn.identityVersion++;
                if (turn.evidence.current)
                    turn.evidence.current.stale = true;
            }
            speech.invalidateCorrectedSources(session.id,p.turnIds);
            audit(session, actor, action, null, { turnIds: p.turnIds, identity: bound });
        }
        else if (action === 'deferSpeaker') {
            need(fields(p, ['classId', 'interviewId', 'speakerLabel']) && text(p.speakerLabel, 120));
            need(session.turns.some(item => item.speakerLabel === p.speakerLabel));
            if (!session.deferredSpeakerLabels.includes(p.speakerLabel))
                session.deferredSpeakerLabels.push(p.speakerLabel);
        }
        else if (action === 'saveEvidence') {
            need(fields(p, ['classId', 'interviewId', 'turnId', 'expectedVersion', 'expectedIdentityVersion', 'expectedEvidenceRevision', 'units']));
            const turn = session.turns.find(item => item.id === p.turnId);
            need(turn, 'NOT_FOUND');
            need(turn.version === p.expectedVersion && turn.identityVersion === p.expectedIdentityVersion && turn.evidence.revision === p.expectedEvidenceRevision, 'CONFLICT');
            const currentSource = source(turn);
            let units;
            try {
                units = validateUnits(p.units, { source: currentSource, students: access.classroom.students,
                    indicatorIds: guidanceCatalog.indicators.map(item => item.id), origin: 'human', durationMs: view(session).durationMs, allowedSourceTypes: sourceTypes });
            }
            catch {
                throw new InterviewError('INVALID');
            }
            need(units.every(unit => unit.sourceType !== 'interviewer_question' || !unit.subjectIds.length && !unit.indicatorIds.length));
            if (turn.evidence.current)
                turn.evidence.history.push(copy(turn.evidence.current));
            turn.evidence.revision++;
            turn.evidence.current = { revision: turn.evidence.revision, source: currentSource,
                identityVersion: turn.identityVersion, identity: copy(turn.identity), units, origin: 'human', actor, at: at(), stale: false };
        }
        else if (action === 'saveOutline') {
            need(fields(p, ['classId', 'interviewId', 'expectedRevision', 'questions']));
            need(p.expectedRevision === session.outlineRevision, 'CONFLICT');
            const next = outline(p.questions);
            audit(session, actor, action, session.outline, next);
            session.outline = next;
            session.outlineRevision++;
        }
        else
            throw new InterviewError('INVALID');
        if (['addManualTurn', 'addAsrTurn', 'reviseTurn', 'bindSpeaker'].includes(action)) {
            session.contextVersion = (session.contextVersion ?? 0) + 1;
            invalidateChangedContext(session);
        }
        session.revision++;
        session.updatedAt = at();
        save(session);
        return { schema: INTERVIEW_SCHEMA, interview: view(session) };
    }
    let worker: Promise<void> | null = null;
    const ownsRunning = (table: 'interview_classification_jobs' | 'interview_followup_jobs', jobId: string): boolean => {
        const row = db.prepare(`SELECT data FROM ${table} WHERE id=?`).get(jobId);
        if (!row) return false;
        const live = storedJob(row.data);
        return live.status === 'running' && live.owner?.id === workerOwner.id && live.owner.pid === workerOwner.pid;
    };
    function writeJob(job: ClassificationJob) { db.prepare('UPDATE interview_classification_jobs SET status=?,data=? WHERE id=?').run(job.status, JSON.stringify(job), job.id); }
    function enqueue(session: StoredInterview, turn: StoredTurn, actor: string, retry: boolean = false): ClassificationJob | null {
        if (!available() || !eligible(turn))
            return null;
        availableAudio(session, turn.chunkIds);
        const binding = jobBinding(session, turn), latest = db.prepare('SELECT data FROM interview_classification_jobs WHERE interview_id=? AND turn_id=? AND binding=? ORDER BY rowid DESC LIMIT 1')
            .get(session.id, turn.id, binding);
        if (latest) {
            const previous = storedClassification(latest.data);
            if (!retry)
                return previous;
            need(previous.status === 'failed', 'CONFLICT');
        }
        else
            need(!retry, 'CONFLICT');
        const job: ClassificationJob = { id: randomUUID(), classId: session.classId, interviewId: session.id, turnId: turn.id, actor,
            binding, source: source(turn), textVersion: turn.version, identityVersion: turn.identityVersion,
            contextVersion: session.contextVersion ?? 0, evidenceRevision: turn.evidence.revision, status: 'queued', createdAt: at(), errorCode: null };
        db.prepare('INSERT INTO interview_classification_jobs VALUES(?,?,?,?,?,?)').run(job.id, job.interviewId, job.turnId, binding, job.status, JSON.stringify(job));
        return job;
    }
    function schedule(actor: string, classId: unknown, interviewId: unknown) {
        if (available())
            transact(() => {
                const { session, access } = readable(actor, classId, interviewId);
                editable(actor, session, access);
                for (const turn of session.turns)
                    if (eligible(turn) && turn.evidence.current?.origin !== 'human')
                        enqueue(session, turn, actor);
            });
        queueMicrotask(() => { void pump(); });
        scheduleFollowup(actor, classId, interviewId);
    }
    function pump(): Promise<void> | null {
        if (worker || !available() || !executionState.canClaim())
            return worker;
        worker = Promise.resolve().then(async () => {
            while (available() && executionState.canClaim()) {
                // Selection and ownership are one durable transaction. A competing
                // process can only see this job after its status has become running.
                const job = transact(() => {
                    if (!executionState.canClaim()) return null;
                    const found = db.prepare("SELECT data FROM interview_classification_jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get();
                    if (!found)
                        return null;
                    const next = storedClassification(found.data);
                    next.status = 'running';
                    next.owner = workerOwner;
                    next.startedAt = at();
                    writeJob(next);
                    return next;
                });
                if (!job)
                    break;
                let input: ClassificationInput;
                try {
                    const { session, access } = readable(job.actor, job.classId, job.interviewId), turn = session.turns.find(item => item.id === job.turnId);
                    if (!turn || job.binding !== jobBinding(session, turn) || turn.evidence.revision !== job.evidenceRevision) {
                        job.status = 'stale';
                        writeJob(job);
                        continue;
                    }
                    editable(job.actor, session, access);
                    availableAudio(session, turn.chunkIds);
                    const surroundingTurns = contextTurns(session, turn);
                    input = { jobId: job.id, source: job.source, classroom: access.classroom,
                        material: { id: turn.id, version: turn.version, effectiveText: turn.effectiveText, audioReady: true,
                            firstTranscript: turn.firstFinal ? { text: turn.firstFinal.text } : null,
                            manualOriginal: copy(turn.manualOriginal), origin: turn.origin,
                            interviewContext: { interviewId: session.id, turnId: turn.id,
                                identity: copy(turn.identity), identityVersion: turn.identityVersion, contextVersion: session.contextVersion ?? 0, contextTurns: surroundingTurns } } };
                    const result = await (classifier as import("../types/interview-store.ts").ClassifierPort).classify(input);
                    if (closed)
                        break;
                    const committed = transact(() => {
                        if (!ownsRunning('interview_classification_jobs', job.id)) return false;
                        const current = readable(job.actor, job.classId, job.interviewId), target = current.session.turns.find(item => item.id === job.turnId);
                        if (!target || job.binding !== jobBinding(current.session, target) || target.evidence.revision !== job.evidenceRevision) {
                            job.status = 'stale';
                            writeJob(job);
                            return true;
                        }
                        editable(job.actor, current.session, current.access);
                        const units = validateUnits(result.units, { source: job.source, students: current.access.classroom.students,
                            indicatorIds: guidanceCatalog.indicators.map(item => item.id), origin: 'model', allowedSourceTypes: sourceTypes });
                        need(units.every(unit => unit.sourceType !== 'interviewer_question' || !unit.subjectIds.length && !unit.indicatorIds.length));
                        if (target.evidence.current)
                            target.evidence.history.push(copy(target.evidence.current));
                        target.evidence.revision++;
                        const model = Object.fromEntries(['provider', 'requestedModel', 'actualModel', 'promptVersion', 'ruleHash', 'requestHash', 'usage']
                            .filter(key => Object.hasOwn(result.model ?? {}, key)).map(key => [key, copy((result.model as import("../types/interview-store.ts").ModelMetadata)[key])]));
                        target.evidence.current = { revision: target.evidence.revision, source: copy(job.source), identityVersion: job.identityVersion,
                            identity: copy(target.identity), contextVersion: job.contextVersion, contextBinding: job.binding, units, origin: 'model', actor: null, at: at(), model, stale: false };
                        current.session.revision++;
                        current.session.updatedAt = at();
                        save(current.session);
                        job.status = 'completed';
                        job.finishedAt = at();
                        job.model = model;
                        writeJob(job);
                        return true;
                    });
                    if (committed) scheduleFollowup(job.actor, job.classId, job.interviewId);
                }
                catch (error) {
                    if (closed)
                        break;
                    const committed = transact(() => {
                    if (!ownsRunning('interview_classification_jobs', job.id)) return false;
                    job.status = ( error as {
                        outcomeUnknown?: boolean;
                    } | null | undefined)?.outcomeUnknown === true ? 'unknown' : 'failed';
                    job.errorCode = /^(CLASSIFICATION|ONLINE_INTERVIEW)_[A-Z_]+$/.test(( error as {
                        code?: string;
                    } | null | undefined)?.code ?? '') ? ( error as {
                        code?: string;
                    }).code as string : 'CLASSIFICATION_FAILED';
                    job.finishedAt = at();
                    writeJob(job);
                    return true;
                    });
                    if (committed) scheduleFollowup(job.actor, job.classId, job.interviewId);
                }
            }
        }).catch(() => { })
            .finally(() => { worker = null; });
        return worker;
    }
    const advisorAvailable = () => {
        if (closed)
            return false;
        return executionState.available('interview_followup', () => {
            if (typeof advisor?.generateInterviewFollowup !== 'function') return false;
            return typeof advisor.available === 'function' ? advisor.available('interview_followup') === true : advisor.available === true;
        });
    };
    const followupJobs = (interviewId: string): FollowupJob[] => db.prepare('SELECT data FROM interview_followup_jobs WHERE interview_id=? ORDER BY rowid').all(interviewId).map(item => storedFollowupJob(item.data));
    function followupInput(session: StoredInterview): FollowupInput {
        const access = context(session.authorId, session.classId), classroom = access.classroom;
        const member = access.members.find(item => item.memberId === session.authorId);
        const ownedStudentIds = classroom.assignments.filter(item => item.memberId === session.authorId).map(item => item.studentId).sort();
        const plannedIndicatorIds = [...( (classroom as ClassroomWithPlan).plannedIndicatorIds || classroom.indicatorIds || [])].sort();
        const turns = session.turns.filter(eligible).slice(-5).map(turn => ({ turnId: turn.id, source: source(turn),
            identity: copy(turn.identity), identityVersion: turn.identityVersion, evidenceRevision: turn.evidence.revision,
            evidenceOrigin: turn.evidence.current?.origin ?? null,
            units: turn.evidence.current && !turn.evidence.current.stale ? copy(turn.evidence.current.units) : [] }));
        const stage = member?.stage || classroom.members?.find(item => item.memberId === session.authorId)?.stage || 'P0';
        const input = { classroom, observerId: session.authorId, interview: { id: session.id, state: session.state,
                outline: copy(session.outline), outlineRevision: session.outlineRevision }, source: turns.at(-1)?.source || null,
            context: { stage, ownedStudentIds, plannedIndicatorIds, turns } };
        const scope = { stage, ownedStudentIds, plannedIndicatorIds, active: member?.observation?.state === 'observing' && access.status !== 'closed' };
        const binding = hash(canonical({ interviewId: session.id, outline: input.interview.outline, outlineRevision: session.outlineRevision,
            scope, turns }));
        return { ...input, binding, scope, ready: !!scope.active && ownedStudentIds.length > 0 && plannedIndicatorIds.length > 0 && turns.length > 0 };
    }
    function validFollowup(current: SavedFollowup | null, input: FollowupInput, session: StoredInterview) {
        if (!current || current.outlineRevision !== input.interview.outlineRevision || canonical(current.scope) !== canonical(input.scope))
            return false;
        // Check the original dependency snapshots against the complete saved session.
        // Additional turns may extend context without rewriting an older valid source.
        if (!current.contextTurns.every(original => {
            const turn = session.turns.find(item => item.id === original.turnId);
            return turn && turn.version === original.source.version && hash(turn.effectiveText) === original.source.sha256
                && turn.identityVersion === original.identityVersion && turn.evidence.revision === original.evidenceRevision;
        }))
            return false;
        return current.source_refs.every(ref => {
            const turn = session.turns.find(item => item.id === ref.record_id);
            return turn && validateSourceRef(source(turn), ref);
        });
    }
    function followupView(session: StoredInterview): import("../types/interview-store.ts").FollowupView {
        let input;
        try {
            input = followupInput(session);
        }
        catch {
            return { status: 'inactive', current: null, history: copy(session.followup?.history || []), jobs: [] };
        }
        const all = followupJobs(session.id), latest = all.filter(job => job.binding === input.binding).at(-1);
        const saved = session.followup || { current: null, history: [] };
        return { status: !input.ready ? 'waiting_source' : latest?.status || (advisorAvailable() ? 'idle' : 'unavailable'), binding: input.binding,
            current: validFollowup(saved.current, input, session) ? copy(saved.current) : null, history: copy(saved.history), jobs: all };
    }
    function writeFollowup(job: FollowupJob) { db.prepare('UPDATE interview_followup_jobs SET status=?,data=? WHERE id=?').run(job.status, JSON.stringify(job), job.id); }
    function enqueueFollowup(session: StoredInterview, retry: boolean = false): FollowupJob | null {
        const input = followupInput(session);
        if (!advisorAvailable() || !input.ready)
            return null;
        const previous = followupJobs(session.id).filter(job => job.binding === input.binding).at(-1);
        if (previous) {
            if (!retry)
                return previous;
            need(previous.status === 'failed', 'CONFLICT');
        }
        else
            need(!retry, 'CONFLICT');
        for (const turn of input.context.turns)
            availableAudio(session, (session.turns.find(item => item.id === turn.turnId) as StoredTurn).chunkIds);
        const job: FollowupJob = { id: randomUUID(), classId: session.classId, interviewId: session.id, actor: session.authorId,
            binding: input.binding, status: 'queued', createdAt: at(), errorCode: null };
        db.prepare('INSERT INTO interview_followup_jobs VALUES(?,?,?,?,?)').run(job.id, job.interviewId, job.binding, job.status, JSON.stringify(job));
        return job;
    }
    let followupWorker: Promise<void> | null = null;
    let followupTimer: ReturnType<typeof setTimeout> | null = null;
    function scheduleFollowup(actor: string, classId: unknown, interviewId: unknown) {
        if (!advisorAvailable())
            return;
        try {
            transact(() => {
                const { session, access } = readable(actor, classId, interviewId);
                editable(actor, session, access);
                // Let the existing extraction batch settle, then ask once with its final
                // candidate context. Chunk saves and processing status alone add no job.
                const pendingJobs = jobs(interviewId as string);
                if (available() && session.turns.some(turn => pendingJobs.some(job => job.turnId === turn.id && job.binding === jobBinding(session, turn) && ['queued', 'running'].includes(job.status))))
                    return;
                enqueueFollowup(session);
            });
            if (!executionState.canClaim()) return;
            clearTimeout(followupTimer as ReturnType<typeof setTimeout> | undefined);
            followupTimer = setTimeout(() => { followupTimer = null; void pumpFollowups(); }, 150);
        }
        catch { /* A derived suggestion never prevents original capture or synchronization. */ }
    }
    function validateFollowup(result: unknown, input: FollowupInput): FollowupResult {
        need(fields(result, ['question', 'source_refs', 'subjectIds', 'indicatorIds', 'condition', 'model'], ['question', 'source_refs', 'subjectIds', 'indicatorIds', 'condition'])
            && text(result.question, 240) && typeof result.condition === 'string' && result.condition.length <= 240
            && ids(result.subjectIds) && result.subjectIds.every(id => input.context.ownedStudentIds.includes(id))
            && ids(result.indicatorIds) && result.indicatorIds.every(id => input.context.plannedIndicatorIds.includes(id))
            && Array.isArray(result.source_refs) && result.source_refs.length > 0 && result.source_refs.length <= 8);
        need(!/(综合评价|证据充分|评分|优秀学生|表现差|你是不是一直|你应该承认)/.test(result.question + result.condition));
        for (const ref of result.source_refs) {
            const turn = input.context.turns.find(item => item.turnId === ref.record_id);
            need(fields(ref, ['record_id', 'raw_revision', 'text_sha256', 'offset_unit', 'start', 'end', 'quote']) && turn && validateSourceRef(turn.source, ref));
        }
        const model = Object.fromEntries(['provider', 'requestedModel', 'actualModel', 'promptVersion', 'ruleHash', 'requestHash', 'usage']
            .filter(key => Object.hasOwn(result.model || {}, key)).map(key => [key, copy((result.model as import("../types/interview-store.ts").ModelMetadata)[key])]));
        return { question: result.question, source_refs: copy(result.source_refs), subjectIds: copy(result.subjectIds),
            indicatorIds: copy(result.indicatorIds), condition: result.condition, model };
    }
    function pumpFollowups(): Promise<void> | null {
        if (followupWorker || !advisorAvailable() || !executionState.canClaim())
            return followupWorker;
        followupWorker = Promise.resolve().then(async () => {
            while (advisorAvailable() && executionState.canClaim()) {
                const job = transact(() => {
                    if (!executionState.canClaim()) return null;
                    const raw = db.prepare("SELECT data FROM interview_followup_jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get();
                    if (!raw)
                        return null;
                    const job = storedFollowupJob(raw.data);
                    job.status = 'running';
                    job.owner = workerOwner;
                    job.startedAt = at();
                    writeFollowup(job);
                    return job;
                });
                if (!job)
                    break;
                try {
                    const { session } = readable(job.actor, job.classId, job.interviewId), input = followupInput(session);
                    if (!input.ready || input.binding !== job.binding) {
                        job.status = 'stale';
                        writeFollowup(job);
                        continue;
                    }
                    for (const turn of input.context.turns)
                        availableAudio(session, (session.turns.find(item => item.id === turn.turnId) as StoredTurn).chunkIds);
                    const result = await (advisor as import("../types/interview-store.ts").AdvisorPort).generateInterviewFollowup({ jobId: job.id, ...input });
                    if (closed)
                        break;
                    const validated = validateFollowup(result, input);
                    transact(() => {
                        if (!ownsRunning('interview_followup_jobs', job.id)) return;
                        const current = readable(job.actor, job.classId, job.interviewId), fresh = followupInput(current.session);
                        if (!fresh.ready || fresh.binding !== job.binding) {
                            job.status = 'stale';
                            writeFollowup(job);
                            return;
                        }
                        const saved = current.session.followup || { current: null, history: [] };
                        if (saved.current)
                            saved.history.push(copy(saved.current));
                        saved.current = { ...validated, binding: job.binding, scope: copy(input.scope), outlineRevision: input.interview.outlineRevision, contextTurns: copy(input.context.turns),
                            actor: job.actor, at: at(), jobId: job.id };
                        current.session.followup = saved;
                        current.session.revision++;
                        current.session.updatedAt = at();
                        save(current.session);
                        job.status = 'completed';
                        job.finishedAt = at();
                        job.model = validated.model;
                        writeFollowup(job);
                    });
                }
                catch (error) {
                    if (closed)
                        break;
                    transact(() => {
                    if (!ownsRunning('interview_followup_jobs', job.id)) return;
                    job.status = ( error as {
                        outcomeUnknown?: boolean;
                    } | null | undefined)?.outcomeUnknown === true ? 'unknown' : 'failed';
                    job.errorCode = /^(ADVICE|GUIDANCE|CLASSIFICATION|ONLINE_INTERVIEW)_[A-Z_]+$/.test(( error as {
                        code?: string;
                    } | null | undefined)?.code || '') ? ( error as {
                        code?: string;
                    }).code as string : 'INTERVIEW_FOLLOWUP_FAILED';
                    job.finishedAt = at();
                    writeFollowup(job);
                    });
                }
            }
        }).catch(() => { }).finally(() => { followupWorker = null; });
        return followupWorker;
    }
    function voiceprint(actor: string, access: InterviewAccess, p: Record<string, unknown>): import("../../contracts/collection-contracts.ts").InterviewCommandResponse {
        need(fields(p, ['classId', 'profileId', 'expectedVersion', 'operation', 'identity', 'references'], ['classId', 'profileId', 'expectedVersion', 'operation']) && id(p.profileId));
        const record = db.prepare('SELECT data FROM interview_voiceprints WHERE id=?').get(p.profileId);
        const current = record ? storedVoiceprint(record.data) : null;
        need(p.expectedVersion === (current?.version ?? 0), 'CONFLICT');
        let next: StoredVoiceprint;
        if (p.operation === 'prepare') {
            need(!current, 'CONFLICT');
            const person = identity(p.identity, access);
            need(person && person.kind !== 'unrelated');
            need(!db.prepare('SELECT data FROM interview_voiceprints').all().some(item => {
                const other = storedVoiceprint(item.data);
                return other.state !== 'deleted' && canonical(other.identity) === canonical(person);
            }), 'CONFLICT');
            next = { id: p.profileId, version: 0, identity: person, state: 'awaiting_provider', provider: 'iflytek', providerRegistered: false,
                references: [], history: [], createdBy: actor, createdAt: at() };
        }
        else {
            need(current && current.state !== 'deleted', 'NOT_FOUND');
            next = copy(current);
        }
        if (p.references !== undefined) {
            need(['prepare', 'recollect'].includes(p.operation as string) && Array.isArray(p.references) && p.references.length <= 100);
            next.references = p.references.map(ref => {
                need(fields(ref, ['interviewId', 'turnId']) && id(ref.interviewId) && id(ref.turnId));
                const found = row(ref.interviewId);
                need(found, 'NOT_FOUND');
                const s = storedSession(found.data);
                context(actor, s.classId);
                const turn = s.turns.find(item => item.id === ref.turnId);
                need(turn && canonical(turn.identity) === canonical(next.identity) && turn.quality?.clear === true
                    && turn.quality?.overlap === false && turn.audio && turn.quality.effectiveVoiceMs > 0);
                availableAudio(s, turn.chunkIds);
                return { ... ref as {
                        interviewId: string;
                        turnId: string;
                    }, identityVersion: turn.identityVersion, audio: copy(turn.audio) };
            });
        }
        if (p.operation === 'identity') {
            const person = identity(p.identity, access);
            need(person && person.kind !== 'unrelated');
            next.identity = person;
            need(!db.prepare('SELECT data FROM interview_voiceprints WHERE id<>?').all(next.id).some(item => {
                const other = storedVoiceprint(item.data);
                return other.state !== 'deleted' && canonical(other.identity) === canonical(person);
            }), 'CONFLICT');
        }
        else if (['disable', 'recollect'].includes(p.operation as string))
            next.state = p.operation === 'recollect' ? 'awaiting_recollection' : 'disabled';
        else if (p.operation === 'enable') {
            need(!['registration_unknown', 'delete_pending'].includes(next.state), 'CLOUD_OUTCOME_UNKNOWN');
            need(['disabled', 'awaiting_recollection'].includes(next.state));
            next.state = 'awaiting_provider';
        }
        else if (p.operation === 'delete') {
            next.state = 'deleted';
            next.references = [];
        }
        else
            need(p.operation === 'prepare');
        next.version++;
        next.updatedAt = at();
        speech.maintainProfile(current, next, p.operation as string);
        next.history.push({ actor, at: at(), operation: p.operation as string, before: current ? { version: current.version, identity: current.identity, state: current.state } : null,
            after: { identity: copy(next.identity), state: next.state } });
        db.prepare('INSERT INTO interview_voiceprints VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(next.id, JSON.stringify(next));
        return { schema: INTERVIEW_SCHEMA, profile: next };
    }
    const speechHost: InterviewSpeechHost = { db, transact, now,
        authorize(actor, classId, interviewId, segmentId) {
            const { session, access } = readable(actor, classId, interviewId); editable(actor, session, access);
            if (segmentId) {
                const segment = session.segments.find(item => item.id === segmentId);
                need(segment && segment.endedAt === null && session.state === 'recording', 'NOT_READY');
                activeLease(actor, access, session.deviceId, segment.captureId);
            }
            return session;
        },
        view(actor, classId, interviewId) { return view(readable(actor, classId, interviewId).session); },
        chunks(session, selected) {
            return availableAudio(session, selected).map(meta => {
                const item = db.prepare('SELECT * FROM interview_chunks WHERE interview_id=? AND id=?').get(session.id, meta.id) as unknown as ChunkRow;
                return { ...meta, bytes: chunkBytes(item)! };
            });
        },
        profiles(actor, classId) {
            context(actor, classId);
            return db.prepare('SELECT data FROM interview_voiceprints').all().map(item => storedVoiceprint(item.data));
        },
        identityAllowed(actor, classId, candidate) {
            const access = context(actor, classId);
            return !!candidate && (candidate.kind === 'student' ? access.classroom.students.some(item => item.id === candidate.id)
                : candidate.kind === 'member' && access.classroom.members.some(item => item.memberId === candidate.id));
        },
        referencesValid(profile) {
            try {
                return profile.references.length > 0 && profile.references.every(reference => {
                    const found = row(reference.interviewId); if (!found) return false;
                    const session = storedSession(found.data), turn = session.turns.find(item => item.id === reference.turnId);
                    if (!turn || canonical(turn.identity) !== canonical(profile.identity) || turn.identityVersion !== reference.identityVersion
                        || canonical(turn.audio) !== canonical(reference.audio)
                        || !turn.history.some(item => item.action === 'bindSpeaker' && item.identityVersion === turn.identityVersion - 1)) return false;
                    const source=availableAudio(session,turn.chunkIds);
                    return !reference.chunks || canonical(reference.chunks)===canonical(source.map(c=>({id:c.id,sha256:c.sha256})));
                });
            } catch { return false; }
        },
        transcript(actor, classId, interviewId, incoming) {
            transact(() => {
                const { session, access } = readable(actor, classId, interviewId); editable(actor, session, access);
                need(text(incoming.text) && text(incoming.speakerLabel, 120) && !['__proto__', 'prototype', 'constructor'].includes(incoming.speakerLabel));
                if (db.prepare('SELECT event_id FROM interview_provider_events WHERE interview_id=? AND event_id=?').get(interviewId, incoming.eventId)) return;
                const audio = incoming.chunkIds.length===0?null:audioReference(session, incoming.chunkIds, incoming.startMs === null || incoming.endMs === null ? null
                    : { startMs: incoming.startMs, endMs: incoming.endMs, method: 'asr' }, 'asr');
                const existing = session.turns.find(turn => turn.id === incoming.id);
                if (existing) {
                    need(existing.firstFinal?.provider === 'iflytek', 'CONFLICT');
                    // Keep the first final forever. Later vendor revisions are provenance,
                    // and cannot overwrite a teacher edit or identity confirmation.
                    const teacherEdited = existing.history.some(item => item.action !== 'provider_revision' && item.text !== undefined);
                    existing.history.push({ actor: 'iflytek', at: at(), action: 'provider_revision', text: incoming.text, eventId: incoming.eventId });
                    if (!teacherEdited && incoming.revision) { existing.effectiveText = incoming.text; existing.version++; }
                } else {
                    session.turns.push({ id: incoming.id, version: 2, origin: 'asr', firstFinal: { text: incoming.text, provider: 'iflytek', eventId: incoming.eventId, at: at() },
                        manualOriginal: null, effectiveText: incoming.text, speakerLabel: incoming.speakerLabel, identity: copy(session.speakerBindings[incoming.speakerLabel] ?? null),
                        identityVersion: 0, chunkIds: copy(incoming.chunkIds), audio, quality: null, history: [], evidence: { revision: 0, current: null, history: [] } });
                    if(incoming.id.startsWith('stream_'))session.turns.sort((a,b)=>(a.audio?.startMs??Infinity)-(b.audio?.startMs??Infinity));
                }
                db.prepare('INSERT INTO interview_provider_events VALUES(?,?,?)').run(interviewId, incoming.eventId,
                    JSON.stringify({ id: incoming.eventId, provider: 'iflytek', kind: 'final', raw: { turnId: incoming.id, revision: incoming.revision } }));
                session.revision++; session.contextVersion++; session.transcriptionStatus = 'connected'; session.updatedAt = at(); invalidateChangedContext(session); save(session);
            });
            queueQuality(readable(actor,classId,interviewId).session);
            try { schedule(actor, classId, interviewId); } catch { /* First text is independent of derived work. */ }
        },
        bind(actor, classId, interviewId, versions, proposed, profileId) {
            const { session, access } = readable(actor, classId, interviewId); editable(actor, session, access);
            const boundIdentity = identity(proposed, access), selected = Object.entries(versions).map(([turnId, version]) => ({ turn: session.turns.find(turn => turn.id === turnId), version }));
            if (!selected.length || selected.some(({ turn, version }) => !turn || turn.identity !== null || turn.identityVersion !== version.identity
                || turn.version !== version.text || canonical({ audio: turn.audio, chunkIds: turn.chunkIds, speakerLabel: turn.speakerLabel }) !== version.audio)) return false;
            for (const { turn } of selected) {
                turn!.history.push({ actor, at: at(), action: 'identify_speaker', source: 'iflytek-isv', profileId, before: null, after: copy(boundIdentity), identityVersion: turn!.identityVersion });
                turn!.identity = copy(boundIdentity); turn!.identityVersion++;
            }
            session.revision++; session.contextVersion++; session.updatedAt = at(); invalidateChangedContext(session); save(session); return true;
        },
        changed(actor, classId, interviewId) { try { schedule(actor, classId, interviewId); } catch { /* Identity remains saved independently. */ } },
    };
    const speech = createInterviewSpeech(speechHost, speechProvider);
    const stream = createInterviewStream({ ...speechHost,
        authorizeStream(binding,readOnly=false){
            const access=context(binding.actor,binding.classId),record=db.prepare('SELECT class_id,author_id FROM interviews WHERE id=?').get(binding.interviewId);
            need(record&&record.class_id===binding.classId,'NOT_FOUND');need(readOnly||record.author_id===binding.actor||access.actor.role==='admin','FORBIDDEN');
        },
        turn(binding,turnId){const {session}=readable(binding.actor,binding.classId,binding.interviewId),turn=session.turns.find(row=>row.id===turnId);need(turn,'NOT_FOUND');return {...turn,source:source(turn),classificationStatus:'idle'};},
        authorizeAudio(binding,segmentId,live=false) {
            const access=context(binding.actor,binding.classId);
            const cached=db.prepare('SELECT data FROM interview_stream_sources WHERE interview_id=? AND segment_id=?').get(binding.interviewId,segmentId);
            let saved:{classId:string;authorId:string;deviceId:string;captureId:string};
            if(cached)saved=JSON.parse(String(cached.data)) as typeof saved;
            else {const record=row(binding.interviewId);need(record&&record.class_id===binding.classId,'NOT_FOUND');const session=storedSession(record.data),segment=session.segments.find(item=>item.id===segmentId);need(segment,'NOT_FOUND');saved={classId:session.classId,authorId:session.authorId,deviceId:session.deviceId,captureId:segment.captureId};
              db.prepare('INSERT INTO interview_stream_sources VALUES(?,?,?)').run(binding.interviewId,segmentId,JSON.stringify(saved));}
            const lease=access.captureLeases.find(item=>item.captureId===saved.captureId);
            need(saved.classId===binding.classId&&saved.authorId===binding.actor&&lease&&lease.memberId===saved.authorId&&lease.deviceId===saved.deviceId,'FORBIDDEN');
            if(live)activeLease(binding.actor,access,saved.deviceId,saved.captureId);
        },
        reserveAudio: speech.reserveStreamAudio,
        oldAsrBusy: speech.hasActiveStream,
        recognize(binding,turnId,operationId){return speech.speech(binding.actor,{schema:'kdl.interview.speech.v1',action:'recognize',classId:binding.classId,interviewId:binding.interviewId,turnIds:[turnId],operationId});},
    }, speechProvider);
    const idle = async () => { while (worker || followupWorker) await Promise.all([worker, followupWorker]); await speech.idle(); await stream.idle(); };
    const drainQueued = async () => {
        await pump(); while (worker) await worker;
        clearTimeout(followupTimer as ReturnType<typeof setTimeout> | undefined); followupTimer = null;
        await pumpFollowups(); while (followupWorker) await followupWorker;
    };
    const execution: import('./task-execution.mjs').TaskExecutionController = {
        role: executionState.role,
        start() { if (executionState.role === 'worker') { executionState.start(); void pump(); void pumpFollowups(); } },
        drainQueued,
        stopClaiming() {
            executionState.stopClaiming();
            speech.stopClaiming();
            stream.stopClaiming();
            clearTimeout(followupTimer as ReturnType<typeof setTimeout> | undefined);
            followupTimer = null;
        },
        idle,
    };
    if (executionState.role === 'inline') queueMicrotask(() => { void pump(); void pumpFollowups(); });
    return { path, execution, speech: speech.speech, stream,
        close() {
            if (!closed) {
                execution.stopClaiming();
                stream.close();
                speech.close();
                if (executionState.role !== 'enqueue-only') transact(() => {
                    for (const table of ['interview_classification_jobs', 'interview_followup_jobs'])
                        for (const item of db.prepare(`SELECT data FROM ${table} WHERE status='running'`).all()) {
                            const job = storedJob(item.data);
                            if (job.owner?.id !== workerOwner.id)
                                continue;
                            job.status = 'unknown';
                            job.errorCode = 'CLASSIFICATION_INTERRUPTED';
                            db.prepare(`UPDATE ${table} SET status=?,data=? WHERE id=?`).run(job.status, JSON.stringify(job), job.id);
                        }
                });
                closed = true;
                liveWorkers.delete(workerOwner.id);
                db.close();
            }
        },
        async idle() { if (executionState.role === 'inline') await drainQueued(); await idle(); await Promise.all([...qualityTasks.values(),...surveys.values()]); },
        execute(actor, request) {
            need(fields(request, ['schema', 'action', 'operationId', 'payload']) && request.schema === INTERVIEW_SCHEMA && id(request.operationId) && text(request.action, 40));
            const result = transact(() => {
                const access = context(actor, (request.payload as Record<string, unknown> | null | undefined)?.classId);
                const receipt = db.prepare('SELECT * FROM interview_receipts WHERE actor=? AND operation_id=?').get(actor, request.operationId as string);
                const signature = canonical({ action: request.action, payload: request.payload });
                if (receipt) {
                    need(receipt.signature === signature, 'CONFLICT');
                    if ( (request.payload as Record<string, unknown>).interviewId) {
                        const { session } = readable(actor, (request.payload as Record<string, unknown>).classId, (request.payload as Record<string, unknown>).interviewId);
                        editable(actor, session, access);
                    }
                    if (request.action === 'saveBaseOutline')
                        need(access.actor.role === 'admin', 'FORBIDDEN');
                    const response = JSON.parse(receipt.response as string) as unknown;
                    return response as import("../../contracts/collection-contracts.ts").InterviewCommandResponse;
                }
                const result = apply(actor, request.action as string, request.payload);
                db.prepare('INSERT INTO interview_receipts VALUES(?,?,?,?)').run(actor, request.operationId as string, signature, JSON.stringify(result));
                return result;
            });
            if(request.action==='setState' && 'interview' in result)queueSurvey(result.interview as StoredInterview);
            if (['reviseTurn', 'bindSpeaker', 'addManualTurn', 'addAsrTurn'].includes(request.action)) {
                try {
                    schedule(actor, (request.payload as Record<string, unknown>).classId, (request.payload as Record<string, unknown>).interviewId);
                }
                catch { /* Originals and revisions remain saved independently. */ }
            }
            else if (request.action === 'classify')
                queueMicrotask(() => { void pump(); });
            else if (request.action === 'followup')
                queueMicrotask(() => { void pumpFollowups(); });
            else if (['saveEvidence', 'saveOutline'].includes(request.action))
                scheduleFollowup(actor, (request.payload as Record<string, unknown>).classId, (request.payload as Record<string, unknown>).interviewId);
            return result;
        },
        asrSources: {
            material(actor, turnId) {
                need(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='interview_asr_sources'").get(), 'NOT_FOUND');
                const saved = db.prepare('SELECT * FROM interview_asr_sources WHERE turn_id=?').get(turnId); need(saved && typeof saved.interview_id === 'string', 'NOT_FOUND');
                const parent = row(saved.interview_id); need(parent, 'NOT_FOUND');
                const { session } = readable(actor, parent.class_id, parent.id); need(session.authorId === actor, 'FORBIDDEN');
                const metadata = JSON.parse(saved.metadata as string) as import('../types/asr-contract.ts').AsrMetadata;
                const turn = session.turns.find(item => item.id === turnId); need(turn?.firstFinal?.text === saved.first_text, 'CORRUPT');
                return { id: turnId, authorId: actor, classId: session.classId, version: 2, audioReady: true,
                    source: { localSessionId: metadata.sessionId, draftId: metadata.draftId, attemptId: metadata.sourceAttemptId, durationMs: metadata.durationMs,
                        audio: { sha256: metadata.sourceSha256, byteLength: metadata.byteLength, mimeType: metadata.mimeType } },
                    firstTranscript: { text: turn.firstFinal.text, textSource: 'asr' } };
            },
            audio(actor, turnId) {
                const material = this.material(actor, turnId), saved = db.prepare('SELECT audio FROM interview_asr_sources WHERE turn_id=?').get(turnId);
                need(saved?.audio instanceof Uint8Array && hash(saved.audio) === material.source.audio.sha256, 'CORRUPT');
                return { bytes: Buffer.from(saved.audio), sha256: material.source.audio.sha256, mimeType: material.source.audio.mimeType };
            },
        },
        interview(actor, classId, interviewId) { const session=readable(actor,classId,interviewId).session; queueQuality(session); queueSurvey(session); return view(session); },
        streamDerived(actor:string,classId:string,interviewId:string){const session=readable(actor,classId,interviewId).session;queueQuality(session);return {schema:'kdl.interview.stream.v1' as const,audioIndexIncluded:false as const,interview:view(session,true)};},
        list(actor, classId) {
            context(actor, classId);
            const entries = db.prepare('SELECT data FROM interviews WHERE class_id=? ORDER BY rowid').all(classId).map(item => view(storedSession(item.data)));
            return { schema: INTERVIEW_SCHEMA, interviews: entries, outline: baseOutline(),
                profiles: db.prepare('SELECT data FROM interview_voiceprints').all().map(item => storedVoiceprint(item.data)),
                capabilities: { cloudTranscription: speech.available(), cloudClassification: available(), interviewFollowup: advisorAvailable(), voiceprintRegistration: speech.voiceprintAvailable(), stitchedRegistration: speech.voiceprintAvailable() && speechProvider?.allowStitchedSamples===true } };
        },
        putAudio(actor, classId, interviewId, chunkId, bytes, mimeType) {
            const result = transact(() => {
                const { session, access } = readable(actor, classId, interviewId);
                editable(actor, session, access);
                need(actor === session.authorId, 'FORBIDDEN');
                need(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= INTERVIEW_LIMITS.audioBytes && id(chunkId));
                const part = db.prepare('SELECT * FROM interview_chunks WHERE interview_id=? AND id=?').get(interviewId, chunkId) as ChunkRow | undefined;
                need(part, 'NOT_FOUND');
                const meta = storedChunk(part.metadata);
                need(bytes.length === meta.byteLength && hash(bytes) === meta.sha256 && mimeType === meta.mimeType, 'CONFLICT');
                const existingAudio=chunkBytes(part);
                if (existingAudio !== null) {
                    need(hash(existingAudio) === meta.sha256, 'CORRUPT');
                    return view(session);
                }
                db.prepare('UPDATE interview_chunks SET audio=? WHERE interview_id=? AND id=?').run(bytes, interviewId, chunkId);
                availableAudio(session, [chunkId]);
                session.revision++;
                session.updatedAt = at();
                save(session);
                return view(session);
            });
            queueSurvey(result);return result;
        },
        audio(actor, classId, interviewId, chunkId) {
            const { session } = readable(actor, classId, interviewId);
            availableAudio(session, [chunkId]);
            const part = db.prepare('SELECT * FROM interview_chunks WHERE interview_id=? AND id=?').get(interviewId, chunkId) as ChunkRow | undefined;
            return { ...storedChunk((part as ChunkRow).metadata), bytes: Buffer.from(chunkBytes(part as ChunkRow)!) };
        },
        // Server adapter only. No HTTP action exposes provider events or final ASR identity.
        appendProviderEvent(actor, classId, interviewId, event) {
            const result = transact(() => {
                const { session, access } = readable(actor, classId, interviewId);
                editable(actor, session, access);
                need(fields(event, ['id', 'provider', 'kind', 'raw', 'turn'], ['id', 'provider', 'kind', 'raw'])
                    && id(event.id) && event.provider === 'iflytek' && ['interim', 'final'].includes(event.kind as string) && JSON.stringify(event).length <= INTERVIEW_LIMITS.jsonBytes);
                const old = db.prepare('SELECT data FROM interview_provider_events WHERE interview_id=? AND event_id=?').get(interviewId, event.id);
                if (old) {
                    need(canonical(storedProviderEvent(old.data)) === canonical(event), 'CONFLICT');
                    return view(session);
                }
                if (event.kind === 'final') {
                    const t = event.turn;
                    need(fields(t, ['id', 'text', 'speakerLabel', 'chunkIds', 'audio', 'quality']) && id(t.id) && text(t.text) && text(t.speakerLabel, 120)
                        && !['__proto__', 'prototype', 'constructor'].includes(t.speakerLabel));
                    need(!session.turns.some(item => item.id === t.id), 'CONFLICT');
                    const audio = audioReference(session, t.chunkIds, t.audio, 'asr');
                    need(fields(t.quality, ['clear', 'overlap', 'stable', 'effectiveVoiceMs']) && ['clear', 'overlap', 'stable'].every(key => { const value = (t.quality as Record<string, unknown>)[key]; return value === null || typeof value === 'boolean'; })
                        && integer(t.quality.effectiveVoiceMs) && (audio ? t.quality.effectiveVoiceMs <= audio.endMs - audio.startMs : t.quality.effectiveVoiceMs === 0));
                    session.turns.push({ id: t.id, version: 2, origin: 'asr', firstFinal: { text: t.text, provider: 'iflytek', eventId: event.id, at: at() },
                        manualOriginal: null, effectiveText: t.text, speakerLabel: t.speakerLabel, identity: copy(session.speakerBindings[t.speakerLabel] ?? null),
                        identityVersion: 0, chunkIds: copy(t.chunkIds as string[]), audio, quality: copy(t.quality as unknown as import("../types/interview-store.ts").InterviewQuality), history: [], evidence: { revision: 0, current: null, history: [] } });
                }
                db.prepare('INSERT INTO interview_provider_events VALUES(?,?,?)').run(interviewId, event.id, JSON.stringify(event));
                session.revision++;
                session.contextVersion = (session.contextVersion ?? 0) + (event.kind === 'final' ? 1 : 0);
                if (event.kind === 'final')
                    invalidateChangedContext(session);
                session.updatedAt = at();
                save(session);
                return view(session);
            });
            if ( (event as Record<string, unknown>).kind === 'final') {
                try {
                    schedule(actor, classId, interviewId);
                }
                catch { /* A saved first final does not depend on a model. */ }
            }
            return result;
        },
        schedule,
        refreshContext(classId) {
            need(id(classId));
            for (const row of db.prepare('SELECT data FROM interviews WHERE class_id=?').all(classId)) {
                const session = storedSession(row.data);
                scheduleFollowup(session.authorId, classId, session.id);
            }
        }, };
}
// These helpers describe the existing SQLite JSON format; they do not validate or migrate historical records.
function storedSession(data: import("node:sqlite").SQLOutputValue): StoredInterview { const value = JSON.parse(data as string) as unknown; return value as StoredInterview; }
function storedChunk(data: import("node:sqlite").SQLOutputValue): InterviewChunk { const value = JSON.parse(data as string) as unknown; return value as InterviewChunk; }
function storedClassification(data: import("node:sqlite").SQLOutputValue): ClassificationJob { const value = JSON.parse(data as string) as unknown; return value as ClassificationJob; }
function storedFollowupJob(data: import("node:sqlite").SQLOutputValue): FollowupJob { const value = JSON.parse(data as string) as unknown; return value as FollowupJob; }
function storedJob(data: import("node:sqlite").SQLOutputValue): FollowupJob { const value = JSON.parse(data as string) as unknown; return value as FollowupJob; }
function storedVoiceprint(data: import("node:sqlite").SQLOutputValue): StoredVoiceprint { const value = JSON.parse(data as string) as unknown; return value as StoredVoiceprint; }
function storedProviderEvent(data: import("node:sqlite").SQLOutputValue): ProviderEvent { const value = JSON.parse(data as string) as unknown; return value as ProviderEvent; }
function storedOutline(data: import("node:sqlite").SQLOutputValue): BaseOutline { const value = JSON.parse(data as string) as unknown; return value as BaseOutline; }

export function openInterviewStore(options: NonNullable<Parameters<typeof openInterviewStoreOwned>[0]> = {}): ReturnType<typeof openInterviewStoreOwned> {
 return withCollectionWrite(options.directory ?? '', () => openInterviewStoreOwned(options));
}
