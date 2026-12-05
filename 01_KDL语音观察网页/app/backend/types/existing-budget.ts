export type AnalysisTask = 'shared_evidence_classification' | 'classroom_guidance' | 'interview_followup';
export interface ExistingBudgetAuthorization { schema: 'kdl.fusion.live-authorization.v1'; authorized: true; dataClass: 'fictional'; approvalRef: string; maxCalls: number; maxUsd: number; notBefore: number; expiresAt: number; sourceSha256: string }
export interface ActivationCommon { authorized: true; approvalRef: string; authorizationSha256: string; databasePath: string; notBefore: number; expiresAt: number; provider: 'deepseek'; model: 'deepseek-flash' }
export type ExistingBudgetActivation = (ActivationCommon & { schema: 'kdl.m028.analysis-activation.v2'; scope: 'online-analysis'; tasks: AnalysisTask[] }) | (ActivationCommon & { schema: 'kdl.m028.classification-activation.v1'; scope: 'online-classification' });
export interface EffectiveBudgetAuthorization extends ExistingBudgetAuthorization { allowedTasks: AnalysisTask[]; effectiveNotBefore: number; effectiveExpiresAt: number }
export interface AnalysisBudgetRequest { jobId: string; classId: string; materialId: string; provider: 'deepseek'; task: AnalysisTask; model: 'deepseek-flash'; sourceVersion: number; sourceHash: string; requestHash: string; maxTokens: number; requestBody: string }
export interface BudgetUsage { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
export type SettlementOutcome = 'responded' | 'outcome_unknown';
export interface BudgetSettlementRequest { reservationId: string; jobId: string; requestHash: string; outcome: SettlementOutcome; usage?: unknown }
export interface BudgetTableColumn { name: string; pk: number }
export interface BudgetLedgerRow { approval_ref: string; event_id: string; provider: string; request_hash: string; reserved_usd: number; status: string; result: Uint8Array | string | null; created_at: number }
export interface BudgetTotals { calls: number; reservedUsd: number; recordSlots: number; deepseekCalls: number; comparisonCalls: number }
export type BudgetModelRoute = 'not_started' | 'expired' | 'budget_exhausted' | 'enabled';
export interface ExistingBudgetStatus { modelRoute: BudgetModelRoute; allowedTasks: AnalysisTask[]; remainingCalls: number; reservedUsd: number; maxUsd: number; analysisRecordLimit: number; usedAnalysisRecords: number; remainingAnalysisRecords: number; recordSlots: number; deepseekCalls: number; comparisonCalls: number; automaticRetries: 0 }
export interface BudgetReservationRow { reservation_id: string; approval_ref: string; job_id: string; event_id: string; request_hash: string; binding_hash: string; binding_json: string; reserved_usd: number; outcome: 'reserved' | SettlementOutcome; usage_json: string | null; created_at: number }
export type BudgetReservation = { allowed: true; replay: false; reservationId: string; jobId: string; requestHash: string } | { allowed: false; replay: true; reservationId: string; jobId: string; requestHash: string; reason: 'already_reserved'; outcome: BudgetReservationRow['outcome'] } | { allowed: false; replay: false; reason: BudgetModelRoute | 'task_not_authorized' };
export interface BudgetSettlement { settled: true; duplicate: boolean; outcome: SettlementOutcome }
export interface ExistingBudgetOptions { databasePath?: string; authorizationPath?: string; expectedApprovalRef?: string; activationPath?: string; readOnly?: boolean; now?: () => number }
export interface ExistingAnalysisBudget { status(): ExistingBudgetStatus; reserve(request: unknown): BudgetReservation; settle(request: unknown): BudgetSettlement; close(): void }
