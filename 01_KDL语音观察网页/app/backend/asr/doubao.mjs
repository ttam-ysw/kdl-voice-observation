import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { ASR_LIMITS, DOUBAO_MODEL, DOUBAO_RESOURCE_ID, allowedDoubaoEndpoint } from '../../config/asr.mjs';
import { AsrError, fail, safeError, containsSecret } from './contract.mjs';

/** @param {import('../types/asr-providers.ts').ProviderAudio} audio @param {import('../types/asr-providers.ts').AsrConfiguration} configuration */
function payload(audio, configuration) {
  /** @type {{model_name: string, enable_itn: boolean, enable_punc: boolean, show_utterances: boolean, boosting_table_id?: string | null}} */
  const request = { model_name: 'bigmodel', enable_itn: true, enable_punc: true, show_utterances: true };
  if (configuration.hotwords.enabled) request.boosting_table_id = configuration.hotwords.remoteId;
  return { user: { uid: configuration.uid },
    audio: { data: audio.bytes.toString('base64'), format: audio.format, language: 'zh-CN' }, request };
}

/** @param {import('../types/asr-providers.ts').AsrConfiguration} configuration @param {string} requestId @param {string} body */
function providerHeaders(configuration, requestId, body) {
  return { 'x-api-key': configuration.apiKey, 'x-api-resource-id': DOUBAO_RESOURCE_ID,
    'x-api-request-id': requestId, 'x-api-sequence': '-1', 'content-type': 'application/json',
    accept: 'application/json', 'accept-encoding': 'identity', connection: 'close',
    'content-length': Buffer.byteLength(body) };
}

/** @param {import('node:http').IncomingHttpHeaders} headers @returns {string} */
function statusCode(headers) {
  const value = headers['x-api-status-code'];
  // An empty array is not produced by Node's received headers; keep its original lookup behavior.
  return Array.isArray(value) ? /** @type {string} */ (value[0]) : String(value ?? '');
}

/** @param {unknown} value @param {string} key @returns {unknown} */
function optionalJsonField(value, key) {
  // Match optional property access, including JavaScript boxing of JSON primitives.
  return value == null ? undefined : /** @type {Record<string, unknown>} */ (Object(value))[key];
}

/** @param {string} body @param {import('node:http').IncomingHttpHeaders} headers @param {string} requestId @param {ReadonlyArray<string | null | undefined>} secrets @returns {import('../types/asr-providers.ts').ProviderFinalResult} */
function parseFinal(body, headers, requestId, secrets) {
  /** @type {unknown} */
  let value;
  try { value = JSON.parse(body); } catch { fail('UPSTREAM_INVALID', 'responded'); }
  const resultFields = optionalJsonField(value, 'result');
  const text = optionalJsonField(resultFields, 'text');
  if (typeof text !== 'string' || !text.trim()) fail('UPSTREAM_EMPTY', 'responded');
  const durationMs = Number(optionalJsonField(optionalJsonField(value, 'audio_info'), 'duration')
    ?? optionalJsonField(optionalJsonField(resultFields, 'additions'), 'duration'));
  const result = { text, providerRequestId: requestId,
    usageDurationSeconds: Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 7_200_000
      ? durationMs / 1000 : null,
    providerLogId: typeof headers['x-tt-logid'] === 'string' ? headers['x-tt-logid'] : null };
  if (containsSecret(result, secrets)) fail('SENSITIVE_RESPONSE', 'responded');
  return result;
}

/** @param {number | undefined} httpStatus @param {string} providerStatus */
function mapStatus(httpStatus, providerStatus) {
  if (httpStatus !== undefined && httpStatus >= 300 && httpStatus < 400) return 'UPSTREAM_REDIRECT';
  if (httpStatus === 401 || httpStatus === 403) return 'UPSTREAM_AUTH';
  if (httpStatus === 429 || providerStatus === '55000031') return 'UPSTREAM_RATE_LIMIT';
  if (httpStatus !== 200) return 'UPSTREAM_ERROR';
  if (!/^\d{8}$/.test(providerStatus)) return 'UPSTREAM_INVALID';
  if (providerStatus.startsWith('45')) return 'UPSTREAM_INVALID';
  if (providerStatus.startsWith('55')) return 'UPSTREAM_ERROR';
  return null;
}

/**
 * @param {string} endpoint @param {import('../types/asr-providers.ts').AsrConfiguration} configuration
 * @param {string} requestId @param {string} body @param {typeof https.request} request
 * @param {AbortSignal | undefined} signal @param {number} deadline
 * @returns {Promise<import('../types/asr-providers.ts').DoubaoPostResult>}
 */
