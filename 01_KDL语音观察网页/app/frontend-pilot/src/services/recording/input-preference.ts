import type { InputPreference, InputPreferenceChoice, InputPreferenceStorage } from './types.ts';

// This key contains device configuration only; it never contains classroom audio.
export const inputPreferenceKey = 'kdl-microphone-input-v1';
const failure = () => Object.assign(new Error('麦克风选择未能读取或保存，请打开声音检查页重新选择。'), { code: 'INPUT_PREFERENCE_ERROR' });
function validate(value: unknown): InputPreference {
  const candidate = value as { version?: unknown; deviceId?: unknown; label?: unknown } | null | undefined;
  if (!candidate || candidate.version !== 1 || typeof candidate.deviceId !== 'string' || !candidate.deviceId.trim()
    || candidate.deviceId.length > 1024 || ['default', 'communications'].includes(candidate.deviceId)
    || typeof candidate.label !== 'string' || candidate.label.length > 256) throw failure();
  return { version: 1, deviceId: candidate.deviceId, label: candidate.label };
}
export function readInputPreference(storage?: InputPreferenceStorage): InputPreference | null {
  try {
    const target = storage ?? globalThis.localStorage;
    if (!target) return null;
    const raw = target.getItem(inputPreferenceKey);
    return raw === null ? null : validate(JSON.parse(raw));
  } catch { throw failure(); }
}
export function saveInputPreference(value: InputPreferenceChoice | null, storage?: InputPreferenceStorage): InputPreference | null {
  try {
    const target = storage ?? globalThis.localStorage;
    if (!target) throw failure();
    const preference = value === null ? null : validate({ ...value, version: 1 });
    if (preference) target.setItem(inputPreferenceKey, JSON.stringify(preference));
    else target.removeItem(inputPreferenceKey);
    if (JSON.stringify(readInputPreference(target)) !== JSON.stringify(preference)) throw failure();
    return preference;
  } catch { throw failure(); }
}
