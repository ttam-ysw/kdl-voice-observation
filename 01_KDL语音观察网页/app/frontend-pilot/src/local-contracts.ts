import { object, stale } from './contracts.ts';
export type LocalRecordView = 'text' | 'review' | 'edit';
export interface LocalClass { id: string; title: string; selected: string[]; observer: string; createdAt: string; tone?: string; fictionalConfirmed?: boolean; [key: string]: unknown }
export interface LocalMetadata { candidates: string[]; classes: LocalClass[]; candidateTones?: Record<string, string>; revision?: number }
export interface LocalRecord { id: string; sequence: number | string; at?: string; capturedAt?: string; rawText: string; editedText?: string | null; version: number; revoked?: boolean; canEdit?: boolean; isDerived?: boolean; parentId?: string; history: string[]; statusText?: string; subjectNames?: string[]; children?:LocalRecord[];judgments?:{id:string;title:string;direction:string;use?:string;accepted?:boolean}[]; [key: string]: unknown }
export interface LocalCueTask { key:string;id:string;subjectId:string;subjectName:string;action:string;codes?:string[] }
export type LocalCueCommand = ({type:'phase';phase:string}|{type:'pause';paused:boolean}|{type:'skip'|'dismiss';subjectId:string;taskId:string}|{type:'restoreSuggestions'}) & {expectedRevision:number};
export interface LocalSnapshot { ended: boolean; records: LocalRecord[]; sourceRecords?: LocalRecord[]; subjects: { id: string; name: string }[]; guidanceState: import('./local-panels.ts').LocalGuidanceState; coverage: import('./local-panels.ts').LocalCoverage; guidanceAvailable:boolean;guidanceError?:string;role:string;classTitle?:string;observer?:string;endReason?:string;guidance?:{candidates:LocalCueTask[];tasks:LocalCueTask[]};progress?:import('./local-progress.ts').LocalProcessingProgress; [key: string]: unknown }
export type LocalObservationSnapshot = import('./services/observation-view.ts').ObservationViewSnapshot;
export type LocalObservationController = import('./services/observation-view.ts').ObservationControllerPort;
export interface LocalController { snapshot(): LocalSnapshot; subscribe(callback: (s: LocalSnapshot) => void): () => void; edit(id: string, text: string, version: number): Promise<unknown>; revoke(id: string, version: number): Promise<unknown>; restore(id:string):Promise<unknown>;updateGuidance(command:import('./local-panels.ts').LocalGuidanceCommand|LocalCueCommand):Promise<unknown>;refresh(): Promise<unknown>;end():Promise<unknown>; destroy(): void; observation:LocalObservationController; exportController: { play(id: string): Promise<void>; idle(): Promise<void>; [key: string]: unknown }; [key: string]: unknown }
export interface LocalPlayerCardSource {id:string;clone:HTMLElement;box:DOMRect;width:number;height:number;angle:number}
export interface LocalData { readMetadata(id: string): Promise<{ session: { sessionStatus: string }; records: { id?: string; revoked?: boolean }[] }>; create(id: string, context: { observer: string; observationTarget: string }, operationId: string): Promise<unknown>; execute(id: string, command: { type: string; operationId: string }): Promise<unknown> }
export interface LocalRuntime { data: import('./services/observation-types.ts').ObservationService; tasks: import('./services/transcription-types.ts').TranscriptionTaskStore; ledgerExports: ReturnType<typeof import('./services/ledger-export.ts').createLedgerExportService>; idle():Promise<void>; close():Promise<void>; [key: string]: unknown }
export interface PortalMetadataStore { read(): Promise<unknown>; save(value: LocalMetadata): Promise<void>; close(): void }
export function localMetadata(value: unknown, owner: string): LocalMetadata {
  if (!object(value) || !Array.isArray(value.candidates) || !value.candidates.every(v => typeof v === 'string') || !Array.isArray(value.classes)
    || !value.classes.every(c => object(c) && typeof c.id === 'string' && typeof c.title === 'string' && typeof c.createdAt === 'string' && c.observer === owner && Array.isArray(c.selected) && c.selected.every(s => typeof s === 'string'))
    || new Set(value.classes.map(c => c.id)).size !== value.classes.length) throw Error('本地课堂来源无法核对，请保留原数据并从原版检查。');
  return value as unknown as LocalMetadata;
}
export function assertLocalOwner(expected: string, current: string | undefined) { if (expected !== current) throw stale(); }
