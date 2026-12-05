import type { Classroom, ClassroomResponse, Material, MaterialListResponse, Member } from '../../contracts/collection-contracts.ts';
import type { EvidenceSource, EvidenceUnit } from './online-evidence.ts';
import type { TaskExecutionOptions, TaskExecutionController } from '../core/task-execution.mjs';

export interface EvidenceClassroomPort { profile(actor: string): Member; classDetails(actor: string, classId: string): ClassroomResponse }
export interface EvidenceMaterialsPort { material(actor: string, materialId: string): Material; list(actor: string, classId: string): MaterialListResponse }
export interface EvidenceContext { material: Material; classroom: Classroom; source: EvidenceSource; ready: boolean }
export interface EvidenceModelMetadata { provider: 'deepseek'; requestedModel?: unknown; actualModel?: unknown; ruleHash?: unknown; promptVersion?: unknown; requestHash?: unknown; usage?: unknown }
export interface EvidenceClassifierInput { material: Material; classroom: Classroom; source: EvidenceSource; jobId: string }
export interface EvidenceClassifierPort { available: boolean | (() => boolean); metadata?: unknown; classify(input: EvidenceClassifierInput): Promise<{ units: unknown; model?: unknown }> }
export interface EvidenceStoreOptions extends TaskExecutionOptions { directory?: string; onlineClassrooms?: EvidenceClassroomPort; onlineMaterials?: EvidenceMaterialsPort; classifier?: EvidenceClassifierPort | null; now?: () => number }
export interface EvidenceWorkerOwner { id: string; pid: number }
export type EvidenceJobStatus = 'queued' | 'running' | 'failed' | 'outcome_unknown' | 'superseded' | 'completed';
export interface EvidenceJob { id: string; materialId: string; actorId: string; source: EvidenceSource; baselineBatchId: string | null; status: EvidenceJobStatus; createdAt: string; startedAt: string | null; completedAt: string | null; lastError: string | null; retryOf: string | null; owner?: EvidenceWorkerOwner }
export interface EvidenceBatch { id: string; revision: number; source: EvidenceSource; origin: 'human' | 'model'; actorId: string; createdAt: string; units: EvidenceUnit[]; model: EvidenceModelMetadata | null; reason: string }
export interface ProjectedEvidenceBatch extends EvidenceBatch { stale: boolean }
export interface PublicEvidenceJob extends Omit<EvidenceJob, 'source' | 'baselineBatchId' | 'owner'> { sourceVersion: number; sourceHash: string }
export type EvidenceBundleStatus = 'queued' | 'running' | 'failed' | 'unknown' | 'complete' | 'stale' | 'idle' | 'unavailable';
export interface StoredBundle { protocol: 'kdl.evidence.v1'; materialId: string; revision: number; status: EvidenceBundleStatus; available: boolean; current: ProjectedEvidenceBatch | null; history: ProjectedEvidenceBatch[]; jobs: PublicEvidenceJob[] }
export interface EvidenceList { protocol: 'kdl.evidence.v1'; classId: string; bundles: StoredBundle[] }
export interface EvidenceHeadRow { revision: number; current_batch_id: string | null }
export interface EvidencePayloadRow { payload: string }
export interface EvidenceReceiptRow { signature: string }
export interface EvidenceStatusRow { status: EvidenceJobStatus }
// These describe the existing on-disk JSON format; reading it does not add deep validation.
export interface EvidenceClassifyInput { operationId: string; expectedSourceVersion: number; expectedRevision: number; retry?: boolean; reason?: string }
export interface EvidenceReviseInput extends Omit<EvidenceClassifyInput, 'retry'> { units: unknown; retry?: boolean }
export interface AppendEvidenceInput { origin: 'human' | 'model'; actorId: string; units: EvidenceUnit[]; model?: EvidenceModelMetadata | null; reason?: string; select?: boolean }
export interface EvidenceStore { execution?: TaskExecutionController; read(actor: string, materialId: string): StoredBundle; list(actor: string, classId: string): EvidenceList; revise(actor: string, materialId: string, input: unknown): StoredBundle; classify(actor: string, materialId: string, input: unknown): StoredBundle; schedule(actor: string, materialId: string): boolean; idle(): Promise<void>; close(): void }
export type EvidenceStorePort = Pick<EvidenceStore, 'read' | 'revise' | 'classify' | 'list' | 'schedule'>;
export type EvidenceRoute = { kind: 'list'; classId: string } | { kind: 'read' | 'revise' | 'classify'; materialId: string };
export interface EvidenceRequest { target?: string; method?: string; actor: string; input?: unknown }
