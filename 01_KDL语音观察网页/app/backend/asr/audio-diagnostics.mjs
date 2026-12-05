import { validateAudio } from './audio.mjs';
import { audioType, sha256, fail, safeError } from './contract.mjs';
import { ASR_LIMITS } from '../../config/asr.mjs';

// Offline only: this module has no provider, job, credential, or authorization imports.
/** @param {import('../types/asr-audio.ts').AudioDiagnosticsOptions} options @returns {import('../types/asr-audio.ts').AudioDiagnostics} */
export function createAudioDiagnostics({ ffmpeg, ffprobe, onReport = () => {} }) {
  const configuration = Object.freeze({ ffmpeg, ffprobe, transport: 'direct' });
  let busy = false, attempts = 0;
  return async (bytes, headers, signal) => {
    if (busy || attempts >= 6) fail('BUSY');
    const mimeType = headers['content-type'], duration = headers['x-kdl-audio-duration'], expectedHash = headers['x-kdl-audio-sha256'];
    // RegExp.test preserves its existing string coercion of Node header values.
    if (!audioType(mimeType) || !/^[a-f0-9]{64}$/.test(/** @type {string} */ (expectedHash ?? '')) || !/^[0-9]{1,5}(?:\.[0-9]{1,3})?$/.test(/** @type {string} */ (duration ?? ''))) fail('INVALID_REQUEST');
    const durationMs = Number(duration);
    if (bytes.length < 16 || bytes.length > ASR_LIMITS.audioBytes || durationMs < ASR_LIMITS.minDurationMs || durationMs > ASR_LIMITS.maxDurationMs) fail('INVALID_REQUEST');
    if (sha256(bytes) !== expectedHash) fail('HASH_MISMATCH');
    busy = true; attempts++;
    /** @type {Readonly<import('../types/asr-audio.ts').DecoderDiagnostic>[]} */
    const stages = [];
    /** @type {import('../types/asr-audio.ts').AudioDiagnosticReport} */
    const report = { checkedAt: new Date().toISOString(), localOnly: true, cloudCalls: 0,
      sourceMimeType: /** @type {string} */ (mimeType), sourceBytes: bytes.length, declaredDurationMs: durationMs, sourceUnchanged: false, stages };
    /** @type {import('../types/asr-audio.ts').ValidatedAudio | undefined} */
    let audio;
    try {
      // audioType proved the MIME string, and equality to the computed string hash
      // above proved expectedHash before metadata is built.
      audio = await validateAudio(bytes, { mimeType: /** @type {string} */ (mimeType), byteLength: bytes.length, durationMs, sourceSha256: expectedHash }, configuration, signal, { onDiagnostic: stage => stages.push(stage) });
      Object.assign(report, { code: 'OK', codec: audio.evidence.codec, measuredDurationMs: audio.evidence.measuredDurationMs });
    } catch (error) { report.code = safeError(error).code; }
    finally { audio?.bytes.fill(0); report.sourceUnchanged = sha256(bytes) === expectedHash; busy = false; }
    // Caller may retain only this fixed, content-free receipt. Raw bytes never go to disk.
    await onReport(Object.freeze(report));
    return report;
  };
}
