import type { ExistingAnalysisBudget, ExistingBudgetOptions, ExistingBudgetStatus, AnalysisTask } from './existing-budget.ts';
import type { ClassifierOptions, ClassifierPort, AdvisorOptions, AdvisorPort } from './classification-providers.ts';
export type ClassificationEnvironment = Record<string, unknown>;
export interface ClassificationSettings { authorizationPath: string; databasePath: string; approvalRef: string; activationPath: string; model: 'deepseek-flash'; keyFile?: string }
// The real ledger supplies every count; injected older ports may omit task lists
// and counts. Keep those values optional instead of inventing zeros or authority.
export interface RuntimeBudgetStatus extends Partial<Omit<ExistingBudgetStatus, 'modelRoute'>> { modelRoute: ExistingBudgetStatus['modelRoute']; allowedTasks?: AnalysisTask[] }
export interface RuntimeBudgetPort extends Pick<ExistingAnalysisBudget, 'reserve' | 'settle' | 'close'> { status(): RuntimeBudgetStatus }
export interface ClassificationRuntimeOptions {
  check?: boolean; admissionOnly?: boolean; publicDirectory?: string; now?: () => number;
  /** Trusted managed-release binding, never sourced from an HTTP/env assertion. */
  expectedBudgetPath?: string;
  /** Actual collection state binding, checked against parsed settings before budget construction. */
  maintenanceDirectory?: string;
  openBudget?: (options: ExistingBudgetOptions) => RuntimeBudgetPort;
  createClassifier?: (options: ClassifierOptions) => ClassifierPort;
  createAdvisor?: (options: AdvisorOptions) => AdvisorPort;
}
interface StatusProjection extends Partial<Omit<RuntimeBudgetStatus, 'modelRoute'>> { enabled: boolean; available: boolean; keyConfigured: boolean }
export interface DisabledClassificationStatus extends StatusProjection { enabled: false; available: false; modelRoute: 'disabled'; keyConfigured: false }
export interface ClosedClassificationStatus extends StatusProjection { enabled: true; available: false; modelRoute: 'closed'; keyConfigured: false }
export interface ActiveClassificationStatus extends RuntimeBudgetStatus { enabled: true; available: boolean; keyConfigured: boolean; requestedModel: 'deepseek-flash'; checkOnly: boolean; admissionOnly?: boolean }
export type ClassificationRuntimeStatus = DisabledClassificationStatus | ClosedClassificationStatus | ActiveClassificationStatus;
export interface RuntimeClassifierPort extends Omit<ClassifierPort, 'available'> { available(): boolean }
export interface RuntimeAdvisorPort extends Omit<AdvisorPort, 'available'> { available(task?: 'classroom_guidance' | 'interview_followup'): boolean }
export interface SharedClassificationRuntime { classifier: RuntimeClassifierPort | undefined; advisor: RuntimeAdvisorPort | undefined; budget: RuntimeBudgetPort | undefined; admission(task: AnalysisTask): boolean; status(): ClassificationRuntimeStatus; close(): void }
