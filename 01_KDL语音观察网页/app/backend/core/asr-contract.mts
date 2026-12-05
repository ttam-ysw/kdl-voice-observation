import { createHash } from 'node:crypto';
import { ASR_LIMITS } from '../../config/asr.mjs';
export const CONTRACT_VERSION = 'kdl.asr.v1';

export const MIME_TYPES = Object.freeze({
    'audio/webm;codecs=opus': { format: 'webm', demuxer: 'matroska', codec: 'opus' },
    'audio/webm': { format: 'webm', demuxer: 'matroska', codec: 'opus' },
    'audio/ogg;codecs=opus': { format: 'ogg', demuxer: 'ogg', codec: 'opus' },
    'audio/ogg': { format: 'ogg', demuxer: 'ogg', codec: 'opus' },
    'audio/mp4': { format: 'mp4', demuxer: 'mov', codec: 'aac' },
    'audio/mp4;codecs=mp4a.40.2': { format: 'mp4', demuxer: 'mov', codec: 'aac' },
    'audio/m4a': { format: 'mp4', demuxer: 'mov', codec: 'aac' },
    'audio/x-m4a': { format: 'mp4', demuxer: 'mov', codec: 'aac' },
    'audio/wav': { format: 'wav', demuxer: 'wav', codec: 'pcm_s16le' },
}) satisfies Record<string, import("../types/asr-contract.ts").AudioFormatDescriptor>;
// Accept MIME syntax variants of the existing audio whitelist. Keep the source
// declaration unchanged in metadata; the decoder still verifies container/codec.

export function audioType(value: unknown): import("../types/asr-contract.ts").AudioDescriptor | null {
    if (typeof value !== 'string' || value.length > 128)
        return null;
    if (value === 'audio/wav') return { ...MIME_TYPES['audio/wav'], mimeType: 'audio/wav' };
    const match = /^(audio\/(?:webm|ogg|mp4|m4a|x-m4a))(?:[ \t]*;[ \t]*codecs[ \t]*=[ \t]*(?:"([A-Za-z0-9.]+)"|([A-Za-z0-9.]+)))?$/i.exec(value);
    if (!match || match[0] !== value)
        return null;
    // The unchanged regex restricts the base to these five whitelisted MIME names.
    const base =  match[1]!.toLowerCase() as import("../types/asr-contract.ts").BaseAudioMime, codec = match[2] ?? match[3];
    const expected = ['audio/webm', 'audio/ogg'].includes(base) ? 'opus' : 'mp4a.40.2';
    if (codec !== undefined && codec !== expected)
        return null;
    const descriptor = MIME_TYPES[base];
    return descriptor ? { ...descriptor, mimeType: base } : null;
}
const errors = {
    INVALID_REQUEST: 400, INVALID_JSON: 400, INVALID_HEADERS: 400, HASH_MISMATCH: 422,
    LOCAL_HOST_REQUIRED: 403, CROSS_ORIGIN_NOT_ALLOWED: 403, UNAUTHORIZED: 401,
    ASR_DISABLED: 503, CREDENTIALS_NOT_READY: 503, CONFIGURATION_INVALID: 503, DECODER_NOT_READY: 503,
    HOTWORDS_INVALID: 503, HOTWORDS_REMOTE_NOT_READY: 503,
    TOO_LARGE: 413, LENGTH_REQUIRED: 411, UNSUPPORTED_MEDIA: 415, UNSUPPORTED_METHOD: 405,
    NOT_FOUND: 404, INSTANCE_CHANGED: 409, IDENTITY_CONFLICT: 409, JOB_UNKNOWN_OR_EXPIRED: 410,
    CAPACITY_REACHED: 429, BUSY: 429, REQUEST_TIMEOUT: 408, CLIENT_DISCONNECTED: 400,
    AUDIO_INVALID: 422, AUDIO_DURATION_INVALID: 422, DURATION_MISMATCH: 422, AUDIO_LIMIT: 422,
    DECODER_FAILED: 503, DECODER_TIMEOUT: 422, CANCELLED: 409, QUEUE_TIMEOUT: 503,
    UPSTREAM_TIMEOUT: 504, UPSTREAM_NETWORK: 502, UPSTREAM_AUTH: 502, UPSTREAM_RATE_LIMIT: 429,
    UPSTREAM_ERROR: 502, UPSTREAM_REDIRECT: 502, UPSTREAM_TOO_LARGE: 502,
    UPSTREAM_INVALID: 502, UPSTREAM_EMPTY: 502, UPSTREAM_NOT_FINAL: 502, SENSITIVE_RESPONSE: 502,
    INTERNAL_ERROR: 500,
};
export class AsrError extends Error {
    declare readonly code: keyof typeof errors;
    declare readonly status: number;
    declare readonly outcome: import('../types/asr-contract.ts').AsrOutcome;
    constructor(code: string, outcome: string = 'not_sent') {
        const safeCode = Object.hasOwn(errors, code) ?  code as keyof typeof errors : 'INTERNAL_ERROR';
        super(safeCode);
        this.code = safeCode;
        this.status = errors[safeCode];
        this.outcome = ['not_sent', 'unknown', 'responded'].includes(outcome)
            ?  outcome as import("../types/asr-contract.ts").AsrOutcome : 'unknown';
    }
}

