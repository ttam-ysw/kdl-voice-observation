import { createHmac } from 'node:crypto';

export const IFLYTEK_REALTIME_ENDPOINT = 'wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1';
export const IFLYTEK_VOICEPRINT_ENDPOINT = 'https://office-api-personal-dx.iflyaisol.com/res/feature/v1';
export const IFLYTEK_DOCUMENTATION = Object.freeze({
  realtime: 'https://www.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html',
  voiceprint: 'https://www.xfyun.cn/doc/spark/asr_llm/voice_print.html',
  timebase: 'https://www.xfyun.cn/doc/asr/rtasr/API.html',
});
// Provider-managed model: the public ASR contract has no selectable model/version parameter.
// Word timing uses the shared lattice convention; real-audio alignment still requires verification.
export const IFLYTEK_TIMING_MAPPING = 'iflytek-lattice-sentence-ms-word-relative-10ms-v1';
export const IFLYTEK_PCM = Object.freeze({ sampleRate: 16000, channels: 1, bitsPerSample: 16, frameBytes: 1280, frameMs: 40 });
export interface IflytekCredentials { appId?: string; accessKeyId?: string; accessKeySecret?: string }
export type IflytekError = Error & { code: string; outcomeUnknown: boolean; providerCode?: string };
export const iflytekError = (code: string, outcomeUnknown = false): IflytekError => Object.assign(new Error(code), { code, outcomeUnknown });
export function iflytekId(value: unknown, code = 'IFLYTEK_INVALID_ID'): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw iflytekError(code);
  return value;
}
export function configuredCredentials({ appId, accessKeyId, accessKeySecret }: IflytekCredentials = {}): boolean {
  return [appId, accessKeyId, accessKeySecret].every(value => typeof value === 'string' && value.trim().length > 0);
}
export function utcDateTime(now = Date.now()): string {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) throw iflytekError('IFLYTEK_INVALID_TIME');
  return date.toISOString().slice(0, 19) + '+0000';
}
export const encodeParameter = (value: unknown): string => encodeURIComponent(String(value)).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
export function canonicalParameters(parameters: Record<string, unknown>): string {
  return Object.entries(parameters).filter(([key, value]) => key !== 'signature' && value != null && String(value).trim() !== '')
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${encodeParameter(key)}=${encodeParameter(value)}`).join('&');
}
export function signIflytekParameters(parameters: Record<string, unknown>, secret: unknown): string {
  if (typeof secret !== 'string' || !secret) throw iflytekError('IFLYTEK_NOT_CONFIGURED');
  return createHmac('sha1', secret).update(canonicalParameters(parameters)).digest('base64');
}
export function parseIflytekJson(value: unknown, limit = 256 * 1024): Record<string, unknown> {
  let text: string;
  if (typeof value === 'string') text = value;
  else if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    if (value.byteLength > limit) throw iflytekError('IFLYTEK_RESPONSE_TOO_LARGE');
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(value); }
    catch { throw iflytekError('IFLYTEK_INVALID_RESPONSE'); }
  } else throw iflytekError('IFLYTEK_INVALID_RESPONSE');
  if (Buffer.byteLength(text) > limit) throw iflytekError('IFLYTEK_RESPONSE_TOO_LARGE');
  try {
    const result: unknown = JSON.parse(text);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result as Record<string, unknown>;
  } catch { throw iflytekError('IFLYTEK_INVALID_RESPONSE'); }
}
export function pcmBytes(value: unknown, maximumBytes = 1024 * 1024): Buffer {
  if (!(value instanceof Uint8Array) || value.byteLength === 0 || value.byteLength % 2 || value.byteLength > maximumBytes) throw iflytekError('IFLYTEK_INVALID_PCM');
  return Buffer.from(value);
}
