/** Synchronous, framework-independent rules retained during the service move.
 * Unknown inputs are validated by these implementations before projection. */
declare module '*data/domain.mjs' {
  export function createSnapshot(sessionId: string, context: unknown, time: string): unknown;
  export function commandKeys(command: unknown): void;
  export function reduce(snapshot: unknown, command: unknown, options: { time: string; blobs: unknown; prepared: unknown; captureOrderFloor: number }): { snapshot: unknown; result: unknown; additions: unknown[] };
}
declare module '*data/audio-cleanup-contract.mjs' {
  export function checkAudioCleanup(envelope: unknown): unknown;
}
