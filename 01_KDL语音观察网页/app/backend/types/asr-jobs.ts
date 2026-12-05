import type { AsrIdentity, AsrMetadata, AsrOutcome } from './asr-contract.ts';
import type { AudioEvidence, ValidatedAudio } from './asr-audio.ts';
import type { AsrConfiguration, ProviderResult, ProviderTranscribe } from './asr-providers.ts';
import type { ASR_LIMITS } from '../../config/asr.mjs';

export type JobState = 'reserved' | 'queued' | 'validating' | 'processing' | 'succeeded' | 'failed' | 'cancelled';
export type JobStage = JobState | 'uploading' | 'upload-failed' | 'waiting-decoder' | 'expired';
export interface JobProgress {
  readonly sequence: number;
  readonly stage: JobStage;
  readonly elapsedMs: number;
  readonly timings: Readonly<Partial<Record<JobStage, number>>>;
  readonly inputDurationMs: number;
  readonly inputBytes: number;
  readonly measuredDurationMs: number | null;
  readonly outputCharacters: number | null;
  readonly usageDurationSeconds: number | null;
  readonly code?: string;
}
export interface JobMetric {
  sequence: number;
  created: number;
  since: number;
  stage: JobStage;
  timings: Partial<Record<JobStage, number>>;
}
export interface JobRecord {
  ticket: string;
  metadata: Readonly<AsrMetadata>;
  fingerprint: string;
  owner: string;
  clientKey: string;
  generationKey: string;
  state: JobState;
  outcome: AsrOutcome;
  expiresAt: number;
  controller: AbortController;
  metric: JobMetric;
  error?: string;
  bytes?: Buffer;
  queueTimer?: ReturnType<typeof setTimeout>;
  result?: ProviderResult;
  audioEvidence?: Readonly<AudioEvidence>;
  createdAtWall?: number;
  updatedAtWall?: number;
  expiresAtWall?: number;
}
/** Private durable record. Capabilities, credential material and audio bytes are excluded. */
export interface AsrStoredJob {
  ticket: string; metadata: Readonly<AsrMetadata>; fingerprint: string; owner: string;
  clientKey: string; generationKey: string; state: JobState; outcome: AsrOutcome;
  createdAt: number; updatedAt: number; expiresAt: number;
  error?: string; result?: ProviderResult; audioEvidence?: Readonly<AudioEvidence>;
}
export interface AsrJournal {
  readonly path: string;
  readonly held: boolean;
  readonly capacity: number;
  readAll(): AsrStoredJob[];
  /** Read the committed row, independently of any manager's pending memory. */
  readJob(ticket: string): AsrStoredJob | undefined;
  /** Synchronous transaction and exact readback precede acknowledgment. */
  write(record: AsrStoredJob): void;
  close(): void;
}
export interface AsrDrainStatus {
  durable: boolean; accepting: boolean; draining: boolean; drained: boolean;
  active: number; queued: number; pendingPersistence: number; ownerHeld: boolean; closed: boolean;
}
export interface JobSnapshot extends AsrIdentity {
  version: 'kdl.asr.v1';
  instanceId: string;
  ticket: string;
  state: JobState;
  outcome: AsrOutcome;
  automaticRetry: false;
  expiresInMs: number;
  error?: { code: string };
  audio?: Readonly<AudioEvidence>;
  result?: ProviderResult;
}
export interface JobManagerOptions {
  configuration: AsrConfiguration;
  validateAudio: (
    bytes: Buffer,
    metadata: AsrMetadata,
    configuration: AsrConfiguration,
    signal: AbortSignal,
  ) => Promise<ValidatedAudio>;
  transcribe: ProviderTranscribe;
  now?: () => number;
  limits?: { [Key in keyof typeof ASR_LIMITS]: number };
  onProgress?: (metric: Readonly<JobProgress>) => void;
  team?: boolean;
  beforeDispatch?: (owner: string) => void;
  decodeConcurrency?: number;
  journal?: AsrJournal;
  wallNow?: () => number;
}
export interface JobManager {
  readonly durable: boolean;
  instanceId: string;
  reserve(input: unknown, owner?: string): JobSnapshot;
  submit(ticket: string, bytes: Buffer): JobSnapshot;
  cancel(ticket: string): JobSnapshot;
  assertOwner(ticket: string, owner: string): void;
  uploadStarted(ticket: string): void;
  uploadFailed(ticket: string, error: unknown): void;
  query(ticket: string): JobSnapshot;
  uploadMetadata(ticket: string): Readonly<AsrMetadata>;
  stats(): { retainedJobs: number; active: number; queued: number };
  beginDrain(): AsrDrainStatus;
  drainStatus(): AsrDrainStatus;
  drain(options?: { timeoutMs?: number }): Promise<AsrDrainStatus>;
  flushPersistence(): AsrDrainStatus;
  close(): void;
}
export interface FairGateOptions {
  concurrency?: number;
  queueLength?: number;
  spacingMs?: number;
  now?: () => number;
}
export interface FairGateItem {
  owner: string;
  resolve(release: () => void): void;
  reject(error: unknown): void;
  cleanup(): void;
}
export interface FairGate {
  take(owner: string, signal?: AbortSignal, deadline?: number): Promise<() => void>;
  stats(): { active: number; pending: number };
  close(): void;
}
export type ProgressLogEvent = { stage: 'monitor-started' } | ({ entry: string } & Readonly<JobProgress>);
export interface ProgressLog {
  observer(entry: string): (metric: Readonly<JobProgress>) => void;
  close(): Promise<void>;
}
