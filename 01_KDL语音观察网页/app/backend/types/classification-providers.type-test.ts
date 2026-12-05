// noEmit checks use the checked implementations and current storage ports.
import type { createSharedDeepSeekClassifier, parseSharedClassification } from '../m028-deepseek-classifier.mjs';
import type { createDeepSeekAdvisor, parseAdvice } from '../m028-deepseek-advisor.mjs';
import type { boundedProviderText } from '../m028-provider-response.mjs';
import type { ClassifierPort, AdvisorPort, ProviderBudget, AdviceProviderResult } from './classification-providers.ts';
import type { ExistingAnalysisBudget, SettlementOutcome } from './existing-budget.ts';
import type { EvidenceClassifierPort } from './evidence-store.ts';
import type { ClassifierPort as InterviewClassifier, AdvisorPort as InterviewAdvisor } from './interview-store.ts';
import type { GuidanceAdvisor } from './guidance-store.ts';
import type { EvidenceSourceRef } from './online-evidence.ts';

type Assert<T extends true> = T;
type Assignable<A, B> = [A] extends [B] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type Typed<T> = IsAny<T> extends true ? false : true;
type ActualClassifier = ReturnType<typeof createSharedDeepSeekClassifier>;
type ActualAdvisor = ReturnType<typeof createDeepSeekAdvisor>;
type Classified = Awaited<ReturnType<ActualClassifier['classify']>>;
export type ClassifierImplementation = Assert<Assignable<ActualClassifier, ClassifierPort>>;
export type EvidenceStoragePort = Assert<Assignable<ActualClassifier, EvidenceClassifierPort>>;
export type InterviewStoragePort = Assert<Assignable<ActualClassifier, InterviewClassifier>>;
export type AdvisorImplementation = Assert<Assignable<ActualAdvisor, AdvisorPort>>;
export type GuidanceStoragePort = Assert<Assignable<ActualAdvisor, GuidanceAdvisor>>;
export type InterviewAdvisorPort = Assert<Assignable<ActualAdvisor, InterviewAdvisor>>;
export type ActualBudgetPort = Assert<Assignable<ExistingAnalysisBudget, ProviderBudget>>;
export type UnknownClassificationJSON = Assert<Assignable<unknown, Parameters<typeof parseSharedClassification>[0]>>;
export type UnknownAdviceJSON = Assert<Assignable<unknown, Parameters<typeof parseAdvice>[0]>>;
export type TypedClassificationJSON = Assert<Typed<Parameters<typeof parseSharedClassification>[0]>>;
export type TypedAdviceJSON = Assert<Typed<Parameters<typeof parseAdvice>[0]>>;
export type TypedClassifiedUnits = Assert<Typed<Classified['units'][number]>>;
export type TypedResponseBody = Assert<Typed<Parameters<typeof boundedProviderText>[0]>>;
// @ts-expect-error A ledger permit is unknown until original per-field checks pass.
export type UnknownPermitIsNotAllowed = Assert<Assignable<Awaited<ReturnType<ProviderBudget['reserve']>>, { allowed: true; replay: false }>>;
// @ts-expect-error A lost provider response remains a separate accounting outcome.
export type UnknownIsNotResponded = Assert<Assignable<'outcome_unknown', Extract<SettlementOutcome, 'responded'>>>;
// @ts-expect-error Audio timestamps are never text quote offsets.
export type AudioOffsetIsNotQuote = Assert<Assignable<'milliseconds', EvidenceSourceRef['offset_unit']>>;
// @ts-expect-error Text source revision must remain numeric.
export type SourceRevisionIsNotString = Assert<Assignable<string, EvidenceSourceRef['raw_revision']>>;
// @ts-expect-error Advisor output is a single bounded question, not a score.
export type AdviceIsNotScore = Assert<Assignable<AdviceProviderResult, { score: number }>>;
