/** Declarations for unchanged pure version-one validators. No database or microphone adapter. */
declare module '*interview-session.mjs' {
  export const INTERVIEW_SCHEMA: 'kdl.interview.v1';
  export const INTERVIEW_STATUSES: readonly import('./interview-types.ts').InterviewStatus[];
  export function interviewError(code: string): Error & { code: string };
  export function requireInterview(value: unknown, code?: string): asserts value;
  export function interviewIdentifier(value: unknown): value is string;
  export function interviewHash(blob: Blob): Promise<string>;
  export function validateInterviewSession(session: unknown): import('./interview-types.ts').InterviewSession;
  export function validateInterviewChunk(chunk: unknown): import('./interview-types.ts').InterviewChunk;
  export function interviewSegments(session: import('./interview-types.ts').InterviewSession, chunks: import('./interview-types.ts').InterviewChunk[]): Promise<import('./interview-types.ts').InterviewPlayableSegment[]>;
}
