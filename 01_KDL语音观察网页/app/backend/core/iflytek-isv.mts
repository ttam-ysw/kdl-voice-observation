import { createHmac } from 'node:crypto';

// Current new-ISV contract, checked 2026-10-24. Its IDs are not ASR feature_ids.
export const IFLYTEK_ISV_DOCUMENTATION = 'https://www.xfyun.cn/doc/voiceservice/isv_new/API.html';
export const IFLYTEK_ISV_SERVICE = 's1aa729d0';
export const IFLYTEK_ISV_ENDPOINT = 'https://api.xf-yun.com/v1/private/s1aa729d0';
const RESPONSE_LIMIT = 1024 * 1024;
const AUDIO_BASE64_LIMIT = 4 * 1024 * 1024;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export class IflytekIsvError extends Error {
  code: string;
  outcomeUnknown: boolean;
  providerCode?: number;
  httpStatus?: number;
  constructor(code: string, outcomeUnknown = false, providerCode?: number, httpStatus?: number) {
    super(code); this.name = 'IflytekIsvError'; this.code = code; this.outcomeUnknown = outcomeUnknown;
    if (providerCode !== undefined) this.providerCode = providerCode;
    if (httpStatus !== undefined && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) this.httpStatus = httpStatus;
  }
}
const fail = (code: string, unknown = false): never => { throw new IflytekIsvError(code, unknown); };
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(value)) return fail('IFLYTEK_ISV_INVALID_ID');
  return value;
}
function groupIdentifier(value: unknown): string {
  const result = identifier(value);
  if (!/^[A-Za-z0-9_]+$/.test(result)) return fail('IFLYTEK_ISV_INVALID_GROUP');
  return result;
}
function description(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || [...value].length > 256) return fail('IFLYTEK_ISV_INVALID_DESCRIPTION');
  return value;
}
const configured = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 1024;

export interface IflytekIsvCredentials { appId?: string; apiKey?: string; apiSecret?: string }
export interface IflytekIsvOptions extends IflytekIsvCredentials {
  enabled?: boolean; fetcher?: typeof fetch; now?: () => number; timeoutMs?: number;
}
export interface IflytekIsvFeature { featureId: string; featureInfo?: string }
export interface IflytekIsvScore extends IflytekIsvFeature { score: number }
export interface IflytekIsvFeatureInput {
  groupId: string; featureId: string; wav: Uint8Array; featureInfo?: string;
}
export interface IflytekIsvResult { sid: string }
export interface IflytekIsvAdapter {
  readonly available: boolean;
  readonly metadata: Readonly<{ provider: 'iflytek'; service: 's1aa729d0'; audioEncoding: 'raw'; automaticRetry: false; asrFeatureIdsCompatible: false }>;
  createGroup(input: { groupId: string; groupName?: string; groupInfo?: string }): Promise<IflytekIsvResult & { groupId: string }>;
  register(input: IflytekIsvFeatureInput): Promise<IflytekIsvResult & { featureId: string }>;
  update(input: IflytekIsvFeatureInput & { cover?: boolean }): Promise<IflytekIsvResult & { featureId: string }>;
  search(input: { groupId: string; wav: Uint8Array; topK?: number }): Promise<IflytekIsvResult & { scores: IflytekIsvScore[] }>;
  query(input: { groupId: string }): Promise<IflytekIsvResult & { features: IflytekIsvFeature[]; complete: false }>;
  remove(input: { groupId: string; featureId: string }): Promise<IflytekIsvResult & { featureId: string }>;
}

