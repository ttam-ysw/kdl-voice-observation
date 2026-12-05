import { MEDIA_OWNER_LOCK } from '../../../recording/media-owner-protocol.mjs';

export type MediaKind = 'observation' | 'interview' | 'playback' | 'selfcheck';
export type MediaOwnershipCode = 'MEDIA_OWNED' | 'MEDIA_LOCKS_UNAVAILABLE' | 'MEDIA_CANCELLED' | 'MEDIA_LOCK_FAILED';
export interface MediaOwnershipFailure extends Error { code: MediaOwnershipCode }
export interface MediaLease {
  readonly held: boolean;
  readonly kind: MediaKind;
  readonly token: object;
  setYieldable(releaseWarm: (() => void | Promise<void>) | null): void;
  release(): Promise<void>;
}
export interface MediaOwner {
  readonly held: boolean;
  acquire(options?: { yieldWarm?: boolean }): Promise<MediaLease>;
  setYieldable(releaseWarm: (() => void | Promise<void>) | null): void;
  release(): Promise<void>;
}
export interface MediaOwnershipOptions {
  kind: MediaKind;
  label?: string;
  token?: object;
  locks?: Pick<LockManager, 'request'> | null;
  yieldWarm?: boolean;
}
interface Claim {
  held: boolean;
  yieldWarm: (() => void | Promise<void>) | null;
  lease: MediaLease;
}
interface RealmOwners { owners: WeakMap<object, { claim: Claim | null }> }
const registryKey = Symbol.for('kdl.media-ownership.realm.v1');
const realm = globalThis as typeof globalThis & { [registryKey]?: RealmOwners };
const registry = realm[registryKey] ??= { owners: new WeakMap() };

export function mediaOwnershipFailure(code: MediaOwnershipCode): MediaOwnershipFailure {
  const message = code === 'MEDIA_LOCKS_UNAVAILABLE' ? '当前浏览器无法安全协调设备占用，请使用支持此功能的本机浏览器。'
    : code === 'MEDIA_CANCELLED' ? '设备操作已取消，请重新操作。'
      : code === 'MEDIA_LOCK_FAILED' ? '设备占用暂时无法核对，请重新操作。'
        : '录音、回听或声音检查正在使用设备，请先完成原页面的操作。';
  return Object.assign(new Error(message), { code });
}

/** The native lock is the cross-tab authority. There is no expiry, steal or memory-only fallback. */
export async function acquireMediaOwnership({ kind, token = {}, locks = globalThis.navigator?.locks,
  yieldWarm = false }: MediaOwnershipOptions): Promise<MediaLease> {
  if (!locks?.request) throw mediaOwnershipFailure('MEDIA_LOCKS_UNAVAILABLE');
  let state = registry.owners.get(locks);
  if (!state) { state = { claim: null }; registry.owners.set(locks, state); }
  const prior = state.claim;
  if (prior) {
    if (!yieldWarm || !prior.held || !prior.yieldWarm) throw mediaOwnershipFailure('MEDIA_OWNED');
    // Yield is an explicit local handoff of an idle warm source. A different tab
    // cannot see this callback, and an active encoder never registers one.
    const relinquish = prior.yieldWarm; prior.yieldWarm = null;
    await relinquish();
    if (state.claim) throw mediaOwnershipFailure('MEDIA_OWNED');
  }
  const scope = state;
  let unlock: (() => void) | null = null, nativeDone: Promise<unknown> | null = null, releasing: Promise<void> | null = null;
  const claim: Claim = { held: false, yieldWarm: null, lease: null as unknown as MediaLease };
  const lease: MediaLease = {
    get held() { return claim.held; }, kind, token,
    setYieldable(fn) { if (claim.held && !releasing) claim.yieldWarm = fn; },
    release() {
      if (releasing) return releasing;
      claim.held = false; claim.yieldWarm = null;
      const finish = unlock; unlock = null; finish?.();
      releasing = (async () => {
        try { await nativeDone; } finally { if (scope.claim === claim) scope.claim = null; }
      })();
      return releasing;
    },
  };
  claim.lease = lease; scope.claim = claim;
  try {
    const acquired = await new Promise<boolean>((resolve, reject) => {
      nativeDone = locks.request(MEDIA_OWNER_LOCK, { mode: 'exclusive', ifAvailable: true }, lock => {
        if (!lock) { resolve(false); return; }
        claim.held = true;
        return new Promise<void>(done => { unlock = done; resolve(true); });
      });
      nativeDone.catch(reject);
    });
    if (!acquired) { await nativeDone; throw mediaOwnershipFailure('MEDIA_OWNED'); }
    return lease;
  } catch (failure) {
    if (scope.claim === claim) scope.claim = null;
    if (failure && typeof failure === 'object' && 'code' in failure && String(failure.code).startsWith('MEDIA_')) throw failure;
    throw mediaOwnershipFailure('MEDIA_LOCK_FAILED');
  }
}

