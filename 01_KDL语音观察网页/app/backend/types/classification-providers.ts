// Backend-only provider ports. Network JSON and ledger permits remain unknown
// until the original runtime checks establish their individual fields.
import type { EvidenceSource, EvidenceUnit, EvidenceSourceRef } from './online-evidence.ts';
import type { InterviewIdentity } from '../../contracts/collection-contracts.ts';
import type { GuidanceRequestInput } from './guidance-store.ts';
import type { FollowupInput, ModelMetadata, ContextTurn } from './interview-store.ts';
import type { AnalysisTask, BudgetUsage, SettlementOutcome } from './existing-budget.ts';

export interface ClassificationRule { id: string; name: string; domain: string; dimension: string; anchor: string; boundary: string; measure: string; cognition: string; legacy: string }
export interface ClassificationRules { version: string; source_name: string; source_sha256: string; indicators: ClassificationRule[] }
export interface ClassificationClassroom { id: string; students: { id: string; name: string; number: string | number }[] }
export interface ClassificationInterviewContext { interviewId: string; turnId: string; identity: InterviewIdentity; identityVersion: number; contextTurns?: ContextTurn[] }
export interface ClassificationParserInput { source: EvidenceSource; classroom: ClassificationClassroom; interviewContext?: ClassificationInterviewContext | null; rules?: ClassificationRules }
export interface SharedClassifierInput { material: { id: string; version: number; effectiveText?: string | null; firstTranscript?: { text: string } | null; audioReady: boolean; interviewContext?: ClassificationInterviewContext | null }; classroom: ClassificationClassroom; source: EvidenceSource; jobId: string }
export interface ClassificationBudgetRequest { jobId: string; classId: string; materialId: string; provider: 'deepseek'; task: AnalysisTask; model: string; sourceVersion: number; sourceHash: string; requestHash: string; maxTokens: number; requestBody: string }
export interface ClassificationSettlement { reservationId: string; jobId: string; requestHash: string; outcome: SettlementOutcome; usage: BudgetUsage | null }
export interface ProviderBudget { reserve(request: ClassificationBudgetRequest): unknown | Promise<unknown>; settle(request: ClassificationSettlement): unknown | Promise<unknown> }
export interface ProviderResponse { ok: boolean; body?: { getReader(): { read(): Promise<{ done: false; value: Uint8Array } | {done: true; value?: unknown}>; cancel(): Promise<unknown>; releaseLock(): void } } | null; text(): Promise<string> }
export type ProviderFetcher = (url: string, options: { method: 'POST'; redirect: 'error'; signal: AbortSignal; headers: Record<string, string>; body: string }) => Promise<ProviderResponse>;
export interface ClassifierOptions { apiKey?: string; model?: string; budget?: ProviderBudget | null; fetcher?: ProviderFetcher; timeoutMs?: number; maxTokens?: number }
export interface ProviderModel extends ModelMetadata { provider: 'deepseek'; requestedModel: string | null; actualModel?: string | null; promptVersion: string; ruleHash: string; requestHash?: string; usage?: BudgetUsage | null }
export interface ClassificationResult { units: EvidenceUnit[]; model?: ModelMetadata | null }
export interface SharedClassificationResult extends ClassificationResult { model: ProviderModel }
export interface ClassifierPort { available: boolean | (() => boolean); metadata?: unknown; classify(input: SharedClassifierInput): Promise<ClassificationResult> }
export type AdviceTask = 'classroom_guidance' | 'interview_followup';
export interface AdviceInput {
  jobId?: string; classId?: string; memberId?: string; binding: string; phase?: string;
  classroom?: ClassificationClassroom; interview?: { id: string; outline: string[] };
  scope?: { subjectIds?: string[]; indicatorIds?: string[]; ownedStudentIds?: string[]; plannedIndicatorIds?: string[]; stage?: string };
  candidates?: { subjectIds: string[]; indicatorIds: string[]; condition?: string }[];
  context: { sources?: EvidenceSource[]; source_refs?: EvidenceSourceRef[]; turns?: { source: EvidenceSource }[]; ownedStudentIds?: string[]; plannedIndicatorIds?: string[]; stage?: string };
}
export interface AdviceResult { question: string; condition: string; subjectIds: string[]; indicatorIds: string[]; source_refs: EvidenceSourceRef[] }
export interface AdviceProviderResult extends AdviceResult { model: ProviderModel }
export interface AdvisorOptions { apiKey?: string; model?: string; budget?: ProviderBudget | null; fetcher?: ProviderFetcher; timeoutMs?: number; maxTokens?: number }
export interface AdvisorPort { available: boolean | ((task?: AdviceTask) => boolean); generateClassroomGuidance(input: GuidanceRequestInput & { jobId: string }): Promise<unknown>; generateInterviewFollowup(input: FollowupInput & { jobId: string }): Promise<unknown> }
export interface AdviceContext { sources: EvidenceSource[]; subjectIds: string[]; indicatorIds: string[]; interview: boolean }
export type { BudgetUsage, EvidenceSource, EvidenceUnit, EvidenceSourceRef };
