import { onBeforeUnmount, onMounted, type Ref } from 'vue';

const owners = new Map<HTMLElement, () => void>();

/** Dialog geometry is sampled from the resting trigger, never a press copy. */
export function clearKdlPress(scope?: HTMLElement): void {
  for (const [element, cancel] of owners) if (!scope || element === scope || scope.contains(element)) cancel();
}

/** One owner per native button; individual scale does not overwrite page transforms. */
export function useKdlPress(element: Ref<HTMLElement | undefined>): void {
  let animation: Animation | undefined, held: number | string | undefined;
  let preference: MediaQueryList | undefined;
  const cancel = () => {
    animation?.cancel(); animation = undefined; held = undefined;
    if (element.value) { delete element.value.dataset.kdlPress; owners.delete(element.value); }
  };
  const visibleScale = () => {
    const scale = element.value ? Number.parseFloat(getComputedStyle(element.value).scale) : 1;
    return Number.isFinite(scale) ? scale : 1;
  };
  const start = (identity: number | string) => {
    const node = element.value;
    if (!node || (node instanceof HTMLButtonElement && node.disabled) || node.closest('[inert]') || preference?.matches || held !== undefined) return;
    const scale = visibleScale(); cancel(); held = identity; owners.set(node, cancel); node.dataset.kdlPress = 'pressed';
    animation = node.animate([{ scale }, { scale: 1.05 }], { duration: 170, fill: 'forwards', easing: 'cubic-bezier(.16,1,.3,1)' });
    void animation.finished.catch(() => {});
  };
  const release = () => {
    const node = element.value;
    if (!node || held === undefined) return;
    const scale = visibleScale(); animation?.cancel(); held = undefined; node.dataset.kdlPress = 'releasing';
    animation = node.animate([{ scale, offset: 0 }, { scale: .993, offset: .42 }, { scale: 1.007, offset: .7 }, { scale: 1, offset: 1 }], { duration: 620, easing: 'cubic-bezier(.33,0,.67,1)', fill: 'forwards' });
    const current = animation;
    void current.finished.then(() => { if (animation === current) cancel(); }, () => {});
  };
  const pointerDown = (event: PointerEvent) => { if (event.isPrimary && event.button === 0) start(event.pointerId); };
  const pointerUp = (event: PointerEvent) => {
    if (held !== event.pointerId) return;
    const box = element.value?.getBoundingClientRect();
    if (event.type === 'pointercancel' || !box || event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) cancel();
    else release();
  };
  const keyDown = (event: KeyboardEvent) => { if ([' ', 'Enter'].includes(event.key) && !event.repeat) start(event.key); };
  const keyUp = (event: KeyboardEvent) => { if (held === event.key) release(); };
  const visibility = () => { if (document.hidden) cancel(); };
  onMounted(() => {
    const node = element.value;
    if (!node) return;
    preference = matchMedia('(prefers-reduced-motion: reduce)');
    node.addEventListener('pointerdown', pointerDown); node.addEventListener('keydown', keyDown); node.addEventListener('keyup', keyUp); node.addEventListener('blur', cancel);
    window.addEventListener('pointerup', pointerUp, true); window.addEventListener('pointercancel', pointerUp, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); window.addEventListener('scroll', cancel, true);
    document.addEventListener('visibilitychange', visibility); preference.addEventListener('change', cancel);
  });
  onBeforeUnmount(() => {
    const node = element.value; cancel();
    node?.removeEventListener('pointerdown', pointerDown); node?.removeEventListener('keydown', keyDown); node?.removeEventListener('keyup', keyUp); node?.removeEventListener('blur', cancel);
    window.removeEventListener('pointerup', pointerUp, true); window.removeEventListener('pointercancel', pointerUp, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('scroll', cancel, true);
    document.removeEventListener('visibilitychange', visibility); preference?.removeEventListener('change', cancel);
  });
}
