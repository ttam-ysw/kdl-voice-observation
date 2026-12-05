// Backend transport ports only. Browser DTOs live in contracts/collection-contracts.ts.
// Inputs remain unknown because the existing stores validate every external request.
import type { Buffer } from 'node:buffer';
import type { SelectionSnapshot, SelectionChanges } from '../../contracts/selection-sync-contracts.ts';
import type {
  Member, Workspace, ClassroomResponse, CommandResponse, CommandResolution, Material,
  MaterialListResponse, Interview, InterviewListResponse, InterviewCommandResponse,
} from '../../contracts/collection-contracts.ts';

export interface OnlineStorePort {
  readonly accounts?: import('../core/teacher-accounts.mjs').TeacherAccountsPort;
  readonly tgmd?: import('../core/tgmd-store.mjs').TgmdStorePort;
  profile(actor: string): Member;
  workspace(actor: string): Workspace;
  classDetails(actor: string, classId: string): ClassroomResponse;
  execute(actor: string, input: unknown): CommandResponse;
  reconcile?(actor: string, input: unknown): CommandResolution;
  selectionSnapshot?(actor: string, classId: string): SelectionSnapshot;
  selectionChanges?(actor: string, classId: string, generation: string, cursor: number): SelectionChanges;
  subscribeSelection?(listener: () => void): () => void;
}
export interface RequestContext {
  target: string;
  method: string;
  actor: string;
  input?: unknown;
}
export interface OnlineRequestContext extends RequestContext {
  csrfToken?: string;
  /** Trusted HTTPS closure; checked after asynchronous password work, before commit. */
  assertAdmitted?: () => void;
}
// Internal callers may omit CSRF when dispatching a non-session route. The HTTP
// adapter supplies it for session responses; public SessionResponse requires it.
export type OnlineDispatchResponse = Workspace | ClassroomResponse | CommandResponse | CommandResolution | SelectionSnapshot
  | import('../../contracts/teacher-account-contracts.ts').TeacherAccountList
  | import('../../contracts/teacher-account-contracts.ts').TeacherAccountReceipt
  | import('../../contracts/teacher-account-contracts.ts').TeacherAccountResolution
  | { protocol: 'kdl.online.v1'; member: Member; csrfToken?: string };
export interface MediaRequestContext extends RequestContext {
  bytes?: Buffer;
  contentType?: string;
  range?: unknown;
}
export interface AudioSource { bytes: Buffer; sha256: string; mimeType: string }
export interface BinaryResponse {
  binary: true;
  status: 200 | 206 | 416;
  bytes: Buffer;
  type: string;
  headers: Record<string, string>;
}
export type SelectedByteRange = { status: 200 | 206; start: number; end: number } | { status: 416 };
export type SharedRoute = { kind: 'list'; classId: string }
  | { kind: 'material' | 'audioRead' | 'source' | 'audio' | 'transcript' | 'revision'; captureId: string };
export interface SharedStorePort {
  list(actor: string, classId: string): MaterialListResponse;
  material(actor: string, captureId: string): Material;
  audio(actor: string, captureId: string): AudioSource;
  registerSource(actor: string, captureId: string, input: unknown): Material;
  putAudio(actor: string, captureId: string, bytes: Buffer | undefined, contentType: string | undefined): Material;
  putTranscript(actor: string, captureId: string, input: unknown): Material;
  revise(actor: string, captureId: string, input: unknown): Material;
}
export type InterviewRoute = { kind: 'command' } | { kind: 'speech' } | { kind: 'streamTicket' } | {kind:'streamRetry'}
  | { kind:'streamAudio';classId:string;interviewId:string;segmentId:string;startSample:number;endSample:number }
  | { kind: 'streamState'; classId: string; interviewId: string; cursor: number; afterSequence: number }
  | {kind:'streamDerived';classId:string;interviewId:string}
  | { kind: 'list'; classId: string }
  | { kind: 'detail'; classId: string; interviewId: string }
  | { kind: 'audioRead' | 'audioWrite'; classId: string; interviewId: string; chunkId: string };
export interface InterviewStorePort {
  stream?: import('./interview-stream.ts').InterviewStreamEngine;
  streamDerived?(actor:string,classId:string,interviewId:string):{schema:'kdl.interview.stream.v1';audioIndexIncluded:false;interview:Interview};
  speech?(actor: string, input: unknown): Promise<import('../../contracts/interview-speech-contracts.ts').InterviewSpeechResponse>;
  execute(actor: string, input: unknown): InterviewCommandResponse;
  list(actor: string, classId: string): InterviewListResponse;
  interview(actor: string, classId: string, interviewId: string): Interview;
  putAudio(actor: string, classId: string, interviewId: string, chunkId: string,
    bytes: Buffer | undefined, contentType: string | undefined): Interview;
  audio(actor: string, classId: string, interviewId: string, chunkId: string): AudioSource;
}
