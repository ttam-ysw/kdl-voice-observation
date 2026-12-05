export interface BrowserRepositoryOptions { name?: string; factory?: IDBFactory }
export interface PortalRepository { read(): Promise<unknown>; save(value: unknown): Promise<void>; close(): void }
export interface NavigationIntent {
  id: string; createOperation: string; startOperation: string; resumed: boolean; created?: boolean;
  fields: { observer: string; target: string; [key: string]: unknown };
  [key: string]: unknown;
}
export interface NavigationValue { revision: number; currentId: string | null; intent: NavigationIntent | null; [key: string]: unknown }
export interface NavigationRepository {
  read(): Promise<NavigationValue>; claim(revision: number, intent: NavigationIntent): Promise<NavigationValue>;
  markCreated(id: string): Promise<NavigationValue>; close(): void;
}
export interface DerivedBinding {
  classId: string; localSessionId: string; contextVersion: string; ruleHash: string; enabled: boolean; dataClass: 'fictional';
  [key: string]: unknown;
}
export interface DerivedAcknowledgment { eventId: string; classId: string; localSessionId: string }
export interface DerivedRepository {
  readBinding(sessionId: string): Promise<DerivedBinding | null>; putBinding(binding: DerivedBinding): Promise<boolean>;
  setEnabled(sessionId: string, enabled: boolean): Promise<DerivedBinding>; acknowledged(eventIds: string[]): Promise<Set<string>>;
  acknowledge(sessionId: string, classId: string, eventIds: string[]): Promise<void>; close(): void;
}
/** Derived settings keep their original history and unknown extension fields. */
export interface GuidanceState {
  revision: number; phase: string | null; focus: string[];
  history: { type: string; at: number | string; round: number; phase: string | null; detail: { paused?: boolean; [key: string]: unknown }; [key: string]: unknown }[];
  opportunities: Record<string, { status: 'UNKNOWN' | 'NOT_APPLICABLE' | 'FUTURE_PHASE' | 'NO_OPPORTUNITY_YET' | 'AVAILABLE' | 'MISSED_OPPORTUNITY'; reason: string; epoch?: number; checkedRestrictions?: string[]; [key: string]: unknown }>;
  schema: 'kdl.guidance.v1'; epoch: number; round: number; paused: boolean; elapsedMs: number; clockAt: number | null;
  cooldowns: Record<string, number>; sufficiency: Record<string, unknown>; activeTask: unknown;
  [key: string]: unknown;
}
export interface GuidanceRepository {
  read(classId: string): Promise<GuidanceState>;
  change(classId: string, command: unknown, context: unknown | (() => unknown), now?: number): Promise<GuidanceState>;
  close(): void;
}
