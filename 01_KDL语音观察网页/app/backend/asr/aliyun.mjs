import https from 'node:https';
import { ASR_LIMITS, ASR_MODEL, allowedEndpoint } from '../../config/asr.mjs';
import { AsrError, fail, containsSecret } from './contract.mjs';

/** @param {import('../types/asr-providers.ts').ProviderAudio} audio @param {import('../types/asr-providers.ts').AliyunPayloadConfiguration} [configuration] */
export function providerPayload(audio, configuration = { model: ASR_MODEL, hotwords: { enabled: false, vocabulary: {} } }) {
  /** @type {{ format: string, language_hints: string[], vocabulary?: Readonly<Record<string, number>> }} */
  const parameters = { format: audio.format, language_hints: ['zh'] };
  if (configuration.hotwords?.enabled) parameters.vocabulary = configuration.hotwords.vocabulary;
  return { model: configuration.model,
    input: { messages: [{ role: 'user', content: [{ type: 'input_audio',
      input_audio: { data: `data:${audio.mimeType};base64,${audio.bytes.toString('base64')}` } }] }] },
    parameters };
}

/** @param {string} body @param {ReadonlyArray<string | null | undefined>} secrets @returns {import('../types/asr-providers.ts').ProviderFinalResult} */
export function parseProviderResponse(body, secrets) {
  /** @type {unknown} */
  let value;
  try { value = JSON.parse(body); } catch { fail('UPSTREAM_INVALID', 'responded'); }
  if (!value || typeof value !== 'object') fail('UPSTREAM_INVALID', 'responded');
  const fields = /** @type {Record<string, unknown>} */ (value);
  if (fields.code || !fields.output || typeof fields.output !== 'object'
    || !('text' in fields.output) || typeof fields.output.text !== 'string') fail('UPSTREAM_INVALID', 'responded');
  const output = /** @type {Record<string, unknown> & { text: string }} */ (fields.output);
  if ((Object.hasOwn(output, 'is_final') && output.is_final !== true) || output.sentence_end === false
    || !output.sentence || typeof output.sentence !== 'object' || !('sentence_end' in output.sentence) || output.sentence.sentence_end !== true
    || (output.sentences && (!Array.isArray(output.sentences)
      // Only property inspection is asserted. A malformed null array element retains its original TypeError.
      || /** @type {unknown[]} */ (output.sentences).some((sentence) => /** @type {{sentence_end?: unknown}} */ (sentence).sentence_end !== true)))) fail('UPSTREAM_NOT_FINAL', 'responded');
  if (!output.text.trim()) fail('UPSTREAM_EMPTY', 'responded');
  if (typeof fields.request_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(fields.request_id)) fail('UPSTREAM_INVALID', 'responded');
  // Optional property access in the provider JSON also permits primitive usage values.
  const duration = fields.usage == null ? undefined : /** @type {Record<string, unknown>} */ (Object(fields.usage)).duration;
  const result = { text: output.text, providerRequestId: fields.request_id,
    usageDurationSeconds: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
      && duration <= 3600 ? duration : null };
  if (containsSecret(result, secrets)) fail('SENSITIVE_RESPONSE', 'responded');
  return result;
}

