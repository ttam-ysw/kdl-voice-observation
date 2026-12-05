import { interviewError, requireInterview, interviewIdentifier, interviewHash, interviewSegments } from '../../../fusion/interview-session.mjs';
import { createMediaOwner } from './media-ownership.ts';
import { assertOriginWriteAdmission, registerOriginWriteBlocker } from './origin-write-fence.ts';
import { interviewFailureDiagnostic, type InterviewFailureStage, type InterviewFailureDiagnostic } from './interview-failure.ts';
import type { MediaOwner, MediaLease } from './media-ownership.ts';
import type { InterviewSession, InterviewPendingChunk, InterviewStore, InterviewSnapshot, InterviewPlayableSegment } from './interview-types.ts';
import { InterviewPcmCapture, type InterviewCaptureDriver } from './interview-stream-capture.ts';
import { interviewAudioParts, readInterviewAudioPart } from './interview-stream-audio.ts';

const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
type RecorderStore = Pick<InterviewStore, 'scope' | 'get' | 'getMetadata' | 'updateSession' | 'appendChunk' | 'getChunks' | 'stream'>;
type Target = 'paused' | 'stopped' | 'interrupted';
type PendingChunk = InterviewPendingChunk;
interface Finalization { segmentId: string; target: Target; complete: boolean; endedAt: string; reason: string | null; tailMayBeMissing: boolean }
interface Segment {
  id: string; recorder: InterviewCaptureDriver; stream: MediaStream; startMs: number; lastEndMs: number;
  sequence: number; segmentSequence: number; clockStart: number | null; clockEnd: number | null;
  failed: boolean; stopped: boolean; accepting: boolean; mimeType: string;
  finishing: Promise<InterviewSnapshot> | null; stoppedPromise: Promise<void>; acknowledgeStop(): void;
  onData: EventListener; onStop: EventListener; onError: EventListener; onTrackEnded: EventListener;
  extension?: { finish(): Promise<void> };
}
export interface InterviewRecorderOptions {
  captureFormat?: 'pcm16-stream-v1';
  store: RecorderStore; sessionId: string; getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  MediaRecorderImpl?: typeof MediaRecorder; onChange?: (snapshot: InterviewSnapshot) => void;
  monotonic?: () => number; now?: () => string; chunkMs?: number; locks?: LockManager | null;
  startTimeoutMs?: number; mediaOwner?: MediaOwner;
  onStream?: (input: { stream: MediaStream; segmentId: string; startMs: number; captureOffset(): number }) => Promise<{ finish(): Promise<void> } | undefined>;
}
export interface InterviewRecorder {
  start(options?: { segmentId?: string }): Promise<InterviewSnapshot>; resume(options?: { segmentId?: string }): Promise<InterviewSnapshot>;
  pause(): Promise<InterviewSnapshot>; stop(): Promise<InterviewSnapshot>; recover(): Promise<InterviewSnapshot>;
  retrySave(): Promise<InterviewSnapshot>; snapshot(): InterviewSnapshot;
  subscribe(listener: (value: InterviewSnapshot) => void): () => void;
  getSegments(options?:{part?:number;range?:{startMs:number;endMs:number}}): Promise<InterviewPlayableSegment[]>; exportPending(): PendingChunk[]; dispose(): Promise<InterviewSnapshot>;
}
const codeOf = (value: unknown): string => value && typeof value === 'object' && 'code' in value ? String(value.code || '') : '';

/** Dedicated click-controlled capture. A paused run is one independently playable
 * encoder segment; timeslice chunks preserve its original bytes and sequence. */
