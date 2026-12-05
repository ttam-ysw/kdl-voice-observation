import type { NativeRecordingChunk, NativeRecordingTerminal, RecordedAudio, RecordedAudioMetadata } from './recording/types.ts';

export interface CaptureJournalScope { ownerId: string; classId: string; sessionId: string }
export interface CaptureJournalBinding extends CaptureJournalScope {
  draftId: string; attemptId: string; beginOperationId: string; stageOperationId: string;
  verifyOperationId: string; cancelOperationId: string;
}
export type CaptureJournalStatus = 'recording' | 'sealed' | 'save-intent' | 'cancel-intent' | 'cancelled' | 'promoted';
export interface JournalSaveIntent { metadata: RecordedAudioMetadata; byteLength: number; sha256: string }
export interface JournalTerminal extends NativeRecordingTerminal {
  byteLength: number; sha256: string; metadata: RecordedAudioMetadata | null;
}
export interface CaptureJournalEntry {
  version: 1; key: string; binding: CaptureJournalBinding; status: CaptureJournalStatus;
  chunkCount: number; byteLength: number; lastElapsedMs: number; mimeType: string;
  terminal: JournalTerminal | null; saveIntent: JournalSaveIntent | null;
  createdAt: string; updatedAt: string; writerId: string | null; restored: boolean;
}
export interface CaptureJournalCandidate {
  entry: CaptureJournalEntry; bytes: Uint8Array<ArrayBuffer>; sha256: string;
  tailUnknown: boolean; cancelled: boolean; promoted: boolean;
}
export interface JournalChunk {
  key: string; sequence: number; bytes: Uint8Array<ArrayBuffer>; sha256: string;
  mimeType: string; elapsedMs: number;
}
export interface FormalAudioReadback {
  readOperation(sessionId: string, operationId: string): Promise<unknown>;
  readAttemptAudio(sessionId: string, draftId: string, attemptId: string): Promise<unknown>;
}
export interface CaptureJournal {
  create(binding: CaptureJournalBinding): Promise<CaptureJournalEntry>;
  /** Caller must hold the existing capture lease; this token fences late callbacks. */
  claimWriter(binding: CaptureJournalBinding, writerId: string): Promise<void>;
  appendChunk(binding: CaptureJournalBinding, chunk: Omit<JournalChunk, 'key'>, writerId: string): Promise<void>;
  seal(binding: CaptureJournalBinding, terminal: JournalTerminal, writerId: string): Promise<CaptureJournalEntry>;
  freezeSaveIntent(binding: CaptureJournalBinding, intent: JournalSaveIntent): Promise<void>;
  markRestoreIntent(binding: CaptureJournalBinding): Promise<void>;
  requestCancel(binding: CaptureJournalBinding): Promise<void>;
  markCancelled(binding: CaptureJournalBinding, formal: Pick<FormalAudioReadback, 'readOperation'>): Promise<void>;
  markPromoted(binding: CaptureJournalBinding, formal: FormalAudioReadback): Promise<void>;
  readCandidate(binding: CaptureJournalBinding): Promise<CaptureJournalCandidate>;
  list(scope: CaptureJournalScope): Promise<CaptureJournalEntry[]>;
  exportPrivate(binding: CaptureJournalBinding): Promise<Blob>;
  close(): void;
}
export interface CaptureJournalWriter {
  enqueue(chunk: NativeRecordingChunk): void;
  drain(): Promise<void>;
  retryPending(): Promise<void>;
  seal(result: RecordedAudio, terminal: NativeRecordingTerminal): Promise<CaptureJournalCandidate>;
  readonly pendingCount: number;
  readonly fault: unknown;
  /** Includes only retained unconfirmed bytes, for a private rescue before closing. */
  pendingBlobs(): readonly NativeRecordingChunk[];
}
