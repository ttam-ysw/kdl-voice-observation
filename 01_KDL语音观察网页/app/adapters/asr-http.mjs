import { timingSafeEqual } from 'node:crypto';
import { ASR_LIMITS } from '../config/asr.mjs';
import { SECURITY_HEADERS } from './node-http.mjs';
import { CONTRACT_VERSION, AsrError, fail, safeError, ticketPattern, containsSecret } from '../backend/asr/contract.mjs';
import { dispatchAsrJobRequest } from '../backend/core/asr-api.mjs';

/** @param {import('node:http').IncomingMessage} request @param {number} port
 * @returns {asserts request is import('node:http').IncomingMessage & {url: string}} */
export function boundary(request, port) {
  if (request.rawHeaders.length > 64) fail('INVALID_HEADERS');
  const seen = new Set();
  const unique = new Set(['host', 'origin', 'authorization', 'content-length', 'transfer-encoding', 'content-type', 'content-encoding']);
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    const name = request.rawHeaders[i].toLowerCase();
    if (unique.has(name) && seen.has(name)) fail('INVALID_HEADERS');
    seen.add(name);
  }
  const headers = request.headers;
  if (!(/** @type {(string | undefined)[]} */ ([`127.0.0.1:${port}`, `localhost:${port}`])).includes(headers.host)) fail('LOCAL_HOST_REQUIRED');
  if (headers.origin !== undefined && headers.origin !== `http://${headers.host}`) fail('CROSS_ORIGIN_NOT_ALLOWED');
  if (headers['transfer-encoding'] !== undefined || headers['content-encoding'] !== undefined) fail('INVALID_HEADERS');
  if (typeof request.url !== 'string' || request.url.length > 180 || /[?%#\\\s]/.test(request.url)) fail('INVALID_REQUEST');
}
/** @param {import('node:http').IncomingMessage} request @param {string} token */
function authorized(request, token) {
  const supplied = Buffer.from(String(request.headers.authorization ?? ''));
  const expected = Buffer.from(`Bearer ${token}`);
  const ok = token.length >= 32 && supplied.length === expected.length && timingSafeEqual(supplied, expected);
  supplied.fill(0); expected.fill(0);
  return ok;
}
/** @param {import('node:http').IncomingMessage} request @param {number} limit */
export function bodyLength(request, limit) {
  const raw = request.headers['content-length'];
  if (raw === undefined) fail('LENGTH_REQUIRED');
  // Node may combine invalid duplicate content-length headers; retain the
  // original RegExp coercion after the boundary check rejects duplicates.
  if (!/^(0|[1-9][0-9]{0,8})$/.test(/** @type {string} */ (raw))) fail('INVALID_HEADERS');
  const length = Number(raw);
  if (length > limit) fail('TOO_LARGE');
  return length;
}
/** @param {import('node:http').IncomingMessage} request */
export function noBody(request) {
  if (request.headers['content-length'] && request.headers['content-length'] !== '0') fail('INVALID_REQUEST');
  if (request.headers['content-type']) fail('INVALID_REQUEST');
}

/** @param {import('node:http').IncomingMessage} request @param {number} length @param {number} timeoutMs @returns {Promise<Buffer>} */
export function readBody(request, length, timeoutMs = ASR_LIMITS.bodyTimeoutMs) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    let settled = false;
    /** @param {AsrError | undefined} error */
    const finish = (error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      request.off('data', onData); request.off('end', onEnd);
      request.off('aborted', onAbort); request.off('error', onAbort);
      request.pause();
      const body = error ? undefined : Buffer.concat(chunks, size);
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
      if (error) reject(error); else resolve(/** @type {Buffer} */ (body));
    };
    /** @param {Buffer} chunk */
    const onData = (chunk) => {
      size += chunk.length;
      if (size > length) finish(new AsrError('TOO_LARGE'));
      else chunks.push(Buffer.from(chunk)); // Do not overwrite Node's potentially shared slab.
    };
    const onEnd = () => finish(size === length ? undefined : new AsrError('INVALID_REQUEST'));
    const onAbort = () => finish(new AsrError('CLIENT_DISCONNECTED'));
    const timer = setTimeout(() => finish(new AsrError('REQUEST_TIMEOUT')), timeoutMs);
    request.on('data', onData); request.once('end', onEnd);
    request.once('aborted', onAbort); request.once('error', onAbort);
    request.resume();
    if (request.aborted) onAbort();
  });
}
/** @param {Buffer} bytes @returns {unknown} */
export function metadataJson(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value = /** @type {unknown} */ (JSON.parse(text));
    // Metadata is a flat object of scalar fields. Scan decoded property names before validation.
    const names = [...text.matchAll(/("(?:\\.|[^"\\])*")\s*:/g)].map((match) => JSON.parse(match[1]));
    if (new Set(names).size !== names.length) fail('INVALID_JSON');
    return value;
  } catch (error) { if (error instanceof AsrError) throw error; fail('INVALID_JSON'); }
}

