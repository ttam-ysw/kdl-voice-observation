import type { LocalRecord } from '../local-contracts.ts';
import type { CaptureRecoveryView } from './capture-types.ts';
export type PaintPhase = 'saving' | 'transcribing' | 'review' | null;
export interface ObservationSourceRecord {
  id: string; sequence: number | string; order?: number; at: string; version: number;
  rawText: string; editedText: string | null; revoked: boolean; source: string;
  hasAudio: boolean; durationMs: number; paintSourceId?: string;
  history: { at: string; text: string }[];
}
export interface ObservationPending {
  id: string; sequence: number; order?: number; at: string | number; paintPhase: PaintPhase;
  reason: string; query: boolean; hasAudio: boolean; durationMs: number;
  canRetry: boolean; canManual: boolean; canRerecord: boolean;
}
export interface ObservationViewSnapshot {
  context: { observer: string; target: string }; sessionId: string;
  records: ObservationSourceRecord[]; pending: ObservationPending[];
  busy: boolean; ended: boolean; message: string;
  recordingBlocked: boolean; preparationBlocked: boolean; microphonePrepared?: boolean;
  recoveryNeeded: boolean; endReason?: string;
  playback: { id: string; playing: boolean; progress: number } | null;
  recoveryCandidates?: CaptureRecoveryView[];
}
export interface ObservationCaptureAdapter {
  prepare(): Promise<unknown>;
  begin(attempt?: string): Promise<{ startedAt?: number } | void>;
  finish(attempt: string | null, elapsed: number, outcome: 'save' | 'review', reason: string): Promise<unknown>;
  cancel(attempt: string | null): Promise<unknown>;
  interrupt(attempt?: string | null): unknown;
  adoptPrepared?(): boolean;
  subscribeInterrupt?(callback: () => void): () => void;
}
export interface ObservationControllerPort {
  snapshot(): ObservationViewSnapshot;
  subscribe(callback: (value: ObservationViewSnapshot) => void): () => void;
  capture: ObservationCaptureAdapter;
  manual(id: string, text: string, checked: boolean): Promise<unknown>;
  retryRecognition(id: string): Promise<unknown>;
  selectRerecord(id: string): unknown;
  play(id: string): Promise<unknown>;
  recover?(): Promise<unknown>;
  restoreCapture?(key: string): Promise<void>;
  cancelRecovery?(key: string): Promise<void>;
  exportRecovery?(key: string): Promise<Blob>;
}
export interface ObservationCardModel {
  id: string; sequence: number | string; order: number; at: string | number; pending: boolean;
  paintPhase: PaintPhase; reason: string; rawText: string; editedText: string | null;
  revoked: boolean; source: string; hasAudio: boolean; durationMs: number;
  query: boolean; canRetry: boolean; canManual: boolean; canRerecord: boolean;
  analysis?: LocalRecord;
}
