import type { MediaRequestContext, SharedStorePort } from '../types/collection-api.ts';
import { dispatchSharedRequest, sharedRoute } from './shared-material-api.mjs';
import type { SharedMaterialDispatchResponse } from './shared-material-api.mjs';

export interface SharedMaterialServicePorts {
  store: SharedStorePort;
  evidence?: { schedule(actor: string, captureId: string): unknown };
}

/** Preserve originals first; existing derivation remains independently owned. */
export function executeSharedMaterialRequest({ store, evidence }: SharedMaterialServicePorts,
  request: MediaRequestContext): SharedMaterialDispatchResponse {
  const route = sharedRoute(request.target, request.method);
  const value = dispatchSharedRequest(store, request);
  // Keep the original hook for every accepted write, including idempotent
  // source/audio/first-text/revision replays. The existing job binding prevents
  // duplicate derivation; this application boundary never creates a paid retry.
  if (request.method !== 'GET' && route && route.kind !== 'list') {
    try { evidence?.schedule(request.actor, route.captureId); } catch { /* Original source remains safely stored. */ }
  }
  return value;
}
