// Backend-only declarations for the unchanged kdl.asr.v1 contract.
export type AsrOutcome = 'not_sent' | 'unknown' | 'responded';
export type BaseAudioMime = 'audio/webm' | 'audio/ogg' | 'audio/mp4' | 'audio/m4a' | 'audio/x-m4a' | 'audio/wav';
export type AudioFormatDescriptor =
  | { format: 'webm'; demuxer: 'matroska'; codec: 'opus' }
  | { format: 'ogg'; demuxer: 'ogg'; codec: 'opus' }
  | { format: 'mp4'; demuxer: 'mov'; codec: 'aac' }
  | { format: 'wav'; demuxer: 'wav'; codec: 'pcm_s16le' };
export type AudioDescriptor = AudioFormatDescriptor & { mimeType: BaseAudioMime };
export interface AsrMetadata {
  version: 'kdl.asr.v1';
  instanceId: string;
  sessionId: string;
  draftId: string;
  sourceAttemptId: string;
  asrJobId: string;
  retryNumber: number;
  expectedAsrGeneration: number;
  sourceSha256: string;
  mimeType: string;
  durationMs: number;
  byteLength: number;
  captureState: 'saved-valid';
  stopReason: 'user-release' | 'segment-boundary';
}
export type AsrIdentity = Pick<AsrMetadata, 'sessionId' | 'draftId' | 'sourceAttemptId' | 'asrJobId'
  | 'retryNumber' | 'expectedAsrGeneration' | 'sourceSha256'>;
export type AsrGeneration = Pick<AsrMetadata, 'sessionId' | 'draftId' | 'sourceAttemptId' | 'expectedAsrGeneration'>;
