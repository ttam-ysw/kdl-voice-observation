import type { InterviewStorePort, MediaRequestContext } from '../types/collection-api.ts';
import { dispatchInterviewRequest } from './interview-api.mjs';
import type { InterviewDispatchResponse } from './interview-api.mjs';

export interface InterviewServicePorts {
  store: InterviewStorePort;
}

/** The existing store retains receipt, authorization and derived-task ownership. */
export function executeInterviewRequest({ store }: InterviewServicePorts,
  request: MediaRequestContext): InterviewDispatchResponse | Promise<import('../../contracts/interview-speech-contracts.ts').InterviewSpeechResponse> {
  // Store.execute already runs the original post-commit hooks, including receipt
  // replays. Neither transport entry creates a second scheduler or paid attempt.
  return dispatchInterviewRequest(store, request);
}
