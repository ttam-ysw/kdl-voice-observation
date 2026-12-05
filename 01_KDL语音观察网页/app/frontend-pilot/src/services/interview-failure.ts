/** Safe capture diagnostics only: never include exception messages, audio,
 * identities, URLs or provider responses in the visible failure snapshot. */
export const interviewFailureStages = ['audio_hash', 'audio_write', 'audio_readback', 'session_write', 'session_readback', 'capture_finalize'] as const;
export type InterviewFailureStage = typeof interviewFailureStages[number];
export interface InterviewFailureDiagnostic { stage: InterviewFailureStage; code: string; nativeName: string | null }
const nativeNames = new Set(['UnknownError', 'DataCloneError', 'QuotaExceededError', 'NotReadableError', 'TransactionInactiveError',
  'AbortError', 'InvalidStateError', 'NotFoundError', 'SecurityError', 'TypeError', 'RangeError']);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
export function interviewFailureDiagnostic(error: unknown, fallbackStage: InterviewFailureStage): InterviewFailureDiagnostic {
  const value = record(error), prior = record(value.interviewDiagnostic);
  const stage = interviewFailureStages.includes(prior.stage as InterviewFailureStage) ? prior.stage as InterviewFailureStage : fallbackStage;
  const code = typeof value.code === 'string' && /^INTERVIEW_[A-Z0-9_]{1,80}$/.test(value.code) ? value.code : 'INTERVIEW_SAVE_FAILED';
  const nativeName = typeof prior.nativeName === 'string' && nativeNames.has(prior.nativeName) ? prior.nativeName
    : typeof value.name === 'string' && nativeNames.has(value.name) ? value.name : null;
  return { stage, code, nativeName };
}
