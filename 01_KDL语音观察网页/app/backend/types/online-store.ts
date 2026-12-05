// Internal persisted metadata and storage ports. Never import this at runtime
// or from the browser; browser wire types live in collection-contracts.ts.
import type {
  Role, Member, Roster, Invitation, Classroom, ClassMember, CaptureLease,
  ClassStatus, CommandResponse, Workspace, ClassroomResponse,
} from '../../contracts/collection-contracts.ts';
import type { OnlineStorePort } from './collection-api.ts';
import type { SelectionSnapshot, SelectionChanges } from '../../contracts/selection-sync-contracts.ts';
import type { TgmdStorePort } from '../core/tgmd-store.mjs';

export type OnlineErrorCode = 'ONLINE_INVALID' | 'ONLINE_FORBIDDEN' | 'ONLINE_NOT_FOUND'
  | 'ONLINE_CONFLICT' | 'ONLINE_CLOSED' | 'ONLINE_PLAN_FROZEN' | 'ONLINE_LAST_ADMIN'
  | 'ONLINE_BUSY' | 'ONLINE_RECORDING' | 'ONLINE_UNAVAILABLE';
export interface MemberDirectory {
  active(memberId: string): void;
  list(): { id: string }[];
  legacyList?(): { id: string }[];
  bindAccounts?(accounts: import('../core/teacher-accounts.mjs').TeacherAccountsPort): () => void;
}
export interface OnlineStoreOptions {
  directory?: string; members?: MemberDirectory; now?: () => number;
}
// setRole creates the entry immediately before assigning its role; persisted
// historical records may also use the existing observer fallback.
export interface StoredRole { memberId: string; displayName: string; role?: Role }
export type StoredClassroom = Omit<Classroom, 'invitations'>;
export interface AuditEntry {
  id: string; actor: string; command: string; payload: unknown; at: string;
}
interface ReceiptIdentity {
  actor: string; operationId: string; signature: string;
  at: string;
}
export type Receipt = ReceiptIdentity & ({ response: CommandResponse; retiredPresence?: never }
  | { retiredPresence: true; response?: never });
export interface OnlineState {
  schema: 'kdl.online.store.v1'; roles: StoredRole[]; rosters: Roster[];
  classes: StoredClassroom[]; invitations: Invitation[];
  receipts: Receipt[]; audit: AuditEntry[];
}
export interface SqliteStateRow { revision: number; data: string }
export interface StateRead { revision: number; state: OnlineState }
export interface TransactionResult<T> { changed: boolean; bumpRevision?: boolean; value: T }
export type Fields<Allowed extends string, Required extends Allowed> =
  Partial<Record<Allowed, unknown>> & Record<Required, unknown>;
export interface MaterialContext {
  actor: Member; status: ClassStatus; members: ClassMember[]; captureLeases: CaptureLease[];
}
export interface OnlineClassroomStore extends OnlineStorePort {
  path: string;
  accounts: import('../core/teacher-accounts.mjs').TeacherAccountsPort;
  tgmd: TgmdStorePort;
  close(): void;
  selectionSnapshot(actor: string, classId: string): SelectionSnapshot;
  selectionChanges(actor: string, classId: string, generation: string, cursor: number): SelectionChanges;
  subscribeSelection(listener: () => void): () => void;
  initializeAdmin(memberId: string): { protocol: 'kdl.online.v1'; revision: number; member: Member };
  workspace(actor: string): Workspace;
  classDetails(actor: string, classId: string): ClassroomResponse;
  materialContext(actor: string, classId: string): MaterialContext;
  /** Internal capture authorization, freshly invalidated by SQLite writes. */
  captureContext(actor: string, classId: string): MaterialContext & { classroom: Classroom };
  auditLog(actor: string): AuditEntry[];
}
