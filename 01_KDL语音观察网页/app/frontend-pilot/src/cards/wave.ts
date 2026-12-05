import { cardMotion } from './types.ts';
export interface WaveRequest { page: number; direction: number; at: number }
export interface WavePlayback { finished: Promise<unknown>; updateRate(rate: number): void; cancel(): void }
export interface WaveOptions<T> {
  items: readonly T[]; play(item: T, request: WaveRequest): WavePlayback;
  reduced(): boolean; busy(): void; settled(page: number): void; failed(error: unknown): void; now?(): number;
}
/** Each physical slot keeps its own queue. New clicks never restart its active turn. */
export function createWaveQueue<T>(options: WaveOptions<T>) {
  const states = options.items.map((item, i) => ({ item, order: options.items.length - 1 - i, queue: [] as WaveRequest[], running: false, playback: null as WavePlayback | null }));
  let generation = 0, active = false, latest = 0;
  const accelerate = (state: typeof states[number]) => state.playback?.updateRate(Math.min(6, 1 + state.queue.length * .65));
  async function pump(state: typeof states[number]) {
    if (state.running) return;
    state.running = true; const own = generation;
    try {
      while (state.queue.length && own === generation) {
        const request = state.queue.shift()!;
        const playback = options.play(state.item, request); state.playback = playback; accelerate(state);
        await playback.finished;
        if (own !== generation) return;
        playback.cancel(); state.playback = null;
      }
    } catch (error) { if (own === generation) { cancel(); options.failed(error); } }
    finally {
      if (own === generation) {
        state.running = false;
        if (active && states.every(s => !s.running && !s.queue.length)) { active = false; options.settled(latest); }
      }
    }
  }
  function cancel() { generation++; active = false; for (const s of states) { s.queue.length = 0; s.running = false; s.playback?.cancel(); s.playback = null; } }
  return {
    get active() { return active; }, get generation() { return generation; },
    enqueue(page: number, direction = 1) {
      latest = page;
      if (options.reduced()) { cancel(); options.settled(page); return; }
      if (!active) { active = true; options.busy(); }
      const at = (options.now ?? (() => performance.now()))();
      for (const s of states) { s.queue.push({ page, direction, at: at + s.order * cardMotion.flipStagger }); accelerate(s); void pump(s); }
    }, cancel,
  };
}
