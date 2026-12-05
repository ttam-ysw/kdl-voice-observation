import { interviewHash } from '../../../fusion/interview-session.mjs';
import { fullInterview } from '../interview-types.ts';
import { createInterviewTranscription } from './interview-transcription.ts';
import { registerOriginWriteBlocker } from './origin-write-fence.ts';
import type { InterviewLiveView } from './interview-transcription.ts';
import { interviewWave, type InterviewPcmPiece } from './interview-pcm.ts';
import type { InterviewSession, InterviewStore, InterviewTurn } from './interview-types.ts';
import type { InterviewCaptureStrategy } from './interview-strategy.ts';

const schema = 'kdl.interview.speech.v1';
const terminal = (state: string) => ['completed','ended','finished','closed','failed'].includes(state);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const need: (condition: unknown, code: string) => asserts condition = (condition, code) => { if (!condition) throw Error(code); };
type PieceState = 'ready' | 'sending' | 'sent' | 'unknown' | 'retained';
const pumpNotices = {
  pcm: '本机转写音频读取或保存未确认，请重试保存。',
  original: '本机原音读取未确认，请先核对原音保存。',
  sync: '原音共享同步未确认，转写等待原音同步。',
  submit: '转写提交结果待核对，请核对已有转写。',
  result: '转写结果已返回，本机保存未确认，请核对已有转写。',
};
const startNotice = '转写启动结果待核对，请核对已有转写。';
const finishNotice = '结束转写的结果待核对，请核对已有转写。';
export interface InterviewSpeechPiece {
  id: string; operationId: string; streamId: string; segmentId: string; sequence: number;
  startMs: number; endMs: number; sha256: string; audio: Blob; chunkIds: string[]; state: PieceState;
  sourceAudio?: Blob; sourceSha256?: string; sourceEndMs?: number;
}
export interface InterviewSpeechStream {
  id: string; segmentId: string; startOperationId: string; finishOperationId: string; offsetMs: number;
  state: string; started: boolean; finishRequested: boolean;
}
export interface InterviewSpeechJournal {
  schema: 'kdl.interview.speech.local.v1'; streams: InterviewSpeechStream[]; pieces: InterviewSpeechPiece[];
}
export function interviewSpeechJournal(session: InterviewSession): InterviewSpeechJournal {
  if (session.iflytekSpeech === undefined) return { schema: 'kdl.interview.speech.local.v1', streams: [], pieces: [] };
  const value = session.iflytekSpeech;
  need(object(value) && value.schema === 'kdl.interview.speech.local.v1' && Array.isArray(value.streams) && Array.isArray(value.pieces), 'INTERVIEW_SPEECH_JOURNAL_INVALID');
  const streams = new Set<string>(), pieces = new Set<string>(), sequences = new Set<string>();
  for (const row of value.streams) {
    need(object(row) && typeof row.id === 'string' && !streams.has(row.id) && typeof row.segmentId === 'string'
      && typeof row.startOperationId === 'string' && typeof row.finishOperationId === 'string' && typeof row.state === 'string'
      && Number.isSafeInteger(row.offsetMs) && Number(row.offsetMs) >= 0 && typeof row.started === 'boolean' && typeof row.finishRequested === 'boolean', 'INTERVIEW_SPEECH_JOURNAL_INVALID');
    streams.add(row.id);
  }
  for (const row of value.pieces) {
    need(object(row) && typeof row.id === 'string' && !pieces.has(row.id) && typeof row.operationId === 'string'
      && typeof row.streamId === 'string' && streams.has(row.streamId) && typeof row.segmentId === 'string'
      && Number.isSafeInteger(row.sequence) && Number(row.sequence) > 0 && !sequences.has(row.streamId + ':' + row.sequence)
      && typeof row.startMs === 'number' && typeof row.endMs === 'number' && row.startMs >= 0 && row.endMs > row.startMs && row.endMs - row.startMs <= 2000.001
      && row.audio instanceof Blob && row.audio.type === 'audio/wav' && typeof row.sha256 === 'string' && /^[a-f0-9]{64}$/.test(row.sha256)
      && Array.isArray(row.chunkIds) && row.chunkIds.every(id => typeof id === 'string') && ['ready','sending','sent','unknown','retained'].includes(String(row.state)), 'INTERVIEW_SPEECH_JOURNAL_INVALID');
    if (row.sourceAudio !== undefined) need(row.sourceAudio instanceof Blob && typeof row.sourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(row.sourceSha256) && typeof row.sourceEndMs === 'number' && row.sourceEndMs >= row.endMs, 'INTERVIEW_SPEECH_JOURNAL_INVALID');
    pieces.add(row.id); sequences.add(row.streamId + ':' + row.sequence);
  }
  return value as unknown as InterviewSpeechJournal;
}
export function interviewSpeechResponse(value: unknown) {
  need(object(value) && value.schema === schema && typeof value.available === 'boolean' && typeof value.voiceprintAvailable === 'boolean', 'INTERVIEW_SPEECH_RESPONSE_INVALID');
  if (value.stream !== undefined) need(object(value.stream) && typeof value.stream.id === 'string' && typeof value.stream.state === 'string' && Number.isSafeInteger(value.stream.nextSequence), 'INTERVIEW_SPEECH_RESPONSE_INVALID');
  return value;
}
interface Options {
  store: InterviewStore; sessionId: string; strategy?: InterviewCaptureStrategy;
  isCurrent(): boolean; changed(): void; onFirstText?(): Promise<void>;
}
/** One selected transcription owner. Provider results originate at the server;
 * browser recovery never reconnects or replays an uncertain PCM submission. */