function post(endpoint, configuration, requestId, body, request, signal, deadline) {
  return new Promise((resolve, reject) => {
    /** @type {import('node:http').ClientRequest | undefined} */
    let req;
    /** @type {import('node:http').IncomingMessage | undefined} */
    let res;
    let settled = false, size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    /** @param {Error | null} error @param {import('../types/asr-providers.ts').DoubaoPostResult} [result] */
    const finish = (error, result) => {
      if (settled) return; settled = true;
      signal?.removeEventListener('abort', abort);
      for (const chunk of chunks) chunk.fill(0);
      res?.destroy(); req?.destroy();
      // Successful settlement is called only with the complete decoded HTTP result.
      error ? reject(error) : resolve(/** @type {import('../types/asr-providers.ts').DoubaoPostResult} */ (result));
    };
    const abort = () => finish(new AsrError('CANCELLED', 'unknown'));
    signal?.addEventListener('abort', abort, { once: true });
    try {
      req = request(new URL(endpoint), { method: 'POST', agent: false, rejectUnauthorized: true,
        maxHeaderSize: 8192, headers: providerHeaders(configuration, requestId, body) }, response => {
        res = response;
        if (!/^application\/json(?:\s*;|$)/i.test(String(response.headers['content-type'] ?? 'application/json'))
          || (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
          finish(new AsrError('UPSTREAM_INVALID', 'responded')); return;
        }
        response.on('data', /** @param {Buffer} chunk */ chunk => {
          size += chunk.length;
          if (size > ASR_LIMITS.responseBytes) finish(new AsrError('UPSTREAM_TOO_LARGE', 'responded'));
          else chunks.push(Buffer.from(chunk));
        });
        response.once('aborted', () => finish(new AsrError('UPSTREAM_NETWORK', 'unknown')));
        response.once('error', () => finish(new AsrError('UPSTREAM_NETWORK', 'unknown')));
        response.once('end', () => {
          const providerStatus = statusCode(response.headers);
          const mapped = mapStatus(response.statusCode, providerStatus);
          if (mapped) { finish(new AsrError(mapped, 'responded')); return; }
          const buffer = Buffer.concat(chunks, size);
          try { finish(null, { providerStatus, headers: response.headers,
            body: new TextDecoder('utf-8', { fatal: true }).decode(buffer) }); }
          catch { finish(new AsrError('UPSTREAM_INVALID', 'responded')); }
          finally { buffer.fill(0); }
        });
      });
      req.setTimeout(Math.max(1, deadline - Date.now()), () => finish(new AsrError('UPSTREAM_TIMEOUT', 'unknown')));
      req.once('error', () => finish(new AsrError('UPSTREAM_NETWORK', 'unknown')));
      req.end(body);
    } catch { finish(new AsrError('UPSTREAM_NETWORK', 'unknown')); }
  });
}

/** @param {import('../types/asr-providers.ts').AsrConfiguration} configuration @param {import('../types/asr-providers.ts').DoubaoProviderOptions} [options] @returns {import('../types/asr-providers.ts').ProviderTranscribe} */
export function createDoubaoProvider(configuration, { request = https.request, uuid = randomUUID,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), pollMs = 500,
  timeoutMs = ASR_LIMITS.upstreamTimeoutMs, requestGate } = {}) {
  if (configuration.provider !== 'doubao' || configuration.model !== DOUBAO_MODEL
    || configuration.resourceId !== DOUBAO_RESOURCE_ID
    || !allowedDoubaoEndpoint(configuration.endpoint, 'submit')
    // URL's existing runtime validation rejects null; keep that path before the later local assertion.
    || !allowedDoubaoEndpoint(/** @type {string} */ (configuration.queryEndpoint), 'query')) fail('CONFIGURATION_INVALID');
  return async function transcribe(audio, signal, { owner = '' } = {}) {
    if (!configuration.ready) fail(configuration.code ?? 'CONFIGURATION_INVALID');
    if (signal?.aborted) fail('CANCELLED');
    const requestId = uuid();
    const secrets = [configuration.apiKey, configuration.clientToken];
    const deadline = Date.now() + timeoutMs;
    const started = performance.now();
    let body = JSON.stringify(payload(audio, configuration));
    try {
      await requestGate?.({ owner, signal, deadline, kind: 'submit' });
      const submitted = await post(configuration.endpoint, configuration, requestId, body, request, signal, deadline);
      if (submitted.providerStatus !== '20000000') fail('UPSTREAM_INVALID', 'responded');
      body = '{}';
      while (Date.now() < deadline) {
        if (signal?.aborted) fail('CANCELLED');
        // Submission already succeeded. Losing permission or admission while
        // polling cannot establish that the provider did not accept or bill it.
        try { await requestGate?.({ owner, signal, deadline, kind: 'query' }); }
        catch (error) { throw new AsrError(safeError(error, 'unknown').code, 'unknown'); }
        const queried = await post(/** @type {string} */ (configuration.queryEndpoint), configuration, requestId, body, request, signal, deadline);
        if (queried.providerStatus === '20000000') return { ...parseFinal(queried.body, queried.headers,
          requestId, secrets), upstreamLatencyMs: Math.round(performance.now() - started) };
        if (!['20000001', '20000002'].includes(queried.providerStatus)) fail('UPSTREAM_ERROR', 'responded');
        await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
      }
      fail('UPSTREAM_TIMEOUT', 'unknown');
    } finally { body = ''; }
  };
}
