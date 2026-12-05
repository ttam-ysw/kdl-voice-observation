import { readInputPreference } from './input-preference.mjs';
const fail = (code, message) => Object.assign(new Error(message), { code });
const closeStream = stream => stream?.getTracks().forEach(track => track.stop());
export function recordingError(error) {
  if (typeof error?.code === 'string') return error;
  const messages = {
    NotAllowedError: '麦克风权限未获允许，请在浏览器中允许后重新准备。',
    NotFoundError: '未找到麦克风，请连接设备后重新准备。',
    NotReadableError: '麦克风暂时无法使用，请关闭占用设备的程序后重试。',
    NotSupportedError: '当前浏览器不支持可用的录音格式，请更换浏览器。',
  };
  return fail(error?.name || 'RECORDER_ERROR', messages[error?.name] || '录音设备未能完成操作，请重新准备。');
}

export async function inspectRecordedAudio(bytes, mimeType) {
  if (!bytes.byteLength || !mimeType) return { playable: false, decodedDurationMs: null };
  const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OfflineContext) return { playable: false, decodedDurationMs: null };
  let timeout;
  try {
    const decoded = await Promise.race([
      new OfflineContext(1, 1, 48000).decodeAudioData(bytes.slice().buffer),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Audio decoding timed out')), 5000); }),
    ]);
    const playable = decoded.length > 0 && decoded.numberOfChannels > 0 && Number.isFinite(decoded.duration) && decoded.duration > 0;
    return { playable, decodedDurationMs: playable ? Math.round(decoded.duration * 1000) : null };
  } catch { return { playable: false, decodedDurationMs: null }; }
  finally { clearTimeout(timeout); }
}

