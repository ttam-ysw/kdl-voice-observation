import { AsrError } from "./asr-contract.mjs";
// Process-wide bounded round-robin admission. The optional minimum spacing
// applies across every owner, including submit and query calls sharing a gate.

export function createFairGate({ concurrency = 1, queueLength = 100, spacingMs = 0, now = () => performance.now() }: import("../types/asr-jobs.ts").FairGateOptions = {}): import("../types/asr-jobs.ts").FairGate {

    const queues: Map<string, import("../types/asr-jobs.ts").FairGateItem[]> = new Map();

    const order: string[] = [];

    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = 0, pending = 0, nextAt = 0, closed = false;

    function remove(item: import("../types/asr-jobs.ts").FairGateItem) {
        // A non-negative index proves the matching owner queue exists.
        const queue =  queues.get(item.owner) as import("../types/asr-jobs.ts").FairGateItem[], index = queue?.indexOf(item) ?? -1;
        if (index < 0)
            return;
        queue.splice(index, 1);
        pending--;
        if (!queue.length) {
            queues.delete(item.owner);
            order.splice(order.indexOf(item.owner), 1);
        }
    }
    function pump() {
        clearTimeout(timer);
        timer = undefined;
        if (closed || active >= concurrency || !pending)
            return;
        if (now() < nextAt) {
            timer = setTimeout(pump, Math.max(1, Math.ceil(nextAt - now())));
            return;
        }
        // pending/order/queues are written together by take(), remove() and this pump().
        const owner =  order.shift() as string, queue =  queues.get(owner) as import("../types/asr-jobs.ts").FairGateItem[], item =  queue.shift() as import("../types/asr-jobs.ts").FairGateItem;
        pending--;
        if (queue.length)
            order.push(owner);
        else
            queues.delete(owner);
        item.cleanup();
        active++;
        nextAt = now() + spacingMs;
        let released = false;
        item.resolve(() => { if (released)
            return; released = true; active--; pump(); });
        pump();
    }
    return {
        take(owner, signal, deadline = Infinity) {
            if (closed || signal?.aborted)
                return Promise.reject(new AsrError('CANCELLED'));
            if (Date.now() >= deadline)
                return Promise.reject(new AsrError('UPSTREAM_TIMEOUT', 'unknown'));
            if (pending >= queueLength)
                return Promise.reject(new AsrError('BUSY'));
            return new Promise((resolve, reject) => {

                let expiry: ReturnType<typeof setTimeout> | undefined;

                const item: import("../types/asr-jobs.ts").FairGateItem = { owner, resolve, reject, cleanup() { clearTimeout(expiry); signal?.removeEventListener('abort', abort); } };
                const abort = () => { remove(item); item.cleanup(); reject(new AsrError('CANCELLED')); pump(); };
                if (!queues.has(owner)) {
                    queues.set(owner, []);
                    order.push(owner);
                }
                // The preceding branch creates this owner's queue when absent.
                 (queues.get(owner) as import("../types/asr-jobs.ts").FairGateItem[]).push(item);
                pending++;
                signal?.addEventListener('abort', abort, { once: true });
                if (Number.isFinite(deadline))
                    expiry = setTimeout(() => { remove(item); item.cleanup(); reject(new AsrError('UPSTREAM_TIMEOUT', 'unknown')); pump(); }, Math.max(1, deadline - Date.now()));
                pump();
            });
        },
        stats: () => ({ active, pending }),
        close() {
            closed = true;
            clearTimeout(timer);
            for (const queue of queues.values())
                for (const item of queue) {
                    item.cleanup();
                    item.reject(new AsrError('CANCELLED'));
                }
            queues.clear();
            order.length = 0;
            pending = 0;
        },
    };
}
