import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { AsrMetadata } from '../types/asr-contract.ts';
import type { AuthorizationPort } from '../types/persistent-state.ts';
import type { AsrBrowserGrant as BrowserGrant } from '../types/asr-http.ts';
import { asrServiceRoute, dispatchAsrJobRequest } from './asr-api.mjs';
import type { AsrJobRequest, AsrManagerPort, AsrResponse } from './asr-api.mjs';
import { fail, ticketPattern, validateMetadata } from './asr-contract.mjs';
import type { AsrFirstTextAck } from '../types/asr-first-text-ack.ts';

export type { AsrResponse } from './asr-api.mjs';
export interface AsrBrowserState {
  startedAt: number;
  browserCookie: string | null;
  sessionGrants: Map<string, BrowserGrant>;
  pageGrants: Map<unknown, BrowserGrant>;
}
export interface AsrServicePorts {
  manager: AsrManagerPort;
  authorization: Pick<AuthorizationPort, 'remaining' | 'allow' | 'sessionCreatedAfter'>;
  state: AsrBrowserState;
  team: boolean;
  now(): number;
  ready(): boolean;
  notReadyCode(): string;
  /** Trusted server cross-reader. Absent for local-only or non-durable hosts. */
  firstTextAck?: Pick<AsrFirstTextAck, 'acknowledge'>;
}
export interface AsrRequest extends AsrJobRequest {
  actor: string;
  cookie?: string | null;
  grant?: BrowserGrant;
  metadata?: Readonly<AsrMetadata>;
}

const equal = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string'
  && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const maxSessionGrants = 200;

/** One state object per existing M014 host, never one per request or Nitro load. */
export function createAsrBrowserState(startedAt: number): AsrBrowserState {
  return { startedAt, browserCookie: null, sessionGrants: new Map(), pageGrants: new Map() };
}

/** Same-origin and raw-header checks remain at the original HTTP boundary. */
export function requireAsrGrant({ state, team }: Pick<AsrServicePorts, 'state' | 'team'>,
  nonce: unknown, owner: string, cookie: string | null): BrowserGrant {
  const grant = state.pageGrants.get(nonce);
  if (!grant || grant.owner !== owner || (!team && !equal(cookie, state.browserCookie))) fail('UNAUTHORIZED');
  return grant;
}

/** Execute one admitted browser request using the original host capabilities. */
export function executeAsrRequest(ports: AsrServicePorts, request: AsrRequest): AsrResponse {
  const { manager, authorization, state, team, now } = ports;
  const { actor: owner, input } = request, route = asrServiceRoute(request.target, request.method);
  if (!route) fail('NOT_FOUND');
  if (route.kind === 'ack') {
    if (!team || !ports.firstTextAck) fail('ASR_DISABLED');
    return { status: 200, body: { ok: true, ack: ports.firstTextAck.acknowledge(owner, input) } };
  }
  if (route.kind === 'recover') {
    if (!input || Object.keys(input).sort().join(',') !== 'metadata,ticket'
      || !ticketPattern.test((input as Record<string, unknown>).ticket as string)) fail('INVALID_REQUEST');
    const fields = input as Record<string, unknown>;
    if (team) manager.assertOwner(fields.ticket as string, owner);
    // A retained ticket keeps its original launch identity across host restarts.
    // Owner admission precedes reading that identity; recovery never mints a grant.
    const expected = manager.uploadMetadata(fields.ticket as string), supplied = validateMetadata(fields.metadata, expected.instanceId);
    if (Object.keys(expected).some(key => supplied[key as keyof AsrMetadata] !== expected[key as keyof AsrMetadata])) fail('UNAUTHORIZED');
    return { status: 200, body: { ok: true, job: manager.query(fields.ticket as string) } };
  }
  if (route.kind === 'connect') {
    // Preserve the original key/pattern/coercion checks. JSON stays unknown until
    // those checks establish each field; malformed null keeps its old error path.
    const fields = input as Record<string, unknown>;
    if (Object.keys(fields).sort().join(',') !== 'createdAt,sessionId' || !identifier.test(fields.sessionId as string)
      || typeof fields.createdAt !== 'string' || !Number.isFinite(Date.parse(fields.createdAt))) fail('INVALID_REQUEST');
    if (!ports.ready()) return { status: 200, body: { ok: true, ready: false, code: ports.notReadyCode() } };
    if (!team && state.browserCookie && !equal(request.cookie, state.browserCookie)) fail('UNAUTHORIZED');
    const sessionKey = JSON.stringify([owner, fields.sessionId]);
    let grant = state.sessionGrants.get(sessionKey), headers: Record<string, string> = {};
    if (!grant) {
      if (Date.parse(fields.createdAt) < (authorization.sessionCreatedAfter ?? state.startedAt)
        || Date.parse(fields.createdAt) > now() + 2000 || authorization.remaining() <= 0) fail('UNAUTHORIZED');
      if ([...state.sessionGrants.values()].filter(grant => grant.owner === owner).length >= maxSessionGrants) fail('CAPACITY_REACHED');
      if (!team && !state.browserCookie) {
        state.browserCookie = randomUUID();
        headers = { 'Set-Cookie': `kdl_m014=${state.browserCookie}; HttpOnly; SameSite=Strict; Max-Age=3600; Path=/` };
      }
      grant = { owner, sessionId: fields.sessionId, createdAt: Date.parse(fields.createdAt), nonce: randomUUID(), id: randomUUID() };
      state.sessionGrants.set(sessionKey, grant); state.pageGrants.set(grant.nonce, grant);
    } else if (Date.parse(fields.createdAt) !== grant.createdAt) fail('UNAUTHORIZED');
    return { status: 200, body: { ok: true, ready: true, durable: manager.drainStatus?.().durable === true, instanceId: manager.instanceId, sessionId: grant.sessionId,
      grantId: grant.id, pageNonce: grant.nonce, remainingCalls: authorization.remaining() }, headers };
  }
  if (route.kind === 'reserve') {
    const metadata = validateMetadata(input, manager.instanceId);
    if (metadata.sessionId !== request.grant?.sessionId) fail('UNAUTHORIZED');
    // Segmented interview capture needs retained original tickets across restart.
    // Older memory-only hosts still accept the original short-observation flow.
    if (metadata.stopReason === 'segment-boundary' && manager.drainStatus?.().durable !== true) fail('ASR_DISABLED');
    if (authorization.remaining() <= 0) fail('ASR_DISABLED');
    return dispatchAsrJobRequest(manager, { ...request, input: metadata });
  }
  if (route.kind === 'upload') {
    // Admission must close before a stopped manager can consume a dispatch slot.
    if (manager.drainStatus?.().accepting === false) fail('ASR_DISABLED');
    if (request.metadata?.stopReason === 'segment-boundary' && manager.drainStatus?.().durable !== true) fail('ASR_DISABLED');
    // Restored tickets are read-only. An old reserved ticket never acquired an
    // allowance, so replaying its upload must not allocate a new dispatch slot.
    if (request.metadata?.instanceId !== manager.instanceId) fail('INSTANCE_CHANGED');
    authorization.allow(route.ticket, request.metadata as AsrMetadata);
  }
  return dispatchAsrJobRequest(manager, request);
}
