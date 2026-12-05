/** This is a private browser log. Authentication material never belongs here. */
export type CommandPolicy = 'replay' | 'query-only' | 'ephemeral';
export type CommandStatus = 'prepared' | 'attempted' | 'unknown' | 'confirmed' | 'rejected';
export interface CommandOwner {
  actorId: string; role: string; family: string; resource: string;
  /** Existing interview synchronizers and editors share one delivery owner. */
  syncScope?: string;
}
export interface CommandPreparation {
  slot: string; operationId: string; path: string; method: 'POST' | 'PUT' | 'DELETE';
  body: unknown; policy: CommandPolicy; classId?: string; targetId?: string; baseline?: unknown;
}
export interface CommandEntry extends CommandPreparation {
  id: string; actorId: string; role: string; family: string; resource: string;
  status: CommandStatus; revision: number; createdAt: string; updatedAt: string;
  fingerprint: string; slotKey?: string; proof?: unknown;
}
export interface CommandJournalSession {
  readonly owner: Readonly<CommandOwner>;
  /** Includes terminal receipts; callers use these to fence an already retried job. */
  list(): Promise<CommandEntry[]>;
  find(slot: string): Promise<CommandEntry | null>;
  findOperation(operationId: string): Promise<CommandEntry | null>;
  /** An occupied slot returns its ORIGINAL entry, never overwrites its request. */
  prepare(input: CommandPreparation): Promise<CommandEntry>;
  attempted(entry: CommandEntry): Promise<CommandEntry>;
  unknown(entry: CommandEntry, proof?: unknown): Promise<CommandEntry>;
  confirm(entry: CommandEntry, proof?: unknown): Promise<CommandEntry>;
  reject(entry: CommandEntry, proof?: unknown): Promise<CommandEntry>;
}
export interface CommandJournal {
  list(actorId: string, family?: string): Promise<CommandEntry[]>;
  /** Holds native exclusive ownership across read, validation, dispatch and receipt. */
  withOwner<T>(owner: CommandOwner, isCurrent: () => boolean, run: (session: CommandJournalSession) => Promise<T>): Promise<T>;
  idle(): Promise<void>;
}
export interface CommandJournalOptions {
  name?: string; factory?: IDBFactory; locks?: Pick<LockManager, 'request'> | null;
}
