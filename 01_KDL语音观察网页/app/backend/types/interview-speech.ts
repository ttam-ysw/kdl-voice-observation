import type { DatabaseSync } from 'node:sqlite';
import type { InterviewSpeechResponse } from '../../contracts/interview-speech-contracts.ts';
import type { InterviewIdentity } from '../../contracts/collection-contracts.ts';
import type { InterviewChunk, InterviewView, StoredInterview, StoredVoiceprint } from './interview-store.ts';
import type { IflytekIsvAdapter } from '../core/iflytek-isv.mjs';

export interface InterviewRealtimeStream {
  readonly state?: string;
  readonly failureCode?: string;
  sendPcm(bytes: Uint8Array): Promise<unknown>;
  finish(): Promise<unknown>;
  close(): unknown;
}
export interface InterviewRealtimeAdapter {
  available: boolean;
  openStream(input: { connectionId: string; offsetMs: number; featureIds?: string[]; onEvent: (event: unknown) => Promise<void> }): Promise<InterviewRealtimeStream>;
}
export interface InterviewSpeechProvider {
  realtime: InterviewRealtimeAdapter;
  isv: IflytekIsvAdapter;
  limits: { audioMs: number; voiceprintRequests: number };
  authorization: { id: string; approvalRef: string; expiresAt: string };
  matchThreshold: number;
  matchMargin: number;
  allowStitchedSamples: boolean;
  /** Production defaults to 120 seconds; injectable for isolated provider tests. */
  registrationWaitMs?: number;
  groupId?: string;
  canClaim?: () => boolean;
}
export interface SpeechTranscript {
  id: string; eventId: string; text: string; speakerLabel: string;
  chunkIds: string[]; startMs: number | null; endMs: number | null;
  revision: boolean;
}
/** All hooks operate on the existing interview store and its write barrier. */
export interface InterviewSpeechHost {
  db: DatabaseSync;
  transact<T>(fn: () => T): T;
  now(): number;
  authorize(actor: string, classId: string, interviewId: string, segmentId?: string): StoredInterview;
  view(actor: string, classId: string, interviewId: string): InterviewView;
  chunks(session: StoredInterview, ids: string[]): (InterviewChunk & { bytes: Uint8Array })[];
  profiles(actor: string, classId: string): StoredVoiceprint[];
  identityAllowed(actor: string, classId: string, identity: InterviewIdentity): boolean;
  referencesValid(profile: StoredVoiceprint): boolean;
  transcript(actor: string, classId: string, interviewId: string, turn: SpeechTranscript): void;
  bind(actor: string, classId: string, interviewId: string, versions: Record<string, { identity: number; text: number; audio: string }>, identity: InterviewIdentity, profileId: string): boolean;
  changed(actor: string, classId: string, interviewId: string): void;
}
export interface InterviewSpeechEngine {
  reserveStreamAudio(durationMs: number): void;
  hasActiveStream(interviewId: string): boolean;
  speech(actor: string, input: unknown): Promise<InterviewSpeechResponse>;
  available(): boolean;
  voiceprintAvailable(): boolean;
  stopClaiming(): void;
  idle(): Promise<void>;
  close(): void;
  invalidateCorrectedSources(interviewId:string,turnIds:string[]):void;
  maintainProfile(current: StoredVoiceprint | null, next: StoredVoiceprint, operation: string): void;
}
export type { InterviewSpeechResponse };
