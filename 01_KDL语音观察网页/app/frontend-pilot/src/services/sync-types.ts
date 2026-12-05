import type { ObservationService, ObservationSnapshot } from './observation-types.ts';
import type { InterviewSession, InterviewStore, InterviewIdentity } from './interview-types.ts';
import type { FullInterview } from '../interview-types.ts';
import type { TranscriptionTaskStore } from './transcription-types.ts';

export interface SyncControl { isCurrent?: () => boolean; locks?: Pick<LockManager, 'request'> | null }
export interface SyncIssue { id: string; code: string; message: string }
export interface MaterialSource {
  localSessionId: string; draftId: string; attemptId: string; finalizeId: string; sequence: number; capturedAt: string;
  durationMs: number; audio: { sha256: string; byteLength: number; mimeType: string };
}
export interface MaterialItem { id: string; deviceId: string; studentIds: string[]; source: MaterialSource;
  firstTranscript: { text: string; textSource: string } | null; awaitingTranscript: boolean }
export interface MaterialReceipt extends Omit<MaterialItem, 'awaitingTranscript'> { classId: string; authorId: string; version: number; audioReady: boolean }
export interface MaterialProjection { items: MaterialItem[]; issues: SyncIssue[]; awaitingLocalCount: number }
export interface MaterialSyncState { scope: 'local_saved_materials'; known: boolean; busy: boolean; stopped: boolean;
  totalCount: number | null; pendingCount: number | null; syncedCount: number; waitingTranscriptCount: number | null;
  awaitingLocalCount: number | null; error: string; issues: SyncIssue[]; lastSyncedAt: string | null;
  serverConfirmationPendingCount?: number; serverConfirmationError?: string }
export interface MaterialSyncOptions extends SyncControl {
  classId: string; memberId: string; sessionId: string; deviceId: string;
  runtime: { data: Pick<ObservationService, 'readCaptures' | 'readAttemptAudio'> & Partial<Pick<ObservationService, 'readOperation' | 'execute'>>; tasks?: TranscriptionTaskStore };
  readContexts(): Promise<unknown[]>; getCsrfToken(): string | Promise<string>;
  fetcher?: typeof fetch; onChange?: (value: MaterialSyncState) => void; timeoutMs?: number;
}
export interface InterviewOperationEffect { field: 'outline' | 'text' | 'identity' | 'evidence'; local: string; key?: string; turnId?: string }
export interface InterviewSyncOperation { operationId: string; action: string; payload: Record<string, unknown>; effect: InterviewOperationEffect | null; done: boolean }
export interface InterviewSyncJournal { operations: Record<string, InterviewSyncOperation>; baselines: Record<string, { local: string; remote: string }>;
  segmentCaptures: Record<string, { captureId: string; startedAt: string }>; remoteId?: string; deviceId?: string;
  localSessionId?: string; error?: string; lastSyncedAt?: string; syncedChunkCount?: number; syncedStatus?: string; syncedDocumentHash?: string;
  [key: string]: unknown;
}
export interface SyncInterview extends InterviewSession { onlineSync?: InterviewSyncJournal }
export type SyncInterviewStore = Pick<InterviewStore, 'get' | 'getMetadata' | 'updateSession' | 'getChunks'> & { scope?: string };
export interface SyncRemoteInterview extends FullInterview { deviceId: string; lastSequence: number | null; speakerBindings?: Record<string, InterviewIdentity | null>;
  chunks: (FullInterview['chunks'][number] & { capturedAt: string; durationMethod: string })[] }
export interface InterviewSyncOptions extends SyncControl { classId: string; memberId: string; deviceId: string; localSessionId?: string;
  getCsrfToken(): string | Promise<string>; fetcher?: typeof fetch; timeoutMs?: number }
export interface InterviewSyncResult { session: SyncInterview; interview?: SyncRemoteInterview; pendingCount?: number; syncedChunkCount?: number; notStarted?: boolean }
export interface FusionBinding { enabled: boolean; classId: string; localSessionId: string; contextVersion: string; ruleHash: string; dataClass: 'fictional' }
export interface FusionSourceEvent { protocol: string; event_id: string; class_id: string; local_session_id: string; record_id: string;
  source_revision: number; revision_ids: string[]; capture_order: number; captured_at: string; source_kind: string;
  effective_text: string; text_sha256: string; original_text_sha256: string; revoked: boolean; context_version: string; rule_hash: string; data_class: string }
export interface FusionSyncOptions extends SyncControl {
  observation: Pick<ObservationService, 'read'>;
  derived: { readBinding(id: string): Promise<FusionBinding | null>; putBinding(binding: FusionBinding): Promise<boolean>;
    setEnabled(id: string, enabled: boolean): Promise<FusionBinding>; acknowledged(ids: string[]): Promise<Set<string>>;
    acknowledge(sessionId: string, classId: string, ids: string[]): Promise<unknown> };
  transport: { postRecordEvents(input: { classId: string; events: FusionSourceEvent[] }): Promise<unknown> };
  batchSize?: number;
}
export type FusionObservation = ObservationSnapshot;
export const syncObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const syncError = (code: string, message: string, status?: number) => Object.assign(new Error(message), { code, status });
export const syncMessage = (error: unknown, fallback: string): string => error instanceof Error ? error.message : fallback;
export const syncCode = (error: unknown, fallback: string): string => syncObject(error) && typeof error.code === 'string' ? error.code : fallback;

// Data delivery has its own owner. It never borrows the microphone or capture
// writer lease, and another tab cannot steal an in-flight delivery operation.
const tails = new Map<string, Promise<unknown>>();
export function withSyncOwner<T>(scope: string, control: SyncControl, current: () => void, action: () => Promise<T>): Promise<T> {
  const prior = tails.get(scope) ?? Promise.resolve();
  const task = prior.catch(() => {}).then(async () => {
    current(); const manager = control.locks === undefined ? globalThis.navigator?.locks : control.locks;
    if (!manager?.request) throw syncError('SYNC_LOCKS_UNAVAILABLE', '当前浏览器无法核对同步占用，原音与文字保持保存在本机。');
    return manager.request('kdl-sync-v1:' + scope, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) throw syncError('SYNC_OWNED', '材料正在另一页面同步，请稍后核对，原始资料仍在本机。');
      current(); return action();
    });
  });
  tails.set(scope, task);
  void task.finally(() => { if (tails.get(scope) === task) tails.delete(scope); }).catch(() => {});
  return task;
}