/** The microphone is opened only by prepare/begin invoked from an explicit user action. */
export function createAudioRecorder({ mediaDevices = globalThis.navigator?.mediaDevices, Recorder = globalThis.MediaRecorder,
  secure = globalThis.isSecureContext, inspect = inspectRecordedAudio, monotonic = () => performance.now(), inputPreference = readInputPreference } = {}) {
  let preparationRecording = null, preparedInput = null;
  const inputs = new WeakMap(), key = preference => preference?.deviceId || '';
  const changed = () => fail('INPUT_CHANGED', '麦克风选择已改变，请重新准备后再录音。');
  async function open(isCurrent = () => true, preparing = false) {
    if (!secure) throw fail('SECURE_CONTEXT_REQUIRED', '真实录音需要电脑本机地址或HTTPS，请使用本机录音入口。');
    if (!mediaDevices?.getUserMedia || !Recorder) throw fail('UNSUPPORTED', '当前浏览器无法录音，请使用支持麦克风的本机浏览器。');
    let stream;
    try {
      const preference = inputPreference(), requested = key(preference);
      if (!preparing && preparedInput !== null && requested !== preparedInput) throw changed();
      try { stream = await mediaDevices.getUserMedia({ audio: requested ? { deviceId: { exact: requested } } : true, video: false }); }
      catch (error) {
        if (requested && ['NotFoundError', 'OverconstrainedError'].includes(error.name)) throw fail('INPUT_UNAVAILABLE', '所选麦克风暂不可用，请连接设备或在声音检查页重新选择。');
        throw error;
      }
      if (!isCurrent()) throw fail('CANCELLED', '操作已取消，请重新按住录音按钮。');
      if (key(inputPreference()) !== requested) throw changed();
      const track = stream.getAudioTracks().find(track => track.readyState === 'live');
      if (!track) throw fail('NO_LIVE_TRACK', '麦克风未提供可用音轨，请重新准备。');
      const actual = track.getSettings?.().deviceId;
      if (requested && actual && actual !== requested) throw fail('INPUT_MISMATCH', '浏览器没有使用所选麦克风，请在声音检查页重新选择。');
      inputs.set(stream, { key: requested, label: track.label || preference?.label || '' });
      return stream;
    } catch (error) { closeStream(stream); throw recordingError(error); }
  }

  function start(stream, { maxDurationMs = 25000, onInterrupt = () => {}, waitForStart = false } = {}) {
    let recorder;
    const candidates = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const type = candidates.find(mime => Recorder.isTypeSupported?.(mime));
    try { recorder = new Recorder(stream, type ? { mimeType: type } : undefined); }
    catch (error) { closeStream(stream); throw recordingError(error); }
    let reason = null, endedAt = null, maximum = null, watchdog = null, finished = false, stopRequested = false;
    const chunks = [], trackEvents = [];
    let resolveDone, resolveReady, rejectReady, startWatchdog;
    const done = new Promise(resolve => { resolveDone = resolve; });
    const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    ready.catch(() => {});
    let startedAt = Date.now(), started = waitForStart ? null : monotonic();
    const elapsed = () => started === null ? 0 : Math.max(0, (endedAt ?? monotonic()) - started);
    const duration = () => Math.max(1, Math.round(elapsed()));
    const cleanup = () => {
      clearTimeout(maximum); clearTimeout(watchdog); clearTimeout(startWatchdog);
      if (started === null) rejectReady(fail('START_INTERRUPTED', '录音尚未开始，请重新准备。'));
      for (const [track, name, listener] of trackEvents) track.removeEventListener(name, listener);
      closeStream(stream);
    };
    async function finish() {
      if (finished) return;
      finished = true; endedAt ??= monotonic(); reason ||= 'recorder_error'; cleanup();
      const mimeType = recorder.mimeType || chunks.find(chunk => chunk.type)?.type || '';
      try {
        const blob = new Blob(chunks, { type: mimeType });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const inspected = await inspect(bytes, mimeType);
        const fileExtension = mimeType.includes('webm') ? 'webm' : mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'bin';
        const audioIntegrity = !inspected.playable ? 'unplayable' : ['released', 'max_duration_reached'].includes(reason) ? 'complete' : 'partial';
        resolveDone({ bytes, playable: inspected.playable, decodedDurationMs: inspected.decodedDurationMs,
          metadata: bytes.byteLength && mimeType ? { mimeType, fileExtension, durationMs: duration(), endReason: reason, audioIntegrity } : null });
      } catch {
        // Blob decoding failure must not silently erase bytes already delivered by the recorder.
        const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
        resolveDone({ bytes, playable: false, metadata: bytes.byteLength && mimeType ? {
          mimeType, fileExtension: mimeType.includes('webm') ? 'webm' : mimeType.includes('mp4') ? 'm4a' : 'bin',
          durationMs: duration(), endReason: reason, audioIntegrity: 'unplayable',
        } : null });
      }
    }
    function stop(endReason = 'released') {
      if (stopRequested || finished) return done;
      stopRequested = true; endedAt = monotonic();
      reason = endReason === 'released' && duration() >= maxDurationMs ? 'max_duration_reached' : endReason;
      clearTimeout(maximum);
      clearTimeout(startWatchdog);
      if (started === null) rejectReady(fail('START_INTERRUPTED', '录音尚未开始，请重新准备。'));
      // Stop the encoder before its tracks. Wait for final dataavailable + stop before saving.
      try { if (recorder.state !== 'inactive') recorder.stop(); }
      catch { reason = 'recorder_error'; }
      for (const [track, name, listener] of trackEvents) track.removeEventListener(name, listener);
      // stop() completes asynchronously: normal release must retain the input
      // until final dataavailable + stop, then finish() closes the stream.
      // Cancellation/interruption and the hard limit still release immediately.
      if (reason !== 'released') closeStream(stream);
      watchdog = setTimeout(() => { reason = 'recorder_error'; void finish(); }, 5000);
      return done;
    }
    recorder.addEventListener('dataavailable', event => { if (!finished && event.data?.size) chunks.push(event.data); });
    recorder.addEventListener('stop', () => { if (!stopRequested) onInterrupt('recorder_error'); void finish(); });
    recorder.addEventListener('error', () => { if (finished) return; reason = 'recorder_error'; onInterrupt('recorder_error'); stop('recorder_error'); });
    for (const track of stream.getAudioTracks()) for (const name of ['ended', 'mute']) {
      const listener = () => { const why = name === 'ended' ? 'media_track_ended' : 'media_track_muted'; onInterrupt(why); stop(why); };
      track.addEventListener(name, listener); trackEvents.push([track, name, listener]);
    }
    function didStart() {
      if (stopRequested || finished) return;
      if (started === null) { started = monotonic(); startedAt = Date.now(); }
      clearTimeout(startWatchdog); resolveReady({ startedAt: started });
      maximum ??= setTimeout(stopAtLimit, maxDurationMs);
    }
    recorder.addEventListener('start', didStart, { once: true });
    try { recorder.start(); }
    catch (error) { cleanup(); throw recordingError(error); }
    function stopAtLimit() {
      const remaining = maxDurationMs - (monotonic() - started);
      if (remaining > 0) { maximum = setTimeout(stopAtLimit, remaining); return; }
      onInterrupt('max_duration_reached'); stop('max_duration_reached');
    }
    if (waitForStart && started === null) startWatchdog = setTimeout(() => { onInterrupt('recorder_error'); stop('recorder_error'); }, 5000);
    if (!waitForStart) didStart();
    return { stop, done, ready, duration, elapsed, get startedAt() { return startedAt; },
      get monotonicStartedAt() { return started; }, get active() { return !stopRequested && recorder.state === 'recording'; } };
  }
  async function prepare(isCurrent, checking = () => {}) {
    preparedInput = null;
    const stream = await open(isCurrent, true); let recording;
    try {
      if (!isCurrent()) throw fail('CANCELLED', '录音准备已取消，请重新准备。');
      checking(); recording = preparationRecording = start(stream, { waitForStart: true });
      await recording.ready;
      if (!isCurrent()) throw fail('CANCELLED', '录音准备已取消，请重新准备。');
      // A newly opened input may need time to deliver its first encoded frame.
      // This bounded local self-check never becomes an observation or ASR input.
      await new Promise(resolve => setTimeout(resolve, 1000));
      const sample = await recording.stop('released');
      if (!isCurrent()) throw fail('CANCELLED', '录音准备已取消，请重新准备。');
      if (!sample.playable || !sample.bytes.byteLength) throw fail('SELF_CHECK_FAILED', '未能取得可播放的测试音频，请检查麦克风后重新准备。');
      const input = inputs.get(stream);
      if (key(inputPreference()) !== input.key) throw changed();
      preparedInput = input.key;
      return { label: input.label };
    } finally { recording?.stop('user_cancelled'); if (preparationRecording === recording) preparationRecording = null; closeStream(stream); }
  }
  return { open, start, prepare, closeStream, cancelPreparation() { preparationRecording?.stop('page_hidden'); } };
}
