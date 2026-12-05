import type {
  OnlineDispatchResponse,
  OnlineRequestContext,
  OnlineStorePort,
} from '../types/collection-api.ts';
import { dispatchOnlineRequest, onlineRoute } from './online-classroom-api.mjs';

export interface OnlineClassroomCapabilities {
  sharedEvidence: boolean;
  interviews: boolean;
  guidance: boolean;
}

export interface OnlineClassroomServicePorts {
  store: OnlineStorePort;
  interviews?: { refreshContext(classId: string): unknown };
  guidance?: { schedule(actor: string, classId: string): unknown };
  capabilities: OnlineClassroomCapabilities;
}

/** The store validates unknown commands and commits before optional hooks run. */
export function executeOnlineClassroomRequest(
  { store, interviews, guidance, capabilities }: OnlineClassroomServicePorts,
  request: OnlineRequestContext,
): OnlineDispatchResponse | Promise<OnlineDispatchResponse> {
  const value = dispatchOnlineRequest(store, request);
  const route = onlineRoute(request.target, request.method);
  // Successful execute has validated input. Keep hooks after accepted receipt
  // replays too: semantic binding and paid-attempt policy remain in the stores.
  const input = request.input as { payload?: { classId?: unknown } };
  if (route === 'command' && input.payload?.classId) {
    const classId = input.payload.classId as string;
    try { interviews?.refreshContext(classId); } catch { /* Already committed. */ }
    try { guidance?.schedule(request.actor, classId); } catch { /* Already committed. */ }
  }
  // Workspace declares base store flags; preserve the gateway's projection of
  // optional capabilities rather than change the public data format here.
  const projection = value as { capabilities?: Record<string, boolean> };
  if (route === 'workspace' && projection.capabilities) {
    projection.capabilities.sharedEvidence = capabilities.sharedEvidence;
    projection.capabilities.interviews = capabilities.interviews;
    projection.capabilities.guidance = capabilities.guidance;
    if (typeof store.selectionSnapshot === 'function' && typeof store.selectionChanges === 'function') projection.capabilities.selectionSync = true;
  }
  return value;
}
