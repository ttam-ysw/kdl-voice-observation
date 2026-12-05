// Browser-local input configuration. Never stores classroom content or audio.
export const inputPreferenceKey = 'kdl-microphone-input-v1';
const failure = () => Object.assign(new Error('麦克风选择未能读取或保存，请打开声音检查页重新选择。'), { code: 'INPUT_PREFERENCE_ERROR' });
function validate(value) {
  if (!value || value.version !== 1 || typeof value.deviceId !== 'string' || !value.deviceId.trim()
    || value.deviceId.length > 1024 || ['default', 'communications'].includes(value.deviceId)
    || typeof value.label !== 'string' || value.label.length > 256) throw failure();
  return { version: 1, deviceId: value.deviceId, label: value.label };
}
export function readInputPreference(storage) {
  try {
    const target = storage ?? globalThis.localStorage;
    if (!target) return null;
    const raw = target.getItem(inputPreferenceKey);
    return raw === null ? null : validate(JSON.parse(raw));
  } catch { throw failure(); }
}
export function saveInputPreference(value, storage) {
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
