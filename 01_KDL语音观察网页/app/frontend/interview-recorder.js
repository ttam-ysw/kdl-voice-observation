import { interviewError, requireInterview, interviewIdentifier, interviewHash, interviewSegments } from '../fusion/interview-session.mjs';

const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
/** Dedicated click-controlled interview capture. A segment is a complete encoder
 * run; timeslice chunks are durable pieces, not independently playable files.
 */
export function createInterviewRecorder({ store, sessionId,
  getUserMedia = constraints => globalThis.navigator.mediaDevices.getUserMedia(constraints),
  MediaRecorderImpl = globalThis.MediaRecorder, onChange = () => {},
  monotonic = () => globalThis.performance.now(), now = () => new Date().toISOString(),
  chunkMs = 2000, locks = globalThis.navigator?.locks, startTimeoutMs = 15000 } = {}) {
  requireInterview(store?.get && store?.updateSession && store?.appendChunk && interviewIdentifier(sessionId)
    && Number.isFinite(chunkMs) && chunkMs >= 100 && Number.isFinite(startTimeoutMs) && startTimeoutMs > 0, 'INTERVIEW_RECORDER_CONFIG');
  let session = null, phase = 'idle', error = null, active = null, clockTimer = null, releaseLock = null;
  let commands = Promise.resolve(), pumping = null, storageFailed = false, disposed = false, generation = 0;
  let finalization = null;
  const listeners = new Set([onChange]), pending = new Map();
  const capturedEnd = () => active?.clockStart !== null && active?.clockStart !== undefined
    ? active.startMs + Math.max(0, (active.clockEnd ?? monotonic()) - active.clockStart) : session?.durationMs ?? 0;
  function snapshot() {
    const pendingEnd = Math.max(0, ...[...pending.values()].map(value => value.endMs));
    return { sessionId, phase, session: session ? structuredClone(session) : null,
      durationMs: Math.max(session?.durationMs ?? 0, capturedEnd(), pendingEnd),
      durableDurationMs: session?.durationMs ?? 0, error, pendingCount: pending.size,
      savedChunkCount: session?.chunkCount ?? 0, activeSegmentId: active?.id ?? null,
      transcriptionStatus: 'not_connected', canRetrySave: storageFailed || pending.size > 0,
      durationMethod: 'capture_clock', disposed };
  }
  function emit() { const value = snapshot(); for (const listener of listeners) { try { listener(value); } catch {} } return value; }
  function enqueue(action) { const next = commands.then(action); commands = next.catch(() => {}); return next; }
  function release() { releaseLock?.(); releaseLock = null; }
  async function acquire() {
    if (releaseLock || !locks?.request) return;
    await new Promise((resolve, reject) => {
      locks.request('kdl-interview:' + store.scope + ':' + sessionId, { mode: 'exclusive', ifAvailable: true }, async lock => {
        if (!lock) { reject(interviewError('INTERVIEW_CAPTURE_OWNED')); return; }
        await new Promise(done => { releaseLock = done; resolve(); });
      }).catch(() => reject(interviewError('INTERVIEW_CAPTURE_OWNED')));
    });
  }
  async function patch(transform) { session = await store.updateSession(sessionId, transform); return session; }
  function stopTracks(segment) {
    for (const track of segment?.stream?.getTracks?.() ?? []) {
      track.removeEventListener?.('ended', segment.onTrackEnded);
      try { track.stop(); } catch {}
    }
  }
  function setFailure(failure, code = 'INTERVIEW_SAVE_FAILED') {
    error = failure?.code?.startsWith('INTERVIEW_') ? failure.code : code;
    phase = 'save_failed'; storageFailed = true; emit();
  }
  async function pump() {
    if (pumping) return pumping;
    if (storageFailed) return false;
    pumping = (async () => {
      try {
        while (pending.size) {
          const chunk = pending.values().next().value;
          chunk.sha256 ||= await interviewHash(chunk.blob);
          const result = await store.appendChunk(sessionId, chunk);
          requireInterview(result.durable === true, 'INTERVIEW_AUDIO_READBACK_FAILED');
          pending.delete(chunk.sequence); session = result.session; emit();
        }
        return true;
      } catch (failure) {
        setFailure(failure);
        // A persistence failure safely pauses capture, bounding unsaved audio.
        if (active && !active.finishing) queueMicrotask(() => { void pause().catch(() => {}); });
        return false;
      } finally { pumping = null; }
    })();
    return pumping;
  }
  async function finalize() {
    if (!finalization || pending.size || storageFailed) return false;
    const final = finalization;
    try {
      await patch(current => ({ ...current, status: final.target,
        segments: current.segments.map(segment => segment.id === final.segmentId
          ? { ...segment, state: final.complete ? 'complete' : 'truncated', endedAt: final.endedAt,
            tailMayBeMissing: !final.complete } : segment),
        interruptions: final.complete ? current.interruptions : [...current.interruptions,
          { at: final.endedAt, segmentId: final.segmentId, reason: final.reason, tailMayBeMissing: true }] }));
      finalization = null; error = final.complete ? null : final.reason;
      phase = final.target; release(); emit(); return true;
    } catch (failure) { setFailure(failure); return false; }
  }
  function collect(segment, blob) {
    if (!(blob instanceof Blob) || !blob.size) return;
    const endMs = Math.max(segment.lastEndMs, segment.startMs + Math.max(0, (segment.clockEnd ?? monotonic()) - (segment.clockStart ?? monotonic())));
    const chunk = { id: segment.id + '-chunk-' + (segment.segmentSequence + 1), interviewId: sessionId,
      segmentId: segment.id, sequence: ++segment.sequence, segmentSequence: ++segment.segmentSequence,
      startMs: segment.lastEndMs, endMs, capturedAt: now(), mimeType: blob.type || segment.recorder.mimeType || segment.mimeType,
      byteLength: blob.size, sha256: null, blob };
    segment.lastEndMs = endMs; pending.set(chunk.sequence, chunk); emit();
    if (!storageFailed) void pump();
  }
  async function finish(target = 'paused', reason = null) {
    if (!active) {
      if (finalization) { finalization.target = target; await pump(); await finalize(); return snapshot(); }
      if (session && target === 'stopped' && session.status !== 'stopped') {
        try { await patch(current => ({ ...current, status: 'stopped' })); phase = 'stopped'; }
        catch (failure) { setFailure(failure); }
      }
      return emit();
    }
    const segment = active;
    if (segment.finishing) return segment.finishing;
    segment.clockEnd = monotonic(); clearInterval(clockTimer); clockTimer = null;
    phase = target === 'stopped' ? 'stopping' : 'pausing'; emit();
    segment.finishing = (async () => {
      let complete = !reason && !segment.failed;
      try {
        await new Promise(resolve => {
          let timer;
          const stopped = () => { clearTimeout(timer); segment.recorder.removeEventListener('stop', stopped); resolve(); };
          segment.recorder.addEventListener('stop', stopped);
          timer = setTimeout(() => { complete = false; stopped(); }, startTimeoutMs);
          try { if (segment.recorder.state !== 'inactive') segment.recorder.stop(); else if (segment.stopped) stopped(); }
          catch { complete = false; stopped(); }
        });
        complete = complete && !segment.failed;
        await pump();
      } finally { stopTracks(segment); active = null; }
      // Keep ownership while a tail or its completion metadata is still only
      // in memory. Another tab must not recover/resume and reuse its sequence.
      finalization = { segmentId: segment.id, target: complete ? target : 'interrupted', complete,
        endedAt: now(), reason: reason || (complete ? null : 'INTERVIEW_CAPTURE_INTERRUPTED') };
      await finalize();
      if (storageFailed || pending.size) phase = 'save_failed';
      return emit();
    })();
    return segment.finishing;
  }
  async function begin({ segmentId = globalThis.crypto.randomUUID() } = {}) {
    requireInterview(!disposed && interviewIdentifier(segmentId), 'INTERVIEW_RECORDER_CLOSED');
    requireInterview(!active && !pending.size && !storageFailed, 'INTERVIEW_CAPTURE_BUSY');
    requireInterview(typeof MediaRecorderImpl === 'function' && typeof getUserMedia === 'function', 'INTERVIEW_MICROPHONE_UNAVAILABLE');
    await acquire();
    const own = ++generation;
    let stream, segment;
    try {
      session = await store.get(sessionId); requireInterview(session, 'INTERVIEW_NOT_FOUND');
      requireInterview(['idle', 'paused', 'interrupted'].includes(session.status) && !session.segments.some(value => value.state === 'open'), 'INTERVIEW_RECOVER_REQUIRED');
      const startedAt = now(), startMs = session.durationMs;
      await patch(current => {
        requireInterview(['idle', 'paused', 'interrupted'].includes(current.status) && !current.segments.some(value => value.state === 'open')
          && !current.segments.some(value => value.id === segmentId), 'INTERVIEW_CAPTURE_OWNED');
        return { ...current, status: 'starting', segments: [...current.segments,
          { id: segmentId, state: 'open', startMs, endMs: startMs, chunkCount: 0, startedAt, mimeType: '' }] };
      });
      phase = 'starting'; error = null; emit();
      let timer;
      try {
        const permission = Promise.resolve().then(() => getUserMedia({ audio: true, video: false })).then(value => {
          if (disposed || own !== generation) { for (const track of value.getTracks()) track.stop(); throw interviewError('INTERVIEW_CAPTURE_CANCELLED'); }
          return value;
        });
        stream = await Promise.race([permission, new Promise((_, reject) => {
          timer = setTimeout(() => { generation++; reject(interviewError('INTERVIEW_MICROPHONE_TIMEOUT')); }, startTimeoutMs);
        })]);
      } finally { clearTimeout(timer); }
      const mimeType = MIME_TYPES.find(type => MediaRecorderImpl.isTypeSupported?.(type));
      const recorder = new MediaRecorderImpl(stream, mimeType ? { mimeType } : undefined);
      segment = { id: segmentId, recorder, stream, startMs, lastEndMs: startMs, sequence: session.chunkCount,
        segmentSequence: 0, clockStart: null, clockEnd: null, failed: false, stopped: false,
        mimeType: recorder.mimeType || mimeType || 'audio/webm' };
      active = segment;
      recorder.addEventListener('dataavailable', event => collect(segment, event.data));
      recorder.addEventListener('stop', () => {
        segment.stopped = true;
        if (active === segment && !segment.finishing) void enqueue(() => finish('interrupted', 'INTERVIEW_CAPTURE_INTERRUPTED')).catch(() => {});
      });
      recorder.addEventListener('error', () => {
        segment.failed = true;
        if (active === segment && !segment.finishing) void enqueue(() => finish('interrupted', 'INTERVIEW_RECORDER_ERROR')).catch(() => {});
      });
      segment.onTrackEnded = () => { if (active === segment && !segment.finishing) void enqueue(() => finish('interrupted', 'INTERVIEW_MICROPHONE_ENDED')).catch(() => {}); };
      for (const track of stream.getTracks()) track.addEventListener?.('ended', segment.onTrackEnded);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(interviewError('INTERVIEW_RECORDER_START_TIMEOUT')), startTimeoutMs);
        recorder.addEventListener('start', () => { clearTimeout(timer); segment.clockStart = monotonic(); resolve(); }, { once: true });
        try { recorder.start(chunkMs); } catch { clearTimeout(timer); reject(interviewError('INTERVIEW_RECORDER_START_FAILED')); }
      });
      requireInterview(!disposed && own === generation, 'INTERVIEW_CAPTURE_CANCELLED');
      await patch(current => ({ ...current, status: 'recording', segments: current.segments.map(value => value.id === segmentId ? { ...value, mimeType: segment.mimeType } : value) }));
      phase = 'recording'; clockTimer = setInterval(emit, 250); return emit();
    } catch (failure) {
      if (segment) { segment.failed = true; await finish('interrupted', failure.code || 'INTERVIEW_CAPTURE_FAILED'); }
      else {
        if (stream) for (const track of stream.getTracks()) track.stop();
        release();
        if (session?.segments.some(value => value.id === segmentId)) {
          try { await patch(current => ({ ...current, status: 'interrupted', segments: current.segments.map(value => value.id === segmentId
            ? { ...value, state: 'truncated', endedAt: now(), tailMayBeMissing: false } : value) })); } catch (saveFailure) { setFailure(saveFailure); }
        }
      }
      error = failure.code || 'INTERVIEW_MICROPHONE_DENIED'; if (!storageFailed) phase = 'interrupted'; emit();
      throw interviewError(error);
    }
  }
  const start = options => enqueue(() => begin(options));
  const pause = () => enqueue(() => finish('paused'));
  const stop = () => enqueue(() => finish('stopped'));
  return { start, resume: start, pause, stop, snapshot,
    subscribe(listener) { requireInterview(typeof listener === 'function'); listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    recover: () => enqueue(async () => {
      requireInterview(!disposed && !active && !pending.size, 'INTERVIEW_CAPTURE_BUSY');
      await acquire();
      try {
        session = await store.get(sessionId); requireInterview(session, 'INTERVIEW_NOT_FOUND');
        await store.getChunks(sessionId);
        if (session.segments.some(value => value.state === 'open') || ['starting', 'recording'].includes(session.status)) {
          await patch(current => ({ ...current, status: 'interrupted', segments: current.segments.map(segment => segment.state === 'open'
            ? { ...segment, state: 'truncated', endedAt: now(), tailMayBeMissing: true } : segment),
          interruptions: [...current.interruptions, { at: now(), reason: 'INTERVIEW_PREVIOUS_CAPTURE_INTERRUPTED', tailMayBeMissing: true }] }));
        }
        phase = session.status; error = session.status === 'interrupted' ? 'INTERVIEW_PREVIOUS_CAPTURE_INTERRUPTED' : null;
        return emit();
      } finally { release(); }
    }),
    retrySave: () => enqueue(async () => {
      storageFailed = false; error = null;
      await pump(); await finalize();
      if (!storageFailed && !pending.size && !finalization) { session = await store.get(sessionId); phase = session.status; }
      return emit();
    }),
    async getSegments() { const current = await store.get(sessionId); requireInterview(current, 'INTERVIEW_NOT_FOUND'); return interviewSegments(current, await store.getChunks(sessionId)); },
    exportPending() { return [...pending.values()].map(chunk => ({ ...chunk })); },
    dispose: async () => {
      disposed = true; generation++;
      await enqueue(() => finish('interrupted', 'INTERVIEW_VIEW_CLOSED'));
      clearInterval(clockTimer); release(); listeners.clear();
      return snapshot();
    },
  };
}
