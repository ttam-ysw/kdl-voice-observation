// noEmit-only checks against the checked JS implementation, not a replacement
// declaration of an unchecked store. Browser DTOs remain free of Node types.
import type { openSharedMaterialStore } from '../m028-shared-store.mjs';
import type { SharedStorePort } from './collection-api.ts';
import type { Material, MaterialListResponse, MaterialRevisionRequest } from '../../contracts/collection-contracts.ts';
import type { Material as PilotMaterial, MaterialListState as PilotMaterialListState } from '../../frontend-pilot/src/contracts.ts';

type Assert<T extends true> = T;
type Assignable<From, To> = [From] extends [To] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsTyped<T> = IsAny<T> extends true ? false : true;
type ActualStore = ReturnType<typeof openSharedMaterialStore>;
type ActualMaterial = ReturnType<ActualStore['material']>;
type ActualList = ReturnType<ActualStore['list']>;
type ActualAudio = ReturnType<ActualStore['audio']>;

export type ImplementationSuppliesTransport = Assert<Assignable<ActualStore, SharedStorePort>>;
export type MaterialIsTyped = Assert<IsTyped<ActualMaterial>>;
export type ListIsTyped = Assert<IsTyped<ActualList>>;
export type AudioIsTyped = Assert<IsTyped<ActualAudio>>;
export type MaterialSuppliesWire = Assert<Assignable<ActualMaterial, Material>>;
export type ListSuppliesWire = Assert<Assignable<ActualList, MaterialListResponse>>;
export type MaterialSuppliesVue = Assert<Assignable<ActualMaterial, PilotMaterial>>;
export type MaterialStateSuppliesVue = Assert<Assignable<ActualList['state'], PilotMaterialListState>>;
export type SourceInputRemainsUnknown = Assert<Assignable<unknown, Parameters<ActualStore['registerSource']>[2]>>;
export type SourceInputIsTyped = Assert<IsTyped<Parameters<ActualStore['registerSource']>[2]>>;
export type TranscriptInputRemainsUnknown = Assert<Assignable<unknown, Parameters<ActualStore['putTranscript']>[2]>>;
export type RevisionInputRemainsUnknown = Assert<Assignable<unknown, Parameters<ActualStore['revise']>[2]>>;

// @ts-expect-error An original transcript is allowed to be absent until captured.
export type MissingOriginalIsNotText = Assert<Assignable<ActualMaterial['firstTranscript'], { text: string }>>;
// @ts-expect-error A stale/unknown reported upload count is not known zero.
export type UnknownCountIsNotZero = Assert<Assignable<ActualList['state']['members'][number]['pendingUploads'], number>>;
// @ts-expect-error Editing text uses the material version, not the classroom revision field.
export type WrongVersionDomainRejected = Assert<Assignable<
  { operationId: string; expectedRevision: number; text: string }, MaterialRevisionRequest
>>;
// @ts-expect-error Audio readiness is a boolean; pending text is represented separately.
export type MixedAudioStateRejected = Assert<Assignable<'waiting_transcript', ActualMaterial['audioReady']>>;
// @ts-expect-error Raw audio must retain actual bytes rather than a JSON string.
export type JsonAudioRejected = Assert<Assignable<string, ActualAudio['bytes']>>;
