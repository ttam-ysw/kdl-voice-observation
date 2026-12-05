declare module '*online-material-source.mjs' {
  export function projectOnlineMaterials(input: { sessionId: string; snapshot: import('./observation-types.ts').ObservationSnapshot;
    captures: import('./observation-types.ts').ObservationCaptureView[]; contexts: unknown[] }): import('./sync-types.ts').MaterialProjection;
}
declare module '*source-event.mjs' {
  export function sourceEventHistory(snapshot: import('./observation-types.ts').ObservationSnapshot, binding: import('./sync-types.ts').FusionBinding): Promise<import('./sync-types.ts').FusionSourceEvent[]>;
  export function sourceEvents(snapshot: import('./observation-types.ts').ObservationSnapshot, binding: import('./sync-types.ts').FusionBinding): Promise<import('./sync-types.ts').FusionSourceEvent[]>;
}
