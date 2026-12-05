declare module '*online-student-deck.js' {
  export function createOnlineStudentDeck(options: { cards: import('./adapters.ts').StudentCard[]; pageState?: { index?: number; selectedId?: string | null }; animateEntrance?: boolean; onSelect?: (card: import('./adapters.ts').StudentCard, trigger: HTMLButtonElement) => void; label?: string }): { element: HTMLElement; updateLayout(): void; setCards(cards: import('./adapters.ts').StudentCard[], options?: { preserveIds?: boolean }): void; destroy(): void };
}
declare module '*online-handoff.js' {
  export function createHandoffStage(options: { classroom: import('./contracts.ts').Classroom; member: import('./contracts.ts').Member; memberName(id: string): string; command(name: string, payload: unknown): Promise<{ result: unknown; classroom: import('./contracts.ts').Classroom }>; onChanged?(): void; pageState?: Record<string, unknown>; onDelegated?: ((trigger: HTMLElement) => void) | null }): { element: HTMLElement; readonly working: boolean; update(c: import('./contracts.ts').Classroom): void; updateLayout(): void; destroy(): void };
}
declare module '*online-materials.js' {
  export function openOnlineMaterials(options: { mount: HTMLElement; classroom: import('./contracts.ts').Classroom; member: import('./contracts.ts').Member; memberName(id: string): string; getClass(id: string): Promise<import('./contracts.ts').Classroom>; getCsrfToken(): string; syncLocal(): Promise<unknown>; trigger?: HTMLElement; initialStudentId?: string; initialMaterialId?: string; repository?: { load(id: string): Promise<import('./contracts.ts').MaterialsSnapshot>; clear(): void }; onClose?(): void }): { element: HTMLDialogElement; destroy(): void };
}
declare module '*online-observation-bridge.js' {
  export function createOnlineObservationBridge(options: { mount: HTMLElement; recordingServices?: typeof import('./services/collection-runtime.ts').collectionRecordingServices; createObservationWorkspace?:import('./services/capture-surfaces.ts').CaptureSurfaces['create']; createInterviewCapture?:ReturnType<typeof import('./services/interview-surfaces.ts').createInterviewSurfaces>['create']; onState?(state: { classId: string; recording?: boolean; sharing?: import('./contracts.ts').SharingState } | null): void }): { open(c: import('./contracts.ts').Classroom, controls: import('./adapters.ts').ObservationControls): Promise<void>; syncSaved(c: import('./contracts.ts').Classroom, controls: import('./adapters.ts').ObservationControls): Promise<unknown>; suspend(): void; refreshReadiness(): void; destroy(): void };
}
declare module '*fusion-touch.js' { export function installFusionTouch(): () => void; }
declare module '*interaction-motion.js' { export function installPressMotion(root: HTMLElement): { clear(): void; destroy(): void }; export function clearPressMotion(scope?:HTMLElement|Document):void; }
declare module '*history-popover-motion.js' {
 export interface MotionBox {x:number;y:number;width:number;height:number}
 export function createHistoryPopoverMotion(options:{surface:HTMLElement;body:HTMLElement;capsule:HTMLElement;trigger:HTMLElement;shell:HTMLElement;target:MotionBox;viewport?:boolean;direction?:'up'|'down';onOpened?():void;appearance?:{radius?:number;shadow?:string};retargetOnResize?:boolean;exitSpeed?:number}):{close(done:()=>void):void;destroy():void;settle(next:MotionBox):void};
}
declare module '*screen-motion.js' {
  export function revealTask(element: HTMLElement, direction?: number): void;
  export function mountTaskSurface(element: HTMLElement, trigger?: HTMLElement, options?: { navigation?: boolean }): { close(): Promise<void>; destroy(): void };
  export function transitionTask(element: HTMLElement | null | undefined, change: () => void, direction?: number): void;
}
declare module '*.css';
declare module '*.png' { const url: string; export default url; }
declare module '*fusion-portal-store.js' { export function openFusionPortalStore(owner: string): Promise<import('./local-contracts.ts').PortalMetadataStore>; }
declare module '*local-transcription-service.js' { export function openTranscriptionServices(options?: { openStore?: typeof import('./services/observation-repository.ts').openObservationRepository; openTasks?: typeof import('./services/transcription-task-repository.ts').openTranscriptionTaskRepository; createDataService?: typeof import('./services/observation-service.ts').createObservationService; openNavigation?:typeof import('./services/navigation-repository.ts').openNavigationRepository;createLedgerExports?:typeof import('./services/ledger-export.ts').createLedgerExportService }): { get(): Promise<import('./local-contracts.ts').LocalRuntime> }; }
declare module '*fusion-live-controller.js' { export function createFusionLiveController(options: Record<string, unknown>): Promise<import('./local-contracts.ts').LocalController>; }
declare module '*fusion-card-portal.js' {
  export function createFusionCardPortal(options: { mount: HTMLElement; account: string; candidateRoster: string[]; candidateTones?: Record<string, string>; classes: import('./local-contracts.ts').LocalClass[]; initialClassId?: string; onBrowseClasses?(): void; onProgress?(controller:import('./local-contracts.ts').LocalController,trigger:HTMLElement,host:HTMLElement,onClose:()=>void,onObserve:()=>void):{destroy():void};onReview?(controller:import('./local-contracts.ts').LocalController,trigger:HTMLElement,host:HTMLElement,onClose:()=>void,onObserve:()=>void):{destroy():void};onRecordDetail?(controller: import('./local-contracts.ts').LocalController, id: string, trigger: HTMLElement, host: HTMLElement, onSaved: () => void, onClose?: () => void): { destroy(): void }; onMessages?(trigger: HTMLElement, options?: { beforeNavigate(): boolean }): Promise<void>; prepareMicrophone(): Promise<unknown>; openController(c: import('./local-contracts.ts').LocalClass): Promise<import('./local-contracts.ts').LocalController>; createController(c: import('./local-contracts.ts').LocalClass): Promise<import('./local-contracts.ts').LocalController>; persist(value: import('./local-contracts.ts').LocalMetadata): Promise<void>; onSettings(controller: import('./local-contracts.ts').LocalController, trigger: HTMLElement, host: HTMLElement, onClose: () => void, appendExtras?: unknown): unknown; noticeText?: string }): { refresh(): Promise<void>; suspend(): void; destroy(): void };
}
declare module '*fusion-class-settings.js' { export function openFusionClassSettings(options: { controller: import('./local-contracts.ts').LocalController; trigger: HTMLElement; host: HTMLElement; onClose(): void; appendExtras?: unknown; onReturn?(): void }): unknown; }
declare module '*prepared-microphone.mjs' { export function createPreparedMicrophone(): { prepare(): Promise<unknown>; release(): void; refreshReadiness(): void }; }
declare module '*indexeddb-store.mjs' { export function openObservationStore(): Promise<unknown>; }
declare module '*audio-export.mjs' { export function createAudioExportService(store: unknown): unknown; }
declare module '*export-confirmation.mjs' { export function createExportConfirmationService(store: unknown): unknown; }
declare module '*audio-cleanup.mjs' { export function createAudioCleanupService(store: unknown): unknown; }
declare module '*api-client.mjs' { export function createFusionApi(options: { csrfToken(): string }): { session(): Promise<{ memberId: string; csrfToken: string }>; config(): Promise<{ ruleHash: string }>; createClass(options: { localSessionId: string; context: { subject_ids: string[]; boundary_status: string }; ruleHash: string }): Promise<import('./services/storage-repository-types.ts').DerivedBinding>; postRecordEvents(input:{classId:string;events:import('./services/sync-types.ts').FusionSourceEvent[]}):Promise<unknown> }; }
declare module '*derived-store.mjs' { export function openFusionStore(): Promise<{ readBinding(id: string): Promise<unknown> }>; }
declare module '*guidance-store.mjs' { export function openGuidanceStore(owner: string): Promise<unknown>; }
declare module '*sync-coordinator.mjs' { export function createFusionSync(options: Record<string, unknown>): { enable(binding: unknown): Promise<void> }; }
declare module '*student-card-surface.js' { export function mountStudentCardSurface(dialog: HTMLDialogElement, card: HTMLElement): { opening: Promise<void>; close(): Promise<unknown>; destroy(): void }; }
declare module '*online-material-export.mjs' {
 export function verifyMaterialAudio(material: import('./contracts.ts').Material, bytes: Uint8Array): Promise<Uint8Array>;
 export function exportOnlineMaterials(options:{classroom:import('./contracts.ts').Classroom;materials:import('./contracts.ts').Material[];evidenceBundles?:import('./contracts.ts').EvidenceBundle[];includeAudio?:boolean;fetchAudio(material:import('./contracts.ts').Material):Promise<Uint8Array>}):Promise<{bytes:Uint8Array;filename:string;snapshot:unknown}>;
}
declare module '*fusion-record-detail.js' { export function openFusionRecordDetail(options: { controller: import('./local-contracts.ts').LocalController; id: string; trigger: HTMLElement; shell: HTMLElement; onSaved?(): void; onClose?(): void }): { node: HTMLElement; destroy(): void; close(): void }; }
declare module '*online-interviews.js' { export function createOnlineInterviews(options: { member: import('./contracts.ts').Member; memberName(id: string): string; request(path: string, options?: import('./api.ts').RequestOptions): Promise<unknown>; scroller: HTMLElement; embedded?: boolean; onNavigate?(page: unknown): void; onRecords?(records: import('./contracts.ts').Interview[]): void }): { element: HTMLElement; activate(classroom: import('./contracts.ts').Classroom): Promise<void>; open(id: string, trigger?: HTMLElement, extra?: Record<string, unknown>): void; back(): boolean; destroy(): void; deactivate(): void; readonly currentPage: unknown }; }
declare module '*fusion-motion.js' {
 export interface FusionDialogApi { head:HTMLElement;append(...nodes:HTMLElement[]):void;layout():void;close(next?:()=>void):void }
 export function createFusionDialog(options:{shell:HTMLElement;trigger:HTMLElement;title:string;bounded?:boolean;testId?:string;closeTestId?:string;onClose?():void;build(api:FusionDialogApi):void}):{node:HTMLDialogElement;close():void;destroy():void};
}
declare module '*review-export.mjs' { export function reviewWorkbook(state:import('./local-contracts.ts').LocalSnapshot):Uint8Array; }
declare module '*m021-workspace.js' { export function createM021Workspace(options:{controller:import('./local-contracts.ts').LocalController['exportController']|import('./local-contracts.ts').LocalController['observation'];paint?:boolean;onNewClass?():void}):{element:HTMLElement;recorder:{interrupt():Promise<unknown>;setLocked(locked:boolean,options?:{preparationLocked?:boolean}):void;setPrepared():void;getState():{phase:string}};destroy():void}; }
declare module '*processing-progress.mjs' { export const processingStages:readonly {id:import('./local-progress.ts').ProgressStage;label:string}[]; }
declare module '*record-grammar.mjs' { export function recordNumber(value:number|string):string; export const grammarKinds:Record<string,string>; }
declare module '*guidance-catalog.mjs' { export const guidanceCatalog:{indicators:readonly{id:string;name:string;reminderNote:string;domain:string;dimension:string}[];phases:readonly{id:string;name:string}[]}; }
declare module '*evidence-coverage.mjs' { export const coverageLabels:Readonly<Record<import('./local-panels.ts').CoverageState,string>>; }
declare module '*observation-guidance.mjs' { export const opportunityLabels:Readonly<Record<import('./local-panels.ts').OpportunityState,string>>;export function opportunityFor(state:import('./local-panels.ts').LocalGuidanceState,subjectId:string,code:string):import('./local-panels.ts').LocalOpportunity; }

declare module '*guidance-prompts.mjs' {export const phaseNames:Record<string,string>;}
declare module '*fusion-player-transition.js' {
 export function capturePlayerCards(root:HTMLElement,ids:string[]):import('./local-contracts.ts').LocalPlayerCardSource[];
 export function flyPlayerCards(options:{host:HTMLElement;sources:import('./local-contracts.ts').LocalPlayerCardSource[];destination:HTMLElement;reduced:boolean}):{finished:Promise<unknown>;cancel():void};
}
declare module '*fusion-card-direction.js' {export function createDirectionSlider(options:{id:string;value:string;title:string;onChange(value:string,text?:string):void}):HTMLElement&{dispose?():void};}
