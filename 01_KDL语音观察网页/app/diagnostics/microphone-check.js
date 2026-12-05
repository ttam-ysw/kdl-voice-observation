import { MEDIA_OWNER_LOCK } from '../recording/media-owner-protocol.mjs';
// Invoked only by the diagnostic page's explicit microphone-test button.
// Measures local PCM levels without recording, playback, or persistent storage.
export function createMicrophoneCheck({ deviceId = '', onProgress = () => {}, durationMs = 8000,
  mediaDevices = globalThis.navigator?.mediaDevices, AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext, locks = globalThis.navigator?.locks } = {}) {
  let stream = null, context = null, source = null, analyser = null, timer = null, poll = null;
  let finished = false, peak = 0, sum = 0, samples = 0, devices = [], mutedDuringCheck = false;
  let resolveDone;
  let releaseOwner = null;
  async function acquireOwner() {
    if (!locks?.request) throw new Error('当前浏览器不能可靠确认设备占用，请使用支持设备独占的浏览器检查。');
    let resolveReady, rejectReady;
    const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    void locks.request(MEDIA_OWNER_LOCK, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) { rejectReady(new Error('设备正被其他录音、回听或声音检查占用，请先结束该操作。')); return; }
      await new Promise(resolve => { releaseOwner = resolve; resolveReady(); });
    }).catch(rejectReady);
    await ready;
    if (finished) { releaseOwner?.(); releaseOwner = null; return false; }
    return true;
  }
  const done = new Promise(resolve => { resolveDone = resolve; });
  const stopTracks = value => value?.getTracks().forEach(track => track.stop());
  async function finish(cancelled = false, error = null) {
    if (finished) return;
    finished = true; clearTimeout(timer); clearInterval(poll);
    const track = stream?.getAudioTracks()[0];
    const input = track ? { label: track.label, enabled: track.enabled, muted: track.muted,
      readyState: track.readyState, sampleRate: track.getSettings?.().sampleRate } : null;
    stopTracks(stream); source?.disconnect(); analyser?.disconnect();
    if (context) { try { await context.close(); } catch {} }
    releaseOwner?.(); releaseOwner = null;
    resolveDone({ cancelled, error, input, devices, peak, rms: samples ? Math.sqrt(sum / samples) : 0, samples, mutedDuringCheck });
  }
  void (async () => {
    try {
      if (!mediaDevices?.getUserMedia || !AudioContext) throw new Error('当前浏览器无法检查麦克风输入。');
      if (!await acquireOwner()) return;
      stream = await mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true, video: false });
      if (finished) { stopTracks(stream); return; }
      // Bound capture time from the moment permission delivers a stream, even if
      // device enumeration or the audio context stalls.
      timer = setTimeout(() => { void finish(); }, durationMs);
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('浏览器没有提供可用的麦克风音轨。');
      context = new AudioContext(); await context.resume();
      if (finished) return;
      if (context.state !== 'running') throw new Error('声音检查未能启动，请重新点击测试。');
      try { devices = (await mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput').map(({ deviceId, label }) => ({ deviceId, label })); } catch {}
      if (finished) return;
      source = context.createMediaStreamSource(stream); analyser = context.createAnalyser(); analyser.fftSize = 2048; source.connect(analyser);
      const buffer = new Float32Array(analyser.fftSize), started = performance.now();
      const sample = () => {
        if (finished) return;
        analyser.getFloatTimeDomainData(buffer);
        let currentPeak = 0;
        for (const value of buffer) { const absolute = Math.abs(value); currentPeak = Math.max(currentPeak, absolute); peak = Math.max(peak, absolute); sum += value * value; samples++; }
        mutedDuringCheck ||= track.muted || !track.enabled;
        onProgress({ label: track.label, peak: currentPeak, elapsedMs: performance.now() - started, muted: track.muted });
      };
      sample(); poll = setInterval(sample, 100);
    } catch (error) { void finish(false, `${error.name || 'Error'}：${error.message}`); }
  })();
  return { done, stop: () => finish(true) };
}