export function createInterviewTranscriptionOwner(options: Options) {
  const { store, sessionId, isCurrent, changed, strategy } = options;
  const legacy = createInterviewTranscription(options);
  let mode: 'collection-asr' | 'iflytek' | undefined, session: InterviewSession | null = null;
  let active = true, accepting = false, saveFailure = false, readFailure = false, fault = '', running: Promise<void> | undefined;
  let writes: Promise<void> = Promise.resolve(), timer: ReturnType<typeof setTimeout> | undefined, selectedStream: string | undefined;
  let pumpRequested = false;
  let submittingPieceOperation: string | undefined, submittingFinishOperation: string | undefined;
  const pending = new Map<string, InterviewSpeechPiece>();
  const owned = () => active && isCurrent();
  const emit = () => { if (owned()) changed(); };
  const guard = registerOriginWriteBlocker('interview-iflytek/' + sessionId, () => mode === 'iflytek' && (running || pending.size || saveFailure)
    ? [{ code: 'INTERVIEW_SPEECH_UNCONFIRMED' }] : []);
  async function read() {
    const value = await store.get(sessionId); need(value, 'INTERVIEW_NOT_FOUND');
    session = value; mode = value.transcriptionProvider ?? (value.iflytekSpeech ? 'iflytek' : value.liveTranscription?.tasks.length ? 'collection-asr' : mode);
    if (value.iflytekSpeech) interviewSpeechJournal(value);
    return value;
  }
  function serial<T>(work: () => Promise<T>) {
    const next = writes.then(work); writes = next.then(() => {}, () => {}); return next;
  }
  async function update(change: (journal: InterviewSpeechJournal) => void) {
    need(owned(), 'INTERVIEW_SPEECH_OWNER_CHANGED');
    await store.updateSession(sessionId, current => { const journal = interviewSpeechJournal(current); change(journal); return { ...current, transcriptionProvider: 'iflytek', iflytekSpeech: journal }; });
    return interviewSpeechJournal(await read());
  }
  async function request(action: string, operationId: string, payload: Record<string, unknown> = {}) {
    need(owned() && strategy?.speechRequest, 'INTERVIEW_SPEECH_UNAVAILABLE');
    const response = interviewSpeechResponse(await strategy.speechRequest({ schema, action, classId: strategy.classId, interviewId: sessionId, operationId, ...payload }));
    need(owned(), 'INTERVIEW_SPEECH_OWNER_CHANGED');
    return response;
  }
  function namedIdentity(value: InterviewTurn['identity']) {
    if (!value || value.kind === 'unrelated') return value;
    const name = (value.kind === 'member' ? strategy?.members : strategy?.students)?.find(row => row.id === value.id)?.name;
    return { ...value, ...(name ? { name } : {}) };
  }
  async function importResult(response: Record<string, unknown>) {
    if (!response.interview) return false;
    const remote = fullInterview(response.interview, (await read()).classId, sessionId);
    need(remote.authorId === session!.observerId, 'INTERVIEW_SPEECH_OWNER_CHANGED');
    const sources = remote.turns.filter(turn => object(turn.firstFinal) && turn.firstFinal.provider === 'iflytek');
    if (!sources.length) return false;
    let changedSource = false;
    for (const turn of sources) {
      const previous = session!.document.turns.find(row => row.id === turn.id);
      if (!previous) { changedSource = true; continue; }
      need(previous.firstFinal?.text === turn.firstFinal!.text && previous.firstFinal?.eventId === (turn.firstFinal as Record<string, unknown>).eventId, 'INTERVIEW_SPEECH_FIRST_TEXT_CONFLICT');
      if (previous.speechImportedTextVersion === previous.version && previous.speechImportedText === previous.effectiveText && turn.version > previous.version
        || previous.speechImportedIdentityVersion === previous.identityVersion && turn.identityVersion > previous.identityVersion) changedSource = true;
    }
    // Polling the same final/identity is read-only. Do not hash every original
    // or rewrite the PCM-bearing session merely because the response repeated.
    if (!changedSource) return false;
    const chunks = await store.getChunks(sessionId), chunkIds = new Set(chunks.map(row => row.id));
    for (const turn of sources) need(typeof turn.firstFinal?.text === 'string' && object(turn.firstFinal) && typeof turn.firstFinal.eventId === 'string'
      && turn.chunkIds.length && turn.chunkIds.every(id => chunkIds.has(id)), 'INTERVIEW_SPEECH_SOURCE_INVALID');
    await store.updateSession(sessionId, current => {
      for (const turn of sources) {
        const previous = current.document.turns.find(row => row.id === turn.id);
        if (previous) {
          need(previous.firstFinal?.text === turn.firstFinal!.text && previous.firstFinal?.eventId === (turn.firstFinal as Record<string, unknown>).eventId, 'INTERVIEW_SPEECH_FIRST_TEXT_CONFLICT');
          // Follow provider revisions only while the imported local words remain untouched.
          if (previous.speechImportedTextVersion === previous.version && previous.speechImportedText === previous.effectiveText && turn.version > previous.version) {
            previous.version = turn.version; previous.effectiveText = turn.effectiveText; previous.source = structuredClone(turn.source);
            previous.speechImportedTextVersion = turn.version; previous.speechImportedText = turn.effectiveText;
            if (previous.evidence) previous.evidence.stale = true;
          }
          // Only an unchanged imported identity may follow a newer server recognition.
          if (previous.speechImportedIdentityVersion === previous.identityVersion && turn.identityVersion > previous.identityVersion) {
            previous.identity = namedIdentity(structuredClone(turn.identity)); previous.identityVersion = turn.identityVersion;
            previous.speechImportedIdentityVersion = turn.identityVersion;
            if (previous.evidence) previous.evidence.stale = true;
          }
          continue;
        }
        const first = turn.firstFinal as { text: string; eventId: string };
        const row: InterviewTurn = {
          id: turn.id, version: turn.version, effectiveText: turn.effectiveText, source: structuredClone(turn.source),
          firstFinal: { text: first.text, provider: 'iflytek', eventId: first.eventId }, manualOriginal: null,
          speakerLabel: turn.speakerLabel, chunkIds: [...turn.chunkIds], audio: structuredClone(turn.audio),
          identity: namedIdentity(structuredClone(turn.identity)), identityVersion: turn.identityVersion,
          history: [], evidence: null, quality: { clarity: 'unknown', overlap: 'unknown', effectiveVoiceMs: null },
          providerSource: { provider: 'iflytek', eventId: first.eventId }, speechImportedIdentityVersion: turn.identityVersion, speechImportedTextVersion: turn.version, speechImportedText: turn.effectiveText,
        };
        current.document.turns.push(row);
      }
      return current;
    });
    const saved = await read();
    for (const turn of sources) need(saved.document.turns.some(row => row.id === turn.id && row.firstFinal?.text === turn.firstFinal!.text), 'INTERVIEW_SPEECH_FIRST_TEXT_READBACK_FAILED');
    return true;
  }
  async function consume(response: Record<string, unknown>, streamId?: string) {
    let changedResult = await importResult(response);
    if (object(response.stream) && streamId) {
      need(response.stream.id === streamId, 'INTERVIEW_SPEECH_STREAM_MISMATCH');
      const state = String(response.stream.state);
      const current = session && interviewSpeechJournal(session).streams.find(row => row.id === streamId);
      need(current, 'INTERVIEW_SPEECH_STREAM_MISSING');
      if (current.state !== state) {
        await update(journal => { const stream = journal.streams.find(row => row.id === streamId); need(stream, 'INTERVIEW_SPEECH_STREAM_MISSING'); stream.state = state; });
        changedResult = true;
      }
    }
    if (typeof response.notice === 'string' && fault !== response.notice) { fault = response.notice; changedResult = true; }
    if (changedResult) emit();
  }
  async function savePending() {
    for (const piece of pending.values()) {
      const journal = await update(value => {
        const old = value.pieces.find(row => row.id === piece.id);
        if (old) need(old.sha256 === piece.sha256 && old.operationId === piece.operationId, 'INTERVIEW_SPEECH_PIECE_CONFLICT');
        else value.pieces.push(piece);
      });
      const saved = journal.pieces.find(row => row.id === piece.id);
      need(saved && saved.audio.size === piece.audio.size && await interviewHash(saved.audio) === piece.sha256, 'INTERVIEW_SPEECH_PCM_READBACK_FAILED');
      pending.delete(piece.id);
    }
    saveFailure = false;
    if (fault === '转写音频尚未保存，请重试保存。') fault = '';
  }
  async function pump(): Promise<void> {
    if (running) { pumpRequested = true; return running; }
    if (!owned() || !accepting || mode !== 'iflytek') return;
    pumpRequested = false;
    let phase: keyof typeof pumpNotices = 'pcm', failed = false;
    const work = (async () => {
      await writes;
      const current = await read(), journal = interviewSpeechJournal(current), stream = journal.streams.find(row => row.id === selectedStream);
      if (!stream?.started || (terminal(stream.state) || stream.state === 'unknown')) return;
      for (let piece of journal.pieces.filter(row => row.streamId === stream.id && row.state === 'ready').sort((a,b) => a.sequence-b.sequence)) {
        if (!owned() || !accepting) return;
        phase = 'pcm';
        const fresh = await read(), segment = fresh.segments.find(row => row.id === piece.segmentId);
        if (!segment) return;
        if (segment.endMs < piece.endMs) {
          if (segment.state === 'open' || Math.floor(segment.endMs) <= piece.startMs) return;
          // Native encoder and AudioContext clocks may differ at the final sample.
          // Keep the complete PCM source and submit only the verified original-audio prefix.
          const endMs = Math.floor(segment.endMs), bytes = await piece.audio.arrayBuffer();
          const frames = Math.min((bytes.byteLength - 44) / 2, (endMs - piece.startMs) * 16);
          const audio = interviewWave(new Int16Array(bytes.slice(44, 44 + frames * 2))), sha256 = await interviewHash(audio);
          const saved = await update(value => { const row = value.pieces.find(row => row.id === piece.id)!;
            row.sourceAudio ??= row.audio; row.sourceSha256 ??= row.sha256; row.sourceEndMs ??= row.endMs;
            row.audio = audio; row.sha256 = sha256; row.endMs = endMs; });
          piece = saved.pieces.find(row => row.id === piece.id)!;
          need(piece.sourceAudio && await interviewHash(piece.sourceAudio) === piece.sourceSha256, 'INTERVIEW_SPEECH_PCM_READBACK_FAILED');
        }
        phase = 'original';
        const originals = (await store.getChunks(sessionId, { segmentId: piece.segmentId, startMs: piece.startMs, endMs: piece.endMs })).filter(row => row.startMs < piece.endMs && row.endMs > piece.startMs);
        if (!originals.length || originals[0]!.startMs > piece.startMs || originals.at(-1)!.endMs + .01 < piece.endMs) return;
        phase = 'pcm';
        need(await interviewHash(piece.audio) === piece.sha256, 'INTERVIEW_SPEECH_PCM_CORRUPT');
        let binary = ''; const bytes = new Uint8Array(await piece.audio.arrayBuffer());
        for (let offset=0;offset<bytes.length;offset+=16384) binary += String.fromCharCode(...bytes.subarray(offset,offset+16384));
        phase = 'sync';
        need(strategy?.syncAudio, 'INTERVIEW_SPEECH_SYNC_UNAVAILABLE');
        await strategy.syncAudio(fresh, store, { throughSequence: Math.max(...originals.map(row => row.sequence)) });
        phase = 'pcm';
        const chunkIds = originals.map(row => row.id);
        submittingPieceOperation = piece.operationId;
        const saved = await update(value => { const row = value.pieces.find(row => row.id === piece.id)!; row.chunkIds = chunkIds; row.state = 'sending'; });
        need(saved.pieces.find(row => row.id === piece.id)?.state === 'sending', 'INTERVIEW_SPEECH_SEND_READBACK_FAILED');
        try {
          phase = 'submit';
          const response = await request('append', piece.operationId, { streamId: stream.id, sequence: piece.sequence, startMs: piece.startMs,
            endMs: piece.endMs, sha256: piece.sha256, audioBase64: btoa(binary), chunkIds });
          phase = 'result';
          await consume(response, stream.id);
          phase = 'submit';
          need(!object(response.operation) || response.operation.state === 'completed', 'INTERVIEW_SPEECH_APPEND_UNCONFIRMED');
          phase = 'result';
          await update(value => { value.pieces.find(row => row.id === piece.id)!.state = 'sent'; });
          submittingPieceOperation = undefined;
          if (Object.values(pumpNotices).includes(fault)) fault = '';
        } catch (error) {
          // The durable sending marker already prevents replay if this recovery
          // write also fails. Keep the stage that actually failed in the notice.
          await update(value => { value.pieces.find(row => row.id === piece.id)!.state = 'unknown'; value.streams.find(row => row.id === stream.id)!.state = 'unknown'; }).catch(() => {});
          throw error;
        }
      }
    })().catch(() => { failed = true; fault = pumpNotices[phase]; emit(); }).finally(() => {
      running = undefined; submittingPieceOperation = undefined;
      // A new durable chunk/PCM piece may arrive while the old snapshot is being
      // sent. Drain that wakeup once, without retrying a failed/unknown request.
      if (pumpRequested && !failed) return pump();
    });
    running = work; return work;
  }
  function scheduleRead() {
    clearTimeout(timer);
    if (!owned() || !selectedStream) return;
    const current = session && interviewSpeechJournal(session).streams.find(row => row.id === selectedStream);
    if (!accepting && (!current?.finishRequested || terminal(current.state) || current.state === 'unknown')) return;
    timer = setTimeout(() => { void recoverCurrent().catch(() => { readFailure = true; emit(); }).finally(scheduleRead); }, 1200);
  }
  async function recoverCurrent() {
    const previousFault = fault, previousReadFailure = readFailure;
    await read();
    const stream = interviewSpeechJournal(session!).streams.find(row => row.id === selectedStream) ?? interviewSpeechJournal(session!).streams.at(-1);
    if (!stream) return;
    // Resolve original operations by read only. Never repeat an uncertain append.
    for (const piece of interviewSpeechJournal(session!).pieces.filter(row => row.streamId === stream.id && ['sending','unknown'].includes(row.state))) {
      // This owner writes sending before dispatch. Its own active operation may
      // not exist remotely yet; historical/unknown operations still need lookup.
      if (piece.state === 'sending' && piece.operationId === submittingPieceOperation) continue;
      const response = await request('recover', piece.operationId, { streamId: stream.id });
      await consume(response, stream.id);
      if (object(response.operation) && response.operation.state === 'completed') await update(value => { value.pieces.find(row => row.id === piece.id)!.state = 'sent'; });
    }
    const recoveryId = stream.finishRequested && stream.finishOperationId !== submittingFinishOperation ? stream.finishOperationId : stream.startOperationId;
    const response = await request('recover', recoveryId, { streamId: stream.id });
    await consume(response, stream.id);
    if (!stream.finishRequested && !interviewSpeechJournal(session!).streams.find(row => row.id === stream.id)?.started
      && object(response.operation) && response.operation.state === 'completed')
      await update(value => { value.streams.find(row => row.id === stream.id)!.started = true; });
    const latest = interviewSpeechJournal(session!), current = latest.streams.find(row => row.id === stream.id);
    if (current && !['unknown','failed'].includes(current.state)
      && !latest.pieces.some(row => row.streamId === stream.id && ['sending','unknown'].includes(row.state))
      && [pumpNotices.submit, pumpNotices.result, startNotice, finishNotice].includes(fault)) fault = '';
    if (fault === pumpNotices.pcm && !pending.size
      && !latest.pieces.some(row => row.streamId === stream.id && !['sent','retained'].includes(row.state))) fault = '';
    readFailure = false;
    if (previousFault !== fault || previousReadFailure !== readFailure) emit();
  }
  return {
    get framesPerPiece() { return mode === 'iflytek' ? 32000 : 128000; },
    async start(input: { segmentId: string; startMs: number }) {
      const current = await read();
      if (!mode && strategy?.speechRequest && strategy.syncAudio) {
        try { if ((await request('status', crypto.randomUUID())).available === true) mode = 'iflytek'; } catch { /* No paid attempt has started. Preserve the established legacy path. */ }
      }
      mode ??= 'collection-asr';
      await store.updateSession(sessionId, value => ({ ...value, transcriptionProvider: mode })); await read();
      if (mode === 'collection-asr') return legacy.start();
      accepting = true; fault = ''; readFailure = false;
      const previous = interviewSpeechJournal(current).streams.at(-1);
      if (previous && !terminal(previous.state)) { accepting = false; fault = '上段转写尚未核对，请核对已有转写。'; emit(); return; }
      const stream: InterviewSpeechStream = { id: 'speech-' + crypto.randomUUID(), segmentId: input.segmentId, offsetMs: Math.round(input.startMs),
        startOperationId: crypto.randomUUID(), finishOperationId: crypto.randomUUID(), state: 'starting', started: false, finishRequested: false };
      selectedStream = stream.id;
      await update(value => { value.streams.push(stream); });
      try {
        await consume(await request('start', stream.startOperationId, { streamId: stream.id, segmentId: stream.segmentId, offsetMs: stream.offsetMs }), stream.id);
        await update(value => { value.streams.find(row => row.id === stream.id)!.started = true; });
        scheduleRead();
      } catch { await update(value => { value.streams.find(row => row.id === stream.id)!.state = 'unknown'; }); fault = startNotice; }
      emit();
    },
    piece(segmentId: string, startMs: number, piece: InterviewPcmPiece) {
      if (mode !== 'iflytek') return legacy.piece(segmentId,startMs,piece);
      return serial(async () => {
        const current = session; if (!current) return;
        const stream = interviewSpeechJournal(current).streams.find(row => row.segmentId === segmentId);
        if (!stream) return; // The original encoder remains the source when a previous stream is unresolved.
        const row: InterviewSpeechPiece = { id: 'pcm-' + crypto.randomUUID(), operationId: crypto.randomUUID(), streamId: stream.id, segmentId,
          sequence: Math.max(0, ...interviewSpeechJournal(current).pieces.filter(row => row.streamId === stream.id).map(row => row.sequence), ...[...pending.values()].filter(row => row.streamId === stream.id).map(row => row.sequence)) + 1,
          startMs: Math.round(startMs + piece.startFrame / 16), endMs: Math.max(Math.round(startMs + piece.startFrame / 16) + 1, Math.round(startMs + piece.endFrame / 16)),
          sha256: await interviewHash(piece.blob), audio: piece.blob, chunkIds: [], state: 'ready' };
        pending.set(row.id,row); try { await savePending(); } catch { saveFailure = true; fault = '转写音频尚未保存，请重试保存。'; emit(); }
      }).then(() => { void pump(); });
    },
    captureFailure(error: unknown) { if (mode !== 'iflytek') legacy.captureFailure(error); else { fault = '实时转写采样中断，请核对原音保存状态。'; emit(); } },
    notifyDurable() { if (mode !== 'iflytek') legacy.notifyDurable(); else void pump(); },
    async finishSegment() {
      if (mode !== 'iflytek') return;
      clearTimeout(timer); await writes; await running; await pump();
      const journal = interviewSpeechJournal(await read()), stream = journal.streams.find(row => row.id === selectedStream);
      accepting = false;
      if (!stream?.started || terminal(stream.state) || stream.finishRequested || stream.state === 'unknown' || saveFailure || pending.size
        || journal.pieces.some(row => row.streamId === stream.id && ['sending','unknown'].includes(row.state))) { emit(); return; }
      // A stopped/recovered capture may have never-submitted PCM without a live
      // admission lease. Preserve it locally; closing the accepted prefix is safe.
      await strategy?.syncAudio?.(session!, store);
      await update(value => { for (const row of value.pieces) if (row.streamId === stream.id && row.state === 'ready') row.state = 'retained'; });
      submittingFinishOperation = stream.finishOperationId;
      try {
        await update(value => { value.streams.find(row => row.id === stream.id)!.finishRequested = true; });
        try { await consume(await request('finish', stream.finishOperationId, { streamId: stream.id }), stream.id); }
        catch { fault = finishNotice; await update(value => { value.streams.find(row => row.id === stream.id)!.state = 'unknown'; }); }
      } finally { submittingFinishOperation = undefined; }
      await recoverCurrent().catch(() => {}); scheduleRead(); emit();
    },
    async recover() { await read(); if (mode !== 'iflytek') return legacy.recover(); selectedStream = interviewSpeechJournal(session!).streams.at(-1)?.id; await recoverCurrent(); },
    async retrySave() { if (mode !== 'iflytek') return legacy.retrySave(); await serial(savePending); await recoverCurrent(); if (accepting) await pump(); emit(); },
    snapshot(): InterviewLiveView {
      if (mode !== 'iflytek') return legacy.snapshot();
      const journal = session ? interviewSpeechJournal(session) : undefined;
      const current = journal?.streams.find(row => row.id === selectedStream) ?? journal?.streams.at(-1);
      const previousPending = journal?.streams.some(row => row.id !== current?.id && !terminal(row.state))
        || journal?.pieces.some(row => row.streamId !== current?.id && !['sent','retained'].includes(row.state));
      const unknown = (current && ['unknown','failed'].includes(current.state)) || previousPending
        || journal?.pieces.some(row => row.state === 'unknown' || (row.state === 'sending' && (!running || row.streamId !== current?.id)));
      const count = new Set([...pending.keys(), ...(journal?.pieces.filter(row => !['sent','retained'].includes(row.state)).map(row => row.id) ?? [])]).size;
      return { status: unknown || saveFailure || readFailure || fault ? 'unknown' : accepting ? 'listening' : running || count ? 'pending' : 'saved',
        notice: fault || (readFailure ? '转写状态待联网核对。' : previousPending ? '上段转写仍有未确认内容，请核对已有转写。'
          : current?.state === 'failed' ? '当前转写未成功，请核对已有转写。' : unknown ? '转写结果待核对，请核对已有转写。'
          : accepting ? current?.state === 'prepared' ? '转写已准备，等待原音保存' : '实时转写中'
          : count ? '已保存的转写音频待处理' : '已保存当前转写'), pendingCount: count,
        canRetrySave: saveFailure || !!pending.size || fault === pumpNotices.pcm || fault === pumpNotices.result, segmentSeconds: 8,
        turns: session?.document.turns ?? [] };
    },
    async idle() { await writes; await running; await legacy.idle(); },
    async suspend() { accepting = false; clearTimeout(timer); await writes; await running; await legacy.suspend(); },
    async destroy() { accepting = false; clearTimeout(timer); await writes; await running; need(!saveFailure && !pending.size, 'INTERVIEW_SPEECH_SAVE_UNCONFIRMED'); active = false; guard(); await legacy.destroy(); },
  };
}
export type InterviewTranscriptionOwner = Omit<ReturnType<typeof createInterviewTranscriptionOwner>, 'framesPerPiece'> & { readonly framesPerPiece: number; retryUnknown?(epochId:string):Promise<void> };
