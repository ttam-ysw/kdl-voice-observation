import { spawn } from 'node:child_process';
import { ASR_LIMITS } from '../../config/asr.mjs';
import { AsrError, fail, audioType, sha256 } from './contract.mjs';

// No shell, temporary media files, inherited API keys, FFREPORT, proxy variables or URLs.
export function decoderEnvironment() {
  return { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    WINDIR: process.env.WINDIR ?? 'C:\\Windows', AV_LOG_FORCE_NOCOLOR: '1' };
}

// Diagnostic output is an allowlist of categories, never decoder text or media tags.
/** @param {string} text @returns {string[]} */
export function decoderMessageCodes(text) {
  const patterns = {
    PREMATURE_END: /file ended prematurely|end of file|truncated/i,
    EBML_INVALID: /EBML|exceeds containing master element/i,
    INVALID_DATA: /invalid data found|invalid packet|corrupt|error parsing/i,
    OPUS_INVALID: /(?:opus.*(?:error|invalid))|(?:(?:error|invalid).*opus)/i,
    TIMESTAMP_INVALID: /non.?monoton|invalid.*timestamp|invalid.*dts/i,
    SEEK_FAILED: /seek|partial file/i,
    OPTION_UNAVAILABLE: /option not found|unrecognized option|unknown.*option/i,
    CODEC_UNAVAILABLE: /unknown decoder|decoder.*not found|unsupported codec/i,
    DECODE_FAILED: /error.*decod|decod.*error|error.*demux/i,
    HEADER_INVALID: /header.*(?:missing|invalid|failed)|moov atom not found/i,
  };
  return Object.entries(patterns).filter(([, pattern]) => pattern.test(text)).map(([code]) => code);
}

