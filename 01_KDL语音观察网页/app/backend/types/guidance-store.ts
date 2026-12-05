// Backend-only descriptions of the existing reminder projections and SQLite JSON.
// These types neither validate historical records nor authorize model requests.
import type { PhaseId, ClassMember, Assignment, CaptureLease, Material, SourceReference } from '../../contracts/collection-contracts.ts';
import type { EvidenceSource, EvidenceUnit } from './online-evidence.ts';
import type { ModelMetadata } from './interview-store.ts';
import type { TaskExecutionOptions, TaskExecutionController } from '../core/task-execution.mjs';

export interface GuidanceClassroom {
  id: string; members: ClassMember[]; students?: { id: string }[];
  assignments?: Assignment[]; indicatorIds?: string[]; captureLeases?: CaptureLease[];
  plannedEndAt?: string;
}
export type GuidanceMaterial = Material & { revoked?: boolean };
export interface GuidanceBatch { id?: string; source: EvidenceSource; stale: boolean; units: EvidenceUnit[]; identityVersion?: number }
export interface GuidanceBundle { materialId: string; revision?: number; status: string; current: GuidanceBatch | null }
export interface GuidanceTurn { id: string; version: number; identityVersion: number; revoked?: boolean; effectiveText?: string | null; chunkIds?: string[]; firstFinal?: unknown; manualOriginal?: unknown; evidence?: { revision: number; current: GuidanceBatch | null } }
export interface GuidanceInterview { id: string; classId: string; authorId: string; state: string; turns?: GuidanceTurn[]; chunks?: { id: string; audioReady: boolean }[] }
export interface GuidanceScope { subjectIds: string[]; indicatorIds: string[] }
export interface GuidanceCell { subjectId: string; indicatorId: string; involved: boolean; pending: boolean; sourceIds: string[]; source_refs: SourceReference[] }
export interface GuidanceCoverage { subjectId: string; involved: number; planned: number; pending: number }
export interface GuidanceCandidate { id: string; taskId: string; subjectIds: string[]; indicatorIds: string[]; condition: string; question: string; phase: string }
export interface GuidanceRequestInput {
  schema: string; classId: string; memberId: string; phase: string; binding: string; scope: GuidanceScope;
  candidates: GuidanceCandidate[]; context: { sources: EvidenceSource[]; source_refs: SourceReference[]; coverage: GuidanceCoverage[]; notice: string };
}
export interface GuidanceContext {
  schema: string; classId: string; memberId: string; phase: string; binding: string; scope: GuidanceScope;
  cells: GuidanceCell[]; coverage: GuidanceCoverage[]; candidates: GuidanceCandidate[]; sources: EvidenceSource[]; source_refs: SourceReference[];
  transportKnown: boolean; ready: boolean; inactive: boolean; notApplicable: boolean; allInvolved: boolean; observationElapsedMs: number;
  status: 'not_applicable' | 'all_involved' | 'pending' | 'gaps'; notice: string; requestInput: GuidanceRequestInput;
}
export interface GuidanceProjectionInput { classroom?: GuidanceClassroom; memberId?: string; materials?: GuidanceMaterial[]; bundles?: GuidanceBundle[]; interviews?: GuidanceInterview[]; now?: number; phase?: string; opportunities?: Record<string, { status: string } | null>; syncKnown?: boolean }
export interface GuidanceSuggestion extends Omit<GuidanceCandidate, 'taskId'> { taskId?: string; candidateId: string; origin: 'system' | 'model'; binding: string; source_refs: SourceReference[]; model?: ModelMetadata }
export interface GuidanceHistory extends GuidanceSuggestion { replacedAt: number; reason: string }
export interface GuidanceState { schema: string; current: GuidanceSuggestion | null; history: GuidanceHistory[]; prepared: GuidanceSuggestion | null; cooldowns: Record<string, number>; elapsedMs: number; clockAt: number | null; lastNotifiedId: string | null; stage?: StageState }
export type GuidanceEvent = { type: 'refresh' | 'next' | 'notify' } | { type: 'result'; result: unknown };
export interface StageMajority { target: string; since: number; validUntil?: number; N?: number; m?: number; memberIds?: string[] }
export interface StageState { phase: string | null; enteredAt: number | null; majority: StageMajority | null; keptMajorityStage: string | null; handledCompetitionRound: number; handledEnding: number | null }
export interface StageInput { classroom: GuidanceClassroom; memberId?: string; materials?: GuidanceMaterial[]; bundles?: GuidanceBundle[]; now?: number; recording?: boolean }
export interface FrequencyWindow { startAt: number; endAt: number; personMs: number; count: number; materialIds: string[]; ratePerPersonMinute?: number }
export type FrequencyResult = { [S in 'disabled' | 'not_due' | 'unknown' | 'not_applicable']: { status: S; reason: string; remainingMs?: number; notice?: string } }['disabled' | 'not_due' | 'unknown' | 'not_applicable']
  | { status: 'decreased' | 'stable' | 'insufficient'; reason: string; remainingMs: number; observerIds: string[]; windows: FrequencyWindow[]; decreaseFraction: number | null };
