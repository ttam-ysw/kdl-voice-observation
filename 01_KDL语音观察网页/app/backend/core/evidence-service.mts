import type { EvidenceRequest } from '../types/evidence-store.ts';
import { dispatchEvidenceRequest } from './evidence-api.mjs';
import type { EvidenceApiStorePort, EvidenceDispatchResponse } from './evidence-api.mjs';

export interface EvidenceServicePorts { store: EvidenceApiStorePort }

/** Preserve the existing store's receipt, source and classification ownership. */
export function executeEvidenceRequest({ store }: EvidenceServicePorts,
  request: EvidenceRequest): EvidenceDispatchResponse {
  // Shared-source writes already own automatic scheduling. Classification and
  // revision keep their original store behavior without another post-write hook.
  return dispatchEvidenceRequest(store, request);
}
