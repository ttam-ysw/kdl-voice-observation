import { interviewHash } from '../../../fusion/interview-session.mjs';
import { createTranscriptionClient } from './transcription-client.ts';
import { registerOriginWriteBlocker } from './origin-write-fence.ts';
import type { InterviewSession, InterviewStore, InterviewTurn } from './interview-types.ts';
import type { TranscriptionAccess, TranscriptionClient, TranscriptionMetadata } from './transcription-types.ts';
import type { InterviewPcmPiece } from './interview-pcm.ts';
import { pcmWaveBytes, wavePcmBytes } from '../../../contracts/interview-stream-contracts.ts';

export type InterviewLiveState = 'unavailable' | 'listening' | 'saved' | 'pending' | 'unknown' | 'failed';
export interface InterviewLiveView { status: InterviewLiveState; notice: string; pendingCount: number; canRetrySave: boolean; segmentSeconds: 8; turns: InterviewTurn[];
  partial?: string; transport?: 'offline' | 'connecting' | 'connected'; serverSavedBlocks?: number; unknownSamples?: number;
  unknownEpochs?: {id:string;samples:number;pending?:boolean}[]; }
export interface InterviewLiveTask {
  id: string; operationId: string; turnId: string; segmentId: string; startMs: number; endMs: number; durationMs: number;
  audio?: Blob; audioRange?: { segmentId: string; startSample: number; endSample: number }; sha256: string; chunkIds: string[]; createdAt: string;
  state: 'ready' | 'reserving' | 'reserved' | 'uploading' | 'processing' | 'unknown' | 'responded' | 'saved' | 'failed' | 'short';
  serverConfirmationReceipt?: Record<string, unknown>; metadata?: TranscriptionMetadata; ticket?: string; text?: string; error?: string;
}
export interface InterviewLiveJournal { schema: 'kdl.interview.live.v1'; tasks: InterviewLiveTask[] }
export interface InterviewTranscriptionOptions {
  store: InterviewStore; sessionId: string; client?: TranscriptionClient; isCurrent?: () => boolean;
  changed?: () => void; onFirstText?: (saved?: InterviewSession) => Promise<void>; pollMs?: number; pollLimit?: number;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const need: (value: unknown, code: string) => asserts value = (value, code) => { if (!value) throw Error(code); };
const message = (value: unknown) => value instanceof Error ? value.message : 'INTERVIEW_TRANSCRIPTION_UNKNOWN';
const identityKeys = ['sessionId','draftId','sourceAttemptId','asrJobId','retryNumber','expectedAsrGeneration','sourceSha256'] as const;

export function interviewLiveJournal(session: InterviewSession): InterviewLiveJournal {
  if (session.liveTranscription === undefined) return { schema: 'kdl.interview.live.v1', tasks: [] };
  const journal = session.liveTranscription;
  need(object(journal) && journal.schema === 'kdl.interview.live.v1' && Array.isArray(journal.tasks) && (session.captureFormat==='pcm16-stream-v1'||journal.tasks.length <= 1024), 'INTERVIEW_LIVE_JOURNAL_INVALID');
  const ids = new Set<string>(), identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,94}$/;
  for (const row of journal.tasks) {
    need(object(row) && typeof row.id === 'string' && identifier.test(row.id) && !ids.has(row.id) && row.operationId === 'first-' + row.id && row.turnId === 'turn-' + row.id
      && typeof row.segmentId === 'string' && (row.audio instanceof Blob && row.audio.type === 'audio/wav'
        || session.captureFormat==='pcm16-stream-v1' && row.audio===undefined && object(row.audioRange) && row.audioRange.segmentId===row.segmentId
        && Number.isSafeInteger(row.audioRange.startSample) && Number.isSafeInteger(row.audioRange.endSample) && Number(row.audioRange.startSample)>=0 && Number(row.audioRange.endSample)>Number(row.audioRange.startSample))
      && typeof row.sha256 === 'string' && /^[a-f0-9]{64}$/.test(row.sha256) && Array.isArray(row.chunkIds) && row.chunkIds.every(id => typeof id === 'string')
      && typeof row.durationMs === 'number' && row.durationMs > 0 && row.durationMs <= 8000
      && typeof row.startMs === 'number' && Number.isFinite(row.startMs) && row.startMs >= 0 && typeof row.endMs === 'number' && Number.isFinite(row.endMs) && Math.abs(row.endMs - row.startMs - row.durationMs) < .001
      && ['ready','reserving','reserved','uploading','processing','unknown','responded','saved','failed','short'].includes(String(row.state)), 'INTERVIEW_LIVE_JOURNAL_INVALID');
    ids.add(row.id);
  }
  return journal as unknown as InterviewLiveJournal;
}