export interface StageReminder { id: string; stage: string; reason: 'majority' | 'ending_frequency' | 'competition_12min'; question: string; source: StageMajority | FrequencyResult | { enteredAt: number | null; elapsedMs: number; round: number }; notificationKey?: string }
export interface StageResult { state: StageState; stageReminder: StageReminder | null; stageStatus: { majority: Partial<Omit<StageMajority, 'target'>> & { target: string | null; qualified: boolean; keptStage: string | null }; competition: { status: string; enteredAt: number | null; elapsedMs: number; nextAfterMs: number | null }; frequency: FrequencyResult } }
export type GuidanceJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stale' | 'outcome_unknown';
export interface GuidanceOwner { id: string; pid: number }
export interface GuidanceJob { id: string; classId: string; actor: string; binding: string; status: GuidanceJobStatus; createdAt: string; finishedAt: string | null; requestKey: string; errorCode: string | null; retryOf: string | null; input: GuidanceRequestInput; owner?: GuidanceOwner; startedAt?: string }
export interface GuidanceDataRow { data: string; [column: string]: import('node:sqlite').SQLOutputValue }
export interface GuidanceStateRow extends GuidanceDataRow { class_id: string; actor_id: string }
export interface GuidanceJobRow extends GuidanceStateRow { id: string; binding: string; status: GuidanceJobStatus }
export interface GuidanceReceiptRow { class_id: string; actor_id: string; operation_id: string; signature: string }
export interface GuidanceView {
  schema: 'kdl.guidance.v1'; classId: string; memberId: string;
  state: { current: GuidanceSuggestion | null; status: GuidanceJobStatus | 'system' | 'unavailable'; notice: string; notificationKey: string | null; retryAllowed: boolean; automaticRetry: false; history: GuidanceHistory[]; stageReminder: StageReminder | null; stageStatus: StageResult['stageStatus'] };
  context: { binding: string; phase: string; scope: GuidanceScope; coverage: GuidanceCoverage[]; status: GuidanceContext['status']; recording: boolean; notice: string }; available: boolean;
  job: { id: string; binding: string; status: GuidanceJobStatus; createdAt: string; finishedAt: string | null; errorCode: string | null; retryAllowed: boolean; automaticRetry: false } | null;
  evidenceScope: 'classroom_reminders_only'; personalScoreChanged: false;
}
export interface GuidanceAdvisor { available: boolean | ((purpose: 'classroom_guidance') => boolean); generateClassroomGuidance(input: GuidanceRequestInput & { jobId: string }): Promise<unknown> }
export interface GuidanceStoreOptions extends TaskExecutionOptions { directory?: string; onlineClassrooms?: { classDetails(actor: string, classId: string): { classroom: GuidanceClassroom } }; onlineMaterials?: { list(actor: string, classId: string): { materials: GuidanceMaterial[] } }; onlineEvidence?: { list(actor: string, classId: string): { bundles: GuidanceBundle[] } } | null; onlineInterviews?: { list(actor: string, classId: string): { interviews: GuidanceInterview[] } } | null; advisor?: GuidanceAdvisor | null; now?: () => number }
export interface GuidanceStore { execution?: TaskExecutionController; get(actor: string, classId: string): GuidanceView; execute(actor: string, input: unknown): GuidanceView; schedule(actor: string, classId: string): boolean; idle(): Promise<void>; close(): void }
export type GuidanceStorePort = GuidanceStore;
export type GuidanceRoute = { kind: 'command' } | { kind: 'read'; classId: string };
export type { PhaseId };
