import type { Buffer } from 'node:buffer';
import type { JobManager } from '../types/asr-jobs.ts';
import { fail, ticketPattern } from './asr-contract.mjs';

export type AsrRoute = { kind: 'connect' } | { kind: 'recover' } | { kind: 'ack' } | { kind: 'reserve' }
  | { kind: 'query'; ticket: string } | { kind: 'cancel'; ticket: string } | { kind: 'upload'; ticket: string };
export interface AsrResponse {
  status: 200 | 201 | 202;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}
export type AsrManagerPort = Pick<JobManager, 'instanceId' | 'reserve' | 'submit' | 'query' | 'cancel' | 'assertOwner' | 'uploadMetadata'>
  & Partial<Pick<JobManager, 'drainStatus'>>;
export interface AsrJobRequest { target: string; method: string; input?: unknown; bytes?: Buffer; actor?: string }

/** Exact raw routes; the original HTTP edge still decides admission and errors. */
export function asrRoute(target: unknown, method: unknown): AsrRoute | null {
  if (method === 'POST' && target === '/api/m014/connect') return { kind: 'connect' };
  if (method === 'POST' && target === '/api/m014/recover') return { kind: 'recover' };
  if (method === 'POST' && target === '/api/m014/ack') return { kind: 'ack' };
  if (typeof target !== 'string') return null;
  if (target === '/api/v1/asr/jobs' && method === 'POST') return { kind: 'reserve' };
  const parts = target.split('/'), ticket = parts[5];
  if (!ticket || !ticketPattern.test(ticket) || parts.slice(0, 5).join('/') !== '/api/v1/asr/jobs') return null;
  if (parts.length === 6 && method === 'GET') return { kind: 'query', ticket };
  if (parts.length === 6 && method === 'DELETE') return { kind: 'cancel', ticket };
  return parts.length === 7 && parts[6] === 'audio' && method === 'PUT' ? { kind: 'upload', ticket } : null;
}

/** Preserve the old non-documentary suffix aliases at the inline boundary. */
export function asrServiceRoute(target: unknown, method: unknown): AsrRoute | null {
  const canonical = asrRoute(target, method);
  if (canonical || typeof target !== 'string') return canonical;
  const parts = target.split('/'), ticket = parts[5];
  if (!ticket || !ticketPattern.test(ticket)) return null;
  if (parts.length === 6 && method === 'GET') return { kind: 'query', ticket };
  if (parts.length === 6 && method === 'DELETE') return { kind: 'cancel', ticket };
  return parts.length === 7 && parts[6] === 'audio' && method === 'PUT' ? { kind: 'upload', ticket } : null;
}

/** Pure manager dispatch shared by browser and standalone authenticated edges. */
export function dispatchAsrJobRequest(manager: AsrManagerPort,
  { target, method, input, bytes, actor }: AsrJobRequest): AsrResponse {
  const route = asrServiceRoute(target, method);
  if (!route || route.kind === 'connect' || route.kind === 'recover' || route.kind === 'ack') fail('NOT_FOUND');
  const job = route.kind === 'reserve' ? actor === undefined ? manager.reserve(input) : manager.reserve(input, actor)
    : route.kind === 'upload' ? manager.submit(route.ticket, bytes as Buffer)
      : route.kind === 'query' ? manager.query(route.ticket) : manager.cancel(route.ticket);
  return { status: route.kind === 'reserve' ? 201 : route.kind === 'upload' ? 202 : 200, body: { ok: true, job } };
}
