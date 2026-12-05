declare module '*local-capture-lock.js' {
  export function createCaptureLock(sessionId: string, locks?: LockManager): import('./capture-types.ts').CaptureLease;
}
