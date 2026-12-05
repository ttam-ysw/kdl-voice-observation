import type { ObservationRepository } from './observation-repository.ts';
import type { ObservationSnapshot, ObservationRecord, ObservationAudioAsset, ObservationChecksum } from './observation-types.ts';
import { checkSnapshot } from '../../../data/contract.mjs';
import { requireState as need } from '../../../data/value.mjs';

export type ExportChecksum = ObservationChecksum;
export interface ExportRevision { action: string; occurredAt: string; beforeText?: string; afterText?: string; [key: string]: unknown }
export interface ExportRecord extends ObservationRecord {
  audioId: string | null; capturedAt: string; revoked: boolean; manualEntryReason: string | null;
  audioEvidenceStatus: string; reviewReasons: string[]; revisionHistory: ExportRevision[];
}
export interface ExportAudioAsset extends ObservationAudioAsset { fileExtension: string; exportedFileName?: string }
export type ExportedAudioAsset = Pick<ExportAudioAsset, 'audioId' | 'recordId' | 'sourceAttemptId' | 'mimeType' | 'fileExtension' | 'byteLength' | 'durationMs' | 'checksum'> & { exportedFileName: string };
export interface AudioInventoryItem { recordId: string; audioId: string | null; expectedFileName: string | null; evidenceStatus: string }
export interface ExportBatch { exportSetId: string; ledgerSnapshotId: string }
export interface ExportManifest extends ExportBatch { snapshotCreatedAt: string; audioInventory: AudioInventoryItem[] }
export interface ExportDelivery { deliveryStatus: string; fileName: string | null; contains: string[]; createdAt: string | null; deliveredAt: string | null }
export interface ExportHistory extends ExportBatch { ledgerDeliveredAt: string | null; audioDeliveredAt: string | null; userConfirmedAt: string | null }
export interface ExportRuntime { localOnly: boolean; exportSetId: string; status: string; ledger: ExportDelivery; audio: ExportDelivery; history: ExportHistory[] }
export interface ExportSnapshot extends ObservationSnapshot {
  errorCatalogVersion: string;
  observationContext: { observer: string; observationTarget: string; [key: string]: unknown };
  session: ObservationSnapshot['session'] & { contextLockedAt: string | null; endedAt: string | null; errorHistory: unknown[];
    endEligibility: { canEnd: boolean; pendingItems: unknown[] }; activeIssues: unknown[] };
  records: ExportRecord[]; audioAssets: ExportAudioAsset[];
  exportManifest?: ExportManifest; exportRuntime?: ExportRuntime;
  retentionRuntime?: { exportConfirmation: { status: string; exportSetId: string | null; confirmedAt: string | null; confirmationMethod: string | null };
    cleanupReminderAt: string; [key: string]: unknown };
}
export interface ExportLedger {
  protocolVersion: string; schemaVersion: string; errorCatalogVersion: string;
  observationContext: ExportSnapshot['observationContext']; configSnapshot: ExportSnapshot['configSnapshot'];
  session: Pick<ExportSnapshot['session'], 'sessionId' | 'sessionStatus' | 'contextLockedAt' | 'startedAt' | 'endedAt' | 'errorHistory'>;
  records: ExportRecord[]; audioAssets: ExportedAudioAsset[]; exportManifest: ExportManifest;
}
export interface ExportMember { name?: string; key: string; byteLength: number; checksum: ExportChecksum }
export interface LedgerExportMeta extends ExportBatch {
  schemaVersion: string; operationId: string; snapshotCreatedAt: string; fileName: string; stage: string;
  failureCode: string | null; sourceSnapshotChecksum: ExportChecksum; manifest: ExportManifest;
  runtime: ExportRuntime; members: ExportMember[]; archive: ExportMember | null; updatedAt: string;
}
export interface AudioExportMeta extends ExportBatch {
  schemaVersion: string; operationId: string; fileName: string; sourceSnapshotChecksum: ExportChecksum;
  createdAt: string; updatedAt: string; stage: string; index: ExportMember | null; archive: ExportMember | null;
  packageComplete: boolean | null; missingCount: number | null; failureCode: string | null; history: ExportHistory[];
}
export interface ConfirmationMeta extends ExportBatch {
  schemaVersion: string; operationId: string; confirmationMethod: string; confirmedAt: string; cleanupReminderAt: string; history: ExportHistory[];
}
export interface CleanupObject { key: string; byteLength: number; checksum: ExportChecksum }
export interface CleanupBatch extends ExportBatch { confirmedAt: string }
export interface CleanupMeta { schemaVersion: string; status: string; operationId: string; confirmationMethod: string; deletedAt: string; batch: CleanupBatch; objects: CleanupObject[]; totalBytes: number }
export interface ExportReceipt { operationId: string; fingerprint: ExportChecksum; result: unknown }
export interface ExportEnvelope {
  sessionId: string; version: number; snapshot: ExportSnapshot; receipts: ExportReceipt[];
  ledgerExport?: LedgerExportMeta; audioExport?: AudioExportMeta; exportConfirmation?: ConfirmationMeta; audioCleanup?: CleanupMeta;
  [key: string]: unknown;
}
export interface ExportBinaryRow { key: string; sessionId: string; bytes: Uint8Array<ArrayBuffer>; checksum: ExportChecksum }
export type LedgerExportStore = Pick<ObservationRepository, 'readEnvelope' | 'readBytes' | 'commit'>;
export type AudioExportStore = LedgerExportStore & Pick<ObservationRepository, 'read'>;
export type CleanupExportStore = AudioExportStore & Pick<ObservationRepository, 'commitAudioCleanup' | 'listSessionIds'>;
export interface ExportServiceOptions { now?: () => string; retries?: number }
export interface ExportState {
  phase: string; operationId?: string | null; exportSetId?: string | null; ledgerSnapshotId?: string; fileName?: string | null;
  recovered?: boolean; conflict?: boolean; version?: number; failureCode?: string | null; blockedCode?: string;
  packageComplete?: boolean | null; missingCount?: number | null; reminderStatus?: string; confirmedAt?: string | null;
  cleanupReminderAt?: string; deletedAt?: string; planHash?: string; error?: string;
  [key: string]: unknown;
}
export interface LedgerArchive extends ExportState { archiveBytes: Uint8Array<ArrayBuffer>; textBytes: Uint8Array<ArrayBuffer>; jsonBytes: Uint8Array<ArrayBuffer>; ledger: ExportLedger }
export interface AudioIndexItem { recordId: string; audioId: string | null; expectedFileName: string | null; inclusion: string; byteLength: number | null; checksum: ExportChecksum | null; revoked: boolean }
export interface AudioIndex extends ExportBatch { protocolVersion: string; sessionId: string; ledgerFiles: Record<string, ExportChecksum>; packageComplete: boolean; items: AudioIndexItem[] }
export interface AudioArchive extends ExportState { indexBytes: Uint8Array<ArrayBuffer>; archiveBytes: Uint8Array<ArrayBuffer>; index: AudioIndex }
export interface CleanupPlan extends ExportState { phase: 'ready'; batch: CleanupBatch; objects: CleanupObject[]; totalBytes: number; planHash: string }
export type CleanupDeleted = ExportState & CleanupMeta & { phase: 'deleted' };
export interface ZipMember { name: string; bytes: Uint8Array<ArrayBuffer> }
export type LedgerExportService = ReturnType<typeof import('./ledger-export.ts').createLedgerExportService>;
export type AudioExportService = ReturnType<typeof import('./audio-export.ts').createAudioExportService>;
export type ExportConfirmationService = ReturnType<typeof import('./export-confirmation.ts').createExportConfirmationService>;
export type AudioCleanupService = ReturnType<typeof import('./audio-cleanup.ts').createAudioCleanupService>;
export function exportErrorCode(error: unknown): string | undefined { return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined; }
export function exportErrorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
/** Validates the envelope header and domain snapshot. Each service additionally
 * validates its own persisted export metadata and every requested byte/hash. */
export function checkExportEnvelope(value: unknown, id?: string): asserts value is ExportEnvelope {
  const v = value as Partial<ExportEnvelope> | null;
  need(v && typeof v === 'object' && Number.isInteger(v.version) && Number(v.version) > 0 && Array.isArray(v.receipts)
    && new Set(v.receipts.map(r => r.operationId)).size === v.receipts.length, 'ENVELOPE_INVALID');
  checkSnapshot(v.snapshot);
  if (id !== undefined) need(v.sessionId === id && v.snapshot?.session.sessionId === id, 'ENVELOPE_INVALID');
}