/** @param {string} executable @param {string[]} args @param {Buffer} input @param {import('../types/asr-audio.ts').DecoderOptions} [options] @returns {Promise<Buffer>} */
export function runDecoder(executable, args, input, {
  maxOutput = ASR_LIMITS.decoderOutputBytes, timeoutMs = ASR_LIMITS.decodeTimeoutMs, signal, onDiagnostic, phase,
} = {}) {
  if (signal?.aborted) return Promise.reject(new AsrError('CANCELLED'));
  return new Promise((resolve, reject) => {
    /** @type {import('node:child_process').ChildProcessWithoutNullStreams} */
    let child;
    try {
      child = spawn(executable, args, { shell: false, windowsHide: true,
        env: decoderEnvironment(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch { reject(new AsrError('DECODER_FAILED')); return; }
    /** @type {Buffer[]} */
    const chunks = [];
    /** @type {Buffer[]} */
    const diagnosticChunks = [];
    let size = 0;
    let stderrBytes = 0;
    /** @type {AsrError | undefined} */
    let failure;
    /** @param {string} code */
    const stop = (code) => {
      failure ??= new AsrError(code);
      child.kill('SIGKILL');
    };
    const abort = () => stop('CANCELLED');
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => stop('DECODER_TIMEOUT'), timeoutMs);
    child.once('error', () => { failure ??= new AsrError('DECODER_FAILED'); });
    child.stdin.on('error', () => {}); // EPIPE is classified using process termination below.
    child.stdout.on('data', /** @param {Buffer} chunk */ (chunk) => {
      size += chunk.length;
      if (size > maxOutput) { chunk.fill(0); stop('AUDIO_LIMIT'); }
      else chunks.push(chunk);
    });
    child.stderr.on('data', /** @param {Buffer} chunk */ (chunk) => {
      stderrBytes += chunk.length;
      if (onDiagnostic && stderrBytes <= ASR_LIMITS.decoderOutputBytes) diagnosticChunks.push(Buffer.from(chunk));
      chunk.fill(0);
      if (stderrBytes > ASR_LIMITS.decoderOutputBytes) stop('AUDIO_LIMIT');
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (!failure && (code !== 0 || stderrBytes !== 0)) failure = new AsrError('AUDIO_INVALID');
      if (onDiagnostic) {
        const diagnosticBytes = Buffer.concat(diagnosticChunks);
        try { onDiagnostic(Object.freeze({ phase, exitCode: code, stdoutBytes: size, stderrBytes,
          code: failure?.code ?? 'OK', messages: decoderMessageCodes(diagnosticBytes.toString('utf8')) })); } catch {}
        finally { diagnosticBytes.fill(0); for (const chunk of diagnosticChunks) chunk.fill(0); diagnosticChunks.length = 0; }
      }
      const output = failure ? undefined : Buffer.concat(chunks, size);
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
      // output is present exactly when failure is absent; all source chunks were already cleared.
      if (failure) reject(failure); else resolve(/** @type {Buffer} */ (output));
    });
    child.stdin.end(input);
    if (signal?.aborted) abort();
  });
}

/** @param {Buffer} bytes @param {string} format */
function verifyMagic(bytes, format) {
  if (format === 'wav') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WAVE';
  if (format === 'webm') return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    && bytes.subarray(0, 4096).includes(Buffer.from('webm'));
  if (format === 'ogg') return bytes.subarray(0, 4).toString('ascii') === 'OggS';
  return bytes.subarray(4, 8).toString('ascii') === 'ftyp';
}
/** @param {Buffer} pcm @returns {Buffer} */
function wavFromPcm(pcm) {
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF'); wav.writeUInt32LE(36 + pcm.length, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav;
}

/**
 * @param {Buffer} bytes @param {import('../types/asr-audio.ts').AudioValidationMetadata} metadata
 * @param {import('../types/asr-audio.ts').AudioDecoderConfiguration} configuration @param {AbortSignal} [signal]
 * @param {{onDiagnostic?: import('../types/asr-audio.ts').DecoderDiagnosticSink}} [options]
 * @returns {Promise<import('../types/asr-audio.ts').ValidatedAudio>}
 */
export async function validateAudio(bytes, metadata, configuration, signal, { onDiagnostic } = {}) {
  const limits = ASR_LIMITS;
  if (!Buffer.isBuffer(bytes) || bytes.length !== metadata.byteLength || bytes.length > limits.audioBytes) fail('TOO_LARGE');
  if (sha256(bytes) !== metadata.sourceSha256) fail('HASH_MISMATCH');
  const type = audioType(metadata.mimeType);
  if (!type || !verifyMagic(bytes, type.format)) fail('UNSUPPORTED_MEDIA');
  // FFmpeg async retains 4 MiB of read-back data in memory (our entire input limit).
  // MP4's moov index may follow mdat; plain pipe cannot reliably seek back to those packets.
  // Only wrap the fixed stdin pipe: never enable cache (disk), file or network protocols.
  const buffered = type.format === 'mp4';
  const inputOptions = ['-v', 'error', '-max_alloc', '33554432', '-protocol_whitelist', buffered ? 'pipe,async' : 'pipe',
    '-probesize', String(limits.audioBytes), '-analyzeduration', '3000000', '-threads', '1',
    '-f', type.demuxer, '-i', buffered ? 'async:pipe:0' : 'pipe:0'];
  /** @type {Buffer | undefined} */
  let probeBytes;
  /** @type {Buffer | undefined} */
  let pcm;
  try {
    probeBytes = await runDecoder(configuration.ffprobe, [...inputOptions,
      '-show_entries', 'stream=codec_type,codec_name,sample_rate,channels:format=format_name', '-of', 'json'], bytes, { signal, onDiagnostic, phase: 'probe' });
    /** @type {unknown} */
    let probe;
    try { probe = JSON.parse(probeBytes.toString('utf8')); } catch { fail('AUDIO_INVALID'); }
    // This assertion permits only the original property lookup; it does not validate
    // decoder JSON. A null probe or null stream retains the original thrown error.
    const streams = /** @type {{streams?: unknown}} */ (probe).streams;
    if (!Array.isArray(streams) || streams.length !== 1) fail('AUDIO_INVALID');
    const stream = /** @type {Record<string, unknown>} */ (/** @type {unknown[]} */ (streams)[0]);
    if (stream.codec_type !== 'audio' || stream.codec_name !== type.codec
      || !Number.isInteger(stream.channels) || /** @type {number} */ (stream.channels) < 1 || /** @type {number} */ (stream.channels) > 2
      || !Number.isFinite(Number(stream.sample_rate)) || Number(stream.sample_rate) < 8000
      || Number(stream.sample_rate) > 48000) fail('UNSUPPORTED_MEDIA');
    pcm = await runDecoder(configuration.ffmpeg, ['-nostdin', '-xerror', '-err_detect', 'explode',
      ...inputOptions, '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1',
      // Recorded packet timestamps can move backwards although every sample
      // decodes correctly. Give the PCM derivative a sample-count timeline;
      // retain all input-error checks and preserve the original source bytes.
      '-af', 'asettb=1/sr,asetpts=N/SR/TB',
      '-t', '25.1', '-threads', '1', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'],
    bytes, { signal, maxOutput: limits.pcmBytes, onDiagnostic, phase: 'decode' });
    const measuredDurationMs = pcm.length / 32;
    if (pcm.length % 2 || measuredDurationMs < limits.minDurationMs || measuredDurationMs > limits.maxDurationMs) fail('AUDIO_DURATION_INVALID');
    // Android MediaRecorder wall-clock includes startup scheduling before samples.
    // Only a bounded positive WebM/Opus gap is allowed on the measured WAV path.
    // All actual sample duration limits and source integrity checks above remain strict.
    const durationDeltaMs = metadata.durationMs - measuredDurationMs;
    const durationToleranceMs = configuration.transport === 'wav' && type.format === 'webm' && stream.codec_name === 'opus' && durationDeltaMs >= 0
      ? Math.max(limits.durationToleranceMs, Math.min(250, measuredDurationMs * 0.1)) : limits.durationToleranceMs;
    if (Math.abs(durationDeltaMs) > durationToleranceMs) fail('DURATION_MISMATCH');
    const converted = configuration.transport === 'wav';
    const uploadBytes = converted ? wavFromPcm(pcm) : Buffer.from(bytes);
    return {
      bytes: uploadBytes, mimeType: converted ? 'audio/wav' : type.mimeType,
      format: converted ? 'wav' : type.format,
      evidence: Object.freeze({ sourceSha256: metadata.sourceSha256, sourceBytes: bytes.length,
        sourceMimeType: metadata.mimeType, codec: /** @type {string} */ (stream.codec_name), measuredDurationMs, durationDeltaMs, durationToleranceMs,
        converted, uploadSha256: sha256(uploadBytes), uploadBytes: uploadBytes.length,
        uploadFormat: converted ? 'wav' : type.format }),
    };
  } finally {
    probeBytes?.fill(0);
    pcm?.fill(0);
  }
}
