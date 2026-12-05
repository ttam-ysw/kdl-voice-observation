/** Unchanged pure observation rules; no IndexedDB or network adapter is imported. */
declare module '*observation-guidance.mjs' {
  export function initialGuidance(): import('./storage-repository-types.ts').GuidanceState;
  export function changeGuidance(previous: unknown, command: unknown, context: unknown, now?: number): import('./storage-repository-types.ts').GuidanceState;
}
