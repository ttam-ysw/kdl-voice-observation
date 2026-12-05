export interface BrowserParticipantRegistration { schema: 'kdl.browser-participant-registration.v1'; profileId: string; origin: string; instanceId: string; kind: 'nuxt-managed' | 'legacy-bridge'; registeredAt: string; stopProof: false; coverage: 'this-browser-profile-only' }
export interface BrowserSnapshotDescription { schema: 'kdl.browser-snapshot-description.v1'; profileId: string; origin: string; epoch: string; operationId: string; backupSha256: string; firstTextCount: number; recordedAt: string }
export const browserParticipantDatabase: string;
export const browserProfileKey: string;
export function browserProfileIdentity(options?: { storage?: Storage; locks?: Pick<LockManager, 'request' | 'query'> | null; origin?: string }): Promise<string>;
export function enrollBrowserParticipant(options: { kind: BrowserParticipantRegistration['kind']; factory?: IDBFactory; storage?: Storage; locks?: Pick<LockManager, 'request' | 'query'> | null; origin?: string; instanceId?: string }): Promise<BrowserParticipantRegistration>;
export function recordBrowserSnapshotDescription(options: { factory?: IDBFactory; description: BrowserSnapshotDescription }): Promise<BrowserSnapshotDescription & { liveProof: false; allDevicesStopped: false }>;
export function describeBrowserParticipants(options?: { factory?: IDBFactory; origin?: string }): Promise<unknown>;
export function ensureCurrentBrowserParticipant(kind: BrowserParticipantRegistration['kind']): Promise<BrowserParticipantRegistration | null>;
