/** Validated domain projections. Raw IndexedDB rows remain unknown until the
 * original contract and byte-integrity checks have completed. */
export interface ObservationChecksum { algorithm: string; value: string }
export interface ObservationAttempt {
  attemptId: string; attemptSequence?: number; phase: string; startedAt: string;
  storageStatus: string; audioIntegrity: string; endReason: string | null;
  fallbackReason?: string | null; durationMs?: number; mimeType: string;
  fileExtension?: string; temporaryAudioKey?: string | null; checksum: ObservationChecksum;
  byteLength?: number; [key: string]: unknown;
}
export interface ObservationDraft {
  draftId: string; finalizeId: string; captureOrder: number; capturedAt: string;
  phase: string; currentAttemptId?: string; selectedAttemptId?: string | null;
  attempts: ObservationAttempt[]; rawText: string | null; textSource: string | null;
  errorHistory: unknown[]; [key: string]: unknown;
}
export interface ObservationRecord {
  recordId: string; finalizeId: string; sourceAttemptId: string; captureOrder: number;
  sequence: number; rawText: string; textSource: string; editedText: string | null;
  revisionHistory: unknown[]; captureAttemptHistory: { attemptId: string; temporaryAudioDisposition: string; [key: string]: unknown }[];
  [key: string]: unknown;
}
export interface ObservationAudioAsset {
  audioId: string; recordId: string; sourceAttemptId: string; storageKey: string;
  localAvailability: string; checksum: ObservationChecksum; byteLength: number;
  mimeType: string; durationMs: number; [key: string]: unknown;
}
export interface ObservationSnapshot {
  schemaVersion: string;
  session: { sessionId: string; sessionStatus: string; startedAt: string | null;
    activeCapture: ObservationDraft | null; pendingCaptures: ObservationDraft[]; [key: string]: unknown };
  records: ObservationRecord[]; audioAssets: ObservationAudioAsset[];
  configSnapshot: { maxCaptureDurationMs: number; [key: string]: unknown };
  [key: string]: unknown;
}
export interface ObservationCommand { type: string; operationId: string; [key: string]: unknown }
export interface ObservationExecution { snapshot: ObservationSnapshot; result: unknown; replayed?: boolean }
export interface ObservationCaptureIndex {
  draftId: string; finalizeId: string; captureOrder: number; capturedAt: string;
  attempts: ObservationAttempt[];
}
/** Historical formal ledgers retain only their known attempt history. Missing
 * capture metadata is intentionally not invented during a read. */
export interface ObservationCaptureView extends Omit<ObservationCaptureIndex, 'attempts'> {
  attempts: (Partial<ObservationAttempt> & { attemptId: string })[];
}
export interface ObservationService {
  listSessionIds(): Promise<string[]>;
  create(sessionId: string, context: unknown, operationId: string): Promise<ObservationExecution>;
  read(sessionId: string): Promise<ObservationSnapshot>;
  readMetadata(sessionId: string): Promise<ObservationSnapshot>;
  readAudio(sessionId: string, audioId: string): Promise<Uint8Array<ArrayBuffer>>;
  readAttemptAudio(sessionId: string, draftId: string, attemptId: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; attempt: ObservationAttempt }>;
  readCaptures(sessionId: string): Promise<{ snapshot: ObservationSnapshot; captures: ObservationCaptureView[] }>;
  readOperation(sessionId: string, operationId: string): Promise<ObservationExecution | null>;
  execute(sessionId: string, command: ObservationCommand): Promise<ObservationExecution>;
}
