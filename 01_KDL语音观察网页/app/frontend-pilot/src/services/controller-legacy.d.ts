/** Unchanged pure rules remain the single source. Browser/network controllers
 * are implemented independently in TypeScript. */
declare module '*transcription-failure-message.js' { export function transcriptionFailureMessage(code?: string): string; }
declare module '*source-event.mjs' { export function resultMatches(event: unknown, result: unknown): boolean; }
declare module '*record-grammar.mjs' { export function inspectRecord(text: string, subjects: import('./controller-types.ts').ControllerSubject[]): import('./controller-types.ts').RecordGrammar; }
declare module '*result-view.mjs' {
  export function fusionResultView(result?: import('./controller-types.ts').FusionRecordResult): { judgments: { id: string; title: string; direction: string; reviewVersion: number; [key: string]: unknown }[]; scopeNote: string; unrelatedIndicators: string[]; modelDiagnostics: unknown[]; status: string | null; statusText: string };
  export function reviewableFusionJudgments(result: import('./controller-types.ts').FusionRecordResult, choices: import('./controller-types.ts').FusionReviewChoices): import('./controller-types.ts').FusionJudgment[];
}
declare module '*evidence-coverage.mjs' {
  export function coverageJudgments(result?: import('./controller-types.ts').FusionRecordResult): unknown[];
  export function evidenceCoverage(view: unknown, state: import('./storage-repository-types.ts').GuidanceState): import('../local-panels.ts').LocalCoverage;
}
declare module '*observation-guidance.mjs' { export function guidanceTasks(coverage: import('../local-panels.ts').LocalCoverage, state: import('./storage-repository-types.ts').GuidanceState, options: { ended: boolean }): { candidates: import('../local-contracts.ts').LocalCueTask[]; tasks: import('../local-contracts.ts').LocalCueTask[] }; }
declare module '*processing-progress.mjs' { export function classroomProcessingProgress(input: unknown): import('../local-progress.ts').LocalProcessingProgress; }
declare module '*close-class.mjs' { export function closeFusionClass(options: import('./controller-types.ts').CloseControllerClassOptions): Promise<unknown>; }
