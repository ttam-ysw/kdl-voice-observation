import { createAudioRecorder } from './media-recorder.mjs';
import { readInputPreference } from './input-preference.mjs';

const close = stream => stream?.getTracks().forEach(track => track.stop());
const cancelled = () => Object.assign(new Error('麦克风准备已取消'), { code: 'CANCELLED' });

/** Opt-in M021 warm input. The source has no encoder between held recordings. */
export function createPreparedMicrophone({ mediaDevices = globalThis.navigator?.mediaDevices,
  inputPreference = readInputPreference, ...options } = {}) {
  let source = null, sourceKey = '', serial = 0, preparing = false, prepared = false, input = null;
  const leases = new Set();
  const preferenceKey = () => inputPreference()?.deviceId || '';
  const sourceLive = () => !!source?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted);
  const isPrepared = () => prepared && sourceLive() && sourceKey === preferenceKey();
  const listeners = new Set();
  let lastReady = false, detachSource = () => {};
  function refreshReadiness() {
    const ready = isPrepared();
    if (ready !== lastReady) { lastReady = ready; for (const fn of listeners) fn(ready); }
    return ready;
  }
  function watchSource() {
    detachSource();
    const tracks = source.getAudioTracks();
    for (const track of tracks) for (const event of ['ended', 'mute', 'unmute']) track.addEventListener(event, refreshReadiness);
    detachSource = () => { for (const track of tracks) for (const event of ['ended', 'mute', 'unmute']) track.removeEventListener(event, refreshReadiness); };
  }
  function release() {
    serial++; preparing = false; prepared = false; input = null;
    detachSource(); detachSource = () => {};
    base.cancelPreparation();
    for (const lease of leases) close(lease);
    leases.clear(); close(source); source = null; refreshReadiness();
  }
  async function takeInput(constraints) {
    const own = serial, requested = constraints.audio?.deviceId?.exact || '';
    if (!sourceLive() || requested !== sourceKey) {
      if (!preparing) throw Object.assign(new Error('麦克风需要重新准备'), { code: 'PREPARE_REQUIRED' });
      close(source); source = null;
      const stream = await mediaDevices.getUserMedia(constraints);
      if (own !== serial || !preparing) { close(stream); throw cancelled(); }
      source = stream; sourceKey = requested; watchSource();
    }
    if (own !== serial) throw cancelled();
    for (const lease of leases) if (lease.getTracks().every(t => t.readyState === 'ended')) leases.delete(lease);
    const lease = source.clone(); leases.add(lease);
    return lease;
  }
  const base = createAudioRecorder({ ...options, inputPreference,
    mediaDevices: mediaDevices?.getUserMedia ? { getUserMedia: takeInput } : mediaDevices });
  return {
    ...base, isPrepared, release, refreshReadiness,
    subscribeReadiness(fn) { listeners.add(fn); fn(isPrepared()); return () => listeners.delete(fn); },
    async prepare(isCurrent = () => true, checking = () => {}) {
      if (isPrepared() && isCurrent()) return input;
      release(); preparing = true; const own = serial;
      try {
        input = await base.prepare(() => own === serial && isCurrent(), checking);
        if (own !== serial || !isCurrent() || !sourceLive()) throw cancelled();
        prepared = true; refreshReadiness(); return input;
      } catch (error) { if (own === serial) release(); throw error; }
      finally { if (own === serial) preparing = false; }
    },
    cancelPreparation() { if (preparing) release(); else base.cancelPreparation(); },
  };
}
