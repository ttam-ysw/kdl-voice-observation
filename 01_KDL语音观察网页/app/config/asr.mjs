import { isAbsolute } from 'node:path';
import { statSync } from 'node:fs';
import { loadHotwordDictionary } from './asr-hotwords.mjs';

// These are server limits, never request parameters. M013 binds only to loopback.
export const ASR_LIMITS = Object.freeze({
  audioBytes: 4 * 1024 * 1024, metadataBytes: 4096, responseBytes: 256 * 1024,
  minDurationMs: 800, maxDurationMs: 25000, durationToleranceMs: 150,
  decodeTimeoutMs: 8000, upstreamTimeoutMs: 30000, bodyTimeoutMs: 8000,
  queueTimeoutMs: 15000, resultTtlMs: 5 * 60 * 1000,
  maxJobs: 32, concurrency: 2, queueLength: 4, bodyReaders: 2,
  decoderOutputBytes: 64 * 1024, pcmBytes: 804000,
});
export const ASR_MODEL = 'qwen-audio-3.0-asr-flash';
export const ASR_REGION = 'cn-beijing';
export const DOUBAO_MODEL = 'doubao-recording-file-recognition-2.0';
export const DOUBAO_RESOURCE_ID = 'volc.seedasr.auc';
const secretPattern = /^[A-Za-z0-9_-]+$/;
// RFC 6750 b64token syntax; an exact match also rejects a trailing CR/LF.
const apiKeyPattern = /^[A-Za-z0-9._~+/-]+=*$/;
/** @param {unknown} value @param {RegExp} pattern */
function matchesWhole(value, pattern) {
  return typeof value === 'string' && pattern.exec(value)?.[0] === value;
}
/** @param {unknown} path */
function executable(path) {
  try { return typeof path === 'string' && isAbsolute(path) && statSync(path).isFile(); }
  catch { return false; }
}

// The CLI calls this with process.env; libraries/tests must explicitly supply configuration.
// No .env loader and no client-configurable URL, model, prompt, language, or decoder path.
/** @param {Record<string, string | undefined>} [env] */
export function asrConfiguration(env = {}) {
  const enabled = env.KDL_ASR_ENABLE === '1';
  const apiKey = env.KDL_ASR_API_KEY ?? '';
  const clientToken = env.KDL_ASR_CLIENT_TOKEN ?? '';
  const workspace = env.KDL_ASR_WORKSPACE_ID ?? '';
  const region = env.KDL_ASR_REGION ?? ASR_REGION;
  const transport = env.KDL_ASR_AUDIO_MODE ?? 'direct';
  const ffmpeg = env.KDL_ASR_FFMPEG ?? '';
  const ffprobe = env.KDL_ASR_FFPROBE ?? '';
  const provider = env.KDL_ASR_PROVIDER ?? 'doubao';
  const model = env.KDL_ASR_MODEL ?? (provider === 'doubao' ? DOUBAO_MODEL : ASR_MODEL);
  const doubaoKey = env.KDL_DOUBAO_API_KEY ?? '';
  const doubaoUid = env.KDL_DOUBAO_UID ?? 'kdl-observation-local';
  const boostingTableId = env.KDL_DOUBAO_BOOSTING_TABLE_ID ?? '';
  /** @type {Readonly<import('./asr-hotwords.mjs').HotwordConfiguration> | undefined} */
  let hotwords;
  /** @type {string | null} */
  let code = null;
  if (!enabled) code = 'ASR_DISABLED';
  else if (!matchesWhole(clientToken, secretPattern) || clientToken.length < 32 || clientToken.length > 256) code = 'CREDENTIALS_NOT_READY';
  else if (provider === 'aliyun' && (!matchesWhole(apiKey, apiKeyPattern) || apiKey.length < 20 || apiKey.length > 256
    || !matchesWhole(clientToken, secretPattern) || clientToken.length < 32 || clientToken.length > 256
    || clientToken === apiKey)) code = 'CREDENTIALS_NOT_READY';
  else if (provider === 'doubao' && (!matchesWhole(doubaoKey, apiKeyPattern) || doubaoKey.length < 20 || doubaoKey.length > 256
    || doubaoKey === clientToken)) code = 'CREDENTIALS_NOT_READY';
  else if (!['aliyun', 'doubao'].includes(provider)
    || (provider === 'aliyun' && (model !== ASR_MODEL || region !== ASR_REGION || !['direct', 'wav'].includes(transport)))
    || (provider === 'doubao' && (model !== DOUBAO_MODEL || transport !== 'wav'
      || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(doubaoUid)
      || (boostingTableId && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(boostingTableId))))
    || (workspace !== '' && !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/.test(workspace))) code = 'CONFIGURATION_INVALID';
  else if (!executable(ffmpeg) || !executable(ffprobe)) code = 'DECODER_NOT_READY';
  if (code === null) {
    // The bundled M022 dictionary targets Doubao. Keep the legacy Aliyun path
    // usable unless an Aliyun-compatible dictionary is explicitly enabled.
    const hotwordEnv = provider === 'aliyun' && env.KDL_ASR_HOTWORDS_ENABLE === undefined
      ? { ...env, KDL_ASR_HOTWORDS_ENABLE: '0' } : env;
    try { hotwords = loadHotwordDictionary(hotwordEnv, provider === 'doubao' ? DOUBAO_RESOURCE_ID : model); }
    catch { code = 'HOTWORDS_INVALID'; }
  }
  // A null code means loadHotwordDictionary completed; its catch sets a non-null code.
  if (code === null && provider === 'doubao' && /** @type {Readonly<import('./asr-hotwords.mjs').HotwordConfiguration>} */ (hotwords).enabled && !boostingTableId) code = 'HOTWORDS_REMOTE_NOT_READY';
  hotwords ??= Object.freeze({ enabled: false, version: null, count: 0, vocabulary: Object.freeze({}) });
  const hostname = workspace ? `${workspace}.cn-beijing.maas.aliyuncs.com` : 'dashscope.aliyuncs.com';
  return Object.freeze({
    enabled, ready: code === null, code, provider, apiKey: provider === 'doubao' ? doubaoKey : apiKey,
    clientToken, ffmpeg, ffprobe, transport, model,
    region: provider === 'doubao' ? 'cn' : ASR_REGION,
    hotwords: Object.freeze({ ...hotwords, remoteId: provider === 'doubao' ? boostingTableId : null }),
    uid: provider === 'doubao' ? doubaoUid : null,
    resourceId: provider === 'doubao' ? DOUBAO_RESOURCE_ID : null,
    endpoint: provider === 'doubao'
      ? 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit'
      : `https://${hostname}/api/v1/services/aigc/multimodal-generation/generation`,
    queryEndpoint: provider === 'doubao'
      ? 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/query' : null,
  });
}

/** @param {string} value */
export function allowedEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && !url.search && !url.hash
      && (url.hostname === 'dashscope.aliyuncs.com'
        || /^[a-z0-9][a-z0-9-]{0,62}\.cn-beijing\.maas\.aliyuncs\.com$/.test(url.hostname))
      && url.pathname === '/api/v1/services/aigc/multimodal-generation/generation';
  } catch { return false; }
}

/** @param {string} value @param {string} kind */
export function allowedDoubaoEndpoint(value, kind) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && !url.search && !url.hash && url.hostname === 'openspeech.bytedance.com'
      && url.pathname === `/api/v3/auc/bigmodel/${kind}`;
  } catch { return false; }
}