/** @param {import('../backend/types/asr-http.ts').AsrHandlerOptions} options */
export function createAsrHttpHandler({ configuration, manager, getPort }) {
  let readers = 0;
  /** @param {import('node:http').ServerResponse} response @param {number} status @param {unknown} value @param {string | undefined} method */
  function send(response, status, value, method) {
    if (response.destroyed || response.headersSent) return;
    if (containsSecret(value, [configuration.apiKey, configuration.clientToken])) {
      status = 500; value = { ok: false, version: CONTRACT_VERSION, error: { code: 'SENSITIVE_RESPONSE' } };
    }
    const body = JSON.stringify(value) + '\n';
    response.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body) });
    response.end(method === 'HEAD' ? undefined : body);
  }
  /** @param {import('node:http').IncomingMessage} request @param {import('node:http').ServerResponse} response */
  return async function handler(request, response) {
    request.pause();
    response.once('finish', () => request.destroy());
    /** @type {Buffer | undefined} */
    let buffer;
    let holdsReader = false;
    try {
      boundary(request, getPort());
      if (request.url === '/health') {
        if (!(/** @type {(string | undefined)[]} */ (['GET', 'HEAD'])).includes(request.method)) fail('UNSUPPORTED_METHOD');
        noBody(request);
        send(response, 200, { ok: true, goal: 'M013', version: CONTRACT_VERSION,
          instanceId: manager.instanceId, enabled: configuration.enabled, ready: configuration.ready,
          code: configuration.code, provider: configuration.provider, model: configuration.model, region: configuration.region,
          hotwords: { enabled: configuration.hotwords.enabled, version: configuration.hotwords.version,
            count: configuration.hotwords.count },
          audioMode: configuration.transport, limits: ASR_LIMITS,
          features: { asr: configuration.ready, recording: false, persistence: false, export: false, cloudDeployment: false } }, request.method);
        return;
      }
      if (!request.url.startsWith('/api/v1/asr/')) fail('NOT_FOUND');
      if (!authorized(request, configuration.clientToken)) fail('UNAUTHORIZED');
      if (!configuration.ready) fail(configuration.code ?? 'CONFIGURATION_INVALID');
      const parts = request.url.split('/');
      const root = request.url === '/api/v1/asr/jobs';
      const ticket = parts[5];
      const item = parts.length === 6 && ticketPattern.test(ticket);
      const upload = parts.length === 7 && ticketPattern.test(ticket) && parts[6] === 'audio';
      if (!root && !item && !upload) fail('NOT_FOUND');
      if (item && (/** @type {(string | undefined)[]} */ (['GET', 'DELETE'])).includes(request.method)) {
        noBody(request);
        const value = dispatchAsrJobRequest(manager, { target: request.url, method: /** @type {string} */ (request.method) });
        send(response, value.status, value.body, request.method);
        return;
      }
      if (!(root && request.method === 'POST') && !(upload && request.method === 'PUT')) fail('UNSUPPORTED_METHOD');
      const limit = root ? ASR_LIMITS.metadataBytes : ASR_LIMITS.audioBytes;
      const length = bodyLength(request, limit);
      const type = request.headers['content-type'];
      if (root && !/^application\/json(?:;\s*charset=utf-8)?$/i.test(/** @type {string} */ (type ?? ''))) fail('UNSUPPORTED_MEDIA');
      if (upload) {
        const metadata = manager.uploadMetadata(ticket);
        if (length !== metadata.byteLength) fail('INVALID_REQUEST');
        if (type !== metadata.mimeType) fail('UNSUPPORTED_MEDIA');
      }
      if (readers >= ASR_LIMITS.bodyReaders) fail('BUSY');
      readers++; holdsReader = true;
      buffer = await readBody(request, length);
      const value = dispatchAsrJobRequest(manager, { target: request.url, method: /** @type {string} */ (request.method),
        input: root ? metadataJson(buffer) : undefined, bytes: buffer });
      send(response, value.status, value.body, request.method);
    } catch (error) {
      const safe = safeError(error);
      send(response, safe.status, { ok: false, version: CONTRACT_VERSION,
        error: { code: safe.code, outcome: safe.outcome, automaticRetry: false } }, request.method);
    } finally {
      buffer?.fill(0);
      if (holdsReader) readers--;
    }
  };
}
