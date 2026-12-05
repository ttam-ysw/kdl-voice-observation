import type { ObservationService, ObservationSnapshot, ObservationRecord, ObservationDraft, ObservationCaptureView, ObservationCommand } from './observation-types.ts';
import type { CaptureState, CaptureView, CapturePolicy, CaptureRecorder } from './capture-types.ts';
import type { PreparedMicrophone } from './recording/types.ts';
import type { CaptureJournalScope } from './capture-journal-types.ts';
import type { TranscriptionClient, TranscriptionTaskStore } from './transcription-types.ts';
import type { ExportControllerOptions, ExportKind, ExportCard } from './export-controller.ts';
import type { ObservationViewSnapshot, ObservationControllerPort, ObservationSourceRecord } from './observation-view.ts';
import type { DerivedRepository, GuidanceRepository, GuidanceState } from './storage-repository-types.ts';
import type { FusionBinding, FusionSourceEvent } from './sync-types.ts';
import type { LocalController, LocalSnapshot, LocalRecord } from '../local-contracts.ts';

export type RevisionType = 'edit' | 'revoke' | 'restore';
export interface RevisionCommand extends ObservationCommand { type: RevisionType; recordId: string; expectedRevisionCount: number; text?: string }
export interface RevisionInput { recordId: string; expectedRevisionCount: number; text?: string }
export interface RevisionIssue { recordId: string; type: RevisionType; status: 'conflict' | 'result-unknown' | 'retry-ready'; code: string }
export interface RevisionState { busy: { recordId: string; type: RevisionType | 'reload' | 'query'; operationId: string | null } | null; issue: RevisionIssue | null; message: string }
export interface RevisionResult { status: 'busy' | 'saved' | 'conflict' | 'failed' | 'result-unknown' | 'loaded' | 'retry-ready' | 'unavailable'; code?: string; operationId?: string | null }
export interface RevisionControllerOptions {
  data: Pick<ObservationService, 'execute' | 'readOperation'>; sessionId: string; refresh(): Promise<void>; onChange?(): void; makeId?(): string;
}
export interface ControllerErrorEvent { eventType: string; code: string }
export interface ControllerRevision { revisionId: string; action: string; occurredAt: string; beforeText?: string; afterText?: string }
export interface ControllerRecord extends ObservationRecord {
  capturedAt: string; revoked: boolean; reviewReasons: string[]; audioEvidenceStatus: string;
  errorHistory: ControllerErrorEvent[]; revisionHistory: ControllerRevision[];
}
export interface ControllerDraft extends ObservationDraft { errorHistory: ControllerErrorEvent[] }
export interface ControllerDomainSnapshot extends ObservationSnapshot {
  session: ObservationSnapshot['session'] & { activeCapture: ControllerDraft | null; pendingCaptures: ControllerDraft[] };
  records: ControllerRecord[];
}
export interface RuntimeTranscription { state: string; attemptId: string; generation: number; sequence: number | null; rawText: string | null; source: string | null; missingAudio: boolean; unplayable: boolean; history: string[]; error: string | null }
export interface RuntimeCapture extends CaptureView { transcription: RuntimeTranscription }
export interface RuntimeRecord {
  id: number; recordId: string; captureOrder: number; capturedAt: string; durationMs: number;
  rawText: string; editedText: string | null; revoked: boolean; textSource: string; reviewReasons: string[];
  demoAudioAvailable: boolean; audioEvidenceStatus: string;
  revisionHistory: { revisionId: string; type: string; at: string; before?: string; after?: string }[];
}
export interface TranscriptionRuntimeSnapshot extends CaptureState {
  captures: RuntimeCapture[]; commitBusy: boolean; draining: boolean; records: RuntimeRecord[];
  recordCount: number; activeRecordCount: number; pendingCount: number; recordRevision: RevisionState;
}
export type ControllerRecorder = CaptureRecorder & Partial<Pick<PreparedMicrophone, 'subscribeReadiness'>>;
export interface LocalTranscriptionControllerOptions {
  data: ObservationService; tasks: TranscriptionTaskStore; sessionId: string; recorder?: ControllerRecorder;
  client?: TranscriptionClient; onSessionEnded?(): void; capturePolicy?: CapturePolicy; pollLimit?: number; captureScope?: CaptureJournalScope;
  createCaptureController?: typeof import('./capture-controller.ts').createCaptureController;
  createTranscriptionCoordinator?: typeof import('./transcription-coordinator.ts').createTranscriptionCoordinator;
  createTranscriptionClient?: typeof import('./transcription-client.ts').createTranscriptionClient;
}
export type ObservationExportServices = Omit<ExportControllerOptions, 'sessionId' | 'onChange'>;
export interface ObservationControllerOptions extends LocalTranscriptionControllerOptions {
  context: { observer: string; target: string }; exports: ObservationExportServices; endSession(): Promise<unknown>;
  createExportController?: typeof import('./export-controller.ts').createM021ExportController;
}
export interface ObservationControllerSnapshot extends ObservationViewSnapshot {
  exports: Record<ExportKind, ExportCard>; captureOwned: boolean; sourceRecoveryNeeded: boolean;
}
export interface BusinessObservationController extends ObservationControllerPort {
  [key: string]: unknown;
  snapshot(): ObservationControllerSnapshot;
  subscribe(fn: (value: ObservationControllerSnapshot) => void): () => void;
  edit(id: string, version: number, text: string): Promise<true | { error: string }>;
  revise(id: string, version: number, restoring: boolean): Promise<true | { error: string }>;
  end(): Promise<true | { error: string }>;
  exportAction(id: ExportKind): Promise<boolean | { error: string }>; prepareCleanup(): boolean;
  setSessionState(state: { busy: boolean; session?: { status: string }; message?: string }): void;
  recover(): Promise<void>; idle(): Promise<void>; drain(): Promise<void>; destroy(): void;
  play(id: string): Promise<void>;
}
export interface ControllerSubject { id: string; name: string; number?: number | string }
export interface ControllerClassroom { id: string; title: string; observer: string; selected: string[]; subjects?: ControllerSubject[]; observationTarget?: string; unsyncedNotice?: string }
export interface FusionReview { teacher_subject_id?: string | null; teacher_direction?: string; decision?: string; [key: string]: unknown }
export interface FusionJudgment { judgment_id: string; indicator_id: string; subject_id: string | null; review_version: number; review?: FusionReview | null; [key: string]: unknown }
export interface FusionRecordResult {
  record_id: string; event_id: string; source_revision: number; source?: FusionSourceEvent; judgments: FusionJudgment[];
  children?: FusionRecordResult[]; derived_from?: { parent_id: string; ordinal: number; subject_id: string | null };
  split?: { stale?: boolean; subjectId?: string | null; version: number }; history_complete: boolean; analysis_state: string;
  supported_indicators?: string[]; [key: string]: unknown;
}
export interface RecordGrammar { kind: string; units: unknown[]; checks: unknown; subjectId: string | null; [key: string]: unknown }
export interface FusionPreparation { recordId: string; expectedEventId: string; kind: string; units: unknown[]; checks: unknown; subjectId: string | null }
export interface FusionSplitInput { classId: string; recordId: string; expectedEventId: string; expectedVersion: number; kind?: string; units?: unknown[]; checks?: unknown; subjectId?: string | null; automatic?: boolean; [key: string]: unknown }
export type FusionSplitBody = Pick<FusionSplitInput, 'expectedEventId' | 'expectedVersion' | 'kind' | 'units' | 'checks' | 'subjectId' | 'automatic'> & { [key: string]: unknown };
export interface FusionReviewChoice { direction: string; subjectId?: string | null }
export type FusionReviewChoices = Record<string, string | FusionReviewChoice>;
export interface FusionControllerApi {
  config(): Promise<{ ruleHash: string; supportedRuleHashes?: string[]; supportedIndicators?: string[]; modelRoute?: string; features?: { recordSplit?: boolean; autoPreparation?: boolean } }>;
  classDetails(input: { classId: string }): Promise<{ localSessionId: string | null; role: string; supportedIndicators?: string[]; supported_indicators?: string[] }>;
  postRecordEvents(input: { classId: string; events: FusionSourceEvent[]; preparations?: FusionPreparation[] }): Promise<unknown>;
  changes(input: { classId: string; after: number }): Promise<{ changes: { record_id: string }[]; next_cursor: number; has_more: boolean }>;
  record(input: { classId: string; recordId: string }): Promise<FusionRecordResult>;
  split(input: FusionSplitInput): Promise<FusionRecordResult>;
  review(input: { classId: string; judgmentId: string; expectedEventId: string; expectedReviewVersion: number; decision: string; teacherDirection: string; teacherSubjectId?: string | null }): Promise<unknown>;
  grantObserver(input: { classId: string; memberId: string }): Promise<unknown>;
}
export type ControllerSyncFactory = typeof import('./fusion-sync.ts').createFusionSync;
export interface CloseControllerClassOptions { data: ObservationService; sessionId: string; derived: DerivedRepository; createSync: ControllerSyncFactory; isCurrent(): boolean; memberId?: string }
export interface ClassroomControllerOptions {
  classroom: ControllerClassroom; runtime: { data: ObservationService; tasks: TranscriptionTaskStore };
  exportServices: ObservationExportServices; microphone?: ControllerRecorder; api?: Partial<FusionControllerApi>;
  derived: DerivedRepository; guidanceStore?: GuidanceRepository; endSession(): Promise<unknown>;
  createCaptureController?: LocalTranscriptionControllerOptions['createCaptureController']; captureScope?: CaptureJournalScope;
  createTranscriptionCoordinator?: LocalTranscriptionControllerOptions['createTranscriptionCoordinator'];
  createTranscriptionClient?: LocalTranscriptionControllerOptions['createTranscriptionClient'];
  createExportController?: ObservationControllerOptions['createExportController']; createSync?: ControllerSyncFactory;
  closeClass?(options: CloseControllerClassOptions): Promise<unknown>; isCurrent?(): boolean;
}
export interface ClassroomSourceRecord extends LocalRecord {
  capturedAt: string; at: string; sourceVersion?: number; children: ClassroomSourceRecord[]; eventId?: string;
  grammar: RecordGrammar | null; subjectNames: string[]; revision: string;
}
export interface ClassroomSnapshot extends LocalSnapshot { sourceRecords: ClassroomSourceRecord[]; records: ClassroomSourceRecord[]; guidanceState: GuidanceState }
export interface ClassroomController extends LocalController {
  snapshot(): ClassroomSnapshot; observation: BusinessObservationController; exportController: BusinessObservationController;
  split(recordId: string, version: number, body: FusionSplitBody): Promise<true>;
  review(recordId: string, revision: string, choices: FusionReviewChoices): Promise<true>;
  retry(): Promise<void>; grant(memberId: string): Promise<unknown>;
}
export interface ControllerRawSource extends Omit<ObservationSourceRecord, 'order' | 'revoked' | 'source' | 'durationMs'> {
  order?: number; revoked?: boolean; source?: string; durationMs?: number; remote?: boolean; isDerived?: boolean; parentId?: string;
  parentSequence?: number | string; originalText?: string;
}
export type ControllerCaptureCache = ObservationCaptureView[];
export type ControllerBinding = FusionBinding;
