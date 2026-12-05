import type { IncomingMessage, ServerResponse } from 'node:http';
import type { OnlineRequestContext, OnlineDispatchResponse, MediaRequestContext, BinaryResponse } from '../types/collection-api.js';
import type { OnlineClassroomServicePorts } from '../core/online-classroom-service.mjs';
import type { SelectionStreamPort } from '../core/selection-stream.mjs';
import { onlineRoute } from '../core/online-classroom-api.mjs';
import type { SharedMaterialServicePorts } from '../core/shared-material-service.mjs';
import { sharedRoute } from '../core/shared-material-api.mjs';
import type { SharedMaterialJsonResponse } from '../core/shared-material-api.mjs';
import type { InterviewServicePorts } from '../core/interview-service.mjs';
import { interviewRoute } from '../core/interview-api.mjs';
import type { InterviewJsonResponse } from '../core/interview-api.mjs';
import type { RequestContext } from '../types/collection-api.ts';
import type { EvidenceServicePorts } from '../core/evidence-service.mjs';
import { evidenceRoute } from '../core/evidence-api.mjs';
import type { EvidenceDispatchResponse } from '../core/evidence-api.mjs';
import type { GuidanceServicePorts } from '../core/guidance-service.mjs';
import { guidanceRoute } from '../core/guidance-api.mjs';
import type { GuidanceView } from '../types/guidance-store.ts';
import { asrRoute } from '../core/asr-api.mjs';
import type { AsrServicePorts, AsrRequest, AsrResponse } from '../core/asr-service.mjs';
import type { AsrError } from '../core/asr-contract.mjs';
import { tgmdRoute } from '../core/tgmd-api.mjs';
import type { TgmdStorePort } from '../core/tgmd-store.mjs';
import type { TgmdWorkspace, TgmdCommandReceipt, TgmdReconcileResponse } from '../../contracts/tgmd-contracts.ts';
import type { TgmdCollaborationWorkspace, TgmdCollaborationReceipt, TgmdCollaborationReconcile } from '../../contracts/tgmd-collaboration-contracts.ts';

/** Per-request capabilities supplied only by the existing authenticated HTTPS boundary. */
export interface ClassroomNitroContext {
  readonly kind?: 'classroom';
  readonly ports: OnlineClassroomServicePorts;
  readonly request: OnlineRequestContext;
  readonly send: (status: number, value: OnlineDispatchResponse) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
  readonly stream?: SelectionStreamPort;
}
export interface SharedMaterialNitroContext {
  readonly kind: 'materials';
  readonly ports: SharedMaterialServicePorts;
  readonly request: MediaRequestContext;
  readonly send: (status: number, value: SharedMaterialJsonResponse) => void | Promise<void>;
  readonly sendBinary: (value: BinaryResponse) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
}
export interface InterviewNitroContext {
  readonly kind: 'interviews';
  readonly ports: InterviewServicePorts;
  readonly request: MediaRequestContext;
  readonly send: (status: number, value: InterviewJsonResponse) => void | Promise<void>;
  readonly sendBinary: (value: BinaryResponse) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
}
export interface EvidenceNitroContext {
  readonly kind: 'evidence';
  readonly ports: EvidenceServicePorts;
  readonly request: RequestContext;
  readonly send: (status: number, value: EvidenceDispatchResponse) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
}
export interface GuidanceNitroContext {
  readonly kind: 'guidance';
  readonly ports: GuidanceServicePorts;
  readonly request: RequestContext;
  readonly send: (status: number, value: GuidanceView) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
}
export interface AsrNitroContext {
  readonly kind: 'asr';
  readonly ports: AsrServicePorts;
  readonly request: AsrRequest;
  readonly send: (value: AsrResponse) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
  readonly onAsrError: (error: Pick<AsrError, 'code' | 'outcome'>) => void | Promise<void>;
}
export interface TgmdNitroContext {
  readonly kind: 'tgmd';
  readonly ports: { store: TgmdStorePort };
  readonly request: { target: string; method: string; actor: string; input?: unknown };
  readonly send: (status: number, value: TgmdWorkspace | TgmdCommandReceipt | TgmdReconcileResponse | TgmdCollaborationWorkspace | TgmdCollaborationReceipt | TgmdCollaborationReconcile) => void | Promise<void>;
  readonly onError: (error: unknown) => void | Promise<void>;
}
export type CollectionNitroContext = ClassroomNitroContext | SharedMaterialNitroContext | InterviewNitroContext | EvidenceNitroContext | GuidanceNitroContext | AsrNitroContext | TgmdNitroContext;
export type ClassroomNitroListener = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;
export interface ClassroomNitroRuntime {
  readonly listener: ClassroomNitroListener;
  readonly invokeClassroomNitro: typeof invokeClassroomNitro;
  readonly capabilities?: readonly ('classroom' | 'shared-materials' | 'interviews' | 'evidence' | 'guidance' | 'asr' | 'tgmd')[];
}

// The generated Nitro entry exports this module's invoker. The handler and
// invoker therefore share one bundled map, without a global or header channel.
const requests = new WeakMap<IncomingMessage, { response: ServerResponse; context: CollectionNitroContext }>();

