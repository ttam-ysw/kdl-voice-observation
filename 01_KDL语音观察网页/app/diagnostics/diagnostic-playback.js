import { MEDIA_OWNER_LOCK } from '../recording/media-owner-protocol.mjs';

const bindings = new WeakMap();
const failure = code => Object.assign(new Error(code === 'MEDIA_LOCKS_UNAVAILABLE'
  ? '当前浏览器不能可靠确认设备占用，请使用支持设备独占的浏览器播放。'
  : code === 'MEDIA_CANCELLED' ? '播放已取消，请重新操作。'
    : code === 'MEDIA_LOCK_FAILED' ? '播放设备占用暂时无法核对，请重试。'
      : '设备正被其他录音、回听或声音检查占用，请先结束该操作。'), { code });

/** Standalone diagnostic entry: no framework runtime, storage or cloud calls. */
export function createDiagnosticPlayback(player, { locks = globalThis.navigator?.locks, canPlay = () => true, onBlocked = () => {} } = {}) {
  const token = {}; bindings.set(player, token);
  let generation = 0, disposed = false, authorized = false, ignoredPauses = 0, starting = null, claim = null;
  const currentBinding = () => bindings.get(player) === token;
  const pause = () => { if (!currentBinding()) return; if (!player.paused) ignoredPauses++; player.pause(); };
  async function release(value) {
    if (!value) return;
    value.cancelled = true;
    const done = value.unlock; value.unlock = null; done?.();
    try { await value.nativeDone; } catch {}
    if (claim === value) claim = null;
  }
  async function acquire(own, isCurrent) {
    if (!locks?.request) throw failure('MEDIA_LOCKS_UNAVAILABLE');
    const value = { unlock: null, nativeDone: null, cancelled: false };
    claim = value;
    try {
      const acquired = await new Promise((resolve, reject) => {
        value.nativeDone = locks.request(MEDIA_OWNER_LOCK, { mode: 'exclusive', ifAvailable: true }, lock => {
          if (!lock) { resolve(false); return; }
          if (value.cancelled || disposed || !currentBinding() || own !== generation || !isCurrent() || !canPlay()) { resolve(false); return; }
          return new Promise(done => { value.unlock = done; resolve(true); });
        });
        value.nativeDone.catch(reject);
      });
      if (!acquired) { await release(value); throw failure(own !== generation || disposed || !currentBinding() || !isCurrent() || !canPlay() ? 'MEDIA_CANCELLED' : 'MEDIA_OWNED'); }
      return value;
    } catch (error) {
      await release(value);
      throw typeof error?.code === 'string' && error.code.startsWith('MEDIA_') ? error : failure('MEDIA_LOCK_FAILED');
    }
  }
  function play(isCurrent = () => true) {
    if (disposed || !currentBinding() || !canPlay() || !isCurrent()) return Promise.reject(failure('MEDIA_CANCELLED'));
    if (starting) return starting;
    const own = generation;
    const task = (async () => {
      let owned;
      try {
        owned = claim?.unlock ? claim : await acquire(own, isCurrent);
        if (disposed || !currentBinding() || own !== generation || !isCurrent() || !canPlay()) { await release(owned); throw failure('MEDIA_CANCELLED'); }
        authorized = true; await player.play();
        if (disposed || !currentBinding() || own !== generation || !isCurrent() || !canPlay()) { if (own === generation) pause(); await release(owned); }
      } catch (error) {
        if (own === generation && currentBinding()) { authorized = false; pause(); }
        await release(owned); throw error;
      }
    })();
    starting = task;
    void task.finally(() => { if (starting === task) starting = null; }).catch(() => {});
    return task;
  }
  async function stop() { generation++; authorized = false; pause(); await release(claim); }
  const onPlay = () => {
    if (!currentBinding() || authorized && claim?.unlock) return;
    pause();
    void play().catch(error => { if (!disposed && currentBinding() && error?.code !== 'MEDIA_CANCELLED') onBlocked(error); });
  };
  const onPause = () => { if (!currentBinding()) return; if (ignoredPauses) { ignoredPauses--; return; } if (player.paused && !player.ended) void stop(); };
  const onEnd = event => {
    if (!currentBinding() || event.type === 'ended' && !player.ended || event.type === 'error' && !player.error
      || event.type === 'emptied' && (player.readyState !== 0 || player.getAttribute?.('src'))) return;
    void stop();
  };
  player.addEventListener('play', onPlay); player.addEventListener('pause', onPause);
  for (const event of ['ended', 'error', 'emptied']) player.addEventListener(event, onEnd);
  return { play, stop, async dispose() {
    if (disposed) return; disposed = true;
    player.removeEventListener('play', onPlay); player.removeEventListener('pause', onPause);
    for (const event of ['ended', 'error', 'emptied']) player.removeEventListener(event, onEnd);
    await stop(); if (currentBinding()) bindings.delete(player);
  } };
}
