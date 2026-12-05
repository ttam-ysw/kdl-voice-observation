import { createHash, randomUUID } from 'node:crypto';
import { IFLYTEK_REALTIME_ENDPOINT, IFLYTEK_TIMING_MAPPING, IFLYTEK_PCM, configuredCredentials,
  canonicalParameters, encodeParameter, signIflytekParameters, utcDateTime, iflytekId, iflytekError,
  parseIflytekJson, pcmBytes, type IflytekCredentials, type IflytekError } from './iflytek-protocol.mts';

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown): number | null => /^(0|[1-9]\d*)$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
export interface IflytekUnknownQuality { clarity: 'unknown'; overlap: 'unknown'; effectiveVoiceMs: null }
const unknownQuality = (): IflytekUnknownQuality => ({ clarity: 'unknown', overlap: 'unknown', effectiveVoiceMs: null });
export interface IflytekWord {
  text: string; start: number; end: number; speakerKey: string | null; startMs: number | null; endMs: number | null;
  raw: { wb: unknown; we: unknown; rl: unknown; wp: unknown };
}
export interface IflytekTurn {
  speakerKey: string | null; text: string; start: number; end: number; startMs: number | null; endMs: number | null; quality: IflytekUnknownQuality;
}
export interface IflytekTranscriptEvent {
  type: 'transcript'; provider: 'iflytek'; connectionId: string; segmentId: string; final: boolean; isLast: boolean;
  text: string; startMs: number | null; endMs: number | null; offsetUnit: 'unicode_code_points'; timingMapping: string;
  rawTiming: { bg: unknown; ed: unknown; offsetMs: number }; words: IflytekWord[]; turns: IflytekTurn[];
  quality: IflytekUnknownQuality; revision: boolean; raw: Record<string, unknown>;
}
export type IflytekRealtimeEvent = IflytekTranscriptEvent
  | { type: 'started'; provider: 'iflytek'; connectionId: string; sessionId: string }
  | { type: 'ignored'; connectionId: string }
  | { type: 'error'; code: 'IFLYTEK_PROVIDER_ERROR'; providerCode: string | null; outcomeUnknown: true };

/** Backend only: contains signed credentials; never log or return this URL to a browser. */
export function buildIflytekRealtimeUrl({ appId, accessKeyId, accessKeySecret, connectionId = randomUUID(), featureIds = [], now = Date.now() }: IflytekCredentials & {
  connectionId?: string; featureIds?: string[]; now?: number;
} = {}): string {
  if (!configuredCredentials({ appId, accessKeyId, accessKeySecret })) throw iflytekError('IFLYTEK_NOT_CONFIGURED');
  iflytekId(connectionId);
  if (!Array.isArray(featureIds) || featureIds.length > 64 || new Set(featureIds).size !== featureIds.length) throw iflytekError('IFLYTEK_INVALID_FEATURES');
  featureIds.forEach(value => iflytekId(value, 'IFLYTEK_INVALID_FEATURES'));
  const parameters: Record<string, unknown> = { appId, accessKeyId, uuid: connectionId, utc: utcDateTime(now), audio_encode: 'pcm_s16le',
    samplerate: 16000, lang: 'autodialect', role_type: 2, eng_spk_match: 0 };
  if (featureIds.length) parameters.feature_ids = featureIds.join(',');
  return `${IFLYTEK_REALTIME_ENDPOINT}?${canonicalParameters(parameters)}&signature=${encodeParameter(signIflytekParameters(parameters, accessKeySecret))}`;
}

