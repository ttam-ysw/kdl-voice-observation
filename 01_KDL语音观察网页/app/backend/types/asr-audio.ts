import type { IncomingHttpHeaders } from 'node:http';
import type { ProviderAudio } from './asr-providers.ts';

export interface AudioValidationMetadata {
  mimeType: string;
  byteLength: number;
  durationMs: number;
  sourceSha256: string;
}
export interface AudioDecoderConfiguration { ffmpeg: string; ffprobe: string; transport: string }
export interface AudioEvidence {
  sourceSha256: string;
  sourceBytes: number;
  sourceMimeType: string;
  codec: string;
  measuredDurationMs: number;
  durationDeltaMs: number;
  durationToleranceMs: number;
  converted: boolean;
  uploadSha256: string;
  uploadBytes: number;
  uploadFormat: string;
}
export interface ValidatedAudio extends ProviderAudio { evidence: Readonly<AudioEvidence> }
export interface DecoderDiagnostic {
  phase?: string;
  exitCode: number | null;
  stdoutBytes: number;
  stderrBytes: number;
  code: string;
  messages: string[];
}
export type DecoderDiagnosticSink = (diagnostic: Readonly<DecoderDiagnostic>) => void;
export interface DecoderOptions {
  maxOutput?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDiagnostic?: DecoderDiagnosticSink;
  phase?: string;
}
export interface AudioDiagnosticReport {
  checkedAt: string;
  localOnly: true;
  cloudCalls: 0;
  sourceMimeType: string;
  sourceBytes: number;
  declaredDurationMs: number;
  sourceUnchanged: boolean;
  stages: Readonly<DecoderDiagnostic>[];
  code?: string;
  codec?: string;
  measuredDurationMs?: number;
}
export interface AudioDiagnosticsOptions {
  ffmpeg: string;
  ffprobe: string;
  onReport?: (report: Readonly<AudioDiagnosticReport>) => unknown | Promise<unknown>;
}
export type AudioDiagnostics = (bytes: Buffer, headers: IncomingHttpHeaders,
  signal?: AbortSignal) => Promise<AudioDiagnosticReport>;
