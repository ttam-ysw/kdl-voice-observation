/** Unchanged, shared pure source/identity projection and outline selection. */
declare module '*interview-document.mjs' {
  export function interviewOutline(indicators?: string[], base?: { id?: string; question: string; indicatorIds: string[] }[]): string[];
  export function interviewDerivedTurn(local: import('./interview-types.ts').InterviewTurn | undefined,
    shared: import('../interview-types.ts').InterviewTurn | undefined): import('./interview-strategy.ts').InterviewDerivedProjection | null;
}
