// The existing browser-shared document format; no runtime import or migration.
import type { InterviewIdentity } from '../../contracts/collection-contracts.ts';
import type { EvidenceSource, EvidenceUnit, PlaybackRange } from './online-evidence.ts';
export interface DocumentQuality { clarity: string; overlap: string; effectiveVoiceMs: number | null; verified?: boolean }
export interface DocumentEvidence { revision: number; source: EvidenceSource; sourceVersion: number; identityVersion: number; identity: InterviewIdentity; stale: boolean; units: EvidenceUnit[]; at: number; actor?: string }
export type TurnHistory = { type: 'text'; at: number; actor?: string; version: number; source: EvidenceSource } | { type: 'identity'; at: number; actor?: string; before: InterviewIdentity; version: number } | { type: 'evidence'; at: number; actor?: string; before: DocumentEvidence };
export interface DocumentTurn { id: string; version: number; firstFinal: unknown | null; manualOriginal: { text: string; at: number } | null; effectiveText: string; speakerLabel: string; chunkIds: string[]; audio: PlaybackRange | null; identity: InterviewIdentity; identityVersion: number; source: EvidenceSource; history: TurnHistory[]; evidence: DocumentEvidence | null; quality: DocumentQuality }
export interface DocumentSpeakerHistory { type: 'speaker'; at: number; actor?: string; turnIds: string[]; identity: InterviewIdentity; futureLabel: string | null }
export interface InterviewDocument { turns: DocumentTurn[]; bindings: Record<string, InterviewIdentity>; deferredSpeakerKeys: string[]; outline: string[]; history: DocumentSpeakerHistory[] }
export interface ManualDocumentTurn { id: string; text: string; speakerLabel?: string; chunkIds?: string[]; audio?: PlaybackRange | null; at?: number }
export interface TextRevision { turnId: string; expectedVersion: number; source: EvidenceSource }
export interface BindDocumentSpeaker { turnIds: string[]; identity: InterviewIdentity; actor?: string; futureLabel?: string | null; at?: number }
export interface SaveDocumentEvidence { turnId: string; start: number; end: number; subjectIds: string[]; indicatorIds: string[]; sourceType: EvidenceUnit['sourceType']; audio?: PlaybackRange | null; students: { id: string }[]; durationMs?: number; actor?: string; at?: number }
export interface SharedDerivedBatch { origin?: string; source?: EvidenceSource; identity?: InterviewIdentity; identityVersion?: number; stale?: boolean; units?: unknown[]; [key: string]: unknown }
export interface SharedDerivedTurn { id: string; source?: EvidenceSource; identity: InterviewIdentity; identityVersion: number; classificationStatus?: string; evidence?: { current?: SharedDerivedBatch | null; history?: unknown[] } | null }
export interface AudioSlice { id: string; startMs: number; endMs: number }
