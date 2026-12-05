import { nextTick } from 'vue';
import { clearKdlPress } from './press.ts';
import { hostCoordinates } from '../dialog/host.ts';

export interface PageTransition { finished: Promise<void>; cancel(): void }
interface Options {
  source?: HTMLElement;
  update(): unknown | Promise<unknown>;
  page(signal: AbortSignal): HTMLElement | undefined | Promise<HTMLElement | undefined>;
  direction?: 1 | -1;
  signal?: AbortSignal;
  timeoutMs?: number;
}
let active: (() => void) | undefined;
export function cancelPageTransition() { active?.(); }

const identityAttributes = new Set(['id', 'name', 'for', 'autofocus', 'tabindex', 'contenteditable', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'data-testid', 'data-v-app', 'data-card-render-id', 'data-card-dock', 'data-student-id', 'data-subject', 'data-front', 'data-back', 'data-pilot-surface']);
function passiveAttributes(node: HTMLElement) {
  for (const attr of [...node.attributes]) {
    if (identityAttributes.has(attr.name) || attr.name.startsWith('on')) node.removeAttribute(attr.name);
  }
  node.classList.remove('press-hidden');
}

/** Reuse the already loaded scoped CSS inside the same application host.
 * Copying every computed property of all 200 scoring buttons costs ~1 second;
 * preserving style attributes and ancestor selectors keeps the picture cheap. */
