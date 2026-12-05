import type { IncomingMessage } from 'node:http';
import type { request } from 'node:https';

/** Backend configuration includes secrets and must never become a browser contract. */
export type AsrConfiguration = ReturnType<typeof import('../../config/asr.mjs').asrConfiguration>;
export interface ProviderAudio { bytes: Buffer; mimeType: string; format: string }
export interface ProviderFinalResult {
  text: string;
  providerRequestId: string;
  usageDurationSeconds: number | null;
  providerLogId?: string | null;
}
export interface ProviderResult extends ProviderFinalResult { upstreamLatencyMs: number }
export interface ProviderRequestGateInput {
  owner: string;
  signal?: AbortSignal;
  deadline: number;
  kind: 'submit' | 'query';
}
export type ProviderRequestGate = (input: ProviderRequestGateInput) => void | Promise<void>;
export type ProviderTranscribe = (audio: ProviderAudio, signal?: AbortSignal,
  options?: { owner?: string }) => Promise<ProviderResult>;
export interface AliyunProviderOptions { request?: typeof request; timeoutMs?: number }
export interface DoubaoProviderOptions extends AliyunProviderOptions {
  uuid?: () => string;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  requestGate?: ProviderRequestGate;
}
export type AliyunPayloadConfiguration = Pick<AsrConfiguration, 'model'> & {
  hotwords?: { enabled: boolean; vocabulary: Readonly<Record<string, number>> };
};
export interface DoubaoPostResult {
  providerStatus: string;
  headers: IncomingMessage['headers'];
  body: string;
}