export function createInterviewRecorder({ store, sessionId,
  getUserMedia = constraints => globalThis.navigator.mediaDevices.getUserMedia(constraints),
  MediaRecorderImpl = globalThis.MediaRecorder, onChange = () => {},
  monotonic = () => globalThis.performance.now(), now = () => new Date().toISOString(),
  chunkMs = 2000, locks = globalThis.navigator?.locks, startTimeoutMs = 15000,
  mediaOwner = createMediaOwner({ kind: 'interview', label: sessionId }), onStream, captureFormat,
}: InterviewRecorderOptions): InterviewRecorder {
  requireInterview(typeof store?.get === 'function' && typeof store?.updateSession === 'function' && typeof store?.appendChunk === 'function' && interviewIdentifier(sessionId)
    && Number.isFinite(chunkMs) && chunkMs >= 100 && Number.isFinite(startTimeoutMs) && startTimeoutMs > 0, 'INTERVIEW_RECORDER_CONFIG');
  let session: InterviewSession | null = null, phase: InterviewSnapshot['phase'] = 'idle', error: string | null = null;
  let failureDiagnostic: InterviewFailureDiagnostic | null = null;
  let active: Segment | null = null, clockTimer: ReturnType<typeof setInterval> | undefined;
  let releaseWriter: (() => void) | null = null, deviceLease: MediaLease | null = null;
  let commands: Promise<unknown> = Promise.resolve(), pumping: Promise<boolean> | null = null;
  let storageFailed = false, disposed = false, generation = 0, finalization: Finalization | null = null, pendingStop = false, readOnly = false;
  let unconfirmedOpening: { segmentId: string; reason: string; endedAt: string } | null = null;
  const listeners = new Set([onChange]), pending = new Map<number, PendingChunk>();
  const removeWriteBlocker = registerOriginWriteBlocker('interview/' + sessionId, () => active || pending.size || storageFailed || finalization || unconfirmedOpening || pendingStop
    ? [{ code: pending.size || storageFailed || finalization || unconfirmedOpening || pendingStop ? 'INTERVIEW_SAVE_UNCONFIRMED' : 'INTERVIEW_WRITER_BUSY' }] : []);
  const current = (): InterviewSession => { if (!session) throw interviewError('INTERVIEW_NOT_FOUND'); return session; };
  const capturedEnd = () => captureFormat === 'pcm16-stream-v1' ? active?.lastEndMs ?? session?.durationMs ?? 0 : active?.clockStart !== null && active?.clockStart !== undefined
    ? active.startMs + Math.max(0, (active.clockEnd ?? monotonic()) - active.clockStart) : session?.durationMs ?? 0;
  function snapshot(): InterviewSnapshot {
    const pendingEnd = Math.max(0, ...[...pending.values()].map(value => value.endMs));
    return { sessionId, phase, session: session ? structuredClone(session) : null,
      durationMs: Math.max(session?.durationMs ?? 0, capturedEnd(), pendingEnd), durableDurationMs: session?.durationMs ?? 0,
      error, failureDiagnostic, readOnly, pendingCount: pending.size, savedChunkCount: session?.chunkCount ?? 0, activeSegmentId: active?.id ?? null,
      transcriptionStatus: 'not_connected', canRetrySave: storageFailed || !active && pending.size > 0 || !!finalization || !!unconfirmedOpening || pendingStop,
      durationMethod: 'capture_clock', disposed };
  }
  function emit() { const value = snapshot(); for (const listener of listeners) { try { listener(value); } catch {} } return value; }
  function enqueue<T>(action: () => Promise<T>): Promise<T> { const next = commands.then(action); commands = next.catch(() => {}); return next; }
  function release() { const finish = releaseWriter; releaseWriter = null; finish?.(); }
  async function releaseDevice() { const lease = deviceLease; deviceLease = null; await lease?.release(); }
  async function acquire() {
    if (releaseWriter) return;
    if (!locks?.request) throw interviewError('INTERVIEW_LOCKS_UNAVAILABLE');
    await new Promise<void>((resolve, reject) => {
      void locks.request('kdl-interview:' + store.scope + ':' + sessionId, { mode: 'exclusive', ifAvailable: true }, async lock => {
        if (!lock) { reject(interviewError('INTERVIEW_CAPTURE_OWNED')); return; }
        await new Promise<void>(done => { releaseWriter = done; resolve(); });
      }).catch(() => reject(interviewError('INTERVIEW_CAPTURE_OWNED')));
    });
  }
  async function patch(transform: (value: InterviewSession) => InterviewSession) { session = await store.updateSession(sessionId, transform); return session; }
  function stopTracks(segment: Segment) {
    for (const track of segment.stream.getTracks()) { track.removeEventListener?.('ended', segment.onTrackEnded); try { track.stop(); } catch {} }
  }
  function detach(segment: Segment) {
    segment.accepting = false;
    segment.recorder.removeEventListener('dataavailable', segment.onData);
    segment.recorder.removeEventListener('stop', segment.onStop); segment.recorder.removeEventListener('error', segment.onError);
  }
  function setFailure(failure: unknown, fallback = 'INTERVIEW_SAVE_FAILED', stage: InterviewFailureStage = 'session_write') {
    const code = codeOf(failure); error = code.startsWith('INTERVIEW_') ? code : fallback;
    failureDiagnostic = interviewFailureDiagnostic(failure, stage);
    phase = 'save_failed'; storageFailed = true; emit();
  }
  async function pump(): Promise<boolean> {
    if (pumping) return pumping;
    if (storageFailed) return false;
    pumping = (async () => {
      let stage: InterviewFailureStage = 'audio_hash';
      try {
        while (pending.size) {
          const chunk = pending.values().next().value!;
          stage = 'audio_hash';
          chunk.sha256 ||= await interviewHash(chunk.blob);
          stage = 'audio_write';
          const result = await store.appendChunk(sessionId, { ...chunk, sha256: chunk.sha256 });
          stage = 'audio_readback';
          requireInterview(result.durable === true, 'INTERVIEW_AUDIO_READBACK_FAILED');
          pending.delete(chunk.sequence); session = result.session;
          active?.recorder.acknowledge?.(Math.round((chunk.endMs-chunk.startMs)*16)); emit();
        }
        return true;
      } catch (failure) {
        setFailure(failure, 'INTERVIEW_SAVE_FAILED', stage);
        if (active && !active.finishing) queueMicrotask(() => { void pause().catch(() => {}); });
        return false;
      } finally {
        pumping = null;
        if (!storageFailed && pending.size) queueMicrotask(() => { void pump(); });
      }
    })();
    return pumping;
  }
  async function finalize(): Promise<boolean> {
    if (!finalization || pending.size || storageFailed) return false;
    const final = finalization;
    let stage: InterviewFailureStage = 'capture_finalize';
    try {
      const apply = (value: InterviewSession) => {
        const segment = value.segments.find(row => row.id === final.segmentId);
        if (!segment) throw interviewError('INTERVIEW_SEGMENT_MISSING');
        const interruption = { at: final.endedAt, segmentId: final.segmentId, reason: final.reason!, tailMayBeMissing: true };
        return { ...value, status: final.target, segments: value.segments.map(row => row.id === final.segmentId
          ? { ...row, state: final.complete ? 'complete' as const : 'truncated' as const, endedAt: final.endedAt, tailMayBeMissing: final.tailMayBeMissing } : row),
        interruptions: final.tailMayBeMissing && !value.interruptions.some(row => row.segmentId === final.segmentId && row.at === final.endedAt)
          ? [...value.interruptions, interruption] : value.interruptions };
      };
      await patch(apply);
      // Completion may have committed even when its first reply was lost. Keep
      // the same finalization until a fresh read confirms these exact fields.
      stage = 'session_readback';
      const saved = await store.get(sessionId), segment = saved?.segments.find(row => row.id === final.segmentId);
      requireInterview(saved?.status === final.target && segment?.state === (final.complete ? 'complete' : 'truncated')
        && segment.endedAt === final.endedAt && segment.tailMayBeMissing === final.tailMayBeMissing, 'INTERVIEW_COMPLETION_READBACK_FAILED');
      session = saved; finalization = null; error = final.complete ? null : final.reason; failureDiagnostic = null;
      phase = final.target; release(); emit(); return true;
    } catch (failure) { setFailure(failure, 'INTERVIEW_SAVE_FAILED', stage); return false; }
  }
  function collect(segment: Segment, blob: Blob, samples?: number, sha256?: string) {
    if (active !== segment || !segment.accepting || !(blob instanceof Blob) || !blob.size) return;
    const endMs = captureFormat === 'pcm16-stream-v1' && Number.isSafeInteger(samples) && samples! > 0 && samples! <= 3200
      ? segment.lastEndMs + samples! / 16
      : Math.max(segment.lastEndMs, segment.startMs + Math.max(0, (segment.clockEnd ?? monotonic()) - (segment.clockStart ?? monotonic())));
    const chunk: PendingChunk = { id: segment.id + '-chunk-' + (segment.segmentSequence + 1), interviewId: sessionId,
      segmentId: segment.id, sequence: ++segment.sequence, segmentSequence: ++segment.segmentSequence,
      startMs: segment.lastEndMs, endMs, capturedAt: now(), mimeType: blob.type || segment.recorder.mimeType || segment.mimeType,
      byteLength: blob.size, sha256: captureFormat === 'pcm16-stream-v1' && /^[a-f0-9]{64}$/.test(sha256 ?? '') ? sha256! : null, blob };
    segment.lastEndMs = endMs; pending.set(chunk.sequence, chunk); emit(); if (!storageFailed) void pump();
  }
  async function finish(target: Target = 'paused', reason: string | null = null): Promise<InterviewSnapshot> {
    if (!active) {
      if (unconfirmedOpening) { await reconcileOpening(); return emit(); }
      if (finalization) { if (finalization.complete) finalization.target = target; await pump(); await finalize(); return snapshot(); }
      if (session && target === 'stopped') await markStopped();
      return emit();
    }
    const segment = active;
    if (segment.finishing) return segment.finishing;
    segment.clockEnd = monotonic(); clearInterval(clockTimer); clockTimer = undefined;
    phase = target === 'stopped' ? 'stopping' : 'pausing'; emit();
    segment.finishing = Promise.resolve().then(async () => {
      let complete = !reason && !segment.failed;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // The optional read-only tap closes before the original stream. Failure
        // of a derivative never prevents preserving the MediaRecorder tail.
        const finishingTap = segment.extension?.finish().catch(() => {});
        if (!segment.stopped) {
          try { if (segment.recorder.state !== 'inactive') segment.recorder.stop(); }
          catch { complete = false; segment.acknowledgeStop(); }
          await Promise.race([segment.stoppedPromise, new Promise<void>(resolve => {
            timer = setTimeout(() => { complete = false; resolve(); }, startTimeoutMs);
          })]);
        }
        await finishingTap;
        complete = complete && !segment.failed && segment.stopped;
      } finally {
        clearTimeout(timer); detach(segment); stopTracks(segment); active = null; await releaseDevice();
      }
      finalization = { segmentId: segment.id, target: complete ? target : 'interrupted', complete, endedAt: now(),
        reason: reason || (complete ? null : 'INTERVIEW_CAPTURE_INTERRUPTED'), tailMayBeMissing: !complete };
      await pump(); await finalize();
      if (storageFailed || pending.size || finalization) phase = 'save_failed';
      return emit();
    });
    return segment.finishing;
  }
  async function reconcileOpening() {
    const opening = unconfirmedOpening; if (!opening) return;
    try {
      session = await store.get(sessionId); current();
      if (current().segments.some(row => row.id === opening.segmentId)) {
        finalization = { segmentId: opening.segmentId, target: 'interrupted', complete: false, endedAt: opening.endedAt,
          reason: opening.reason, tailMayBeMissing: false };
        unconfirmedOpening = null; await finalize();
      } else { unconfirmedOpening = null; phase = current().status; release(); }
    } catch (failure) { setFailure(failure); }
  }
  async function markStopped() {
    await acquire();
    try {
      session = await store.get(sessionId); current();
      requireInterview(!current().segments.some(row => row.state === 'open')
        && !['starting', 'recording'].includes(current().status), 'INTERVIEW_RECOVER_REQUIRED');
      pendingStop = true;
      if (current().status !== 'stopped') await patch(value => {
        requireInterview(!value.segments.some(row => row.state === 'open')
          && !['starting', 'recording'].includes(value.status), 'INTERVIEW_RECOVER_REQUIRED');
        return { ...value, status: 'stopped' };
      });
      session = await store.get(sessionId);
      requireInterview(session?.status === 'stopped' && !session.segments.some(row => row.state === 'open'), 'INTERVIEW_COMPLETION_READBACK_FAILED');
      pendingStop = false; phase = 'stopped'; release();
    } catch (failure) {
      if (pendingStop) setFailure(failure);
      else { release(); throw failure; }
    }
  }
  async function begin({ segmentId = globalThis.crypto.randomUUID() }: { segmentId?: string } = {}): Promise<InterviewSnapshot> {
    requireInterview(!readOnly, error || 'INTERVIEW_SPEECH_AUDIO_UNREADABLE');
    assertOriginWriteAdmission();
    requireInterview(!disposed && interviewIdentifier(segmentId), 'INTERVIEW_RECORDER_CLOSED');
    requireInterview(!active && !pending.size && !storageFailed && !finalization && !unconfirmedOpening && !pendingStop, 'INTERVIEW_CAPTURE_BUSY');
    requireInterview((captureFormat === 'pcm16-stream-v1' || typeof MediaRecorderImpl === 'function') && typeof getUserMedia === 'function', 'INTERVIEW_MICROPHONE_UNAVAILABLE');
    await acquire(); const own = ++generation;
    let stream: MediaStream | undefined, segment: Segment | undefined;
    try {
      requireInterview(!disposed, 'INTERVIEW_CAPTURE_CANCELLED');
      session = await store.get(sessionId); current();
      requireInterview(['idle', 'paused', 'interrupted'].includes(current().status) && !current().segments.some(row => row.state === 'open'), 'INTERVIEW_RECOVER_REQUIRED');
      deviceLease = await mediaOwner.acquire({ yieldWarm: true });
      requireInterview(!disposed && own === generation, 'INTERVIEW_CAPTURE_CANCELLED');
      const startedAt = now(), startMs = current().durationMs;
      unconfirmedOpening = { segmentId, reason: 'INTERVIEW_CAPTURE_FAILED', endedAt: startedAt };
      await patch(value => {
        requireInterview(['idle', 'paused', 'interrupted'].includes(value.status) && !value.segments.some(row => row.state === 'open')
          && !value.segments.some(row => row.id === segmentId), 'INTERVIEW_CAPTURE_OWNED');
        return { ...value, status: 'starting', segments: [...value.segments,
          { id: segmentId, state: 'open', startMs, endMs: startMs, chunkCount: 0, startedAt, mimeType: '' }] };
      });
      requireInterview(!disposed && own === generation, 'INTERVIEW_CAPTURE_CANCELLED');
      unconfirmedOpening = null; phase = 'starting'; error = null; failureDiagnostic = null; emit();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const permission = Promise.resolve().then(() => getUserMedia({ audio: true, video: false })).then(value => {
          if (disposed || own !== generation) { for (const track of value.getTracks()) track.stop(); throw interviewError('INTERVIEW_CAPTURE_CANCELLED'); }
          return value;
        });
        stream = await Promise.race([permission, new Promise<never>((_, reject) => {
          timer = setTimeout(() => { generation++; reject(interviewError('INTERVIEW_MICROPHONE_TIMEOUT')); }, startTimeoutMs);
        })]);
      } finally { clearTimeout(timer); }
      const mimeType = captureFormat === 'pcm16-stream-v1' ? 'audio/wav' : MIME_TYPES.find(type => MediaRecorderImpl.isTypeSupported?.(type));
      const recorder: InterviewCaptureDriver = captureFormat === 'pcm16-stream-v1' ? new InterviewPcmCapture(stream,sessionId) : new MediaRecorderImpl(stream, mimeType ? { mimeType } : undefined);
      let acknowledgeStop!: () => void; const stoppedPromise = new Promise<void>(resolve => { acknowledgeStop = resolve; });
      segment = { id: segmentId, recorder, stream, startMs, lastEndMs: startMs, sequence: current().chunkCount,
        segmentSequence: 0, clockStart: null, clockEnd: null, failed: false, stopped: false, accepting: true,
        mimeType: recorder.mimeType || mimeType || 'audio/webm', finishing: null, stoppedPromise, acknowledgeStop,
        onData: () => {}, onStop: () => {}, onError: () => {}, onTrackEnded: () => {} };
      const captured = segment; active = captured;
      captured.onData = event => { const data = event as BlobEvent & {sampleCount?:number;sha256?:string}; collect(captured,data.data,data.sampleCount,data.sha256); };
      captured.onStop = () => { captured.stopped = true; captured.acknowledgeStop();
        if (active === captured && !captured.finishing) void enqueue(() => finish('interrupted', 'INTERVIEW_CAPTURE_INTERRUPTED')).catch(() => {}); };
      captured.onError = event => { captured.failed = true;
        if (active === captured && !captured.finishing) void enqueue(() => finish('interrupted', codeOf(event) || 'INTERVIEW_RECORDER_ERROR')).catch(() => {}); };
      captured.onTrackEnded = () => { if (active === captured && !captured.finishing) void enqueue(() => finish('interrupted', 'INTERVIEW_MICROPHONE_ENDED')).catch(() => {}); };
      recorder.addEventListener('dataavailable', captured.onData); recorder.addEventListener('stop', captured.onStop); recorder.addEventListener('error', captured.onError);
      for (const track of stream.getTracks()) track.addEventListener?.('ended', captured.onTrackEnded);
      await new Promise<void>((resolve, reject) => {
        const cleanup=()=>{clearTimeout(timer);recorder.removeEventListener('start',started);recorder.removeEventListener('error',failed);};
        const timer = setTimeout(() => { cleanup(); reject(interviewError('INTERVIEW_RECORDER_START_TIMEOUT')); }, startTimeoutMs);
        const started = () => { cleanup(); captured.clockStart = monotonic(); resolve(); };
        const failed=(event:Event)=>{cleanup();reject(interviewError(codeOf(event)||'INTERVIEW_RECORDER_START_FAILED'));};
        recorder.addEventListener('start', started, { once: true });
        recorder.addEventListener('error',failed,{once:true});
        try { recorder.start(chunkMs); } catch { clearTimeout(timer); recorder.removeEventListener('start', started); reject(interviewError('INTERVIEW_RECORDER_START_FAILED')); }
      });
      requireInterview(!disposed && own === generation, 'INTERVIEW_CAPTURE_CANCELLED');
      if (onStream && captureFormat !== 'pcm16-stream-v1') captured.extension = await onStream({ stream, segmentId, startMs, captureOffset: () => startMs + Math.max(0, (captured.clockEnd ?? monotonic()) - (captured.clockStart ?? monotonic())) });
      requireInterview(!disposed && own === generation, 'INTERVIEW_CAPTURE_CANCELLED');
      await patch(value => ({ ...value, status: 'recording', segments: value.segments.map(row => row.id === segmentId ? { ...row, mimeType: captured.mimeType } : row) }));
      requireInterview(!disposed && own === generation, 'INTERVIEW_CAPTURE_CANCELLED');
      phase = 'recording'; clockTimer = setInterval(emit, 250); return emit();
    } catch (failure) {
      const reason = codeOf(failure) || 'INTERVIEW_MICROPHONE_DENIED';
      if (segment) { segment.failed = true; await finish('interrupted', reason); }
      else {
        if (stream) for (const track of stream.getTracks()) { try { track.stop(); } catch {} }
        await releaseDevice();
        // A failed storage reply does not prove that opening metadata rolled
        // back. Reconcile the same segment before giving another writer access.
        if (unconfirmedOpening || currentSafeSegment(segmentId)) {
          unconfirmedOpening = { segmentId, reason, endedAt: unconfirmedOpening?.endedAt ?? now() };
          await reconcileOpening();
        } else release();
      }
      if (!storageFailed) error = reason;
      if (!storageFailed && !finalization && !unconfirmedOpening) phase = 'interrupted'; emit();
      throw interviewError(reason);
    }
  }
  function currentSafeSegment(id: string) { return session?.segments.some(row => row.id === id) ?? false; }
  async function verifyRecoveryAudio(){
    if(current().captureFormat!=='pcm16-stream-v1'||!store.stream){await store.getChunks(sessionId);return;}
    if(!current().chunkCount)return;
    const tail=await store.stream.blocks(sessionId,{afterSequence:current().chunkCount-1,limit:1});
    requireInterview(tail.length===1 && (tail[0]!.startSample+tail[0]!.sampleCount)/16===current().durationMs,'INTERVIEW_AUDIO_INCOMPLETE');
  }
  const start = (options?: { segmentId?: string }) => enqueue(() => begin(options));
  const pause = () => enqueue(() => readOnly && error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE' ? Promise.resolve(emit()) : finish('paused'));
  const stop = () => enqueue(() => readOnly && error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE' ? Promise.resolve(emit()) : finish('stopped'));
  return { start, resume: start, pause, stop, snapshot,
    subscribe(listener) { requireInterview(typeof listener === 'function'); listeners.add(listener); listener(snapshot()); return () => { listeners.delete(listener); }; },
    recover: () => enqueue(async () => {
      // A disposed surface may reattach this exact retained instance. Its RAM
      // tail and writer lease remain authoritative until explicit retrySave.
      if (disposed && (pending.size || finalization || unconfirmedOpening || storageFailed || pendingStop)) return emit();
      requireInterview(!disposed && !active && !pending.size && !finalization && !unconfirmedOpening && !storageFailed && !pendingStop, 'INTERVIEW_CAPTURE_BUSY');
      try { session = await store.get(sessionId); }
      catch (failure) {
        const detail = interviewFailureDiagnostic(failure, 'session_readback');
        if (!store.getMetadata || !failure || typeof failure !== 'object' || !('interviewSpeechAudioUnavailable' in failure)
          || failure.interviewSpeechAudioUnavailable !== true || !['NotFoundError', 'NotReadableError'].includes(detail.nativeName ?? '')) throw failure;
        await acquire();
        try {
          session = await store.getMetadata(sessionId); current(); await verifyRecoveryAudio();
          readOnly = true; error = 'INTERVIEW_SPEECH_AUDIO_UNREADABLE'; failureDiagnostic = detail;
          phase = current().segments.some(row => row.state === 'open') || ['starting', 'recording'].includes(current().status) ? 'interrupted' : current().status;
          return emit();
        } finally { release(); }
      }
      if (!locks?.request) {
        session = await store.get(sessionId); current(); await verifyRecoveryAudio();
        readOnly = true; error = 'INTERVIEW_LOCKS_UNAVAILABLE';
        phase = current().segments.some(row => row.state === 'open') || ['starting', 'recording'].includes(current().status) ? 'interrupted' : current().status;
        return emit();
      }
      await acquire();
      try {
        requireInterview(!disposed, 'INTERVIEW_RECORDER_CLOSED');
        session = await store.get(sessionId); current(); await verifyRecoveryAudio();
        if (current().segments.some(row => row.state === 'open') || ['starting', 'recording'].includes(current().status)) {
          const at = now();
          await patch(value => ({ ...value, status: 'interrupted', segments: value.segments.map(row => row.state === 'open'
            ? { ...row, state: 'truncated', endedAt: at, tailMayBeMissing: true } : row),
          interruptions: [...value.interruptions, { at, reason: 'INTERVIEW_PREVIOUS_CAPTURE_INTERRUPTED', tailMayBeMissing: true }] }));
        }
        phase = current().status; error = phase === 'interrupted' ? 'INTERVIEW_PREVIOUS_CAPTURE_INTERRUPTED' : null; return emit();
      } finally { release(); }
    }),
    retrySave: () => enqueue(async () => {
      if (readOnly) return emit();
      storageFailed = false; error = null; failureDiagnostic = null;
      if (active) { await pump(); return emit(); }
      if (pendingStop) await markStopped();
      await reconcileOpening(); await pump(); await finalize();
      if (!storageFailed && !pending.size && !finalization && !unconfirmedOpening && !pendingStop) { session = await store.get(sessionId); phase = current().status; release(); }
      return emit();
    }),
    async getSegments(options={}) {
      const saved = await (store.getMetadata?.(sessionId) ?? store.get(sessionId)); if (!saved) throw interviewError('INTERVIEW_NOT_FOUND');
      if(saved.captureFormat !== 'pcm16-stream-v1')return interviewSegments(saved,await store.getChunks(sessionId));
      const parts=interviewAudioParts(saved),range=options.range;
      requireInterview(!range || range.endMs-range.startMs<=600000,'INTERVIEW_STREAM_RANGE_INVALID');
      const selected=range?parts.filter(part=>part.endMs>range.startMs&&part.startMs<range.endMs).map(part=>({...part,startMs:Math.max(part.startMs,range.startMs),endMs:Math.min(part.endMs,range.endMs)})):parts.slice(options.part??0,(options.part??0)+1);
      const result:InterviewPlayableSegment[]=[];
      for(const part of selected)result.push(await readInterviewAudioPart(store,sessionId,part));
      return result;
    },
    exportPending() { return [...pending.values()].map(chunk => ({ ...chunk })); },
    dispose: async () => {
      disposed = true; generation++;
      await enqueue(async () => { if (active) await finish('interrupted', 'INTERVIEW_VIEW_CLOSED'); else if (unconfirmedOpening) await reconcileOpening(); });
      clearInterval(clockTimer); await releaseDevice();
      if (!pending.size && !storageFailed && !finalization && !unconfirmedOpening && !pendingStop) release();
      listeners.clear(); removeWriteBlocker(); return snapshot();
    },
  };
}
