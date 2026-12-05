import type { ServerResponse, IncomingMessage } from 'node:http';
import type { AsrConfiguration, DoubaoProviderOptions } from './asr-providers.ts';
import type { JobManager, JobManagerOptions } from './asr-jobs.ts';

/** Existing browser capability shape; no Node server factory enters its type closure. */
export interface AsrBrowserGrant { owner: string; sessionId: unknown; createdAt: number; nonce: string; id: string }

export interface SkeletonResponse { statusCode: number; headers: Record<string, string>; body: string }
export interface AsrHandlerOptions {
  configuration: AsrConfiguration;
  manager: JobManager;
  getPort(): number;
}
export interface AsrServerOptions {
  port?: number;
  configuration?: AsrConfiguration;
  dependencies?: Partial<Omit<JobManagerOptions, 'configuration'>>;
  providerOptions?: DoubaoProviderOptions;
}
export type HttpHandler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;
