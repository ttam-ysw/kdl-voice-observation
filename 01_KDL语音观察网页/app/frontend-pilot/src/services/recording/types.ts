/** Browser resources stay in the recording service, outside serializable UI state. */
import type { MediaOwner } from '../media-ownership.ts';
export interface InputPreference { version: 1; deviceId: string; label: string }
export interface InputPreferenceChoice { deviceId: string; label: string }
export interface InputPreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export type InputPreferenceReader = () => InputPreferenceChoice | null;
export type RecordingEndReason = 'released' | 'max_duration_reached' | 'recorder_error'
  | 'user_cancelled' | 'page_hidden' | 'page_unloading' | 'media_track_ended' | 'media_track_muted' | 'unclean_shutdown_detected';
export interface NativeRecordingChunk { sequence: number; blob: Blob; mimeType: string; elapsedMs: number }
export interface NativeRecordingTerminal {
  nativeStopObserved: boolean; chunkCount: number; endReason: RecordingEndReason; elapsedMs: number; mimeType: string;
}
export interface AudioInspection { playable: boolean; decodedDurationMs?: number | null }
export interface RecordedAudioMetadata {
  mimeType: string;
  fileExtension: 'webm' | 'ogg' | 'm4a' | 'bin';
  durationMs: number;
  endReason: RecordingEndReason;
  audioIntegrity: 'complete' | 'partial' | 'unplayable';
}
export interface RecordedAudio {
  bytes: Uint8Array<ArrayBuffer>;
  playable: boolean;
  decodedDurationMs?: number | null;
  metadata: RecordedAudioMetadata | null;
}
export interface ActiveRecording {
  readonly mimeType: string;
  stop(reason?: RecordingEndReason): Promise<RecordedAudio>;
  readonly done: Promise<RecordedAudio>;
  readonly ready: Promise<{ startedAt: number }>;
  duration(): number;
  elapsed(): number;
  readonly startedAt: number;
  readonly monotonicStartedAt: number | null;
  readonly active: boolean;
  readonly terminal: NativeRecordingTerminal | null;
}
export interface RecordingStartOptions {
  maxDurationMs?: number;
  onInterrupt?: (reason: RecordingEndReason) => void;
  waitForStart?: boolean;
  timesliceMs?: number;
  onChunk?: (chunk: NativeRecordingChunk) => void;
}
export type NativeRecorder = Pick<MediaRecorder, 'mimeType' | 'state' | 'start' | 'stop' | 'addEventListener'>;
export interface RecorderConstructor {
  new(stream: MediaStream, options?: MediaRecorderOptions): NativeRecorder;
  isTypeSupported?(mimeType: string): boolean;
}
export interface AudioRecorderOptions {
  mediaDevices?: Pick<MediaDevices, 'getUserMedia'> | null;
  Recorder?: RecorderConstructor | null;
  secure?: boolean;
  inspect?: (bytes: Uint8Array<ArrayBuffer>, mimeType: string) => Promise<AudioInspection>;
  monotonic?: () => number;
  inputPreference?: InputPreferenceReader;
}
export interface PreparedInput { label: string }
export interface AudioRecorder {
  open(isCurrent?: () => boolean, preparing?: boolean): Promise<MediaStream>;
  start(stream: MediaStream, options?: RecordingStartOptions): ActiveRecording;
  prepare(isCurrent: () => boolean, checking?: () => void): Promise<PreparedInput>;
  closeStream(stream: MediaStream | null | undefined): void;
  cancelPreparation(): void;
}
export interface PreparedMicrophoneOptions extends AudioRecorderOptions { mediaOwner?: MediaOwner }
export interface PreparedMicrophone extends Omit<AudioRecorder, 'prepare'> {
  readonly mediaOwner: MediaOwner;
  prepare(isCurrent?: () => boolean, checking?: () => void): Promise<PreparedInput | null>;
  isPrepared(): boolean;
  release(): void;
  setCaptureBusy(busy: boolean): void;
  refreshReadiness(): boolean;
  subscribeReadiness(listener: (ready: boolean) => void): () => boolean;
}
/** Existing coded thrown values are returned unchanged, including their message shape. */
export interface RecordingFailure { code: unknown; message?: unknown }