/** Modern local ASR tasks reference canonical PCM instead of embedding another
 * growing collection of Blob objects in the session journal. */
export async function interviewTaskAudio(store:Pick<InterviewStore,'getChunks'>,sessionId:string,task:InterviewLiveTask):Promise<Blob>{
  if(task.audio instanceof Blob)return task.audio;
  const range=task.audioRange;need(range&&range.endSample-range.startSample<=128000,'INTERVIEW_TRANSCRIPTION_AUDIO_MISSING');
  const chunks=await store.getChunks(sessionId,{segmentId:range.segmentId,startMs:range.startSample/16,endMs:range.endSample/16});
  const bytes=new Uint8Array((range.endSample-range.startSample)*2);let cursor=range.startSample;
  for(const chunk of chunks){const start=Math.round(chunk.startMs*16),end=Math.round(chunk.endMs*16);need(start<=cursor,'INTERVIEW_SOURCE_NOT_SAVED');if(end<=cursor)continue;
    const pcm=new Uint8Array(wavePcmBytes(await chunk.blob.arrayBuffer())),stop=Math.min(end,range.endSample);
    bytes.set(pcm.subarray((cursor-start)*2,(stop-start)*2),(cursor-range.startSample)*2);cursor=stop;
  }
  need(cursor===range.endSample,'INTERVIEW_SOURCE_NOT_SAVED');const audio=new Blob([pcmWaveBytes(bytes)],{type:'audio/wav'});
  need(await interviewHash(audio)===task.sha256,'INTERVIEW_TRANSCRIPTION_AUDIO_CORRUPT');return audio;
}

/** The same durable attempt is used from capture through first-text readback.
 * Recovery can only query a recorded ticket; it never uploads or creates a job. */
