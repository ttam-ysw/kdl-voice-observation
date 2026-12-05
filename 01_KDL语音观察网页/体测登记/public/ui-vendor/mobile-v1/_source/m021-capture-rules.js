// Recording and its decoration share one threshold and the actual capture clock.
export const MIN_CAPTURE_MS = 800;
export const MAX_CAPTURE_MS = 25000;
export function captureOutcome(duration, reason = 'release') {
  if (reason === 'cancel' || (reason === 'release' && duration < MIN_CAPTURE_MS)) return 'cancel';
  if (reason !== 'release' || duration >= MAX_CAPTURE_MS) return 'review';
  return 'save';
}
