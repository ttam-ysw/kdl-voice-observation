import { randomUUID } from 'node:crypto';
import { IFLYTEK_VOICEPRINT_ENDPOINT, configuredCredentials, canonicalParameters, signIflytekParameters,
  utcDateTime, iflytekId, iflytekError, parseIflytekJson, pcmBytes, type IflytekCredentials } from './iflytek-protocol.mts';

export function validateIflytekVoiceprintPcm(value: unknown): { bytes: Buffer; durationMs: number } {
  const bytes = pcmBytes(value, 60 * 32000);
  if (bytes.length < 10 * 32000) throw iflytekError('IFLYTEK_VOICEPRINT_DURATION');
  if (bytes.subarray(0, 4).toString() === 'RIFF' || bytes.subarray(0, 4).toString() === 'OggS') throw iflytekError('IFLYTEK_INVALID_PCM');
  return { bytes, durationMs: bytes.length / 32 };
}
export interface IflytekVoiceprintOptions extends IflytekCredentials {
  enabled?: boolean; fetcher?: typeof fetch; now?: () => number; uuid?: () => string; timeoutMs?: number;
}
export interface IflytekVoiceprintInput { pcm?: Uint8Array; featureId?: string; uid?: string }
export interface IflytekVoiceprintResult { provider: 'iflytek'; action: 'register' | 'update' | 'delete'; status: 'succeeded'; featureId: string | null }
export interface IflytekVoiceprintAdapter {
  readonly available: boolean;
  readonly metadata: Readonly<{ provider: 'iflytek'; enabled: boolean; automaticRetry: false; referenceDurationSeconds: readonly number[]; dynamicFeatureUpdate: false }>;
  register(input?: IflytekVoiceprintInput): Promise<IflytekVoiceprintResult>;
  update(input?: IflytekVoiceprintInput): Promise<IflytekVoiceprintResult>;
  delete(input?: { featureIds?: string[] }): Promise<IflytekVoiceprintResult>;
}
/** ASR-specific registration compatibility adapter. It is a different service from new ISV.
 * Caller owns identity, provenance, authorization and a persistent no-duplicate request ledger. */
export function createIflytekVoiceprintAdapter({ appId, accessKeyId, accessKeySecret, enabled = false,
  fetcher = globalThis.fetch, now = Date.now, uuid = randomUUID, timeoutMs = 30000 }: IflytekVoiceprintOptions = {}): IflytekVoiceprintAdapter {
  const available = enabled === true && configuredCredentials({ appId, accessKeyId, accessKeySecret }) && typeof fetcher === 'function';
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw iflytekError('IFLYTEK_INVALID_TIMEOUT');
  async function request(action: IflytekVoiceprintResult['action'], body: Record<string, unknown>): Promise<IflytekVoiceprintResult> {
    if (!available) throw iflytekError('IFLYTEK_UNAVAILABLE');
    const parameters = { appId, accessKeyId, dateTime: utcDateTime(now()), signatureRandom: iflytekId(uuid()) };
    const url = `${IFLYTEK_VOICEPRINT_ENDPOINT}/${action}?${canonicalParameters(parameters)}`;
    const headers = { 'content-type': 'application/json', signature: signIflytekParameters(parameters, accessKeySecret) };
    let response: Response;
    try { response = await fetcher(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }); }
    catch { throw iflytekError('IFLYTEK_VOICEPRINT_NETWORK', true); }
    if (!response.ok) throw iflytekError('IFLYTEK_VOICEPRINT_HTTP', true);
    let featureId: string | null;
    try {
      if (Number(response.headers?.get('content-length')) > 64 * 1024) throw iflytekError('IFLYTEK_RESPONSE_TOO_LARGE');
      const reader = response.body?.getReader?.();
      if (!reader) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
      const chunks: Buffer[] = []; let length = 0;
      try {
        while (true) {
          const item = await reader.read(); if (item.done) break;
          length += item.value.byteLength;
          if (length > 64 * 1024) throw iflytekError('IFLYTEK_RESPONSE_TOO_LARGE');
          chunks.push(Buffer.from(item.value));
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const result = parseIflytekJson(Buffer.concat(chunks, length), 64 * 1024);
      if (String(result.code) !== '000000') throw iflytekError('IFLYTEK_VOICEPRINT_REJECTED');
      const candidate = typeof result.data === 'string' ? parseIflytekJson(result.data, 64 * 1024) : result.data;
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
      const data = candidate as Record<string, unknown>;
      if (action !== 'delete' && Number(data.status) !== 1) throw iflytekError('IFLYTEK_INVALID_RESPONSE');
      featureId = action === 'register' ? iflytekId(data.feature_id, 'IFLYTEK_INVALID_RESPONSE') : typeof body.feature_id === 'string' ? body.feature_id : null;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'IFLYTEK_VOICEPRINT_REJECTED') throw error;
      throw iflytekError('IFLYTEK_VOICEPRINT_RESPONSE_UNKNOWN', true);
    }
    return { provider: 'iflytek', action, status: 'succeeded', featureId };
  }
  async function withAudio(action: 'register' | 'update', { pcm, featureId, uid }: IflytekVoiceprintInput = {}): Promise<IflytekVoiceprintResult> {
    if (!available) throw iflytekError('IFLYTEK_UNAVAILABLE');
    if (action === 'update') iflytekId(featureId);
    if (uid !== undefined) iflytekId(uid);
    const { bytes } = validateIflytekVoiceprintPcm(pcm);
    try {
      const body: Record<string, unknown> = { audio_data: bytes.toString('base64'), audio_type: 'raw' };
      if (action === 'update') body.feature_id = featureId;
      else if (uid !== undefined) body.uid = uid;
      return await request(action, body);
    } finally { bytes.fill(0); }
  }
  return Object.freeze({ available, metadata: Object.freeze({ provider: 'iflytek', enabled: enabled === true,
    automaticRetry: false, referenceDurationSeconds: Object.freeze([10, 60]), dynamicFeatureUpdate: false }),
    register: input => withAudio('register', input), update: input => withAudio('update', input),
    async delete({ featureIds } = {}) {
      if (!available) throw iflytekError('IFLYTEK_UNAVAILABLE');
      if (!Array.isArray(featureIds) || !featureIds.length || featureIds.length > 64 || new Set(featureIds).size !== featureIds.length) throw iflytekError('IFLYTEK_INVALID_FEATURES');
      featureIds.forEach(value => iflytekId(value));
      return request('delete', { feature_ids: featureIds });
    },
  } satisfies IflytekVoiceprintAdapter);
}
