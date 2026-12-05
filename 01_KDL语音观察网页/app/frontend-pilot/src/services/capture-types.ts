import type { AudioRecorder, PreparedMicrophone, RecordedAudioMetadata, RecordingEndReason } from './recording/types.ts';
import type { CaptureJournal, CaptureJournalScope } from './capture-journal-types.ts';
import type { MediaOwner } from './media-ownership.ts';

export interface CaptureRef { draftId: string; attemptId: string }
/** This is the validated observation-service port, never raw IndexedDB or network JSON. */
export interface CaptureDomainAttempt {
  attemptId: string; startedAt: string; phase: string; storageStatus: string;
  durationMs?: number; audioIntegrity: string; endReason: string | null; fallbackReason?: string | null;
  temporaryAudioKey?: string | null; mimeType: string;
}
export interface CaptureDomainDraft {
  draftId: string; captureOrder: number; capturedAt: string; phase: string;
  currentAttemptId?: string; selectedAttemptId?: string | null; attempts: CaptureDomainAttempt[];
}
/** Formal historical rows intentionally retain partial attempt metadata. This
 * projection is only rendered; it is never accepted as a domain write. */
export type CaptureDisplayAttempt = Pick<CaptureDomainAttempt, 'attemptId'> & Partial<Omit<CaptureDomainAttempt, 'attemptId'>>;
export interface CaptureDisplayDraft { draftId: string; captureOrder: number; capturedAt: string; attempts: CaptureDisplayAttempt[] }
export interface CaptureDomainSnapshot {
  session: { sessionStatus: string; pendingCaptures: CaptureDomainDraft[]; activeCapture: CaptureDomainDraft | null };
  configSnapshot: { maxCaptureDurationMs: number };
}
export interface CaptureCommand {
  type: string; operationId: string; draftId?: string; attemptId?: string;
  bytes?: Uint8Array<ArrayBuffer>; metadata?: RecordedAudioMetadata; endReason?: string;
}
export interface CaptureExecution { snapshot: CaptureDomainSnapshot; result: unknown }
export interface CaptureDataPort {
  read(sessionId: string): Promise<CaptureDomainSnapshot>;
  readMetadata?(sessionId: string): Promise<CaptureDomainSnapshot>;
  execute(sessionId: string, command: CaptureCommand): Promise<CaptureExecution>;
  readOperation(sessionId: string, operationId: string): Promise<CaptureExecution | null>;
  readAttemptAudio(sessionId: string, draftId: string, attemptId: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; attempt: { mimeType: string } }>;
}
export interface CaptureLease { readonly held: boolean; acquire(): Promise<boolean>; release(): Promise<void> }
export type CaptureAttemptStatus = 'verifying' | 'unplayable' | 'max-duration' | 'short' | 'interrupted' | 'pending' | 'recording' | 'unavailable' | 'saving' | 'unconfirmed';
export interface CaptureAttemptView {
  id: string; capturedAt: number; startedAt: number; durationMs: number;
  status: CaptureAttemptStatus; hasAudio: boolean; playable: boolean; reason?: string | null;
}
export interface CaptureView { id: string; captureOrder: number; capturedAt: number; attempts: CaptureAttemptView[] }
export interface CaptureRecoveryView {
  key: string; draftId: string; attemptId: string; chunkCount: number; byteLength: number; durationMs: number;
  integrity: 'complete' | 'partial' | 'unplayable' | 'unknown'; tailUnknown: boolean; cancelPending: boolean; promoted: boolean;
  status: 'available' | 'cancel-pending' | 'damaged' | 'promoted'; message: string;
  cancelable: boolean;
}
export interface CaptureState {
  readiness: string; occupancy: 'free' | 'unknown' | 'other'; occupancyMessage?: string;
  storageFault: boolean; recovering: boolean; ended: boolean; captures: CaptureView[];
  activeId: string | null; selectedId: string | null;
  playback: { attemptId: string; status: 'loading' | 'paused' | 'playing' | 'failed'; progress: number } | null;
  /** Includes pending acquisition and release, not just audible playback. */
  playbackBusy: boolean;
  starting: boolean; message: string; sessionBusy: boolean; captureUnconfirmed: boolean; cancelPending: boolean;
  recoveryCandidates: CaptureRecoveryView[];
}
export interface CaptureEmitOptions { settled?: boolean; clock?: boolean; revealLatest?: boolean; playback?: boolean }
export interface CapturePolicy {
  instantCancel?: boolean; recoverCommand?: string;
  captureItems?(value: CaptureDomainSnapshot): CaptureDisplayDraft[];
  canOperate?(): boolean; isResolved?(capture: CaptureView): boolean; canRerecord?(capture: CaptureView): boolean;
  onSnapshot?(value: CaptureDomainSnapshot): void; onInterrupt?(reason: RecordingEndReason): void;
}
export type CaptureRecorder = Omit<AudioRecorder, 'prepare'> & {
  prepare(isCurrent?: () => boolean, checking?: () => void): ReturnType<PreparedMicrophone['prepare']>;
} & Partial<Pick<PreparedMicrophone, 'isPrepared' | 'release' | 'mediaOwner' | 'setCaptureBusy'>>;
export interface CaptureControllerOptions {
  data: CaptureDataPort; sessionId: string; recorder?: CaptureRecorder; lock?: CaptureLease; playbackLock?: CaptureLease;
  onSessionEnded?: () => void; policy?: CapturePolicy; scope?: CaptureJournalScope; journal?: CaptureJournal;
  mediaOwner?: MediaOwner;
}