// The transport injection is a module-level test seam; it is never exposed by HTTP or the CLI.
/** @param {import('../types/asr-providers.ts').AsrConfiguration} configuration @param {import('../types/asr-providers.ts').AliyunProviderOptions} [options] @returns {import('../types/asr-providers.ts').ProviderTranscribe} */
export function createAliyunProvider(configuration, { request = https.request,
  timeoutMs = ASR_LIMITS.upstreamTimeoutMs } = {}) {
  if (!allowedEndpoint(configuration.endpoint) || configuration.model !== ASR_MODEL
    || configuration.region !== 'cn-beijing') fail('CONFIGURATION_INVALID');
  return async function transcribe(audio, signal) {
    if (!configuration.ready) fail(configuration.code ?? 'CONFIGURATION_INVALID');
    if (signal?.aborted) fail('CANCELLED');
    let payload = JSON.stringify(providerPayload(audio, configuration));
    const secrets = [configuration.apiKey, configuration.clientToken];
    const started = performance.now();
    try {
      return await new Promise((resolve, reject) => {
        /** @type {import('node:http').ClientRequest | undefined} */
        let req;
        /** @type {import('node:http').IncomingMessage | undefined} */
        let res;
        let settled = false;
        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timer;
        /** @type {Buffer[]} */
        const chunks = [];
        let size = 0;
        /** @param {Error | null} error @param {import('../types/asr-providers.ts').ProviderFinalResult} [result] */
        const finish = (error, result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          for (const chunk of chunks) chunk.fill(0);
          chunks.length = 0;
          res?.destroy();
          req?.destroy();
          // Every successful call supplies the parsed final result; errors settle without one.
          if (error) reject(error); else resolve({ .../** @type {import('../types/asr-providers.ts').ProviderFinalResult} */ (result), upstreamLatencyMs: Math.round(performance.now() - started) });
        };
        const abort = () => finish(new AsrError('CANCELLED', 'unknown'));
        timer = setTimeout(() => finish(new AsrError('UPSTREAM_TIMEOUT', 'unknown')), timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        try {
          req = request(new URL(configuration.endpoint), {
            method: 'POST', agent: false, rejectUnauthorized: true, maxHeaderSize: 8192,
            headers: { authorization: `Bearer ${configuration.apiKey}`, 'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload), accept: 'application/json',
              'accept-encoding': 'identity', 'x-dashscope-sse': 'disable', connection: 'close' },
          }, (response) => {
            res = response;
            if (settled) { response.destroy(); return; }
            const status = response.statusCode;
            const errorCode = status !== undefined && status >= 300 && status < 400 ? 'UPSTREAM_REDIRECT'
              : status === 401 || status === 403 ? 'UPSTREAM_AUTH'
                : status === 429 ? 'UPSTREAM_RATE_LIMIT'
                  : status !== 200 ? 'UPSTREAM_ERROR' : null;
            if (errorCode) { finish(new AsrError(errorCode, 'responded')); return; }
            if (!/^application\/json(?:\s*;|$)/i.test(String(response.headers['content-type']))
              || (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
              finish(new AsrError('UPSTREAM_INVALID', 'responded')); return;
            }
            if (Number(response.headers['content-length']) > ASR_LIMITS.responseBytes) {
              finish(new AsrError('UPSTREAM_TOO_LARGE', 'responded')); return;
            }
            response.on('data', /** @param {Buffer} chunk */ (chunk) => {
              if (settled) return;
              size += chunk.length;
              if (size > ASR_LIMITS.responseBytes) {
                chunk.fill(0); finish(new AsrError('UPSTREAM_TOO_LARGE', 'responded'));
              } else chunks.push(chunk);
            });
            response.once('aborted', () => finish(new AsrError('UPSTREAM_NETWORK', 'unknown')));
            response.once('error', () => finish(new AsrError('UPSTREAM_NETWORK', 'unknown')));
            response.once('end', () => {
              if (settled) return;
              const buffer = Buffer.concat(chunks, size);
              try { finish(null, parseProviderResponse(new TextDecoder('utf-8', { fatal: true }).decode(buffer), secrets)); }
              catch (error) { finish(error instanceof AsrError ? error : new AsrError('UPSTREAM_INVALID', 'responded')); }
              finally { buffer.fill(0); }
            });
          });
          req.once('error', () => finish(new AsrError('UPSTREAM_NETWORK', 'unknown')));
          req.end(payload);
          payload = '';
          if (signal?.aborted) abort();
        } catch { finish(new AsrError('UPSTREAM_NETWORK', 'unknown')); }
      });
    } finally { payload = ''; }
  };
}
