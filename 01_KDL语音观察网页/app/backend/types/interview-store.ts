import type { AsrJournal } from './asr-jobs.ts';
import type { AsrAckSourcePort } from './asr-first-text-ack.ts';
import type { Buffer } from 'node:buffer';
import type { BaseOutline, Classroom, ClassroomResponse, Interview, InterviewTurn, InterviewChunk, InterviewIdentity, InterviewState, VoiceprintProfile, InterviewCommandResponse, InterviewListResponse } from '../../contracts/collection-contracts.ts';
import type { MaterialContext } from './online-store.ts';
import type { InterviewStorePort } from './collection-api.ts';
import type { EvidenceSource, EvidenceUnit, EvidenceSourceRef } from './online-evidence.ts';
import type { TaskExecutionOptions, TaskExecutionController } from '../core/task-execution.mjs';
import type { InterviewSpeechProvider, InterviewSpeechResponse } from './interview-speech.ts';
export interface InterviewClassroomPort {
  materialContext(actor: string, classId: string): MaterialContext;
  classDetails(actor: string, classId: string): ClassroomResponse;
  captureContext?(actor: string, classId: string): InterviewAccess;
}
export interface InterviewAccess extends MaterialContext { classroom: Classroom }
export interface InterviewAudioReference { startMs: number; endMs: number; method: 'manual' | 'asr' }
export interface InterviewQuality { clear: boolean | null; overlap: boolean | null; stable: boolean | null; effectiveVoiceMs: number }
export interface TurnEvidence {
  revision: number; current: EvidenceRevision | null; history: EvidenceRevision[];
}
export interface ModelMetadata { provider?: unknown; requestedModel?: unknown; actualModel?: unknown; promptVersion?: unknown; ruleHash?: unknown; requestHash?: unknown; usage?: unknown; [key: string]: unknown }
export interface EvidenceRevision {
  revision: number; source: EvidenceSource; identityVersion: number; identity: InterviewIdentity;
  units: EvidenceUnit[]; origin: 'human' | 'model'; actor: string | null; at: string; stale: boolean;
  contextVersion?: number; contextBinding?: string; model?: ModelMetadata;
}
export interface StoredTurn extends InterviewTurn {
  origin: 'manual' | 'asr'; identityVersion: number; chunkIds: string[]; audio: InterviewAudioReference | null;
  firstFinal: { text: string; provider: 'iflytek' | 'collection-asr'; eventId: string; at: string } | null;
  speakerLabel: string; readings?: import('../core/interview-quality.mjs').AcousticReading[]; quality: InterviewQuality | null; evidence: TurnEvidence;
}
export interface TurnView extends StoredTurn { source: EvidenceSource; classificationStatus: string }
export interface InterviewAudit { at: string; actor: string; action: string; before: unknown; after: unknown }
export interface FollowupTurn { turnId: string; source: EvidenceSource; identity: InterviewIdentity; identityVersion: number; evidenceRevision: number; evidenceOrigin: 'human' | 'model' | null; units: EvidenceUnit[] }
export interface FollowupScope { stage: string; ownedStudentIds: string[]; plannedIndicatorIds: string[]; active: boolean }
export interface FollowupInput {
  classroom: Classroom; observerId: string;
  interview: { id: string; state: InterviewState; outline: string[]; outlineRevision: number };
  source: EvidenceSource | null;
  context: { stage: string; ownedStudentIds: string[]; plannedIndicatorIds: string[]; turns: FollowupTurn[] };
  scope: FollowupScope; binding: string; ready: boolean;
}
export interface FollowupResult { question: string; source_refs: EvidenceSourceRef[]; subjectIds: string[]; indicatorIds: string[]; condition: string; model: ModelMetadata }
export interface SavedFollowup extends FollowupResult { binding: string; scope: FollowupScope; outlineRevision: number; contextTurns: FollowupTurn[]; actor: string; at: string; jobId: string }
export interface FollowupState { current: SavedFollowup | null; history: SavedFollowup[] }
export interface StoredInterview extends Interview {
  audioSurvey?: {sourceRevision:number; method:string; lastSequence:number; sampleCount:number; clippedSamples:number; quietSamples:number; peak:number; sourceDigest:string; status:'ready'|'unsupported'|'partial'};