/** Backend only: the returned URL contains credentials. Never log or return it. */
export function buildIflytekIsvUrl({ apiKey, apiSecret, now = Date.now() }: { apiKey: string; apiSecret: string; now?: number }): string {
  if (!configured(apiKey) || !configured(apiSecret) || /["\r\n]/.test(apiKey)) return fail('IFLYTEK_ISV_NOT_CONFIGURED');
  const instant = new Date(now);
  if (!Number.isFinite(instant.getTime())) return fail('IFLYTEK_ISV_INVALID_TIME');
  const date = instant.toUTCString(), endpoint = new URL(IFLYTEK_ISV_ENDPOINT);
  const source = `host: ${endpoint.host}\ndate: ${date}\nPOST ${endpoint.pathname} HTTP/1.1`;
  const signature = createHmac('sha256', apiSecret).update(source).digest('base64');
  const authorization = Buffer.from(`api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`).toString('base64');
  endpoint.search = new URLSearchParams({ authorization, host: endpoint.host, date }).toString();
  return endpoint.toString();
}

/** Validates encoding and sample length only; it does not certify speech quality/consent. */
export function validateIflytekIsvWav(value: Uint8Array): { bytes: Buffer; durationMs: number; frameCount: number } {
  if (!(value instanceof Uint8Array) || value.byteLength < 44 || 4 * Math.ceil(value.byteLength / 3) > AUDIO_BASE64_LIMIT) return fail('IFLYTEK_ISV_INVALID_AUDIO');
  const bytes = Buffer.from(value);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE' || bytes.readUInt32LE(4) !== bytes.length - 8) return fail('IFLYTEK_ISV_INVALID_AUDIO');
  let at = 12, formatSeen = false, dataLength: number | null = null;
  while (at < bytes.length) {
    if (at + 8 > bytes.length) return fail('IFLYTEK_ISV_INVALID_AUDIO');
    const name = bytes.toString('ascii', at, at + 4), size = bytes.readUInt32LE(at + 4), body = at + 8;
    const end = body + size, next = end + size % 2;
    if (end > bytes.length || next > bytes.length) return fail('IFLYTEK_ISV_INVALID_AUDIO');
    if (name === 'fmt ') {
      if (formatSeen || size < 16 || bytes.readUInt16LE(body) !== 1 || bytes.readUInt16LE(body + 2) !== 1
        || bytes.readUInt32LE(body + 4) !== 16000 || bytes.readUInt32LE(body + 8) !== 32000
        || bytes.readUInt16LE(body + 12) !== 2 || bytes.readUInt16LE(body + 14) !== 16) return fail('IFLYTEK_ISV_INVALID_AUDIO');
      formatSeen = true;
    } else if (name === 'data') {
      if (!formatSeen || dataLength !== null || size % 2 !== 0) return fail('IFLYTEK_ISV_INVALID_AUDIO');
      dataLength = size;
    }
    at = next;
  }
  if (!formatSeen || dataLength === null || dataLength <= 16000) return fail('IFLYTEK_ISV_INVALID_AUDIO');
  return { bytes, durationMs: dataLength / 32, frameCount: dataLength / 2 };
}

async function boundedJson(response: Response): Promise<unknown> {
  if (Number(response.headers.get('content-length')) > RESPONSE_LIMIT) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
  const reader = response.body?.getReader();
  if (!reader) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const item = await reader.read(); if (item.done) break;
      size += item.value.byteLength;
      if (size > RESPONSE_LIMIT) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
      chunks.push(item.value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
function decodedPayload(value: unknown): unknown {
  if (typeof value !== 'string' || !value || value.length > RESPONSE_LIMIT || value.length % 4 !== 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true); }
}
function checkedFeatures(value: unknown, scores: boolean, maximum: number): IflytekIsvScore[] | IflytekIsvFeature[] {
  if (!Array.isArray(value) || value.length > maximum) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
  const seen = new Set<string>();
  return value.map(row => {
    if (!object(row)) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
    let featureId: string, featureInfo: string | undefined;
    try { featureId = identifier(row.featureId); featureInfo = description(row.featureInfo); }
    catch { return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true); }
    if (seen.has(featureId)) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
    seen.add(featureId);
    const feature: IflytekIsvFeature = { featureId, ...(featureInfo === undefined ? {} : { featureInfo }) };
    if (!scores) return feature;
    if (typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score < -1 || row.score > 1) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
    return { ...feature, score: row.score };
  });
}

/** One dispatch per method. Caller owns authorization, persistent intent and uncertain-result recovery. */
export function createIflytekIsvAdapter({ appId, apiKey, apiSecret, enabled = false, fetcher = globalThis.fetch, now = Date.now, timeoutMs = 30000 }: IflytekIsvOptions = {}): IflytekIsvAdapter {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) return fail('IFLYTEK_ISV_INVALID_TIMEOUT');
  const available = enabled === true && configured(appId) && configured(apiKey) && configured(apiSecret) && !/["\r\n]/.test(apiKey) && typeof fetcher === 'function';
  const checkAvailable = () => { if (!available) return fail('IFLYTEK_ISV_UNAVAILABLE'); };
  async function request(action: string, parameters: Record<string, unknown>, wav?: Uint8Array): Promise<{ value: unknown; sid: string }> {
    checkAvailable();
    const body: Record<string, unknown> = { header: { app_id: appId, status: 3 },
      parameter: { [IFLYTEK_ISV_SERVICE]: { func: action, ...parameters, [action + 'Res']: { encoding: 'utf8', compress: 'raw', format: 'json' } } } };
    if (wav !== undefined) {
      const { bytes } = validateIflytekIsvWav(wav);
      try { body.payload = { resource: { encoding: 'raw', sample_rate: 16000, channels: 1, bit_depth: 16, status: 3, audio: bytes.toString('base64') } }; }
      finally { bytes.fill(0); }
    }
    const url = buildIflytekIsvUrl({ apiKey: apiKey!, apiSecret: apiSecret!, now: now() });
    let response: Response;
    try { response = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }); }
    catch { return fail('IFLYTEK_ISV_NETWORK_UNKNOWN', true); }
    if (!response.ok) {
      // Transport errors remain uncertain. Keep only bounded numeric diagnostics,
      // never the signed URL, response body, headers, message or nested cause.
      let providerCode: number | undefined;
      try {
        const body: unknown = await boundedJson(response);
        if (object(body) && object(body.header) && Number.isSafeInteger(body.header.code)) providerCode = body.header.code as number;
      } catch { /* An unreadable/non-JSON body cannot hide the known HTTP status. */ }
      throw new IflytekIsvError('IFLYTEK_ISV_HTTP_UNKNOWN', true, providerCode, response.status);
    }
    let result: unknown;
    try { result = await boundedJson(response); }
    catch { return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true); }
    if (!object(result) || !object(result.header) || !Number.isSafeInteger(result.header.code)) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
    if (result.header.code !== 0) throw new IflytekIsvError('IFLYTEK_ISV_REJECTED', false, result.header.code as number);
    const sid = result.header.sid;
    if (typeof sid !== 'string' || !/^[A-Za-z0-9_@.:-]{1,160}$/.test(sid) || !object(result.payload)) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
    const payload = result.payload[action + 'Res'];
    if (!object(payload) || payload.status !== undefined && String(payload.status) !== '3') return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
    return { value: decodedPayload(payload.text), sid };
  }
  const featureParameters = (input: IflytekIsvFeatureInput) => ({ groupId: groupIdentifier(input.groupId), featureId: identifier(input.featureId),
    ...(input.featureInfo === undefined ? {} : { featureInfo: description(input.featureInfo) }) });
  const success = (value: unknown) => { if (!object(value) || value.msg !== 'success') return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true); };
  return Object.freeze({ available,
    metadata: Object.freeze({ provider: 'iflytek', service: IFLYTEK_ISV_SERVICE, audioEncoding: 'raw', automaticRetry: false, asrFeatureIdsCompatible: false }),
    async createGroup(input) {
      checkAvailable(); const groupId = groupIdentifier(input.groupId);
      const { value, sid } = await request('createGroup', { groupId,
        ...(input.groupName === undefined ? {} : { groupName: description(input.groupName) }),
        ...(input.groupInfo === undefined ? {} : { groupInfo: description(input.groupInfo) }) });
      if (!object(value) || value.groupId !== groupId) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
      return { groupId, sid };
    },
    async register(input) {
      checkAvailable(); const parameters = featureParameters(input), { value, sid } = await request('createFeature', parameters, input.wav);
      if (!object(value) || value.featureId !== parameters.featureId) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
      return { featureId: parameters.featureId, sid };
    },
    async update(input) {
      checkAvailable(); if (input.cover !== undefined && typeof input.cover !== 'boolean') return fail('IFLYTEK_ISV_INVALID_COVER');
      const parameters = { ...featureParameters(input), cover: input.cover ?? true }, { value, sid } = await request('updateFeature', parameters, input.wav);
      success(value); return { featureId: parameters.featureId, sid };
    },
    async search(input) {
      checkAvailable(); const topK = input.topK ?? 2;
      if (!Number.isSafeInteger(topK) || topK < 1 || topK > 10) return fail('IFLYTEK_ISV_INVALID_TOP_K');
      const { value, sid } = await request('searchFea', { groupId: groupIdentifier(input.groupId), topK }, input.wav);
      if (!object(value)) return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
      const scores = checkedFeatures(value.scoreList, true, topK) as IflytekIsvScore[];
      return { scores: scores.sort((a, b) => b.score - a.score), sid };
    },
    async query(input) {
      checkAvailable(); const { value, sid } = await request('queryFeatureList', { groupId: groupIdentifier(input.groupId) });
      // The provider explicitly says this list may be truncated. Absence is never deletion proof.
      return { features: checkedFeatures(value, false, 20000) as IflytekIsvFeature[], complete: false as const, sid };
    },
    async remove(input) {
      checkAvailable(); const featureId = identifier(input.featureId);
      const { value, sid } = await request('deleteFeature', { groupId: groupIdentifier(input.groupId), featureId });
      // The 2026-11-07 live deleteFeatureRes echoed only featureId. Support that
      // acknowledgement and the documented msg, without accepting errors or another target.
      if (!object(value) || Object.keys(value).some(key => key !== 'msg' && key !== 'featureId')
        || value.featureId !== undefined && value.featureId !== featureId
        || !(value.msg === 'success' || value.msg === undefined && value.featureId === featureId)) {
        return fail('IFLYTEK_ISV_RESPONSE_UNKNOWN', true);
      }
      return { featureId, sid };
    },
  } satisfies IflytekIsvAdapter);
}