/** A single flow can reuse its own lease; separate flows must use separate owners. */
export function createMediaOwner(options: Omit<MediaOwnershipOptions, 'yieldWarm'>): MediaOwner {
  let current: MediaLease | null = null, acquiring: Promise<MediaLease> | null = null, generation = 0;
  const token = options.token ?? {};
  return {
    get held() { return current?.held === true; },
    acquire(acquisition = {}) {
      if (current?.held) return Promise.resolve(current);
      if (acquiring) return acquiring;
      const own = generation;
      const request = acquireMediaOwnership({ ...options, token, ...acquisition }).then(async lease => {
        if (own !== generation) { await lease.release(); throw mediaOwnershipFailure('MEDIA_CANCELLED'); }
        current = lease; return lease;
      });
      acquiring = request;
      void request.finally(() => { if (acquiring === request) acquiring = null; }).catch(() => {});
      return request;
    },
    setYieldable(fn) { current?.setYieldable(fn); },
    async release() {
      generation++;
      const pending = acquiring, lease = current; current = null;
      if (lease) await lease.release();
      if (pending) { try { await (await pending).release(); } catch {} }
    },
  };
}

export interface MediaPlaybackBinding {
  play(): Promise<void>;
  stop(): Promise<void>;
  dispose(): Promise<void>;
}
const playbackBindings = new WeakMap<HTMLMediaElement, object>();
/** Guards both programmatic playback and the browser's native audio controls. */
export function bindMediaPlayback(player: HTMLMediaElement, { label = '原音回听', owner = createMediaOwner({ kind: 'playback', label }),
  onBlocked = () => {} }: { label?: string; owner?: MediaOwner; onBlocked?: (failure: MediaOwnershipFailure) => void } = {}): MediaPlaybackBinding {
  let disposed = false, generation = 0, authorized = false, ignoredPauses = 0, starting: Promise<void> | null = null;
  const token = {}; playbackBindings.set(player, token);
  const currentBinding = () => playbackBindings.get(player) === token;
  const pauseNative = () => { if (!currentBinding()) return; if (!player.paused) ignoredPauses++; player.pause(); };
  async function stop(): Promise<void> {
    generation++; authorized = false; pauseNative(); await owner.release();
  }
  function play(): Promise<void> {
    if (disposed || !currentBinding()) return Promise.reject(mediaOwnershipFailure('MEDIA_CANCELLED'));
    if (starting) return starting;
    const own = generation;
    const request = (async () => {
      try {
        await owner.acquire({ yieldWarm: true });
        if (disposed || !currentBinding() || own !== generation) { await owner.release(); throw mediaOwnershipFailure('MEDIA_CANCELLED'); }
        authorized = true;
        await player.play();
        if (disposed || !currentBinding() || own !== generation) { pauseNative(); await owner.release(); }
      } catch (failure) {
        if (own === generation) { authorized = false; pauseNative(); await owner.release(); }
        throw failure;
      }
    })();
    starting = request;
    void request.finally(() => { if (starting === request) starting = null; }).catch(() => {});
    return request;
  }
  const nativePlay = () => {
    if (!currentBinding()) return;
    if (authorized && owner.held) return;
    pauseNative();
    void play().catch(failure => {
      const code = failure && typeof failure === 'object' && typeof failure.code === 'string' ? failure.code : '';
      if (!disposed && code !== 'MEDIA_CANCELLED') onBlocked(code.startsWith('MEDIA_') ? failure : mediaOwnershipFailure('MEDIA_LOCK_FAILED'));
    });
  };
  const nativePause = () => { if (!currentBinding()) return; if (ignoredPauses) { ignoredPauses--; return; } if (player.paused && !player.ended) void stop(); };
  const ended = (event: Event) => {
    if (!currentBinding() || event.type === 'ended' && !player.ended || event.type === 'error' && !player.error || event.type === 'emptied' && player.readyState !== 0) return;
    void stop();
  };
  player.addEventListener('play', nativePlay); player.addEventListener('pause', nativePause);
  for (const event of ['ended', 'error', 'emptied']) player.addEventListener(event, ended);
  return { play, stop, async dispose() {
    if (disposed) return; disposed = true;
    player.removeEventListener('play', nativePlay); player.removeEventListener('pause', nativePause);
    for (const event of ['ended', 'error', 'emptied']) player.removeEventListener(event, ended);
    await stop();
    if (currentBinding()) playbackBindings.delete(player);
  } };
}

/** Keeps the diagnostics factory lazy: acquiring ownership never starts a check itself. */
export async function runOwnedMediaCheck<T>(start: () => { done: Promise<T>; stop(): void | Promise<void> },
  { owner = createMediaOwner({ kind: 'selfcheck', label: '声音检查' }), isCurrent = () => true }:
  { owner?: MediaOwner; isCurrent?: () => boolean } = {}): Promise<T> {
  await owner.acquire({ yieldWarm: true });
  let check: ReturnType<typeof start> | null = null;
  try {
    if (!isCurrent()) throw mediaOwnershipFailure('MEDIA_CANCELLED');
    check = start(); return await check.done;
  } finally { await check?.stop(); await owner.release(); }
}
