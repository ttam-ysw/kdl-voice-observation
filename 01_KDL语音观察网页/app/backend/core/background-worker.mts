import type { BackgroundLease } from './background-lease.mjs';

export interface BackgroundExecutionController {
  start(): void;
  drainQueued(): Promise<void>;
  stopClaiming(): void;
  idle(): Promise<void>;
}
export type BackgroundWorkerState = 'running' | 'draining' | 'draining_timeout' | 'stopped';
export interface BackgroundWorker {
  readonly state: BackgroundWorkerState;
  readonly activated: Promise<void>;
  readonly finished: Promise<void>;
  stop(options?: { timeoutMs?: number }): Promise<{ state: BackgroundWorkerState }>;
}

/** Owns scheduling and shutdown, but knows neither model calls nor Store rules. */
export function startBackgroundWorker({ lease, controllers, close, pollMs = 250, onError, onState }: {
  lease: BackgroundLease;
  controllers: BackgroundExecutionController[];
  close(): void | Promise<void>;
  pollMs?: number;
  onError?(error: unknown): void;
  onState?(state: BackgroundWorkerState): void;
}): BackgroundWorker {
  if (!lease.held || !Number.isInteger(pollMs) || pollMs < 10 || pollMs > 60_000) throw Error('DEPLOYMENT_TASK_WORKER_INVALID');
  let state: BackgroundWorkerState = 'running';
  let stopping: Promise<void> | undefined;
  let polling = false;
  let settle!: () => void;
  let reject!: (error: unknown) => void;
  const finished = new Promise<void>((yes, no) => { settle = yes; reject = no; });
  // A caller may use stop() first and observe finished later.
  void finished.catch(() => {});
  const publish = (value: BackgroundWorkerState) => { state = value; try { onState?.(value); } catch (error) { onError?.(error); } };
  const poll = async () => {
    if (state !== 'running' || polling) return;
    polling = true;
    // Preserve the old worker's process lifetime while a drain has only a
    // pending Promise. This timer never checks proof or dispatches work.
    const keepAlive = setInterval(() => {}, 1000);
    const pending: Promise<void>[] = [];
    try {
      for (const controller of controllers) pending.push(controller.drainQueued());
      await Promise.all(pending);
    }
    catch (error) {
      // A rejected controller must not schedule another poll while a sibling
      // controller from this same round is still settling.
      await Promise.allSettled(pending);
      onError?.(error);
    }
    finally {
      clearInterval(keepAlive);
      polling = false;
      // Pace from completion, not the previous start. A synchronous claim
      // check taking longer than pollMs must still leave the full idle delay
      // before the next round; actual claim authorization is unchanged.
      if (state === 'running') timer = setTimeout(() => { timer = undefined; void poll(); }, pollMs);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activate!: () => void;
  let rejectActivation!: (error: unknown) => void;
  const activated = new Promise<void>((yes, no) => { activate = yes; rejectActivation = no; });
  void activated.catch(() => {});
  const worker: BackgroundWorker = {
    get state() { return state; }, finished, activated,
    async stop({ timeoutMs = 30_000 } = {}) {
      if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 300_000) throw Error('DEPLOYMENT_TASK_STOP_TIMEOUT_INVALID');
      if (!stopping) {
        if (timer) { clearTimeout(timer); timer = undefined; }
        // All controllers stop synchronously, before any idle await.
        for (const controller of controllers) controller.stopClaiming();
        publish('draining');
        const keepAlive = setInterval(() => {}, 1000);
        stopping = (async () => {
          try {
            const results = await Promise.allSettled(controllers.map(controller => controller.idle()));
            const failure = results.find(result => result.status === 'rejected');
            if (failure?.status === 'rejected') throw failure.reason;
            await close();
            lease.release();
            publish('stopped');
            settle();
          } catch (error) {
            // An unsuccessful drain must keep resources and exclusion intact.
            publish('draining_timeout');
            onError?.(error);
            reject(error);
          } finally {
            if (state === 'stopped') clearInterval(keepAlive);
          }
        })();
      }
      let timeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([stopping, new Promise<void>(resolve => { timeout = setTimeout(resolve, timeoutMs); })]);
      if (timeout) clearTimeout(timeout);
      if (state === 'draining') publish('draining_timeout');
      return { state };
    },
  };
  // Publish ownership to the caller before a controller can dispatch anything.
  // A later activation failure therefore follows the same safe drain path.
  setImmediate(() => {
    if (state !== 'running') { activate(); return; }
    try {
      for (const controller of controllers) controller.start();
      void poll();
      publish('running');
      activate();
    } catch (error) {
      void worker.stop();
      rejectActivation(error);
    }
  });
  return worker;
}
