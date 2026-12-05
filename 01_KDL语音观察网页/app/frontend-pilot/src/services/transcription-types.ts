import type { ObservationCommand, ObservationDraft, ObservationService, ObservationSnapshot } from './observation-types.ts';

/** Browser-only protocol values. Page grants and cookies never enter the task journal. */
export interface TranscriptionMetadata {
  version: 'kdl.asr.v1'; instanceId: string; sessionId: string; draftId: string;
  sourceAttemptId: string; asrJobId: string; retryNumber: number; expectedAsrGeneration: number;
  sourceSha256: string; mimeType: string; durationMs: number; byteLength: number;
  captureState: 'saved-valid'; stopReason: 'user-release' | 'segment-boundary';
}
export interface TranscriptionRef { draftId: string; attemptId?: string }
export interface TranscriptionTask {
  id: string; draftId: string; attemptId: string; generation: number; state: string;
  retryNumber?: number; grantId?: string; ticket?: string;
  /** Some original version-one rows contain only identity metadata. Preserve them. */
  metadata?: Partial<TranscriptionMetadata>;
  command?: ObservationCommand; failureCommand?: ObservationCommand; error?: string;
  [key: string]: unknown;
}
export interface TranscriptionTaskRow { sessionId: string; revision: number; tasks: TranscriptionTask[]; [key: string]: unknown }
export interface TranscriptionTaskStore {
  read(sessionId: string): Promise<TranscriptionTaskRow>;
  write(row: TranscriptionTaskRow, expectedRevision: number): Promise<boolean>;
  close?(): void;
}
export interface TranscriptionAccess {
  ready: boolean; durable?: boolean; instanceId?: string; grantId?: string; pageNonce?: string; [key: string]: unknown;
}
/** Network replies remain unknown until their launch identity has been checked. */
export interface TranscriptionClient {
  connect(sessionId: string, createdAt: string | null): Promise<TranscriptionAccess>;
  reserve(metadata: TranscriptionMetadata): Promise<unknown>;
  upload(ticket: string, bytes: Uint8Array<ArrayBuffer>, mimeType: string): Promise<unknown>;
  query(ticket: string): Promise<unknown>;
  recover(ticket: string, metadata: Partial<TranscriptionMetadata>): Promise<unknown>;
  cancel(ticket: string): Promise<unknown>;
}
export type TranscriptionDataPort = Pick<ObservationService, 'read' | 'execute' | 'readOperation' | 'readAttemptAudio'>;
export interface TranscriptionCoordinatorOptions {
  data: TranscriptionDataPort; tasks: TranscriptionTaskStore; client: TranscriptionClient; sessionId: string;
  isOwner?(): boolean; onChange?(): void; pollMs?: number; pollLimit?: number;
  canSubmit?(ref: TranscriptionRef): boolean;
}
export interface TranscriptionView {
  snapshot: ObservationSnapshot | null; tasks: TranscriptionTask[]; ready: boolean;
  fault: boolean; busy: boolean; message: string; running: number; draining: boolean;
}
export interface TranscriptionCoordinator {
  confirmLocalFirstTexts(): Promise<{ scope: 'browser-local-saved'; serverMaterialSaved: false; operationIds: string[] }>;
  start(): Promise<void>; observe(value: ObservationSnapshot): Promise<void>; refresh(): Promise<ObservationSnapshot>;
  retry(draftId: string, confirmed?: boolean): Promise<void>;
  manual(draftId: string, text: string, confirmed?: boolean): Promise<void>;
  stopOld(draftId: string): Promise<ObservationDraft>;
  reconnect(): Promise<void> | undefined; query(draftId: string): void;
  readonly view: TranscriptionView; subscribe(fn: () => void): () => void;
  idle(): Promise<void>; drain(): Promise<void>; destroy(): void;
}