export function safeError(error: unknown, outcome: string = 'not_sent'): AsrError {
    return error instanceof AsrError ? error : new AsrError('INTERNAL_ERROR', outcome);
}

export function fail(code: string, outcome?: string): never { throw new AsrError(code, outcome); }

export const sha256 = (bytes: import("node:crypto").BinaryLike): string => createHash('sha256').update(bytes).digest('hex');
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
export const ticketPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fields = ['version', 'instanceId', 'sessionId', 'draftId', 'sourceAttemptId', 'asrJobId',
    'retryNumber', 'expectedAsrGeneration', 'sourceSha256', 'mimeType', 'durationMs', 'byteLength',
    'captureState', 'stopReason'];

function validateIdentifiers(input: Record<string, unknown>): asserts input is Record<string, unknown> & Pick<import("../types/asr-contract.ts").AsrMetadata, "sessionId" | "draftId" | "sourceAttemptId" | "asrJobId"> {
    for (const field of ['sessionId', 'draftId', 'sourceAttemptId', 'asrJobId']) {
        if (typeof input[field] !== 'string' || !idPattern.test(input[field]))
            fail('INVALID_REQUEST');
    }
}

function validateCounters(input: Record<string, unknown>): asserts input is Record<string, unknown> & Pick<import("../types/asr-contract.ts").AsrMetadata, "retryNumber" | "expectedAsrGeneration"> {
    for (const field of ['retryNumber', 'expectedAsrGeneration']) {
        const value = input[field];
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1000000)
            fail('INVALID_REQUEST');
    }
}

export function validateMetadata(input: unknown, instanceId: string): Readonly<import("../types/asr-contract.ts").AsrMetadata> {
    if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).length !== fields.length || fields.some((key) => !Object.hasOwn(input, key)))
        fail('INVALID_REQUEST');
    // This cast permits property inspection only; every value is still unknown.
    const record =  input as Record<string, unknown>;
    const version = record.version;
    if (version !== CONTRACT_VERSION)
        fail('INVALID_REQUEST');
    const suppliedInstanceId = record.instanceId;
    if (suppliedInstanceId !== instanceId)
        fail('INSTANCE_CHANGED');
    validateIdentifiers(record);
    validateCounters(record);
    const sourceSha256 = record.sourceSha256;
    // RegExp.test deliberately retains its original JavaScript coercion before
    // the separate typeof check; this cast does not validate the source value.
    if (!/^[a-f0-9]{64}$/.test(sourceSha256 as string) || typeof sourceSha256 !== 'string')
        fail('INVALID_REQUEST');
    const mimeType = record.mimeType;
    if (!audioType(mimeType))
        fail('UNSUPPORTED_MEDIA');
    const byteLength = record.byteLength;
    if (typeof byteLength !== 'number' || !Number.isSafeInteger(byteLength) || byteLength < 16 || byteLength > ASR_LIMITS.audioBytes)
        fail('TOO_LARGE');
    const durationMs = record.durationMs;
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < ASR_LIMITS.minDurationMs
        || durationMs > ASR_LIMITS.maxDurationMs)
        fail('AUDIO_DURATION_INVALID');
    const captureState = record.captureState;
    if (captureState !== 'saved-valid')
        fail('INVALID_REQUEST');
    const stopReason = record.stopReason;
    if (stopReason !== 'user-release' && stopReason !== 'segment-boundary')
        fail('INVALID_REQUEST');
    if (stopReason === 'segment-boundary' && mimeType !== 'audio/wav') fail('UNSUPPORTED_MEDIA');
    // The same 14 fields in the same order, after all existing checks succeed.
    // audioType accepts only strings but preserves the original MIME declaration.
    return Object.freeze({ version, instanceId: suppliedInstanceId, sessionId: record.sessionId,
        draftId: record.draftId, sourceAttemptId: record.sourceAttemptId, asrJobId: record.asrJobId,
        retryNumber: record.retryNumber, expectedAsrGeneration: record.expectedAsrGeneration,
        sourceSha256, mimeType: mimeType as string, durationMs, byteLength, captureState, stopReason });
}

export function identity(metadata: import("../types/asr-contract.ts").AsrIdentity): import("../types/asr-contract.ts").AsrIdentity {
    return { sessionId: metadata.sessionId, draftId: metadata.draftId, sourceAttemptId: metadata.sourceAttemptId,
        asrJobId: metadata.asrJobId, retryNumber: metadata.retryNumber,
        expectedAsrGeneration: metadata.expectedAsrGeneration, sourceSha256: metadata.sourceSha256 };
}

export function generationKey(metadata: import("../types/asr-contract.ts").AsrGeneration): string {
    return JSON.stringify([metadata.sessionId, metadata.draftId, metadata.sourceAttemptId, metadata.expectedAsrGeneration]);
}
// Never rewrite a transcript to hide a leaked credential: reject the entire response.

export function containsSecret(value: unknown, secrets: ReadonlyArray<string | null | undefined>): boolean {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    // Preserve the existing TypeError for an unserializable top-level value and
    // a non-empty secret, rather than interpreting an undefined serialization as safe.
    return secrets.some((secret) => secret &&  (text as string).includes(secret));
}
