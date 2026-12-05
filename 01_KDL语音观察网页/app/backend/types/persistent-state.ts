import type { AsrMetadata } from './asr-contract.ts';

// Private storage shapes and internal ports. Never import these into a browser.
export interface StoredMember { id: string; hash: string; revoked: boolean }
export interface MemberFile { version: number; members: StoredMember[] }
export interface MembersPort {
  check(): number;
  list(): { id: string }[];
  active(id: unknown): void;
  authenticate(token: unknown): string;
  authenticateLegacy?(token: unknown): string;
  legacyList?(): { id: string }[];
  bindAccounts?(accounts: import('../core/teacher-accounts.mjs').TeacherAccountsPort): () => void;
  rate(id: unknown): void;
}
export interface RateBucket { time: number; available: number }
export interface AuthorizationPort {
  enabled: boolean;
  expiresAt?: string;
  sessionCreatedAfter?: number;
  unlimited?: boolean;
  remaining(): number;
  allow(ticket: string, metadata: AsrMetadata): void;
}
export interface DispatchMark {
  ticket: string; sourceSha256: string; durationMs: number; reservedAt: string;
  batchId?: string; reservedCny?: number;
}
export interface M014AuthorizationManifest {
  version: string; authorized: boolean; scope: string; maxCalls: number;
  maxDurationMs: number; maxCostCny: number; totalBudgetCny: number; expiresAt: string;
}
export interface StartMarker { id: string; startedAt: string }
export interface M021AuthorizationManifest {
  version: string; authorized: boolean; maxCalls: null; maxCostCny: null;
  maxDurationMs: number; scope: string; userAuthorization: string;
}
export interface PreviousBatch { batchId: string; issuedAt: string; expiresAt: string }
export interface M024AuthorizationManifest extends PreviousBatch {
  version: string; authorized: boolean; scope: string; unlimited?: boolean;
  maxCalls: number | null; maxDurationMs: number; previousBatches?: PreviousBatch[];
}
export interface M027AuthorizationManifest {
  schema: string; authorized: boolean; dataClass: string; unlimited?: boolean;
  maxCalls: number | null; expiresAt: string; notBefore: string;
}
export interface FileFingerprint { bytes: number; sha256: string }
export interface SnapshotEntry extends FileFingerprint { name: string }
export interface CollectionManifest {
  schema: string; coverage: string; createdAt: string; nodeVersion: string; files: SnapshotEntry[];
}
export interface CollectionSnapshotOptions { stateDirectory?: string; targetDirectory?: string; closed?: boolean }
export interface CollectionRestoreOptions { snapshotDirectory?: string; targetDirectory?: string }
