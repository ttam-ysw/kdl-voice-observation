import type { InterviewEvidenceUnit, SourceReference, ManualAudioReference } from '../../contracts/collection-contracts.ts';
export interface EvidenceSource { materialId: string; version: number; text: string; sha256: string }
export interface EvidenceValidation {
  source: EvidenceSource; students: { id: string }[]; indicatorIds: string[];
  origin: 'model' | 'human'; durationMs?: number; allowedSourceTypes?: string[];
}
export type EvidenceUnit = InterviewEvidenceUnit;
export type EvidenceSourceRef = SourceReference;
export type PlaybackRange = ManualAudioReference;
export interface EvidenceMaterial { id: string; firstTranscript: unknown; version: number }
export interface EvidenceBundle { materialId: string; status: string; available: boolean; current?: { source?: { version: number } } | null }
