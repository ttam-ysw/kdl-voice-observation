// noEmit checks target the checked JS implementation and real storage ports.
import type { openClassroomGuidanceStore } from '../m028-guidance-store.mjs';
import type { validateClassroomGuidance, buildClassroomGuidanceContext } from '../m028-classroom-guidance.mjs';
import type { calculateClassroomFrequency } from '../m028-stage-guidance.mjs';
import type { GuidanceStore, GuidanceStoreOptions, GuidanceJobStatus, GuidanceView, FrequencyResult } from './guidance-store.ts';
import type { OnlineClassroomStore } from './online-store.ts';
import type { SharedMaterialStore } from './shared-store.ts';
import type { InterviewStore } from './interview-store.ts';
import type { EvidenceStore } from './evidence-store.ts';

type Assert<T extends true> = T;
type Assignable<A, B> = [A] extends [B] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type Typed<T> = IsAny<T> extends true ? false : true;
type Actual = ReturnType<typeof openClassroomGuidanceStore>;
export type ActualPort = Assert<Assignable<Actual, GuidanceStore>>;
export type TypedView = Assert<Typed<ReturnType<Actual['get']>>>;
export type TypedCurrent = Assert<Typed<ReturnType<Actual['get']>['state']['current']>>;
export type TypedContext = Assert<Typed<ReturnType<typeof buildClassroomGuidanceContext>>>;
export type TypedFrequency = Assert<Typed<ReturnType<typeof calculateClassroomFrequency>>>;
export type UnknownCommands = Assert<Assignable<unknown, Parameters<Actual['execute']>[1]>>;
export type UnknownModelResult = Assert<Assignable<unknown, Parameters<typeof validateClassroomGuidance>[0]>>;
export type TypedCommands = Assert<Typed<Parameters<Actual['execute']>[1]>>;
export type RealClassroomPort = Assert<Assignable<OnlineClassroomStore, NonNullable<GuidanceStoreOptions['onlineClassrooms']>>>;
export type RealMaterialPort = Assert<Assignable<SharedMaterialStore, NonNullable<GuidanceStoreOptions['onlineMaterials']>>>;
export type RealInterviewPort = Assert<Assignable<InterviewStore, NonNullable<GuidanceStoreOptions['onlineInterviews']>>>;
export type RealEvidencePort = Assert<Assignable<EvidenceStore, NonNullable<GuidanceStoreOptions['onlineEvidence']>>>;
// @ts-expect-error An unknown paid outcome is not a completed request.
export type UnknownOutcomeIsNotSuccess = Assert<Assignable<'outcome_unknown', Extract<GuidanceJobStatus, 'completed'>>>;
// @ts-expect-error First projection and unavailable scope may have no current card.
export type CurrentMayBeAbsent = Assert<Assignable<GuidanceView['state']['current'], { question: string }>>;
// @ts-expect-error Historical stage tracking starts at an unknown entered time.
export type StageTimeMayBeUnknown = Assert<Assignable<GuidanceView['state']['stageStatus']['competition']['enteredAt'], number>>;
// @ts-expect-error Unknown frequency does not provide measured windows/counts.
export type UnknownFrequencyIsNotMeasurement = Assert<Assignable<Extract<FrequencyResult, {status: 'unknown'}>, { windows: unknown[] }>>;
// @ts-expect-error Reminder projections never become personal score evidence.
export type NoPersonalScoreMutation = Assert<Assignable<true, GuidanceView['personalScoreChanged']>>;
