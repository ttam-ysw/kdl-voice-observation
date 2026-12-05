import { createAudioRecorder } from './media-recorder.ts';
import { readInputPreference } from './input-preference.ts';
import { createMediaOwner } from '../media-ownership.ts';
import type { PreparedInput, PreparedMicrophone, PreparedMicrophoneOptions } from './types.ts';

const close = (stream: MediaStream | null) => stream?.getTracks().forEach(track => track.stop());
const cancelled = () => Object.assign(new Error('麦克风准备已取消'), { code: 'CANCELLED' });

/** A permitted warm source is cloned for each held capture; no encoder runs between holds. */
export function createPreparedMicrophone({ mediaDevices = globalThis.navigator?.mediaDevices,
  inputPreference = readInputPreference, mediaOwner = createMediaOwner({ kind: 'observation', label: '短观察录音' }), ...options }: PreparedMicrophoneOptions = {}): PreparedMicrophone {
  let source: MediaStream | null = null, sourceKey = '', serial = 0, preparing = false, prepared = false, input: PreparedInput | null = null;
  let releaseDone = Promise.resolve(), captureBusy = false, activeEncoders = 0;
  const leases = new Set<MediaStream>();
  const preferenceKey = () => inputPreference()?.deviceId || '';
  const sourceLive = () => !!source?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted);
  const isPrepared = () => prepared && sourceLive() && sourceKey === preferenceKey();
  const listeners = new Set<(ready: boolean) => void>();
  let lastReady = false, detachSource = () => {};
  function refreshReadiness(): boolean {
    const ready = isPrepared();
    if (ready !== lastReady) { lastReady = ready; for (const fn of listeners) fn(ready); }
    return ready;
  }
  function watchSource(): void {
    detachSource();
    const tracks = source!.getAudioTracks();
    for (const track of tracks) for (const event of ['ended', 'mute', 'unmute']) track.addEventListener(event, refreshReadiness);
    detachSource = () => { for (const track of tracks) for (const event of ['ended', 'mute', 'unmute']) track.removeEventListener(event, refreshReadiness); };
  }
  function release(): void {
    serial++; preparing = false; prepared = false; input = null; captureBusy = false;
    detachSource(); detachSource = () => {};
    base.cancelPreparation();
    for (const lease of leases) close(lease);
    leases.clear(); close(source); source = null; refreshReadiness();
    releaseDone = Promise.allSettled([releaseDone, mediaOwner.release()]).then(() => {});
  }
  function refreshYieldability(): void {
    mediaOwner.setYieldable(prepared && !preparing && !captureBusy && !activeEncoders
      ? () => { release(); return releaseDone; } : null);
  }
  async function takeInput(constraints: MediaStreamConstraints): Promise<MediaStream> {
    // Base open() supplies either true or this exact-device shape.
    const own = serial, requested = (constraints.audio as { deviceId?: { exact?: string } } | undefined)?.deviceId?.exact || '';
    if (!mediaOwner.held) throw Object.assign(new Error('麦克风需要重新准备'), { code: 'PREPARE_REQUIRED' });
    if (!sourceLive() || requested !== sourceKey) {
      if (!preparing) throw Object.assign(new Error('麦克风需要重新准备'), { code: 'PREPARE_REQUIRED' });
      close(source); source = null;
      const stream = await mediaDevices!.getUserMedia(constraints);
      if (own !== serial || !preparing) { close(stream); throw cancelled(); }
      source = stream; sourceKey = requested; watchSource();
    }
    if (own !== serial) throw cancelled();
    for (const lease of leases) if (lease.getTracks().every(t => t.readyState === 'ended')) leases.delete(lease);
    const lease = source!.clone(); leases.add(lease);
    return lease;
  }
  const base = createAudioRecorder({ ...options, inputPreference,
    mediaDevices: mediaDevices?.getUserMedia ? { getUserMedia: takeInput } : mediaDevices });
  return {
    ...base, mediaOwner, isPrepared, release, refreshReadiness,
    setCaptureBusy(value) { captureBusy = value; refreshYieldability(); },
    async open(isCurrent, preparingInput) { mediaOwner.setYieldable(null); return base.open(isCurrent, preparingInput); },
    start(stream, startOptions) {
      mediaOwner.setYieldable(null); activeEncoders++;
      try {
        const recording = base.start(stream, startOptions);
        void recording.done.finally(() => { activeEncoders--; refreshYieldability(); }).catch(() => {});
        return recording;
      } catch (failure) { activeEncoders--; refreshYieldability(); throw failure; }
    },
    subscribeReadiness(fn) { listeners.add(fn); fn(isPrepared()); return () => listeners.delete(fn); },
    async prepare(isCurrent = () => true, checking = () => {}) {
      if (isPrepared() && isCurrent()) return input;
      release(); preparing = true; const own = serial;
      try {
        await releaseDone;
        if (own !== serial || !isCurrent()) throw cancelled();
        await mediaOwner.acquire({ yieldWarm: true });
        if (own !== serial || !isCurrent()) throw cancelled();
        mediaOwner.setYieldable(null);
        input = await base.prepare(() => own === serial && isCurrent(), checking);
        if (own !== serial || !isCurrent() || !sourceLive()) throw cancelled();
        prepared = true; refreshReadiness(); return input;
      } catch (error) { if (own === serial) release(); throw error; }
      finally { if (own === serial) { preparing = false; refreshYieldability(); } }
    },
    cancelPreparation() { if (preparing) release(); else base.cancelPreparation(); },
  };
}
