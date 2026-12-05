import type { Interview, InterviewCommandResponse, InterviewListResponse } from '../../contracts/collection-contracts.ts';
import type { Interview as VueInterview } from '../../frontend-pilot/src/contracts.ts';
import type { InterviewStorePort } from './collection-api.ts';
import type { StoredTurn, ClassificationJob, StoredVoiceprint } from './interview-store.ts';
import { openInterviewStore } from '../m028-interview-store.mjs';
import { validateUnits } from '../../fusion/online-evidence.mjs';
type Assert<T extends true> = T;
type IsAny<T> = 0 extends 1 & T ? true : false;
type Store = ReturnType<typeof openInterviewStore>;
type PortCompatible = Assert<Store extends InterviewStorePort ? true : false>;
type PublicInterviewCompatible = Assert<ReturnType<Store['interview']> extends Interview ? true : false>;
type VueInterviewCompatible = Assert<ReturnType<Store['interview']> extends VueInterview ? true : false>;
type CommandCompatible = Assert<ReturnType<Store['execute']> extends InterviewCommandResponse ? true : false>;
type ListCompatible = Assert<ReturnType<Store['list']> extends InterviewListResponse ? true : false>;
type TurnEvidenceIsTyped = Assert<IsAny<StoredTurn['evidence']['current']> extends false ? true : false>;
type ClassificationSourceIsTyped = Assert<IsAny<ClassificationJob['source']> extends false ? true : false>;
type UnitsAreTyped = Assert<IsAny<ReturnType<typeof validateUnits>[number]> extends false ? true : false>;
declare const turn: StoredTurn;
declare const job: ClassificationJob;
declare const profile: StoredVoiceprint;
// @ts-expect-error A saved manual turn does not prove any first ASR final exists.
const firstFinal: string = turn.firstFinal.text;
// @ts-expect-error Audio alignment provenance stays manual or ASR, never a recording state.
const alignment: 'recording' = turn.audio!.method;
// @ts-expect-error Unknown/failed provider outcome cannot be treated as completed.
const complete: 'completed' = job.status;
// @ts-expect-error Server raw provider payload is unknown and requires its own validation.
const providerText: string = (null as unknown as ReturnType<Store['interview']>).providerEvents[0].raw;
// @ts-expect-error A local voiceprint draft never proves remote registration.
const registered: true = profile.providerRegistered;
void [firstFinal, alignment, complete, providerText, registered];
export type { PortCompatible, PublicInterviewCompatible, VueInterviewCompatible, CommandCompatible, ListCompatible, TurnEvidenceIsTyped, ClassificationSourceIsTyped, UnitsAreTyped };