  deviceId: string; localSessionId: string; contextVersion: number; updatedAt: string; completedAt: string | null;
  lastSequence: number | null; transcriptionStatus: string; turns: StoredTurn[];
  speakerBindings: Record<string, InterviewIdentity>; deferredSpeakerLabels: string[]; history: InterviewAudit[];
  outlineRevision: number; outline: string[]; baseOutlineVersion: number | null; baseOutlineSnapshot?: Pick<BaseOutline,'version'|'questions'>; followup?: FollowupState;
}
export interface StoredInterviewRow { id: string; class_id: string; author_id: string; data: string }
export interface ChunkRow { interview_id: string; id: string; sequence: number; metadata: string; audio: Uint8Array | null }
export interface DataRow { data: string }
export interface MetadataRow { metadata: string }
export interface ReceiptRow { actor: string; operation_id: string; signature: string; response: string }
export interface WorkerOwner { id: string; pid: number }
export type JobStatus = 'queued' | 'running' | 'unknown' | 'stale' | 'failed' | 'completed';
export interface FollowupJob { id: string; classId: string; interviewId: string; actor: string; binding: string; status: JobStatus; createdAt: string; errorCode: string | null; owner?: WorkerOwner; startedAt?: string; finishedAt?: string; model?: ModelMetadata }
export interface ClassificationJob extends FollowupJob { turnId: string; source: EvidenceSource; textVersion: number; identityVersion: number; contextVersion: number; evidenceRevision: number }
export interface ClassificationInput { jobId: string; source: EvidenceSource; classroom: Classroom; material: {
  id: string; version: number; effectiveText: string; audioReady: true; firstTranscript: { text: string } | null;
  manualOriginal: StoredTurn['manualOriginal']; origin: StoredTurn['origin'];
  interviewContext: { interviewId: string; turnId: string; identity: InterviewIdentity; identityVersion: number; contextVersion: number; contextTurns: ContextTurn[] };
} }
export interface ContextTurn { turnId: string; text: string; identity: InterviewIdentity; source: EvidenceSource }
export interface ClassifierPort { available: boolean | (() => boolean); classify(input: ClassificationInput): Promise<{ units: unknown; model?: ModelMetadata | null }> }
export interface AdvisorPort { available: boolean | ((purpose: 'interview_followup') => boolean); generateInterviewFollowup(input: FollowupInput & { jobId: string }): Promise<unknown> }
export interface InterviewStoreOptions extends TaskExecutionOptions { directory?: string; onlineClassrooms?: InterviewClassroomPort; classifier?: ClassifierPort | null; advisor?: AdvisorPort | null; asrJournal?: Pick<AsrJournal, 'readJob'>; speechProvider?: InterviewSpeechProvider; now?: () => number }
export interface ProviderEvent { id: string; provider: 'iflytek'; kind: 'interim' | 'final'; raw: unknown; turn?: { id: string; text: string; speakerLabel: string; chunkIds: string[]; audio: InterviewAudioReference | null; quality: InterviewQuality } }
export interface SpeakerGroup { speakerLabel: string; turnIds: string[]; validSegments: number; effectiveVoiceMs: number }
export interface FollowupView { status: string; binding?: string; current: SavedFollowup | null; history: SavedFollowup[]; jobs: FollowupJob[] }
export interface InterviewView extends StoredInterview { chunks: (InterviewChunk & { audioReady: boolean })[]; chunkCount: number; byteLength: number; durationMs: number; missingSequences: number[]; missingSequenceRanges: { start: number; end: number }[]; missingSequenceCount: number; pendingAudioChunkIds: string[]; truncated: boolean; completeAudio: boolean; turns: TurnView[]; providerEvents: ProviderEvent[]; classificationJobs: ClassificationJob[]; classifierAvailable: boolean; pendingSpeakers: (SpeakerGroup & { deferred: boolean; promptReady: boolean })[]; followup: FollowupState & FollowupView; advisorAvailable: boolean }
export interface StoredVoiceprint extends VoiceprintProfile { references: { listenerReview?:{actor:string;at:string}; chunks?: {id:string;sha256:string}[]; sampleStartMs?:number; sampleEndMs?:number; qualityMethod?:string; interviewId: string; turnId: string; identityVersion: number; audio: InterviewAudioReference }[]; history: { actor: string; at: string; operation: string; before: { version: number; identity: VoiceprintProfile['identity']; state: VoiceprintProfile['state'] } | null; after: { identity: VoiceprintProfile['identity']; state: VoiceprintProfile['state'] } }[]; createdBy: string; createdAt: string; updatedAt?: string }
export interface InterviewStore extends InterviewStorePort { speech(actor: string, input: unknown): Promise<InterviewSpeechResponse>; asrSources: AsrAckSourcePort; execution?: TaskExecutionController; list(actor: string, classId: string): Omit<InterviewListResponse, 'interviews'> & { interviews: InterviewView[] }; path: string; close(): void; idle(): Promise<void>; execute(actor: string, input: unknown): InterviewCommandResponse; interview(actor: string, classId: string, interviewId: string): InterviewView; appendProviderEvent(actor: string, classId: string, interviewId: string, event: unknown): InterviewView; schedule(actor: string, classId: string, interviewId: string): void; refreshContext(classId: string): void; audio(actor: string, classId: string, interviewId: string, chunkId: string): InterviewChunk & { bytes: Buffer } }
export type { BaseOutline, InterviewChunk };
