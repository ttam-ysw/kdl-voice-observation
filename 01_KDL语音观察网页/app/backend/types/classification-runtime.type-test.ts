import type { openSharedClassificationRuntime } from '../m028-classification-runtime.mjs';
import type { SharedClassificationRuntime, ClassificationEnvironment, RuntimeBudgetStatus, RuntimeClassifierPort, RuntimeAdvisorPort } from './classification-runtime.ts';
import type { EvidenceClassifierPort } from './evidence-store.ts';
import type { ClassifierPort as InterviewClassifierPort, AdvisorPort as InterviewAdvisorPort } from './interview-store.ts';
import type { GuidanceAdvisor } from './guidance-store.ts';
type Assert<T extends true> = T;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type ActualRuntime = Awaited<ReturnType<typeof openSharedClassificationRuntime>>;
type RuntimeHasPort = Assert<ActualRuntime extends SharedClassificationRuntime ? true : false>;
type SourceClassifierCompatible = Assert<RuntimeClassifierPort extends EvidenceClassifierPort ? true : false>;
type InterviewClassifierCompatible = Assert<RuntimeClassifierPort extends InterviewClassifierPort ? true : false>;
type InterviewAdvisorCompatible = Assert<RuntimeAdvisorPort extends InterviewAdvisorPort ? true : false>;
type GuidanceAdvisorCompatible = Assert<RuntimeAdvisorPort extends GuidanceAdvisor ? true : false>;
type RuntimeStatusIsTyped = Assert<IsAny<ReturnType<ActualRuntime['status']>> extends false ? true : false>;
declare const runtime: ActualRuntime, env: ClassificationEnvironment, status: RuntimeBudgetStatus;
// @ts-expect-error Environment JSON is unknown before its runtime key/setting guards.
const unvalidatedKey: string = env.KDL_SHARED_DEEPSEEK_KEY;
// @ts-expect-error A disabled or check-only runtime has no callable classifier.
const unconditionalClassifier: RuntimeClassifierPort = runtime.classifier;
// @ts-expect-error An older injected budget may omit task authorization.
const inferredTaskAuthority: string[] = status.allowedTasks;
// @ts-expect-error An absent injected count is not a known zero or known allowance.
const inferredRemainingCalls: number = status.remainingCalls;
void [unvalidatedKey, unconditionalClassifier, inferredTaskAuthority, inferredRemainingCalls];
export type { RuntimeHasPort, SourceClassifierCompatible, InterviewClassifierCompatible, InterviewAdvisorCompatible, GuidanceAdvisorCompatible, RuntimeStatusIsTyped };
