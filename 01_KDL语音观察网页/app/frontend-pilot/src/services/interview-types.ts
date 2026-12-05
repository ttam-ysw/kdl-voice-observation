import type { EvidenceAudio, EvidenceSource, EvidenceUnit } from '../evidence.ts';
import type { InterviewLiveJournal, InterviewLiveView } from './interview-transcription.ts';
import type { InterviewSpeechJournal } from './interview-iflytek.ts';
import type { InterviewFailureDiagnostic } from './interview-failure.ts';
import type { InterviewAudioBlock, InterviewStreamEvent, InterviewStreamReceipt } from '../../../contracts/interview-stream-contracts.ts';

export type InterviewStatus = 'idle' | 'starting' | 'recording' | 'paused' | 'stopped' | 'interrupted';
export type InterviewPhase = InterviewStatus | 'pausing' | 'stopping' | 'save_failed';
export interface InterviewIdentity { kind: 'member' | 'student' | 'unrelated'; id?: string; name?: string }
export interface InterviewTurn {
  id: string; version: number; effectiveText: string; speakerLabel: string; chunkIds: string[];
  audio: EvidenceAudio | { startMs: number; endMs: number; method: 'asr' } | null; identity: InterviewIdentity | null; identityVersion: number; source: EvidenceSource;
  firstFinal: { text: string; provider?: string; eventId?: string } | null; manualOriginal: { text: string; at: number } | null;
  history: { type: string; actor?: string; at: number; source?: EvidenceSource; [key:string]:unknown }[];
  evidence: { units: EvidenceUnit[]; revision?: number; source?: EvidenceSource; stale?: boolean; history?: unknown[] } | null;
  [key: string]: unknown;
}
export interface InterviewDocument {
  turns: InterviewTurn[]; bindings: Record<string, InterviewIdentity>; deferredSpeakerKeys: string[];
  outline: string[]; history: unknown[];
}
/** One segment is one native encoder run. Timeslice chunks need their segment header. */
export interface InterviewSegment {
  id: string; state: 'open' | 'complete' | 'truncated'; startMs: number; endMs: number;
  chunkCount: number; startedAt: string; endedAt?: string; mimeType?: string; tailMayBeMissing?: boolean;
  [key: string]: unknown;
}
export interface InterviewInterruption {
  at: string; segmentId?: string; reason: string | null; tailMayBeMissing: boolean;
  [key: string]: unknown;
}
/** Version-one storage format. Extensions, including onlineSync, survive writes intact. */
export interface InterviewSession {
  captureFormat?: 'pcm16-stream-v1';
  schema: 'kdl.interview.v1'; id: string; classId: string; observerId: string;
  createdAt: string; updatedAt: string; revision: number; status: InterviewStatus;
  transcriptionStatus: 'not_connected'; durationMethod: 'capture_clock'; durationMs: number;
  byteLength: number; chunkCount: number; segments: InterviewSegment[]; interruptions: InterviewInterruption[];
  document: InterviewDocument;
  liveTranscription?: InterviewLiveJournal;
  transcriptionProvider?: 'collection-asr' | 'iflytek';
  iflytekSpeech?: InterviewSpeechJournal;
  [key: string]: unknown;
}
export interface InterviewChunk {
  id: string; interviewId: string; segmentId: string; sequence: number; segmentSequence: number;
  startMs: number; endMs: number; capturedAt: string; mimeType: string; byteLength: number; sha256: string; blob: Blob;
  [key: string]: unknown;
}
export interface InterviewPendingChunk extends Pick<InterviewChunk, 'id' | 'interviewId' | 'segmentId' | 'sequence' | 'segmentSequence' | 'startMs' | 'endMs' | 'capturedAt' | 'mimeType' | 'byteLength' | 'blob'> {
  sha256: string | null; [key: string]: unknown;
}
export interface InterviewChunkReceipt { session: InterviewSession; chunk: InterviewChunk; duplicate: boolean; durable: true }
export interface InterviewStore {
  readonly scope: string;
  get(id: string): Promise<InterviewSession | null>;
  list(): Promise<InterviewSession[]>;
  /** UI/native-audio metadata only. Blob fields are unverified IDB references;
   * never use these methods to submit PCM or to prepare a write. */
  getMetadata?(id: string): Promise<InterviewSession | null>;
  listMetadata?(): Promise<InterviewSession[]>;
  saveSession(session: InterviewSession, options?: { expectedRevision?: number }): Promise<InterviewSession>;
  updateSession(id: string, transform: (current: InterviewSession) => InterviewSession): Promise<InterviewSession>;
  /** Filters intersect; missing IDs are not synthesized. Callers requiring every
   * source must verify the returned IDs. Empty chunkIds reads no audio records. */
  getChunks(id: string, options?: { segmentId?: string; throughSequence?: number; startMs?: number; endMs?: number; chunkIds?: readonly string[] }): Promise<InterviewChunk[]>;
  appendChunk(id: string, chunk: InterviewChunk): Promise<InterviewChunkReceipt>;
  stream?: {
    head(id: string): Promise<InterviewSession | null>;
    blocks(id: string, options?: { afterSequence?: number; throughSequence?: number; segmentId?: string; limit?: number; startSample?: number; endSample?: number }): Promise<InterviewAudioBlock[]>;
    acknowledge(id: string, receipts: InterviewStreamReceipt[]): Promise<void>;
    acknowledged(id: string, sequences: number[]): Promise<Set<number>>;
    saveEvent(id: string, event: InterviewStreamEvent): Promise<boolean>;
    cursor(id: string): Promise<number>;
  };
  close(): void;
}
export interface InterviewPlayableSegment {
  id: string; blob: Blob; startMs: number; endMs: number; complete: boolean; mimeType: string;
  chunkCount: number; durationMethod: 'capture_clock'; missingChunks: number;
}
export interface InterviewSnapshot {
  sessionId: string; phase: InterviewPhase; session: InterviewSession | null; durationMs: number;
  durableDurationMs: number; error: string | null; pendingCount: number; savedChunkCount: number;
  activeSegmentId: string | null; transcriptionStatus: 'not_connected'; canRetrySave: boolean;
  durationMethod: 'capture_clock'; disposed: boolean;
  liveTranscription?: InterviewLiveView;
  failureDiagnostic?: InterviewFailureDiagnostic | null;
  readOnly?: boolean;
}
