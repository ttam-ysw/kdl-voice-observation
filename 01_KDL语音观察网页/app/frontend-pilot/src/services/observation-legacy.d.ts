/** Existing synchronous domain rules used by the TypeScript repository.
 * These declarations do not validate stored rows or promote them to domain data. */
declare module '*value.mjs' {
  export class DataError extends Error { constructor(code: string); code: string }
  export function requireState(condition: unknown, code: string): asserts condition;
  export function identifier(value: unknown): string;
  export function nonblank(value: unknown): string;
  export function canonical(value: unknown): string | undefined;
  export function same(left: unknown, right: unknown): boolean;
  export function digest(bytes: Parameters<SubtleCrypto['digest']>[1]): Promise<{ algorithm: 'sha256'; value: string }>;
}
declare module '*data/contract.mjs' {
  export function checkSnapshot(snapshot: unknown, previous?: unknown, options?: { allowExport?: boolean }): unknown;
}
declare module '*data/audio-cleanup-contract.mjs' {
  export function checkCleanupCommit(previous: unknown, next: unknown, rows: unknown): { key: string }[];
}
declare module '*data/capture-cancellation.mjs' {
  export function captureCancellationBaseline(envelope: unknown, command: unknown): unknown;
}
