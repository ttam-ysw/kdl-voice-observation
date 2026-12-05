import { hostCoordinates } from '../dialog/host.ts';
import type { DialogMotion, DialogMotionContext, DialogVariant } from '../dialog/types.ts';

interface Box { x: number; y: number; width: number; height: number }
interface Options { variant: DialogVariant; bounded?: boolean; keepTriggerVisible?: boolean; maxWidth?: number }
// Export-button motion baseline: release at 116ms, final outline at 460ms.
const timing = { enter: 460, charge: 90, release: 116, exit: 460 / 1.5, textDelay: 150, text: 260 };
const owners = new WeakMap<HTMLElement, { owner: object; value: string; priority: string }>();
const frame = (box: Box, radius = 22): Keyframe => ({ left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px', borderRadius: radius + 'px' });
function expansion(start: Box, end: Box): Keyframe[] {
  const damping = .8, frequency = 18, root = Math.sqrt(1 - damping ** 2);
  const response = (seconds: number) => 1 - Math.exp(-damping * frequency * seconds) * (Math.cos(frequency * root * seconds) + damping / root * Math.sin(frequency * root * seconds));
  return Array.from({ length: 61 }, (_, i) => {
    const progress = response(i / 60 * .55) / response(.55);
    const box = { x: start.x + (end.x - start.x) * progress, y: start.y + (end.y - start.y) * progress,
      width: start.width + (end.width - start.width) * progress, height: start.height + (end.height - start.height) * progress };
    return { ...frame(box, 24 - 2 * progress), offset: (timing.release + i / 60 * (timing.enter - timing.release)) / timing.enter };
  });
}

/** Outlines use logical host coordinates; text always has its final width.
 * No native dialog, modal, focus trap, or business side effect lives here. */
export function createDialogSurface(context: DialogMotionContext, options: Options): DialogMotion {
  const { panel, body, overlay, host, trigger } = context;
  const owner = {}, preference = matchMedia('(prefers-reduced-motion: reduce)');
  let disposed = false, closing: Promise<unknown> | undefined, generation = 0, active: Animation[] = [], outline: Animation | undefined;
  let target: Box, source: Box, seed: Box, openingFrames: Keyframe[] = [], resizeFrame = 0;
  let observer: ResizeObserver | undefined;
  let restoreOpening: (() => void) | undefined;
  const opening = new Promise<void>(resolve => { restoreOpening = resolve; });
  let ghost: HTMLElement | undefined;
  const animate = (node: HTMLElement, frames: Keyframe[], duration: number, delay = 0) => {
    if (preference.matches || !node.animate) return undefined;
    const animation = node.animate(frames, { duration, delay, easing: 'linear', fill: 'both' });
    active.push(animation); void animation.finished.catch(() => {}); return animation;
  };
  const cancel = () => { for (const effect of active) effect.cancel(); active = []; outline = undefined; };
  function anchor(): Box {
    if (trigger?.isConnected) return hostCoordinates(host).rect(trigger.getBoundingClientRect());
    return source ?? { x: host.clientWidth / 2 - 22, y: host.clientHeight / 2 - 22, width: 44, height: 44 };
  }
  function motionAnchor(): Box {
    const box = anchor();
    if (!options.keepTriggerVisible) return box;
    // A companion stays visible; its menu grows beside it, never over its face.
    const width = Math.min(44, box.width);
    return { x: box.x + (box.width - width) / 2, y: panel.dataset.direction === 'up' ? box.y - 54 : box.y + box.height + 10, width, height: 44 };
  }
  function targetBox(): Box {
    const coords = hostCoordinates(host), view = window.visualViewport;
    const left = Math.max(0, ((view?.offsetLeft ?? 0) - coords.left) / coords.scaleX);
    const top = Math.max(0, ((view?.offsetTop ?? 0) - coords.top) / coords.scaleY);
    const right = Math.min(coords.width, ((view?.offsetLeft ?? 0) + (view?.width ?? innerWidth) - coords.left) / coords.scaleX);
    const bottom = Math.min(coords.height, ((view?.offsetTop ?? 0) + (view?.height ?? innerHeight) - coords.top) / coords.scaleY);
    const full = options.variant === 'page', inset = full ? 0 : 12;
    const availableWidth = Math.max(120, right - left - inset * 2), availableHeight = Math.max(80, bottom - top - inset * 2);
    const width = full || options.variant === 'navigation' ? availableWidth : Math.min(options.maxWidth ?? 358, availableWidth);
    body.style.width = Math.max(1, width - 2) + 'px'; body.style.maxHeight = Math.max(1, availableHeight - 2) + 'px';
    const natural = options.variant === 'anchored' && !options.bounded;
    body.style.height = natural ? 'auto' : Math.max(1, Math.min(full || options.variant === 'navigation' ? availableHeight : 680, availableHeight) - 2) + 'px';
    const height = natural ? Math.min(body.scrollHeight + 2, availableHeight) : Math.min(full || options.variant === 'navigation' ? availableHeight : 680, availableHeight);
    const from = anchor(), down = from.y + from.height / 2 < top + (bottom - top) / 2;
    panel.dataset.direction = down ? 'down' : 'up';
    return { x: natural ? Math.max(left + inset, Math.min(from.x + from.width - width, right - width - inset)) : left + (right - left - width) / 2,
      y: natural ? Math.max(top + inset, Math.min(bottom - height - inset, down ? from.y + from.height + 10 : from.y - height - 10)) : top + (bottom - top - height) / 2, width, height };
  }
  function setBox(box: Box) { Object.assign(panel.style, { left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px', borderRadius: options.variant === 'page' ? '0' : '22px' }); }
  function rememberTrigger() {
    if (!trigger || options.keepTriggerVisible || owners.get(trigger)?.owner === owner) return;
    const previous = owners.get(trigger);
    owners.set(trigger, { owner, value: previous?.value ?? trigger.style.getPropertyValue('visibility'), priority: previous?.priority ?? trigger.style.getPropertyPriority('visibility') });
    trigger.style.setProperty('visibility', 'hidden', 'important'); trigger.dataset.morph = 'active';
  }
  function restoreTrigger() {
    if (!trigger) return;
    const held = owners.get(trigger); if (held?.owner !== owner) return;
    if (held.value) trigger.style.setProperty('visibility', held.value, held.priority); else trigger.style.removeProperty('visibility');
    owners.delete(trigger); delete trigger.dataset.morph;
  }
  function makeGhost() {
    if (!trigger) return;
    ghost = document.createElement('div'); ghost.className = 'kdl-dialog-trigger-relay'; ghost.dataset.dialogRelay = ''; ghost.inert = true; ghost.setAttribute('aria-hidden', 'true');
    const copy = trigger.cloneNode(true) as HTMLElement;
    const originals = [trigger, ...trigger.querySelectorAll<HTMLElement>('*')], copies = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
    originals.forEach((original, index) => { const clone = copies[index]; if (!clone) return; const css = getComputedStyle(original); for (const key of css) clone.style.setProperty(key, css.getPropertyValue(key)); });
    for (const node of copies) {
      for (const attribute of [...node.attributes]) if (attribute.name === 'id' || attribute.name === 'autofocus' || attribute.name.startsWith('data-')) node.removeAttribute(attribute.name);
      node.removeAttribute('aria-describedby'); node.removeAttribute('aria-labelledby');
    }
    Object.assign(copy.style, { position: 'relative', inset: 'auto', margin: '0', width: '100%', height: '100%', minWidth: '0', minHeight: '0', transform: 'none', scale: 'none', opacity: '1', visibility: 'visible', background: 'transparent', borderColor: 'transparent', boxShadow: 'none' });
    ghost.append(copy); panel.append(ghost);
    Object.assign(ghost.style, { position: 'absolute', inset: '0', display: 'grid', placeItems: 'center', width: source.width + 'px', height: source.height + 'px', pointerEvents: 'none' });
  }
  function settled() {
    if (disposed || closing) return;
    cancel(); setBox(target); body.style.opacity = '1'; body.style.transform = 'none'; body.style.filter = 'none'; overlay.style.opacity = '1';
    if (ghost) ghost.style.opacity = '0'; panel.dataset.morph = 'open'; panel.dataset.motionState = 'open'; restoreOpening?.();
  }
  function enter(resume = false) {
    const ticket = ++generation;
    const previous = resume ? getComputedStyle(panel) : undefined;
    const start = previous ? { left: previous.left, top: previous.top, width: previous.width, height: previous.height, borderRadius: previous.borderRadius } : frame(source, 24);
    const contentOpacity = resume ? getComputedStyle(body).opacity : '0';
    cancel(); closing = undefined; body.inert = false; target = targetBox(); setBox(target); rememberTrigger();
    panel.dataset.taskMotion = 'anchored-baseline'; panel.dataset.morph = 'opening'; panel.dataset.motionState = 'opening';
    if (options.variant === 'navigation') {
      outline = animate(panel, [{ transform: resume ? previous?.transform ?? 'none' : 'translateX(100%)', opacity: .2 }, { transform: 'none', opacity: 1 }], 340);
      body.style.opacity = '1';
    } else {
      source = motionAnchor(); seed = { x: source.x + (source.width - 44) / 2, y: panel.dataset.direction === 'up' ? source.y + source.height - 54 : source.y + 10, width: 44, height: 44 };
      openingFrames = resume ? [start, { ...frame(target), easing: 'cubic-bezier(.16,1,.3,1)' }] : [{ ...start, offset: 0, easing: 'cubic-bezier(.45,0,.55,1)' }, { ...frame(seed, 24), offset: timing.charge / timing.enter }, ...expansion(seed, target)];
      outline = animate(panel, openingFrames, timing.enter);
      animate(body, [{ opacity: contentOpacity, transform: 'translateX(10px)' }, { opacity: 1, transform: 'none' }], timing.text, resume ? 0 : timing.textDelay);
      if (ghost) animate(ghost, [{ opacity: 1 }, { opacity: 0 }], 90);
    }
    animate(overlay, [{ opacity: resume ? getComputedStyle(overlay).opacity : 0 }, { opacity: 1 }], 220);
    if (!outline) { settled(); return Promise.resolve(); }
    return outline.finished.then(() => { if (generation === ticket) settled(); }, () => {});
  }
  function layout() {
    if (disposed || closing) return;
    cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(() => {
      if (disposed || closing) return;
      target = targetBox();
      if (panel.dataset.motionState === 'opening' && outline?.playState === 'running' && options.variant !== 'navigation') {
        const first = openingFrames[0]!;
        openingFrames = [first, { ...frame(seed, 24), offset: timing.charge / timing.enter }, ...expansion(seed, target)];
        (outline.effect as KeyframeEffect).setKeyframes(openingFrames);
      } else setBox(target);
    });
  }
  const changed = () => { if (preference.matches) { if (closing) for (const effect of active) effect.finish(); else settled(); } else layout(); };
  const hidden = () => { if (document.hidden) for (const effect of active) effect.finish(); };
  source = anchor(); target = targetBox(); source = motionAnchor(); setBox(target); if (!options.keepTriggerVisible) makeGhost(); enter();
  observer = new ResizeObserver(layout); observer.observe(host); if (body.firstElementChild) observer.observe(body.firstElementChild);
  window.addEventListener('resize', layout); window.visualViewport?.addEventListener('resize', layout); window.visualViewport?.addEventListener('scroll', layout);
  preference.addEventListener('change', changed); document.addEventListener('visibilitychange', hidden);
  return { opening, layout,
    close() {
      if (closing) return closing; if (disposed) return Promise.resolve();
      const ticket = ++generation, css = getComputedStyle(panel), text = getComputedStyle(body);
      const current = { left: css.left, top: css.top, width: css.width, height: css.height, borderRadius: css.borderRadius, transform: css.transform, opacity: css.opacity };
      const content = { opacity: text.opacity, transform: text.transform };
      cancel(); body.inert = true; panel.dataset.morph = 'closing'; panel.dataset.motionState = 'closing';
      source = motionAnchor(); seed = { x: source.x + (source.width - 44) / 2, y: panel.dataset.direction === 'up' ? source.y + source.height - 54 : source.y + 10, width: 44, height: 44 };
      const effect = options.variant === 'navigation'
        ? animate(panel, [current, { transform: 'translateX(100%)', opacity: 0 }], 220)
        : animate(panel, [{ ...current, offset: 0, easing: 'cubic-bezier(.5,0,.7,.6)' }, { ...frame(seed, 24), offset: .68, easing: 'cubic-bezier(.18,.8,.3,1)' }, { ...frame(source, 24), offset: 1 }], timing.exit);
      animate(body, [content, { opacity: 0, transform: 'translateX(8px)' }], 140 / 1.5);
      animate(overlay, [{ opacity: getComputedStyle(overlay).opacity }, { opacity: 0 }], timing.exit);
      if (ghost) animate(ghost, [{ opacity: getComputedStyle(ghost).opacity }, { opacity: 0, offset: .55 }, { opacity: 1 }], timing.exit);
      return closing = (effect?.finished.catch(() => {}) ?? Promise.resolve()).then(() => {
        if (generation !== ticket || disposed) return;
        restoreOpening?.(); restoreTrigger();
      });
    },
    reopen() { return disposed ? Promise.resolve() : enter(true); },
    destroy() {
      if (disposed) return; disposed = true; generation++; cancel(); cancelAnimationFrame(resizeFrame); observer?.disconnect(); ghost?.remove(); restoreTrigger(); restoreOpening?.(); body.inert = false;
      window.removeEventListener('resize', layout); window.visualViewport?.removeEventListener('resize', layout); window.visualViewport?.removeEventListener('scroll', layout);
      preference.removeEventListener('change', changed); document.removeEventListener('visibilitychange', hidden);
    },
  };
}