/** Preserves provider claims without guessing a person's identity or certifying clean speech. */
export function createIflytekResultDecoder({ connectionId, offsetMs = 0 }: { connectionId?: string; offsetMs?: number } = {}): { decode(raw: unknown): IflytekRealtimeEvent } {
  const checkedConnectionId = iflytekId(connectionId);
  if (!Number.isSafeInteger(offsetMs) || offsetMs < 0 || !Number.isSafeInteger(offsetMs + 8 * 60 * 60 * 1000)) throw iflytekError('IFLYTEK_INVALID_OFFSET');
  const finals = new Map<number, { hash: string; lastSpeaker: number | null }>(), finalizedIds: number[] = [];
  function decode(raw: unknown): IflytekRealtimeEvent {
    const message = parseIflytekJson(raw);
    const candidateData = typeof message.data === 'string' && message.data ? parseIflytekJson(message.data) : message.data;
    const data = object(candidateData) ? candidateData : undefined;
    if (message.action === 'error' || (message.code != null && !/^0+$/.test(String(message.code))) || message.res_type === 'frc') {
      const providerCode = /^\d{1,8}$/.test(String(message.code)) ? String(message.code) : null;
      return { type: 'error', code: 'IFLYTEK_PROVIDER_ERROR', providerCode, outcomeUnknown: true };
    }
    if (message.action === 'started' || (message.msg_type === 'action' && data?.sessionId)) {
      const sessionId = data?.sessionId ?? message.sid;
      if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_@.-]{1,160}$/.test(sessionId)) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
      return { type: 'started', provider: 'iflytek', connectionId: checkedConnectionId, sessionId };
    }
    if (message.action !== 'result' && message.msg_type !== 'result') return { type: 'ignored', connectionId: checkedConnectionId };
    if (message.res_type && message.res_type !== 'asr') return { type: 'ignored', connectionId: checkedConnectionId };
    const sentence = object(data?.cn) && object(data.cn.st) ? data.cn.st : undefined, segment = integer(data?.seg_id);
    if (!sentence || segment === null || !['0', '1'].includes(String(sentence.type)) || !Array.isArray(sentence.rt)) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
    const final = String(sentence.type) === '0', bg = integer(sentence.bg), ed = integer(sentence.ed);
    const timed = final && bg !== null && ed !== null && ed > bg && ed <= 8 * 60 * 60 * 1000;
    let left = 0, right = finalizedIds.length;
    while (left < right) { const middle = Math.floor((left + right) / 2); if (finalizedIds[middle]! < segment) left = middle + 1; else right = middle; }
    let speaker: number | null = left > 0 ? finals.get(finalizedIds[left - 1]!)!.lastSpeaker : null;
    const words: IflytekWord[] = [], turns: (IflytekTurn & { timingComplete?: boolean })[] = [];
    let text = '', point = 0;
    for (const result of sentence.rt) {
      if (!object(result) || !Array.isArray(result.ws)) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
      for (const slot of result.ws) {
        if (!object(slot)) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
        const candidate = Array.isArray(slot.cw) && object(slot.cw[0]) ? slot.cw[0] : undefined;
        if (!candidate || typeof candidate.w !== 'string' || candidate.w.length > 10000) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
        if (candidate.rl !== undefined) {
          const role = integer(candidate.rl);
          if (role === null) speaker = null;
          else if (role > 0) speaker = role;
        }
        if (!candidate.w || candidate.wp === 'g') continue;
        const wb = integer(slot.wb ?? candidate.wb), we = integer(slot.we ?? candidate.we);
        const wordTimed = timed && wb !== null && we !== null && we > wb && bg + we * 10 <= ed;
        const start = point, end = point + [...candidate.w].length, punctuation = candidate.wp === 'p';
        const speakerKey = speaker === null ? null : `${checkedConnectionId}:role:${speaker}`;
        const word: IflytekWord = { text: candidate.w, start, end, speakerKey, startMs: wordTimed ? offsetMs + bg + wb * 10 : null,
          endMs: wordTimed ? offsetMs + bg + we * 10 : null, raw: { wb: slot.wb ?? candidate.wb ?? null, we: slot.we ?? candidate.we ?? null,
            rl: candidate.rl ?? null, wp: candidate.wp ?? null } };
        words.push(word);
        let turn = turns.at(-1);
        if (!turn || turn.speakerKey !== speakerKey) {
          turn = { speakerKey, text: '', start, end, startMs: word.startMs, endMs: word.endMs, timingComplete: wordTimed || punctuation, quality: unknownQuality() };
          turns.push(turn);
        }
        turn.text += candidate.w; turn.end = end;
        turn.timingComplete &&= wordTimed || punctuation;
        if (turn.startMs === null && word.startMs !== null) turn.startMs = word.startMs;
        if (word.endMs !== null) turn.endMs = word.endMs;
        text += candidate.w; point = end;
      }
    }
    for (const turn of turns) {
      if (!turn.timingComplete) { turn.startMs = null; turn.endMs = null; }
      delete turn.timingComplete;
    }
    const event: Omit<IflytekTranscriptEvent, 'revision' | 'raw'> = { type: 'transcript', provider: 'iflytek', connectionId: checkedConnectionId, segmentId: String(segment), final,
      isLast: data?.ls === true, text, startMs: timed ? offsetMs + bg : null, endMs: timed ? offsetMs + ed : null,
      offsetUnit: 'unicode_code_points', timingMapping: IFLYTEK_TIMING_MAPPING,
      rawTiming: { bg: sentence.bg ?? null, ed: sentence.ed ?? null, offsetMs }, words, turns, quality: unknownQuality() };
    const existing = finals.get(segment), hash = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    const revision = Boolean(final && existing && existing.hash !== hash);
    if (final && !existing) {
      if (finals.size >= 100000) throw iflytekError('IFLYTEK_SEGMENT_LIMIT');
      finals.set(segment, { hash, lastSpeaker: speaker }); finalizedIds.splice(left, 0, segment);
    }
    return { ...event, revision, raw: message };
  }
  return Object.freeze({ decode });
}

