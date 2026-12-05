import { createHttpTransport, HttpTransportError } from './http-transport.ts';
import type { HttpTransport } from './http-transport.ts';
import type { TranscriptionAccess, TranscriptionClient } from './transcription-types.ts';

export class TransportError extends Error {
  code: string; outcome: string;
  constructor(code: string, outcome = 'unknown') { super(code); this.code = code; this.outcome = outcome; }
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Same-origin transport only. A timeout never retries a possibly charged request. */
export function createTranscriptionClient({ fetcher = globalThis.fetch, timeoutMs = 10000, transport = createHttpTransport({fetcher,timeoutMs}), isCurrent = () => true }: { fetcher?: typeof fetch; timeoutMs?: number; transport?: HttpTransport; isCurrent?: () => boolean } = {}): TranscriptionClient {
  let access: TranscriptionAccess | null = null, generation = 0;
  async function request(path: string, { method = 'GET', json, body, type }: { method?: string; json?: unknown; body?: Uint8Array<ArrayBuffer>; type?: string } = {}): Promise<Record<string, unknown>> {
    const authority = access, own = generation;
    try {
      const response = await transport.request({ path, method, json, body, mimeType: type, timeoutMs, maxResponseBytes: 270000,
        pageNonce: () => authority?.pageNonce ?? '', isCurrent: () => isCurrent() && own === generation && authority === access });
      const value = response.value;
      if (!object(value)) throw new TransportError('INVALID_RESPONSE');
      if (!response.ok || value.ok !== true) { const error = object(value.error) ? value.error : {};
        throw new TransportError(typeof error.code === 'string' ? error.code : 'INVALID_RESPONSE', typeof error.outcome === 'string' ? error.outcome : undefined); }
      return value;
    } catch (error) {
      if (error instanceof TransportError) throw error;
      if (error instanceof HttpTransportError && ['response','binary','request'].includes(error.kind)) throw new TransportError('INVALID_RESPONSE');
      throw new TransportError('CONNECTION_UNKNOWN');
    }
  }
  return {
    async connect(sessionId, createdAt) {
      const own = ++generation; access = null;
      const value = await request('/api/m014/connect', { method: 'POST', type: 'application/json', json: { sessionId, createdAt } });
      if (own !== generation || !isCurrent()) throw new TransportError('CONNECTION_UNKNOWN');
      if (typeof value.ready !== 'boolean' || value.ready && (!['instanceId', 'grantId', 'pageNonce'].every(key => typeof value[key] === 'string' && value[key]))) throw new TransportError('INVALID_RESPONSE');
      const connected = value as unknown as TranscriptionAccess;
      access = connected.ready ? connected : null; return connected;
    },
    reserve: metadata => request('/api/v1/asr/jobs', { method: 'POST', type: 'application/json', json: metadata }).then(value => value.job),
    upload: (ticket, bytes, mimeType) => request(`/api/v1/asr/jobs/${ticket}/audio`, { method: 'PUT', body: bytes, type: mimeType }).then(value => value.job),
    query: ticket => request(`/api/v1/asr/jobs/${ticket}`).then(value => value.job),
    recover: (ticket, metadata) => request('/api/m014/recover', { method: 'POST', type: 'application/json', json: { ticket, metadata } }).then(value => value.job),
    cancel: ticket => request(`/api/v1/asr/jobs/${ticket}`, { method: 'DELETE' }).then(value => value.job),
  };
}
