import type { RequestContext } from '../types/collection-api.ts';
import type { GuidanceView } from '../types/guidance-store.ts';
import { dispatchGuidanceRequest } from './guidance-api.mjs';
import type { GuidanceApiStorePort } from './guidance-api.mjs';

export interface GuidanceServicePorts { store: GuidanceApiStorePort }

/** Reads project state; accepted commands retain their original store behavior. */
export function executeGuidanceRequest({ store }: GuidanceServicePorts,
  request: RequestContext): GuidanceView {
  // Classroom commands already own schedule(). The store decides whether an
  // explicit reminder action pumps existing jobs; no transport creates a retry.
  return dispatchGuidanceRequest(store, request);
}
