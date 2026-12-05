export const assistantClips = {
  idle: { durations: [1500, 160, 100, 140, 180, 950], still: 0 },
  warmup: { durations: [320, 240, 460, 460, 240, 420], still: 2 },
  work: { durations: [350, 240, 380, 340, 240, 450], still: 2 },
  jump: { durations: [240, 130, 190, 130, 500], still: 4 },
  wave: { durations: [320, 230, 230, 320], still: 1 },
  review: { durations: [350, 240, 360, 340, 240, 450], still: 2 },
  listen: { durations: [500, 260, 400, 150, 200, 700], still: 0 },
} as const;
export type AssistantMotion = keyof typeof assistantClips;
export type AssistantFrame = Readonly<{ action: string; motion: AssistantMotion; index: number; playing: boolean }>;
type Plan = { motion: AssistantMotion; loops: number; speed: number };
export interface AssistantClock {
  schedule: (callback: () => void, delay: number) => unknown;
  cancel: (handle: unknown) => void;
}
const phaseMotions: Partial<Record<string, AssistantMotion>> = { P1: 'warmup', P2: 'work', P3: 'jump', P4: 'wave', P6: 'review', listen: 'listen' };
function planFor(action: string): Plan {
  const motion = phaseMotions[action] ?? 'idle';
  return { motion, loops: motion === 'idle' || motion === 'listen' ? Infinity : 2, speed: action === 'P5' ? 1.4 : 1 };
}

/** Presentation only. No microphone, persistence, phase command or task side effects. */
export function createAssistantPlayer(onFrame: (frame: AssistantFrame) => void, clock: AssistantClock) {
  let action = 'P0', plan = planFor(action), index = 0, loops = 0;
  let ready = false, hidden = false, reduced = false, disposed = false, generation = 0;
  let timer: unknown;
  const playing = () => ready && !hidden && !reduced && !disposed && action !== 'paused';
  const publish = () => { if (!disposed) onFrame({ action, motion: plan.motion, index, playing: playing() }); };
  function cancel() { generation++; if (timer !== undefined) clock.cancel(timer); timer = undefined; }
  function schedule() {
    if (!playing()) return;
    const expected = generation;
    timer = clock.schedule(() => {
      if (disposed || expected !== generation || !playing()) return;
      timer = undefined; index++;
      if (index >= assistantClips[plan.motion].durations.length) {
        index = 0;
        if (++loops >= plan.loops) { plan = planFor('P0'); loops = 0; }
      }
      publish(); schedule();
    }, assistantClips[plan.motion].durations[index]! * plan.speed);
  }
  return {
    setAction(next: string) {
      if (disposed || action === next) return;
      cancel(); action = next; plan = planFor(action); loops = 0;
      index = reduced ? assistantClips[plan.motion].still : 0;
      publish(); schedule();
    },
    setEnvironment(next: { ready: boolean; hidden: boolean; reduced: boolean }) {
      if (disposed || ready === next.ready && hidden === next.hidden && reduced === next.reduced) return;
      cancel();
      if (reduced !== next.reduced) {
        plan = planFor(action); loops = 0;
        index = next.reduced ? assistantClips[plan.motion].still : 0;
      }
      ({ ready, hidden, reduced } = next);
      publish(); schedule();
    },
    dispose() { cancel(); disposed = true; },
  };
}
