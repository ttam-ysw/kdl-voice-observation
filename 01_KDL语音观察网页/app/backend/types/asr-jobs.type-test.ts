import type { createJobManager } from '../asr/jobs.mjs';
import type { createFairGate } from '../asr/fair-gate.mjs';
import type { createProgressLog } from '../asr/progress-log.mjs';
import type { AsrOutcome } from './asr-contract.ts';
import type { ProviderResult } from './asr-providers.ts';

type Assert<T extends true> = T;
type Assignable<From, To> = [From] extends [To] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsTyped<T> = IsAny<T> extends true ? false : true;
type ActualManager = ReturnType<typeof createJobManager>;
type ActualSnapshot = ReturnType<ActualManager['query']>;
type ActualOptions = Parameters<typeof createJobManager>[0];
type ActualProgress = Parameters<NonNullable<ActualOptions['onProgress']>>[0];
type ActualGate = ReturnType<typeof createFairGate>;
type ActualProgressLog = ReturnType<typeof createProgressLog>;

export type SnapshotIsTyped = Assert<IsTyped<ActualSnapshot>>;
export type SnapshotStateIsTyped = Assert<IsTyped<ActualSnapshot['state']>>;
export type OutcomeIsTyped = Assert<IsTyped<ActualSnapshot['outcome']>>;
export type ProviderResultIsTyped = Assert<IsTyped<NonNullable<ActualSnapshot['result']>>>;
export type AudioEvidenceIsTyped = Assert<IsTyped<NonNullable<ActualSnapshot['audio']>>>;
export type MetadataInputRemainsUnknown = Assert<Assignable<unknown, Parameters<ActualManager['reserve']>[0]>>;
export type MetadataInputIsTyped = Assert<IsTyped<Parameters<ActualManager['reserve']>[0]>>;
export type ProgressIsTyped = Assert<IsTyped<ActualProgress>>;
export type GateReleaseIsTyped = Assert<IsTyped<Awaited<ReturnType<ActualGate['take']>>>>;
export type ProgressLogFlushes = Assert<Assignable<ReturnType<ActualProgressLog['close']>, Promise<void>>>;
export type SnapshotPreservesOutcomes = Assert<Assignable<AsrOutcome, ActualSnapshot['outcome']>>;

// @ts-expect-error An uncertain upstream outcome must not become a successful response.
export type UnknownIsNotResponded = Assert<Assignable<'unknown', 'responded' & ActualSnapshot['outcome']>>;
// @ts-expect-error A retained snapshot can have no completed transcript.
export type ReservedIsNotCompleted = Assert<Assignable<ActualSnapshot['result'], ProviderResult>>;
// @ts-expect-error Declared/source duration is not a measured duration before validation.
export type UnmeasuredDurationIsNotZero = Assert<Assignable<ActualProgress['measuredDurationMs'], number>>;
// @ts-expect-error ASR uploads retain raw bytes, rather than a JSON string.
export type JsonUploadRejected = Assert<Assignable<string, Parameters<ActualManager['submit']>[1]>>;
// @ts-expect-error The manager never asks for an automatic paid retry.
export type AutomaticRetryRejected = Assert<Assignable<true, ActualSnapshot['automaticRetry']>>;
// @ts-expect-error Diagnostic metrics do not carry transcript text.
export type TranscriptIsNotMetric = ActualProgress['text'];