export function isClassroomNitroRequest(request: Pick<IncomingMessage, 'url' | 'method'>): boolean {
  return onlineRoute(request.url ?? '', request.method ?? '') !== null;
}

export function isSharedMaterialNitroRequest(request: Pick<IncomingMessage, 'url' | 'method'>): boolean {
  return sharedRoute(request.url ?? '', request.method ?? '') !== null;
}

export function isInterviewNitroRequest(request: Pick<IncomingMessage, 'url' | 'method'>): boolean {
  return interviewRoute(request.url ?? '', request.method ?? '') !== null;
}

export function isEvidenceNitroRequest(request: Pick<IncomingMessage, 'url' | 'method'>): boolean {
  return evidenceRoute(request.url, request.method) !== null;
}

export function isGuidanceNitroRequest(request: Pick<IncomingMessage, 'url' | 'method'>): boolean {
  return guidanceRoute(request.url, request.method) !== null;
}

export function isAsrNitroRequest(request: Pick<IncomingMessage, 'url' | 'method'>): boolean {
  return asrRoute(request.url ?? '', request.method ?? '') !== null;
}

function matchesContextRoute(context: CollectionNitroContext, request: IncomingMessage): boolean {
  if (context.kind === 'tgmd') return tgmdRoute(request.url ?? '', request.method ?? '') !== null;
  if (context.kind === 'materials') return typeof context.sendBinary === 'function' && isSharedMaterialNitroRequest(request);
  if (context.kind === 'interviews') return typeof context.sendBinary === 'function' && isInterviewNitroRequest(request);
  if (context.kind === 'evidence') return isEvidenceNitroRequest(request);
  if (context.kind === 'guidance') return isGuidanceNitroRequest(request);
  if (context.kind === 'asr') return isAsrNitroRequest(request);
  return (context.kind === undefined || context.kind === 'classroom') && isClassroomNitroRequest(request)
    && (onlineRoute(request.url ?? '', request.method ?? '') !== 'selectionEvents' || !!context.stream
      && typeof context.stream.begin === 'function' && typeof context.stream.write === 'function'
      && typeof context.stream.end === 'function' && typeof context.stream.onClose === 'function'
      && typeof context.stream.assertAdmitted === 'function');
}

function reject(response: ServerResponse, code: string): void {
  if (response.headersSent || response.destroyed || response.writableEnded) return;
  const bytes = Buffer.from(JSON.stringify({ ok: false, error: { code, outcome: 'not_sent', automaticRetry: false } }));
  response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
  response.end(bytes);
}

export function getClassroomNitroContext(request: IncomingMessage, response: ServerResponse): ClassroomNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== undefined && entry.context.kind !== 'classroom' || !isClassroomNitroRequest(request)
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export function getSharedMaterialNitroContext(request: IncomingMessage, response: ServerResponse): SharedMaterialNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== 'materials' || !isSharedMaterialNitroRequest(request)
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export function getInterviewNitroContext(request: IncomingMessage, response: ServerResponse): InterviewNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== 'interviews' || !isInterviewNitroRequest(request)
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export function getEvidenceNitroContext(request: IncomingMessage, response: ServerResponse): EvidenceNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== 'evidence' || !isEvidenceNitroRequest(request)
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export function getGuidanceNitroContext(request: IncomingMessage, response: ServerResponse): GuidanceNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== 'guidance' || !isGuidanceNitroRequest(request)
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export function getAsrNitroContext(request: IncomingMessage, response: ServerResponse): AsrNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== 'asr' || !isAsrNitroRequest(request)
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export function rejectUnboundClassroomNitro(response: ServerResponse): void {
  reject(response, 'INTERNAL_ERROR');
}

export function getTgmdNitroContext(request: IncomingMessage, response: ServerResponse): TgmdNitroContext | null {
  const entry = requests.get(request);
  if (!entry || entry.response !== response || entry.context.kind !== 'tgmd'
    || !tgmdRoute(request.url ?? '', request.method ?? '')
    || entry.context.request.target !== request.url || entry.context.request.method !== request.method) return null;
  return entry.context;
}

export async function invokeClassroomNitro(listener: ClassroomNitroListener, request: IncomingMessage,
  response: ServerResponse, context: CollectionNitroContext): Promise<void> {
  if (typeof listener !== 'function' || requests.has(request)
    || !context || typeof context.send !== 'function' || typeof context.onError !== 'function'
    || !matchesContextRoute(context, request)
    || context.kind === 'asr' && typeof context.onAsrError !== 'function'
    || context.request?.target !== request.url || context.request.method !== request.method
    || typeof context.request.actor !== 'string' || context.kind !== 'asr' && !context.request.actor) {
    reject(response, 'INTERNAL_ERROR'); return;
  }
  requests.set(request, { response, context });
  try {
    await listener(request, response);
    if (!response.headersSent && !response.writableEnded && !response.destroyed) {
      await context.onError(new Error('CLASSROOM_NITRO_RESPONSE_MISSING'));
      if (!response.headersSent && !response.writableEnded) reject(response, 'INTERNAL_ERROR');
    }
  } catch (error) {
    if (!response.headersSent && !response.writableEnded && !response.destroyed) {
      await context.onError(error);
      if (!response.headersSent && !response.writableEnded) reject(response, 'INTERNAL_ERROR');
    }
  } finally { requests.delete(request); }
}
