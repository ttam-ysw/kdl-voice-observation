export type DirectionValue = 'reverse' | 'neutral' | 'support' | 'not_evaluable';
const directions = ['reverse', 'neutral', 'support'] as const, words = ['反', '中', '正'] as const, labels = ['反向', '中性', '正向'] as const;
const colors = [[201, 52, 48], [21, 94, 239], [36, 134, 65]] as const;
const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));
export function directionPosition(value: string): number { return value === 'not_evaluable' ? .5 : Math.max(0, directions.findIndex(item => item === value)) / 2; }
export function directionColor(position: number): readonly number[] {
  const p = clamp(position), index = p <= .5 ? 0 : 1, t = clamp((p - index * .5) * 2), before = colors[index], after = colors[index + 1]!;
  return before.map((v, channel) => Math.round(v + (after[channel]! - v) * t));
}
export interface DirectionSliderNodes { container: HTMLElement; root: HTMLElement; rail: HTMLElement; thumb: HTMLButtonElement; label: HTMLElement; checkbox: HTMLInputElement }
/** Animates component-owned nodes with the frozen spring/tick behavior. */
export function mountDirectionSlider(nodes: DirectionSliderNodes, initial: string, onChange: (value: DirectionValue) => void, readonly = false) {
  const { container, root, rail, thumb, label, checkbox } = nodes;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let value = Math.round(directionPosition(initial) * 2) - 1, p = directionPosition(initial), target = p, velocity = 0, scale = 1, targetScale = 1, scaleVelocity = 0;
  let held = false, pointer: number | null = null, offset = 0, raf = 0, last = 0, unavailable = initial === 'not_evaluable', previousP = p, lift = 0, liftVelocity = 0, tickCount = 0, lastTick = -1, disposed = false;
  const tickArmed = [true, true, true], ticks = [0, .5, 1];
  const travel = () => Math.max(1, rail.clientWidth - thumb.offsetWidth - 8);
  function paint() {
    const rgb = directionColor(p), index = Math.round(clamp(p) * 2);
    root.style.setProperty('--thumb-color', 'rgb(' + rgb.join(' ') + ')'); thumb.style.transform = 'translateX(' + p * travel() + 'px) translateY(' + lift + 'px) scale(' + scale + ')';
    label.textContent = words[index] ?? '中'; root.dataset.position = p.toFixed(4); root.dataset.scale = scale.toFixed(4); root.dataset.color = rgb.join(','); root.dataset.lift = lift.toFixed(3);
    root.classList.toggle('is-disabled', unavailable); container.inert = readonly; checkbox.disabled = readonly; checkbox.checked = unavailable;
    thumb.disabled = unavailable || readonly; thumb.setAttribute('aria-disabled', String(unavailable || readonly)); thumb.setAttribute('aria-valuenow', String(value)); thumb.setAttribute('aria-valuetext', labels[value + 1] ?? '中性'); root.dataset.value = String(value);
  }
  function frame(time: number) {
    if (disposed) return;
    const dt = Math.min((time - last) / 1000 || 1 / 60, 1 / 30); last = time;
    for (let step = 0; step < 4; step++) { const d = dt / 4; if (!held) { velocity += (410 * (target - p) - 31 * velocity) * d; p += velocity * d; } scaleVelocity += (520 * (targetScale - scale) - 27 * scaleVelocity) * d; scale += scaleVelocity * d; liftVelocity += (-720 * lift - 28 * liftVelocity) * d; lift = clamp(lift + liftVelocity * d, -9, 3); }
    paint();
    if (Math.abs(target - p) < .00008 && Math.abs(velocity) < .001 && Math.abs(targetScale - scale) < .00015 && Math.abs(scaleVelocity) < .002 && Math.abs(lift) < .015 && Math.abs(liftVelocity) < .1) { if (!held) p = target; scale = targetScale; lift = liftVelocity = 0; paint(); raf = 0; }
    else raf = requestAnimationFrame(frame);
  }
  function wake() { if (disposed) return; if (reduced.matches) { p = target; scale = 1; velocity = scaleVelocity = lift = liftVelocity = 0; paint(); return; } if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function bump(index: number) { if (reduced.matches || unavailable || readonly) return; lastTick = index; tickCount++; root.dataset.tickCount = String(tickCount); root.dataset.tick = words[index] ?? '中'; liftVelocity = Math.min(liftVelocity, -210); wake(); }
  function position(next: number) { const previous = p; p = target = next; for (const [i, tick] of ticks.entries()) { if (Math.abs(previous - tick) > .06) tickArmed[i] = true; if (tickArmed[i] && ((previous < tick && next >= tick) || (previous > tick && next <= tick))) { tickArmed[i] = false; bump(i); } } paint(); }
  function commit(next: number, feedback = false, notify = true) { const old = value; value = clamp(Math.round(next), -1, 1); target = (value + 1) / 2; paint(); if (notify) onChange(unavailable ? 'not_evaluable' : directions[value + 1] ?? 'neutral'); if (feedback && value !== old) bump(value + 1); wake(); }
  function fromPointer(event: PointerEvent) { const box = rail.getBoundingClientRect(); return clamp((event.clientX - box.left - 4 - thumb.offsetWidth / 2 - offset) / travel()); }
  function down(event: PointerEvent) {
    if (disposed || readonly || unavailable || pointer !== null || !event.isPrimary || event.button !== 0) return;
    event.preventDefault(); thumb.focus({ preventScroll: true }); pointer = event.pointerId; rail.setPointerCapture(pointer); held = true; previousP = target; velocity = 0; lastTick = -1;
    ticks.forEach((tick, i) => { tickArmed[i] = Math.abs(p - tick) > .02; });
    const hit = event.target instanceof Element && !!event.target.closest('.thumb'), box = rail.getBoundingClientRect(); offset = hit ? event.clientX - (box.left + 4 + p * travel() + thumb.offsetWidth / 2) : 0;
    if (!hit) position(fromPointer(event)); targetScale = 1.14; thumb.classList.add('is-held'); paint(); wake();
  }
  function move(event: PointerEvent) { if (pointer === event.pointerId && held) position(fromPointer(event)); }
  function release(event: Pick<PointerEvent, 'pointerId'>, cancel = false) {
    if (pointer !== event.pointerId) return;
    held = false; pointer = null; targetScale = 1; thumb.classList.remove('is-held'); if (rail.hasPointerCapture(event.pointerId)) rail.releasePointerCapture(event.pointerId);
    const index = Math.round((cancel ? previousP : p) * 2); if (!cancel && lastTick !== index && Math.abs(p - index / 2) > .015) bump(index); commit(index - 1, false, !readonly);
  }
  const up = (event: PointerEvent) => release(event), cancel = (event: PointerEvent) => release(event, true);
  function key(event: KeyboardEvent) { if (disposed || readonly || unavailable) return; const next = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? value - 1 : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? value + 1 : event.key === 'Home' ? -1 : event.key === 'End' ? 1 : null; if (next !== null) { event.preventDefault(); commit(next, true); } }
  function change() { if (disposed || readonly) { paint(); return; } unavailable = checkbox.checked; if (pointer !== null) release({ pointerId: pointer }, true); paint(); onChange(unavailable ? 'not_evaluable' : directions[value + 1] ?? 'neutral'); }
  function preference() { if (reduced.matches) { cancelAnimationFrame(raf); raf = 0; p = target; scale = 1; velocity = scaleVelocity = lift = liftVelocity = 0; paint(); } }
  rail.addEventListener('pointerdown', down); rail.addEventListener('pointermove', move); rail.addEventListener('pointerup', up); rail.addEventListener('pointercancel', cancel); rail.addEventListener('lostpointercapture', cancel);
  thumb.addEventListener('keydown', key); checkbox.addEventListener('change', change); reduced.addEventListener('change', preference);
  const observer = new ResizeObserver(paint); observer.observe(rail); paint();
  return {
    setValue(next: string) { if (disposed) return; unavailable = next === 'not_evaluable'; if (!unavailable) { const nextP = directionPosition(next); value = Math.round(nextP * 2) - 1; target = nextP; if (!held) wake(); } paint(); },
    setReadonly(next: boolean) { readonly = next; if (readonly && pointer !== null) release({ pointerId: pointer }, true); paint(); },
    destroy() { if (disposed) return; disposed = true; cancelAnimationFrame(raf); observer.disconnect(); const activePointer = pointer; pointer = null; held = false; rail.removeEventListener('pointerdown', down); rail.removeEventListener('pointermove', move); rail.removeEventListener('pointerup', up); rail.removeEventListener('pointercancel', cancel); rail.removeEventListener('lostpointercapture', cancel); if (activePointer !== null && rail.hasPointerCapture(activePointer)) rail.releasePointerCapture(activePointer); thumb.removeEventListener('keydown', key); checkbox.removeEventListener('change', change); reduced.removeEventListener('change', preference); },
  };
}
