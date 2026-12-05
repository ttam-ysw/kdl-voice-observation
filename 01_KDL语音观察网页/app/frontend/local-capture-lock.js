// A browser-owned exclusive lock has no timeout/steal fallback. A suspended owner
// remains the owner; another page must never turn its live recording into recovery.
export const captureLockName = sessionId => `kdl-observation-data-v1/capture/${sessionId}`;
export function createCaptureLock(sessionId, locks = globalThis.navigator?.locks) {
  let releaseHeld = null, requestDone = null, acquiring = false;
  return {
    get held() { return releaseHeld !== null; },
    async acquire() {
      if (!locks?.request) throw Object.assign(new Error('当前浏览器无法安全协调多页面录音，请使用支持此功能的本机浏览器。'), { code: 'LOCKS_UNAVAILABLE' });
      if (releaseHeld || acquiring) throw new Error('CAPTURE_LOCK_ALREADY_REQUESTED');
      acquiring = true;
      try {
        return await new Promise((resolve, reject) => {
          requestDone = locks.request(captureLockName(sessionId), { mode: 'exclusive', ifAvailable: true }, lock => {
            if (!lock) { resolve(false); return; }
            return new Promise(release => { releaseHeld = release; resolve(true); });
          });
          requestDone.catch(reject);
        });
      } finally { acquiring = false; }
    },
    async release() {
      const release = releaseHeld, done = requestDone;
      releaseHeld = null; requestDone = null; release?.();
      await done;
    },
  };
}