export interface IflytekIdentityMatch {
  matched: boolean; featureId: string | null; score: number | null;
  reason: 'matched' | 'empty' | 'foreign' | 'low_score' | 'ambiguous';
}
/** Explicit application thresholds, not a claim about the provider's accuracy or calibrated probability. */
export function selectIflytekIdentityMatch({ scores, allowedFeatureIds, threshold, minMargin }: {
  scores: readonly IflytekIsvScore[]; allowedFeatureIds: readonly string[]; threshold: number; minMargin: number;
}): IflytekIdentityMatch {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1 || !Number.isFinite(minMargin) || minMargin < 0 || minMargin > 2) return fail('IFLYTEK_ISV_INVALID_THRESHOLD');
  const checked = checkedFeatures(scores, true, 10) as IflytekIsvScore[], sorted = [...checked].sort((a, b) => b.score - a.score);
  const allowed = new Set(allowedFeatureIds.map(identifier));
  const first = sorted[0], second = sorted[1];
  if (!first) return { matched: false, featureId: null, score: null, reason: 'empty' };
  const reject = (reason: IflytekIdentityMatch['reason']): IflytekIdentityMatch => ({ matched: false, featureId: null, score: first.score, reason });
  // Never discard a higher-scoring unapproved candidate and then misidentify the next one.
  if (!allowed.has(first.featureId)) return reject('foreign');
  if (first.score < threshold) return reject('low_score');
  if (allowed.size > 1 && !second) return reject('ambiguous');
  if (second && (first.score === second.score || first.score - second.score < minMargin)) return reject('ambiguous');
  return { matched: true, featureId: first.featureId, score: first.score, reason: 'matched' };
}
