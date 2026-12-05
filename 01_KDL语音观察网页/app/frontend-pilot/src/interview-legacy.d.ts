declare module '*online-interviews.js' {
  export function exportSharedInterview(options: { interview: unknown; includeAudio?: boolean; fetchAudio(chunk: import('./interview-types.ts').InterviewChunk): Promise<Uint8Array>; now?: string }): Promise<{ bytes: Uint8Array; filename: string; index: { completeness: string } }>;
}
declare module '*interview-session.mjs' { export function interviewHash(blob: Blob): Promise<string>; }
