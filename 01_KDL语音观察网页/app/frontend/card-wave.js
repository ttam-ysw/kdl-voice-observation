import { motionTokens } from './interaction-tokens.js';

// Each card owns its queue. A later click adds a wave behind the current one;
// it never restarts all five cards at the same instant. Bursts speed up the
// remaining cycles instead of producing a long, unresponsive queue.
export function createCardWave({ items, paint, pose, onBusy, onSettled }) {
  let generation = 0, active = false, latest;
  const states = items.map((item, i) => ({ item, order: items.length - 1 - i, queue: [], running: false, effects: [] }));
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function accelerate(state) {
    const speed = Math.min(6, 1 + state.queue.length * .65);
    for (const effect of state.effects) effect.updatePlaybackRate(speed);
  }
  async function pump(state) {
    if (state.running || !state.queue.length) return;
    state.running = true; const own = generation;
    while (state.queue.length && own === generation) {
      const request = state.queue.shift(), { node, turn } = state.item;
      const style = getComputedStyle(node), matrix = new DOMMatrixReadOnly(getComputedStyle(turn).transform);
      const angle = Math.atan2(-matrix.m13, matrix.m11) * 180 / Math.PI;
      const visible = Math.cos(angle * Math.PI / 180) >= 0 ? 0 : 1;
      const nextSide = 1 - visible, finish = angle + request.direction * 180;
      const info = paint(state.item, request.page, nextSide), positions = pose(state.item, request.page);
      const opacity = node.hidden ? 0 : Number(style.opacity), start = style.transform;
      node.hidden = false;
      const options = { duration: 600, delay: Math.max(0, request.at - performance.now()), fill: 'both', easing: 'linear' };
      const frames = [
        [node, [{ transform: start, opacity, offset: 0, easing: motionTokens.glide },
          { transform: positions.lift, opacity: info ? 1 : 0, offset: .28, easing: 'cubic-bezier(.42,0,.7,1)' },
          { transform: positions.lower, opacity: info ? 1 : 0, offset: .62, easing: motionTokens.land },
          { transform: positions.end, opacity: info ? 1 : 0, offset: 1 }]],
        [turn, [{ transform: `rotateY(${angle}deg)`, offset: 0, easing: motionTokens.glide },
          { transform: `rotateY(${finish}deg)`, offset: .82 }, { transform: `rotateY(${finish}deg)`, offset: 1 }]],
      ];
      state.effects = frames.map(([target, keys]) => target.animate(keys, options));
      accelerate(state);
      await Promise.all(state.effects.map(effect => effect.finished.catch(() => {})));
      if (own !== generation) return;
      turn.style.transform = `rotateY(${nextSide * 180}deg)`;
      node.style.transform = positions.end; node.style.opacity = info ? '1' : '0'; node.hidden = !info;
      for (const effect of state.effects) effect.cancel(); state.effects = [];
      state.item.waveSide = nextSide; state.item.wavePage = request.page;
    }
    state.running = false;
    if (own === generation && states.every(item => !item.running && !item.queue.length)) {
      active = false; onSettled(latest);
    }
  }
  return {
    get active() { return active; },
    enqueue(page, direction = 1) {
      latest = page;
      if (reduced()) { this.cancel(); onSettled(page); return; }
      if (!active) { active = true; onBusy?.(); }
      const time = performance.now();
      for (const state of states) {
        state.queue.push({ page, direction, at: time + state.order * 85 });
        accelerate(state); void pump(state);
      }
    },
    cancel() {
      generation++; active = false;
      for (const state of states) {
        state.queue.length = 0; state.running = false;
        for (const effect of state.effects) effect.cancel(); state.effects = [];
      }
    },
  };
}
