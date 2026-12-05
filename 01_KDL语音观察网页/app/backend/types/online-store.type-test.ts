// noEmit-only checks against the exported .mjs implementation. Type imports
// cannot open SQLite, construct a store, or load browser code at runtime.
import type { openOnlineClassroomStore } from '../m028-online-store.mjs';
import type { OnlineStorePort } from './collection-api.ts';
import type { OnlineState, Receipt, TransactionResult } from './online-store.ts';
import type {
  Workspace, ClassroomResponse, CommandResponse, PhaseId,
} from '../../contracts/collection-contracts.ts';
import type {
  Workspace as PilotWorkspace, Classroom as PilotClassroom,
} from '../../frontend-pilot/src/contracts.ts';

type Assert<T extends true> = T;
type Assignable<From, To> = [From] extends [To] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsTyped<T> = IsAny<T> extends true ? false : true;
type ActualStore = ReturnType<typeof openOnlineClassroomStore>;
type ActualWorkspace = ReturnType<ActualStore['workspace']>;
type ActualClassroomResponse = ReturnType<ActualStore['classDetails']>;
type ActualCommandResponse = ReturnType<ActualStore['execute']>;
type ActualMaterialContext = ReturnType<ActualStore['materialContext']>;

// These originate in the JS module's checked function, rather than comparing
// two hand-written interfaces. Its annotated return is checked against every
// returned method by checkJs before these consumer compatibility checks pass.
export type ImplementationSuppliesTransport = Assert<Assignable<ActualStore, OnlineStorePort>>;
export type WorkspaceIsTyped = Assert<IsTyped<ActualWorkspace>>;
export type ClassroomIsTyped = Assert<IsTyped<ActualClassroomResponse>>;
export type CommandIsTyped = Assert<IsTyped<ActualCommandResponse>>;
export type WorkspaceSuppliesWire = Assert<Assignable<ActualWorkspace, Workspace>>;
export type ClassroomSuppliesWire = Assert<Assignable<ActualClassroomResponse, ClassroomResponse>>;
export type CommandSuppliesWire = Assert<Assignable<ActualCommandResponse, CommandResponse>>;
export type WorkspaceSuppliesVue = Assert<Assignable<ActualWorkspace, PilotWorkspace>>;
export type ClassroomSuppliesVue = Assert<Assignable<ActualClassroomResponse['classroom'], PilotClassroom>>;
export type CatalogPhasesStayTyped = Assert<Assignable<ActualWorkspace['phases'][number]['id'], PhaseId>>;
export type CapturePhaseStaysTyped = Assert<Assignable<
  ActualMaterialContext['captureLeases'][number]['stageAtCapture'], PhaseId | undefined
>>;

// Unknown network input remains accepted at this boundary so the existing
// runtime validators, rather than a type cast, decide whether to commit it.
export type CommandInputRemainsUnknown = Assert<Assignable<unknown, Parameters<ActualStore['execute']>[1]>>;
export type CommandInputIsNotAny = Assert<IsTyped<Parameters<ActualStore['execute']>[1]>>;

type WrongSchemaState = Omit<OnlineState, 'schema'> & { schema: 'kdl.shared.v1' };
// @ts-expect-error A shared-material snapshot cannot become classroom state.
export type WrongPersistedSchemaRejected = Assert<Assignable<WrongSchemaState, OnlineState>>;
type RecordingClassroom = Omit<OnlineState['classes'][number], 'status'> & { status: 'recording' };
// @ts-expect-error Recording belongs to capture/observation, not classroom lifecycle.
export type MixedLifecycleRejected = Assert<Assignable<RecordingClassroom, OnlineState['classes'][number]>>;
// @ts-expect-error A receipt must retain the committed protocol envelope, not just its revision.
export type IncompleteReceiptRejected = Assert<Assignable<{ revision: number }, Receipt['response']>>;
// @ts-expect-error Replayed and freshly committed transactions both return an actual response.
export type WrongTransactionValueRejected = Assert<Assignable<
  { changed: false; value: { protocol: 'kdl.shared.v1'; revision: number } },
  TransactionResult<ActualCommandResponse>
>>;
// @ts-expect-error Unknown phase names cannot enter a typed capture reservation.
export type InventedCapturePhaseRejected = Assert<Assignable<'PX', NonNullable<
  ActualMaterialContext['captureLeases'][number]['stageAtCapture']
>>>;