export function createInterviewTranscription({ store, sessionId, client = createTranscriptionClient(), isCurrent = () => true, changed = () => {}, onFirstText, pollMs = 450, pollLimit = 140 }: InterviewTranscriptionOptions) {
  let session: InterviewSession | null = null, access: TranscriptionAccess | null = null;
  let active = true, accepting = false, busy = false, failure = '', captureFailure = '', queuedWrites = 0, pumpAgain = false;
  let queue: Promise<void> = Promise.resolve(), running: Promise<void> | undefined, connecting: Promise<void> | undefined, recovering: Promise<void> | undefined;
  const fresh = new Set<string>(), pending = new Map<string, InterviewLiveTask>();
  const owned = () => active && isCurrent();
  const emit = () => { if (owned()) changed(); };
  const guard = registerOriginWriteBlocker('interview-transcription/' + sessionId, () => busy || recovering || queuedWrites || pending.size || failure || session && interviewLiveJournal(session).tasks.some(row => row.state === 'responded')
    ? [{ code: 'INTERVIEW_FIRST_TEXT_OR_AUDIO_UNCONFIRMED' }] : []);
  async function read() { const value = await store.get(sessionId); need(value, 'INTERVIEW_NOT_FOUND'); session = value; interviewLiveJournal(value); return value; }
  function serial<T>(work: () => Promise<T>): Promise<T> { queuedWrites++; const next = queue.then(work).finally(() => { queuedWrites--; emit(); }); queue = next.then(() => {}, () => {}); return next; }
  async function patch(id: string, values: Partial<InterviewLiveTask>) {
    need(owned(), 'INTERVIEW_LIVE_OWNER_CHANGED');
    await store.updateSession(sessionId, current => {
      const journal = interviewLiveJournal(current), row = journal.tasks.find(task => task.id === id); need(row, 'INTERVIEW_LIVE_TASK_MISSING');
      Object.assign(row, values); return { ...current, liveTranscription: journal };
    });
    const saved = (await read()).liveTranscription as InterviewLiveJournal;
    const row = saved.tasks.find(task => task.id === id); need(row, 'INTERVIEW_LIVE_READBACK_FAILED');
    for (const [key,value] of Object.entries(values)) need(JSON.stringify(row[key as keyof InterviewLiveTask]) === JSON.stringify(value), 'INTERVIEW_LIVE_READBACK_FAILED');
    emit(); return row;
  }
  function checkedJob(job: unknown, task: InterviewLiveTask): asserts job is Record<string, unknown> & { ticket: string; state: string } {
    const metadata = task.metadata; need(metadata && object(job) && job.version === metadata.version && job.instanceId === metadata.instanceId, 'INTERVIEW_ASR_IDENTITY_MISMATCH');
    need(identityKeys.every(key => job[key] === metadata[key]) && typeof job.ticket === 'string' && /^[a-f0-9-]{36}$/.test(job.ticket) && (!task.ticket || task.ticket === job.ticket) && typeof job.state === 'string', 'INTERVIEW_ASR_IDENTITY_MISMATCH');
  }
  async function commit(task: InterviewLiveTask) {
    need(owned(), 'INTERVIEW_LIVE_OWNER_CHANGED');
    const audio=await interviewTaskAudio(store,sessionId,task);
    need(task.metadata && task.metadata.sessionId === sessionId && task.metadata.draftId === task.id && task.metadata.sourceAttemptId === task.id + '-audio' && task.metadata.asrJobId === task.id + '-asr' && task.metadata.sourceSha256 === task.sha256 && task.metadata.byteLength === audio.size && task.ticket && typeof task.text === 'string' && task.text.trim(), 'INTERVIEW_FIRST_TEXT_MISSING');
    const text = task.text, textSha256 = await interviewHash(new Blob([text]));
    await store.updateSession(sessionId, current => {
      const journal = interviewLiveJournal(current), row = journal.tasks.find(item => item.id === task.id); need(row && row.text === text && row.operationId === task.operationId, 'INTERVIEW_FIRST_TEXT_CONFLICT');
      const previous = current.document.turns.find(turn => turn.id === task.turnId);
      if (previous) need(previous.firstFinal?.text === text && previous.asrOperationId === task.operationId, 'INTERVIEW_FIRST_TEXT_CONFLICT');
      else {
        const turn: InterviewTurn = { id: task.turnId, version: 2, effectiveText: text, firstFinal: { text }, manualOriginal: null,
          speakerLabel: '待确认声音', chunkIds: [...task.chunkIds], audio: null, identity: null, identityVersion: 0,
          source: { materialId: task.turnId, version: 2, text, sha256: textSha256 }, history: [], evidence: null,
          asrOperationId: task.operationId, asrTaskId: task.id, quality: { clarity: 'unknown', overlap: 'unknown', effectiveVoiceMs: null } };
        current.document = { ...current.document, turns: [...current.document.turns, turn] };
      }
      row.state = 'saved'; return { ...current, liveTranscription: journal };
    });
    const saved = await read(), row = interviewLiveJournal(saved).tasks.find(item => item.id === task.id), turn = saved.document.turns.find(item => item.id === task.turnId);
    need(row?.state === 'saved' && turn?.firstFinal?.text === text && turn.asrOperationId === task.operationId && await interviewHash(audio) === task.sha256, 'INTERVIEW_FIRST_TEXT_READBACK_FAILED');
    emit(); await onFirstText?.(saved);
  }
  async function consume(task: InterviewLiveTask, job: unknown): Promise<boolean> {
    checkedJob(job, task);
    if (job.state === 'succeeded') {
      need(object(job.result) && typeof job.result.text === 'string' && !!job.result.text.trim() && job.result.text.length <= 10000, 'INTERVIEW_ASR_RESULT_INVALID');
      const row = await patch(task.id, { state: 'responded', text: job.result.text, ticket: job.ticket }); await commit(row); return true;
    }
    if (['failed','cancelled'].includes(job.state)) { await patch(task.id, { state: 'failed', error: object(job.error) && typeof job.error.code === 'string' ? job.error.code : job.state }); return true; }
    await patch(task.id, { state: 'processing', ticket: job.ticket }); return false;
  }
  async function poll(task: InterviewLiveTask, recover = false) {
    for (let count = 0; count < pollLimit && owned(); count++) {
      const row = interviewLiveJournal(await read()).tasks.find(item => item.id === task.id)!;
      need(row.ticket && row.metadata, 'INTERVIEW_ASR_TICKET_MISSING');
      const result = recover ? await client.recover(row.ticket, row.metadata) : await client.query(row.ticket);
      if (await consume(row, result)) return;
      await new Promise<void>(resolve => setTimeout(resolve, pollMs));
    }
    if (owned()) await patch(task.id, { state: 'unknown', error: 'INTERVIEW_ASR_STILL_PENDING' });
  }
  async function launch(task: InterviewLiveTask) {
    need(accepting && access?.ready && access.instanceId && owned(), 'INTERVIEW_TRANSCRIPTION_UNAVAILABLE');
    const audio=await interviewTaskAudio(store,sessionId,task);
    need(await interviewHash(audio) === task.sha256, 'INTERVIEW_TRANSCRIPTION_AUDIO_CORRUPT');
    const original = await store.getChunks(sessionId, { segmentId: task.segmentId,startMs:task.startMs,endMs:task.endMs });
    need(original.length && (await Promise.all(original.map(async chunk => chunk.blob.size === chunk.byteLength && await interviewHash(chunk.blob) === chunk.sha256))).every(Boolean), 'INTERVIEW_SOURCE_NOT_SAVED');
    const metadata: TranscriptionMetadata = { version: 'kdl.asr.v1', instanceId: access.instanceId, sessionId,
      draftId: task.id, sourceAttemptId: task.id + '-audio', asrJobId: task.id + '-asr', retryNumber: 0, expectedAsrGeneration: 0,
      sourceSha256: task.sha256, mimeType: 'audio/wav', durationMs: task.durationMs, byteLength: audio.size, captureState: 'saved-valid', stopReason: 'segment-boundary' };
    let row = await patch(task.id, { state: 'reserving', metadata, chunkIds: original.map(chunk => chunk.id) });
    const job = await client.reserve(metadata); checkedJob(job, row); need(job.state === 'reserved', 'INTERVIEW_ASR_ALREADY_STARTED');
    row = await patch(task.id, { state: 'reserved', ticket: job.ticket });
    // This durable mark precedes the one upload. A failed reply is unknown, never retried.
    row = await patch(task.id, { state: 'uploading' });
    const result = await client.upload(row.ticket!, new Uint8Array(await audio.arrayBuffer()), 'audio/wav');
    if (!await consume(row, result)) await poll(row);
  }
  async function pump() {
    if (running) { pumpAgain = true; return running; }
    if (!accepting || !owned() || !fresh.size) return;
    pumpAgain = false;
    const work = (async () => {
      if (!access?.ready) return;
      for (const id of [...fresh]) {
        if (!owned() || !accepting) break;
        const current = await read(), task = interviewLiveJournal(current).tasks.find(row => row.id === id);
        if (!task || task.state !== 'ready') { fresh.delete(id); continue; }
        const source = current.segments.find(segment => segment.id === task.segmentId);
        if (!source || source.endMs < task.endMs && source.state === 'open') continue;
        fresh.delete(id); busy = true; emit();
        try { await launch(task); }
        catch (error) {
          try {
            const row = interviewLiveJournal(await read()).tasks.find(item => item.id === id);
            if (row?.state === 'responded') failure = message(error);
            else if (row && !['saved','failed'].includes(row.state)) await patch(id, { state: 'unknown', error: message(error) });
          } catch (storageError) { failure = message(storageError); }
        } finally { busy = false; emit(); }
      }
    })(); running = work;
    try { await work; } finally { if (running === work) running = undefined; if (pumpAgain && owned()) void pump().catch(error => { failure = message(error); emit(); }); }
  }
  async function savePending() {
    for (const task of pending.values()) {
      await store.updateSession(sessionId, current => {
        const journal = interviewLiveJournal(current), old = journal.tasks.find(row => row.id === task.id);
        if (old) need(old.sha256 === task.sha256 && old.operationId === task.operationId, 'INTERVIEW_LIVE_TASK_CONFLICT');
        else { need(current.captureFormat==='pcm16-stream-v1'||journal.tasks.length < 1024, 'INTERVIEW_TRANSCRIPTION_CAPACITY'); journal.tasks.push(task); }
        return { ...current, liveTranscription: journal };
      });
      const saved = interviewLiveJournal(await read()).tasks.find(row => row.id === task.id);
      need(saved && saved.sha256 === task.sha256 && await interviewHash(await interviewTaskAudio(store,sessionId,saved)) === task.sha256, 'INTERVIEW_LIVE_AUDIO_READBACK_FAILED');
      pending.delete(task.id); if (accepting && saved.state === 'ready') fresh.add(task.id);
    }
    failure = ''; emit();
  }
  return {
    async start() {
      const current = await read(); accepting = true; access = null; captureFailure = ''; fresh.clear();
      if(current.captureFormat==='pcm16-stream-v1')for(const task of interviewLiveJournal(current).tasks)if(task.state==='ready')fresh.add(task.id);
      const work = (async () => { try { const value = await client.connect(current.id, current.createdAt); if (owned() && accepting) access = value.durable === true ? value : null; }
      catch (error) { access = null; captureFailure = message(error); } finally { emit(); } if (owned()) await pump(); })();
      connecting = work; void work.finally(() => { if (connecting === work) connecting = undefined; }).catch(() => {});
    },
    captureFailure(error: unknown) { captureFailure = message(error); emit(); },
    piece(segmentId: string, startMs: number, piece: InterviewPcmPiece) {
      return serial(async () => {
        const modern=(await read()).captureFormat==='pcm16-stream-v1';
        const id='live-'+(modern?(await interviewHash(new Blob([sessionId+':'+segmentId+':'+Math.round((startMs+piece.startFrame/16)*16)]))).slice(0,48):crypto.randomUUID());
        const task: InterviewLiveTask = { id, operationId: 'first-' + id, turnId: 'turn-' + id, segmentId,
          startMs: startMs + piece.startFrame / 16, endMs: startMs + piece.endFrame / 16, durationMs: piece.durationMs,
          ...(modern?{audioRange:{segmentId,startSample:Math.round(startMs*16)+piece.startFrame,endSample:Math.round(startMs*16)+piece.endFrame}}:{audio:piece.blob}), sha256: await interviewHash(piece.blob), chunkIds: [], createdAt: new Date().toISOString(), state: piece.durationMs < 800 ? 'short' : 'ready' };
        pending.set(id, task); try { await savePending(); } catch (error) { failure = message(error); emit(); throw error; }
      }).then(() => { void pump(); });
    },
    notifyDurable() { if (owned()) void pump().catch(error => { failure = message(error); emit(); }); },
    async recover() {
      if (recovering) return recovering;
      accepting = false; fresh.clear();
      const work = (async () => {
      await read();
      for (const task of interviewLiveJournal(session!).tasks) {
        if (!owned()) break;
        try { if (task.state === 'responded') await commit(task); else if (task.ticket && task.metadata && !['saved','failed'].includes(task.state)) await consume(task, await client.recover(task.ticket, task.metadata)); }
        catch (error) { if (task.state === 'responded') failure = message(error); else await patch(task.id, { state: 'unknown', error: message(error) }).catch(() => { failure = message(error); }); }
      }
      emit();
      })(); recovering = work; try { await work; } finally { if (recovering === work) recovering = undefined; }
    },
    async retrySave() { await serial(savePending); for (const task of interviewLiveJournal(await read()).tasks) if (task.state === 'responded') await commit(task); failure = ''; emit(); },
    snapshot(): InterviewLiveView {
      const tasks = session ? interviewLiveJournal(session).tasks : [], unknown = tasks.some(task => ['unknown','reserving','uploading'].includes(task.state)), failed = tasks.some(task => task.state === 'failed');
      const pendingCount = pending.size + tasks.filter(task => !['saved','short','failed'].includes(task.state)).length;
      const status: InterviewLiveState = unknown || failure ? 'unknown' : failed ? 'failed' : busy || pendingCount && access?.ready ? 'pending' : accepting && access?.ready ? 'listening' : tasks.some(task => task.state === 'saved') ? 'saved' : 'unavailable';
      return { status, notice: failure ? '转写资料保存待核对，请重试保存；不会重复发送。' : captureFailure ? '分段转写未连接，完整原音继续保存。' : unknown ? '上次转写结果待核对，不会重复收费提交。' : failed ? '部分转写失败，原音仍已保留。' : access?.ready ? (session?.captureFormat === 'pcm16-stream-v1' ? '停顿后送去转写，连续发言按 8 秒分段。' : '约每8秒更新一段原话；说话人待确认。') : '转写服务尚未连接，原音继续保存。', pendingCount, canRetrySave: !!failure || !!pending.size || tasks.some(task => task.state === 'responded'), segmentSeconds: 8, turns: session?.document.turns ?? [] };
    },
    async idle() { await connecting; await recovering; while (true) { const writes = queue; await writes; await running; if (writes === queue && !running) break; } },
    async suspend() { accepting = false; fresh.clear(); await queue; await connecting; await recovering; await running; },
    async destroy() { accepting = false; fresh.clear(); await queue; await connecting; await recovering; await running; need(!failure && !pending.size, 'INTERVIEW_FIRST_TEXT_UNCONFIRMED'); active = false; guard(); },
  };
}
export type InterviewTranscription = ReturnType<typeof createInterviewTranscription>;