function snapshot(source: HTMLElement, width: number, height: number) {
  const copy = source.cloneNode(true) as HTMLElement;
  const originals = [source, ...source.querySelectorAll<HTMLElement>('*')];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  const scroll: Array<[HTMLElement, number, number]> = [];
  originals.forEach((node, index) => {
    const other = copies[index]; if (!other) return;
    scroll.push([other, node.scrollLeft, node.scrollTop]);
    if (node instanceof HTMLInputElement && other instanceof HTMLInputElement) { other.value = node.value; other.checked = node.checked; }
    if (node instanceof HTMLTextAreaElement && other instanceof HTMLTextAreaElement) other.value = node.value;
    if (node instanceof HTMLCanvasElement && other instanceof HTMLCanvasElement) {
      try { other.getContext('2d')?.drawImage(node, 0, 0); } catch { /* The original canvas stays authoritative. */ }
    }
  });
  for (const node of copies) {
    passiveAttributes(node);
    node.style.setProperty('animation', 'none', 'important'); node.style.setProperty('transition', 'none', 'important');
    if (node instanceof HTMLMediaElement) { node.removeAttribute('src'); node.removeAttribute('autoplay'); node.removeAttribute('controls'); node.querySelectorAll('source').forEach(child => child.remove()); }
    if (node instanceof HTMLIFrameElement) node.removeAttribute('src');
  }
  copy.querySelectorAll('.press-copy,script').forEach(node => node.remove());
  copy.inert = true; copy.setAttribute('aria-hidden', 'true');
  const css = getComputedStyle(source);
  for (const key of css) if (key.startsWith('--')) copy.style.setProperty(key, css.getPropertyValue(key));
  // Keep inherited unitless line-height in CSS. Freezing its computed pixels on
  // the root would make every small label inherit a 24px line during motion.
  for (const key of ['font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'color', 'text-align', 'direction']) copy.style.setProperty(key, css.getPropertyValue(key));
  Object.assign(copy.style, { position: 'absolute', inset: 'auto', left: '0', top: '0', margin: '0',
    width: (source.offsetWidth || width) + 'px', height: (source.offsetHeight || height) + 'px',
    minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none', pointerEvents: 'none',
    transformOrigin: '0 0', transform: `scale(${width / (source.offsetWidth || width)},${height / (source.offsetHeight || height)})`,
    scale: 'none', opacity: '1', visibility: 'visible', overflow: 'hidden' });
  let context = copy;
  for (let parent = source.parentElement; parent && parent.id !== 'app' && !parent.hasAttribute('data-kdl-dialog-host'); parent = parent.parentElement) {
    const wrapper = document.createElement('div');
    for (const attr of [...parent.attributes]) wrapper.setAttribute(attr.name, attr.value);
    passiveAttributes(wrapper); wrapper.removeAttribute('hidden'); wrapper.removeAttribute('inert');
    wrapper.style.setProperty('display', 'contents', 'important'); wrapper.append(context); context = wrapper;
  }
  return { copy: context, content: copy, restoreScroll() { for (const [node, left, top] of scroll) { node.scrollLeft = left; node.scrollTop = top; } } };
}

export interface PageVisual { element: HTMLElement; content: HTMLElement; restoreScroll(): void }
/** The same inexpensive, inert CSS snapshot for route pushes and card morphs.
 * content is the fixed-layout source; element also carries ancestor selectors. */
export function createPageVisual(source: HTMLElement, width = source.offsetWidth, height = source.offsetHeight): PageVisual {
  const painted = snapshot(source, width, height);
  return { element: painted.copy, content: painted.content, restoreScroll: painted.restoreScroll };
}

/** Video 2: a full-width push/pop with a 28% under-page parallax.
 * Only visual planes move. Async navigation, persistence and media keep one owner. */
export function runPageTransition(options: Options): PageTransition {
  cancelPageTransition();
  const controller = new AbortController(), signal = controller.signal;
  const source = options.source, preference = matchMedia('(prefers-reduced-motion: reduce)');
  const sourceHidden = source?.hidden;
  const direction = options.direction ?? 1;
  let layer: HTMLElement | undefined, target: HTMLElement | undefined, sourceInert = source?.inert ?? false, targetInert = false;
  let visibility = '', priority = '', hidden = false, cleaned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const animations: Animation[] = [];
  const cleanup = () => {
    if (cleaned) return; cleaned = true;
    clearTimeout(timer); for (const animation of animations) animation.cancel(); layer?.remove();
    if (source?.inert && !(source.hidden && !sourceHidden && !sourceInert)) source.inert = sourceInert;
    if (target && hidden) { if (visibility) target.style.setProperty('visibility', visibility, priority); else target.style.removeProperty('visibility'); target.inert = targetInert; }
    window.removeEventListener('resize', cancel); window.visualViewport?.removeEventListener('resize', cancel);
    document.removeEventListener('visibilitychange', hiddenPage); preference.removeEventListener('change', changed);
    options.signal?.removeEventListener('abort', cancel);
    if (active === cancel) active = undefined;
    controller.abort();
  };
  const cancel = () => cleanup();
  const changed = () => { if (preference.matches) cancel(); };
  const hiddenPage = () => { if (document.hidden) cancel(); };
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Page transition canceled', 'AbortError')), { once: true }));
  void aborted.catch(() => {});
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DOMException('Page transition timed out', 'TimeoutError')), options.timeoutMs ?? 15000); });
  void deadline.catch(() => {});
  active = cancel; options.signal?.addEventListener('abort', cancel, { once: true });
  const finished = (async () => {
    try {
      if (options.signal?.aborted) return;
      if (!source?.isConnected || preference.matches || !source.animate) { await options.update(); return; }
      clearKdlPress(source);
      // Ordinary pages stay directly under #app. The dialog host has additional
      // legacy domain classes which would recolor a scoring page's descendants.
      const host = source.closest<HTMLElement>('[data-kdl-dialog-host]') ?? source.closest<HTMLElement>('#app');
      const bounds = source.getBoundingClientRect(), local = host ? hostCoordinates(host).rect(bounds) : undefined;
      const box = local ? { left: local.x, top: local.y, width: local.width, height: local.height } : bounds;
      if (!box.width || !box.height) { await options.update(); return; }
      const painted = snapshot(source, box.width, box.height);
      layer = document.createElement('div'); layer.dataset.kdlPageTransition = direction === 1 ? 'forward' : 'back';
      layer.dataset.motionState = 'waiting'; layer.inert = true; layer.setAttribute('aria-hidden', 'true');
      Object.assign(layer.style, { position: host ? 'absolute' : 'fixed', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px',
        zIndex: host?.id === 'app' ? '1001' : '80', overflow: 'hidden', pointerEvents: 'none', background: getComputedStyle(source).backgroundColor || '#f7f8f6' });
      const outgoing = document.createElement('div'); outgoing.dataset.kdlPagePlane = 'outgoing';
      Object.assign(outgoing.style, { position: 'absolute', inset: '0', overflow: 'hidden', background: '#f7f8f6' });
      outgoing.append(painted.copy); layer.append(outgoing); (host ?? document.body).append(layer); painted.restoreScroll();
      sourceInert = source.inert; source.inert = true;
      window.addEventListener('resize', cancel); window.visualViewport?.addEventListener('resize', cancel);
      document.addEventListener('visibilitychange', hiddenPage); preference.addEventListener('change', changed);
      await Promise.race([Promise.resolve(options.update()), aborted, deadline]); await nextTick();
      target = await Promise.race([Promise.resolve(options.page(signal)), aborted, deadline]);
      if (signal.aborted || !target?.isConnected || !target.getClientRects().length) return;
      clearTimeout(timer);
      const next = snapshot(target, box.width, box.height), incoming = document.createElement('div'); incoming.dataset.kdlPagePlane = 'incoming';
      Object.assign(incoming.style, { position: 'absolute', inset: '0', overflow: 'hidden', background: '#f7f8f6' });
      incoming.append(next.copy);
      if (direction === 1) layer.append(incoming); else layer.prepend(incoming);
      next.restoreScroll();
      visibility = target.style.getPropertyValue('visibility'); priority = target.style.getPropertyPriority('visibility'); targetInert = target === source ? sourceInert : target.inert;
      target.style.setProperty('visibility', 'hidden', 'important'); target.inert = true; hidden = true;
      const under = direction === 1 ? outgoing : incoming, above = direction === 1 ? incoming : outgoing;
      const shade = document.createElement('div');
      Object.assign(shade.style, { position: 'absolute', inset: '0', background: '#18232d', pointerEvents: 'none' }); under.append(shade);
      above.style.boxShadow = '-8px 0 28px #18232d20';
      const timing: KeyframeAnimationOptions = { duration: direction === 1 ? 480 : 300, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' };
      animations.push(above.animate(direction === 1 ? [{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }] : [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }], timing));
      animations.push(under.animate(direction === 1 ? [{ transform: 'translateX(0)' }, { transform: 'translateX(-28%)' }] : [{ transform: 'translateX(-28%)' }, { transform: 'translateX(0)' }], timing));
      animations.push(shade.animate(direction === 1 ? [{ opacity: 0 }, { opacity: .12 }] : [{ opacity: .12 }, { opacity: 0 }], timing));
      layer.dataset.motionState = 'running';
      await Promise.race([Promise.all(animations.map(effect => effect.finished.catch(() => {}))), aborted]);
    } catch (error) {
      // Motion failures must reveal the real page, never retry the user's action.
      if (!(error instanceof DOMException && ['AbortError', 'TimeoutError'].includes(error.name))) console.error('KDL_PAGE_TRANSITION', error);
    } finally { cleanup(); }
  })();
  return { finished, cancel };
}

/** For component-owned pages. Call at navigation, never at sync/score refresh. */
export function transitionPage(source: HTMLElement | undefined, update: () => unknown, direction: 1 | -1 = 1, target?: () => HTMLElement | undefined): PageTransition {
  return runPageTransition({ source, update, direction, page: () => target?.() ?? source });
}
