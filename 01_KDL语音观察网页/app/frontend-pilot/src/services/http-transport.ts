export interface HttpRequest {
  path: string; method?: string; json?: unknown; body?: Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>;
  mimeType?: string; response?: 'json' | 'bytes'; timeoutMs?: number; maxResponseBytes?: number;
  signal?: AbortSignal; isCurrent?(): boolean; csrfToken?(): string | Promise<string>; pageNonce?(): string;
}
export interface HttpResult { ok: boolean; status: number; headers: Headers; value: unknown }
export interface HttpTransport { request(options: HttpRequest): Promise<HttpResult> }
export type HttpFailureKind = 'request' | 'network' | 'timeout' | 'aborted' | 'stale' | 'response' | 'binary';
export class HttpTransportError extends Error {
  readonly outcome: string; readonly code: string; readonly kind: HttpFailureKind; readonly status: number; readonly uncertain: boolean; readonly dispatched: boolean;
  constructor(code: string, kind: HttpFailureKind, status = 0, uncertain = false, dispatched = false) {
    super(code); this.name = kind === 'aborted' || kind === 'stale' ? 'AbortError' : 'HttpTransportError';
    this.code = code; this.kind = kind; this.status = status; this.uncertain = uncertain; this.dispatched = dispatched;
    this.outcome = uncertain ? 'unknown' : 'not_submitted';
  }
}
/** Check the supplied path before URL normalization can erase dot segments. */
export function checkHttpPath(path: string): void {
  const invalid = () => { throw new HttpTransportError('INVALID_REQUEST_PATH', 'request'); };
  if (typeof path !== 'string' || !path.startsWith('/api/') || /[\\#\x00-\x20\x7f]/.test(path)) invalid();
  const pathname = path.split('?')[0]!;
  if (pathname.includes('//')) invalid();
  for (const part of pathname.split('/')) {
    let decoded = part;
    for (let depth = 0; depth < 8; depth++) {
      if (decoded === '.' || decoded === '..' || /[\/\\\x00-\x20\x7f]/.test(decoded)) invalid();
      let next: string; try { next = decodeURIComponent(decoded); } catch { invalid(); return; }
      if (next === decoded) break;
      decoded = next; if (depth === 7) invalid();
    }
  }
}
/** HTTP only: no operation identity, persistence, provider choice or retry. */
export function createHttpTransport({ fetcher = globalThis.fetch, timeoutMs = 15000, maxJsonBytes }:
  { fetcher?: typeof fetch; timeoutMs?: number; maxJsonBytes?: number } = {}): HttpTransport {
  return { async request(options) {
    checkHttpPath(options.path);
    const { signal, isCurrent } = options, method = (options.method ?? (options.json === undefined && options.body === undefined ? 'GET' : 'POST')).toUpperCase();
    const writing = method !== 'GET' && method !== 'HEAD', raw = options.body;
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(method) || !writing && (options.json !== undefined || raw !== undefined)) throw new HttpTransportError('INVALID_REQUEST', 'request');
    if (options.json !== undefined && raw !== undefined || options.json instanceof Blob || options.json instanceof ArrayBuffer || ArrayBuffer.isView(options.json)
      || raw !== undefined && !(raw instanceof Blob) && !(raw instanceof ArrayBuffer) && !ArrayBuffer.isView(raw)) throw new HttpTransportError('INVALID_JSON_BODY', 'request');
    // Legacy online endpoints return complete histories. Only an explicit
    // endpoint budget may impose a cap; ASR supplies its existing 270000 bytes.
    const timeout = options.timeoutMs ?? timeoutMs, limit = options.maxResponseBytes ?? (options.response === 'bytes' ? undefined : maxJsonBytes);
    if (!Number.isFinite(timeout) || timeout <= 0 || limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new HttpTransportError('INVALID_REQUEST', 'request');
    let serialized: string | undefined;
    try { serialized = options.json === undefined ? undefined : JSON.stringify(options.json); }
    catch { throw new HttpTransportError('INVALID_JSON_BODY', 'request'); }
    if (options.json !== undefined && serialized === undefined) throw new HttpTransportError('INVALID_JSON_BODY', 'request');
    const controller = new AbortController(); let timedOut = false, dispatched = false, status = 0;
    const fail = (code: string, kind: HttpFailureKind) => new HttpTransportError(code, kind, status, dispatched && writing && (status === 0 || status >= 500 || status >= 200 && status < 300), dispatched);
    const current = () => { if (isCurrent?.() === false) throw fail('STALE_SCOPE', 'stale'); };
    const interrupted = () => { current(); if (controller.signal.aborted) throw fail(timedOut ? 'REQUEST_TIMEOUT' : 'REQUEST_ABORTED', timedOut ? 'timeout' : 'aborted'); };
    const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    const timer = setTimeout(() => { timedOut = true; abort(); }, timeout);
    const guarded = async <T>(promise: Promise<T>): Promise<T> => {
      interrupted(); let onAbort: () => void = () => {};
      const cancellation = new Promise<never>((_resolve, reject) => { onAbort = () => { try { interrupted(); } catch (e) { reject(e); } }; controller.signal.addEventListener('abort', onAbort, { once: true }); });
      try { return await Promise.race([promise, cancellation]); } finally { controller.signal.removeEventListener('abort', onAbort); }
    };
    try {
      interrupted(); const csrf = writing && options.csrfToken ? await guarded(Promise.resolve(options.csrfToken())) : undefined; interrupted();
      const page = options.pageNonce?.(); interrupted();
      if (csrf !== undefined && (typeof csrf !== 'string' || /[\r\n]/.test(csrf)) || page !== undefined && (typeof page !== 'string' || /[\r\n]/.test(page))
        || options.mimeType !== undefined && /[\r\n]/.test(options.mimeType)) throw fail('INVALID_REQUEST', 'request');
      const headers = { 'x-kdl-request': '1', ...(serialized !== undefined || options.mimeType ? { 'content-type': options.mimeType ?? 'application/json' } : {}),
        ...(csrf === undefined ? {} : { 'x-csrf-token': csrf }), ...(page ? { 'x-kdl-page': page } : {}) };
      dispatched = true;
      const pending = fetcher(options.path, { method, credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers, ...(raw === undefined ? serialized === undefined ? {} : { body: serialized } : { body: raw as BodyInit }) });
      void pending.then(response => { if (controller.signal.aborted) void response.body?.cancel().catch(() => {}); }, () => {});
      const response = await guarded(pending); status = response.status; interrupted();
      if (options.response === 'bytes' && response.ok && /\bjson\b/i.test(response.headers.get('content-type') ?? '')) throw fail('INVALID_BINARY', 'binary');
      const declared = Number(response.headers.get('content-length'));
      if (limit !== undefined && Number.isFinite(declared) && declared > limit) { void response.body?.cancel().catch(() => {}); throw fail('RESPONSE_TOO_LARGE', 'response'); }
      const reader = response.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
      if (reader) {
        try { while (true) { const { done, value } = await guarded(reader.read()); interrupted(); if (done) break;
          size += value.byteLength; if (limit !== undefined && size > limit) throw fail('RESPONSE_TOO_LARGE', 'response'); chunks.push(value); } }
        catch (e) { void reader.cancel().catch(() => {}); throw e; } finally { reader.releaseLock(); }
      }
      const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      interrupted();
      if (options.response === 'bytes' && response.ok) return { ok: response.ok, status, headers: response.headers, value: bytes.buffer };
      let value: unknown;
      try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw fail('INVALID_RESPONSE', 'response'); }
      interrupted(); return { ok: response.ok, status, headers: response.headers, value };
    } catch (error) {
      current(); if (error instanceof HttpTransportError) throw error;
      if (!dispatched) throw error;
      if (controller.signal.aborted) throw fail(timedOut ? 'REQUEST_TIMEOUT' : 'REQUEST_ABORTED', timedOut ? 'timeout' : 'aborted');
      const failure = fail('NETWORK_UNCERTAIN', 'network'); failure.cause = error; throw failure;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  } };
}