export interface IflytekWebSocket {
  readonly bufferedAmount: number;
  send(data: string | Uint8Array): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'error' | 'close', listener: () => void): void;
}
export interface IflytekRealtimeOptions extends IflytekCredentials {
  enabled?: boolean; WebSocketImpl?: new (url: string) => IflytekWebSocket;
  now?: () => number; clock?: () => number; uuid?: () => string; sleep?: (ms: number) => Promise<unknown>;
  handshakeTimeoutMs?: number; finishTimeoutMs?: number;
}
export interface IflytekStreamOptions {
  connectionId?: string; offsetMs?: number; featureIds?: string[]; onEvent?: (event: IflytekRealtimeEvent) => unknown | Promise<unknown>;
}
export interface IflytekStreamResult { connectionId: string; sentBytes: number; sentAudioMs: number }
export interface IflytekRealtimeStream {
  readonly connectionId: string; readonly state: string; readonly failureCode: string | undefined; readonly sentAudioMs: number;
  sendPcm(value: Uint8Array): Promise<void>; finish(): Promise<IflytekStreamResult>; close(): void;
}
export interface IflytekRealtimeAdapter {
  readonly available: boolean;
  readonly metadata: Readonly<{ provider: 'iflytek'; protocol: 'rtasr-llm-v1'; enabled: boolean; timingMapping: string;
    automaticReconnect: false; dynamicFeatureUpdate: false; identityMappingVerified: false }>;
  openStream(options?: IflytekStreamOptions): Promise<IflytekRealtimeStream>;
}
/** Inert by default. No environment reads, hidden retries or automatic reconnect. */
export function createIflytekRealtimeAdapter({ appId, accessKeyId, accessKeySecret, enabled = false,
  WebSocketImpl = globalThis.WebSocket, now = Date.now, clock = () => performance.now(), uuid = randomUUID,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), handshakeTimeoutMs = 15000, finishTimeoutMs = 15000 }: IflytekRealtimeOptions = {}): IflytekRealtimeAdapter {
  const available = enabled === true && configuredCredentials({ appId, accessKeyId, accessKeySecret }) && typeof WebSocketImpl === 'function';
  for (const timeout of [handshakeTimeoutMs, finishTimeoutMs]) if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120000) throw iflytekError('IFLYTEK_INVALID_TIMEOUT');
  return Object.freeze({ available, metadata: Object.freeze({ provider: 'iflytek', protocol: 'rtasr-llm-v1', enabled: enabled === true,
    timingMapping: IFLYTEK_TIMING_MAPPING, automaticReconnect: false, dynamicFeatureUpdate: false, identityMappingVerified: false }),
    async openStream({ connectionId = uuid(), offsetMs = 0, featureIds = [], onEvent = () => {} } = {}) {
      if (!available) throw iflytekError('IFLYTEK_UNAVAILABLE');
      if (typeof onEvent !== 'function') throw iflytekError('IFLYTEK_INVALID_CALLBACK');
      const decoder = createIflytekResultDecoder({ connectionId, offsetMs });
      const url = buildIflytekRealtimeUrl({ appId, accessKeyId, accessKeySecret, connectionId, featureIds, now: now() });
      let socket: IflytekWebSocket | undefined, state = 'connecting', sessionId: string | undefined, sentBytes = 0, pendingBytes = 0, nextSendTime: number | undefined;
      let readyResolve: () => void = () => {}, readyReject: (error: IflytekError) => void = () => {};
      let finishResolve: (value: IflytekStreamResult) => void = () => {}, finishReject: (error: IflytekError) => void = () => {};
      let sendQueue = Promise.resolve(), eventQueue = Promise.resolve(), finishTimer: ReturnType<typeof setTimeout> | undefined, handshakeTimer: ReturnType<typeof setTimeout> | undefined, terminalError: IflytekError | undefined;
      const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
      const finished = new Promise<IflytekStreamResult>((resolve, reject) => { finishResolve = resolve; finishReject = reject; });
      finished.catch(() => {});
      function stop(error: IflytekError, next = 'failed') {
        if (['failed', 'closed', 'ended'].includes(state)) return;
        state = next; terminalError = error; clearTimeout(handshakeTimer); clearTimeout(finishTimer);
        readyReject(error); finishReject(error);
        try { socket?.close(); } catch { /* Never expose signed provider URLs. */ }
      }
      function emit(event: IflytekRealtimeEvent): Promise<void> {
        eventQueue = eventQueue.then(async () => { await onEvent(event); });
        eventQueue.catch(() => stop(iflytekError('IFLYTEK_EVENT_SAVE_FAILED', sentBytes > 0)));
        return eventQueue;
      }
      try { socket = new WebSocketImpl(url); }
      catch { throw iflytekError('IFLYTEK_CONNECTION_FAILED', true); }
      handshakeTimer = setTimeout(() => stop(iflytekError('IFLYTEK_HANDSHAKE_TIMEOUT', true)), handshakeTimeoutMs);
      socket.addEventListener('message', message => {
        if (['failed', 'closed', 'ended'].includes(state)) return;
        let event: IflytekRealtimeEvent;
        try { event = decoder.decode(message.data); }
        catch { stop(iflytekError('IFLYTEK_INVALID_RESPONSE', sentBytes > 0)); return; }
        if (event.type === 'error') { stop(iflytekError(event.code, true)); return; }
        if (event.type === 'started') {
          if (state !== 'connecting') return;
          sessionId = event.sessionId; state = 'ready'; clearTimeout(handshakeTimer); void emit(event).then(readyResolve, () => {});
        } else if (event.type === 'transcript') {
          if (!['ready', 'ending'].includes(state)) { stop(iflytekError('IFLYTEK_INVALID_RESPONSE', true)); return; }
          void emit(event);
          if (event.isLast) {
            state = 'finalizing'; clearTimeout(handshakeTimer); clearTimeout(finishTimer);
            void eventQueue.then(() => {
              if (state !== 'finalizing') return;
              state = 'ended'; finishResolve({ connectionId, sentBytes, sentAudioMs: sentBytes / 32 });
              try { socket?.close(); } catch { /* No reconnect. */ }
            }, () => stop(iflytekError('IFLYTEK_EVENT_SAVE_FAILED', true)));
          }
        }
      });
      socket.addEventListener('error', () => stop(iflytekError('IFLYTEK_CONNECTION_FAILED', true)));
      socket.addEventListener('close', () => { if (state !== 'finalizing') stop(iflytekError('IFLYTEK_CONNECTION_CLOSED', sentBytes > 0)); });
      await ready;
      return Object.freeze({ connectionId,
        get state() { return state; }, get failureCode() { return terminalError?.code; }, get sentAudioMs() { return sentBytes / 32; },
        sendPcm(value: Uint8Array): Promise<void> {
          if (state !== 'ready') return Promise.reject(terminalError ?? iflytekError('IFLYTEK_STREAM_NOT_READY'));
          let bytes: Buffer;
          try { bytes = pcmBytes(value); } catch (error) { return Promise.reject(error); }
          if (pendingBytes + bytes.length > 2 * 1024 * 1024 || sentBytes + pendingBytes + bytes.length > 8 * 60 * 60 * 32000) return Promise.reject(iflytekError('IFLYTEK_AUDIO_BUFFER_LIMIT'));
          pendingBytes += bytes.length;
          const operation = sendQueue.then(async () => {
            for (let start = 0; start < bytes.length; start += IFLYTEK_PCM.frameBytes) {
              if (!['ready', 'ending'].includes(state)) throw terminalError ?? iflytekError('IFLYTEK_STREAM_NOT_READY');
              const delay = (nextSendTime ?? clock()) - clock();
              if (delay > 0) await sleep(delay);
              if (!['ready', 'ending'].includes(state)) throw terminalError ?? iflytekError('IFLYTEK_STREAM_NOT_READY');
              if (socket!.bufferedAmount > 256 * 1024) throw iflytekError('IFLYTEK_TRANSPORT_BACKPRESSURE', true);
              const frame = bytes.subarray(start, Math.min(start + IFLYTEK_PCM.frameBytes, bytes.length));
              try { socket!.send(frame); } catch { throw iflytekError('IFLYTEK_SEND_FAILED', true); }
              sentBytes += frame.length;
              nextSendTime=clock()+frame.length/32;
            }
          }).catch((error: unknown) => {
            const safe = error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith('IFLYTEK_')
              ? error as IflytekError : iflytekError('IFLYTEK_SEND_FAILED', true);
            stop(safe); throw safe;
          }).finally(() => { pendingBytes -= bytes.length; bytes.fill(0); });
          sendQueue = operation; sendQueue.catch(() => {}); return operation;
        },
        async finish(): Promise<IflytekStreamResult> {
          if (state === 'ended' || state === 'finalizing' || state === 'ending') return finished;
          if (state !== 'ready') throw terminalError ?? iflytekError('IFLYTEK_STREAM_NOT_READY');
          state = 'ending'; await sendQueue;
          if (!sentBytes) { stop(iflytekError('IFLYTEK_EMPTY_AUDIO'), 'closed'); throw terminalError; }
          try { socket!.send(JSON.stringify({ end: true, sessionId })); }
          catch { stop(iflytekError('IFLYTEK_SEND_FAILED', true)); throw terminalError; }
          if (state !== 'ended') finishTimer = setTimeout(() => stop(iflytekError('IFLYTEK_FINISH_TIMEOUT', true)), finishTimeoutMs);
          return finished;
        },
        close() { stop(iflytekError('IFLYTEK_CANCELLED', sentBytes > 0), 'closed'); },
      });
    },
  } satisfies IflytekRealtimeAdapter);
}
