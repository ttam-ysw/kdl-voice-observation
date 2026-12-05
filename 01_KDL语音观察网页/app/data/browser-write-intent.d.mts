export type BrowserWriteIntent = { schema: 'kdl.origin-maintenance-intent.v1'; origin: string; epoch: string; preparedAt: string }
  | { schema: 'kdl.origin-maintenance-intent.v2'; origin: string; epoch: string; preparedAt: string; scope: 'owned-managed-cohort' | 'full'; unknownParticipants: string[] };
export const browserWriteIntentKey: string;
export const browserServerHoldKey: string;
export interface BrowserServerHold { schema: 'kdl.browser-server-bound-hold.v1'; origin: string; controlOrigin: string; controllerId: string; dataNamespace: string;
  localEpoch: string; memberId: string; nonce: string; operationId: string; participantId: string; preparedAt: string; profileId: string;
  publicKeySha256: string; snapshotSha256: string; rosterSha256: string; epoch: number; revision: number }
export function readBrowserServerHold(storage: Storage | null | undefined, origin: string): BrowserServerHold | null;
export function readBrowserServerHoldHistory(storage: Storage | null | undefined, origin: string): BrowserServerHold[];
export interface BrowserServerRecovery { schema: 'kdl.browser-stop-recovery.v1'; previousControllerId: string; previousOperationId: string; previousEpoch: number; previousRevision: number; previousRosterSha256: string; localEpoch: string; snapshotSha256: string; transitionSha256: string }
export function persistBrowserServerRecovery(storage: Storage | null | undefined, previous: BrowserServerHold, next: BrowserServerHold, recovery: BrowserServerRecovery): void;
export function persistBrowserServerHold(storage: Storage | null | undefined, hold: BrowserServerHold): void;
export function readBrowserWriteIntent(storage: Storage | null | undefined, origin: string): BrowserWriteIntent | null;
export function assertBrowserWriteAdmission(storage: Storage | null | undefined, origin: string): void;
export function persistBrowserWriteIntent(storage: Storage | null | undefined, intent: BrowserWriteIntent): void;
export function clearBrowserWriteIntent(storage: Storage | null | undefined, origin: string, epoch: string): void;
