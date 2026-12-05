import { nextTick } from 'vue';
import { hostCoordinates } from '../dialog/host.ts';
import { clearKdlPress } from './press.ts';
import { cancelPageTransition, createPageVisual, type PageVisual } from './page-transition.ts';

export interface PageEntryOptions {
  trigger: HTMLElement;
  host: HTMLElement;
  update(): unknown | Promise<unknown>;
  /** Resolve only the new route's own element, never the outgoing page. */
  page(signal: AbortSignal): HTMLElement | Promise<HTMLElement>;
  signal?: AbortSignal;
  /** Waiting does not authorize another navigation or any business retry. */
  timeoutMs?: number;
}
export interface PageReturnOptions {
  source: HTMLElement;
  host: HTMLElement;
  update(): unknown | Promise<unknown>;
  /** The real destination list, after its own route/data is ready. */
  page(signal: AbortSignal): HTMLElement | Promise<HTMLElement>;
  /** Sample the destination card after update, not its previous coordinates. */
  anchor(page: HTMLElement): HTMLElement | undefined;
  signal?: AbortSignal;
  timeoutMs?: number;
}
export interface PageMotionHandle { finished: Promise<void>; cancel(): void }
interface Box { x: number; y: number; width: number; height: number }
interface HeldElement { visibility: string; priority: string; hide: boolean; inert: boolean; hidden: HTMLElement['hidden'] }
type VisualCopy = PageVisual;
type Options = PageEntryOptions | PageReturnOptions;
const entries = new WeakMap<HTMLElement, () => void>();
const frame = (box: Box, radius: string): Keyframe => ({ left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px', borderRadius: radius });

/** Shared CSS picture: no per-node computed-property copy on the input path.
 * The content retains the real layout; its wrappers preserve ancestor selectors. */
const visualCopy = createPageVisual;

function restingBox(host: HTMLElement, node: HTMLElement | undefined): Box | undefined {
  if (!node?.isConnected || !node.getClientRects().length) return;
  const box = hostCoordinates(host).rect(node.getBoundingClientRect());
  if (box.width > 0 && box.height > 0 && [box.x, box.y, box.width, box.height].every(Number.isFinite)) return box;
}
function viewportBox(host: HTMLElement): Box {
  const coords = hostCoordinates(host), view = window.visualViewport;
  const x = Math.max(0, ((view?.offsetLeft ?? 0) - coords.left) / coords.scaleX), y = Math.max(0, ((view?.offsetTop ?? 0) - coords.top) / coords.scaleY);
  const right = Math.min(coords.width, ((view?.offsetLeft ?? 0) + (view?.width ?? innerWidth) - coords.left) / coords.scaleX);
  const bottom = Math.min(coords.height, ((view?.offsetTop ?? 0) + (view?.height ?? innerHeight) - coords.top) / coords.scaleY);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}
function centerCard(host: HTMLElement): Box {
  const box = viewportBox(host), width = Math.min(120, box.width * .3), height = Math.min(44, box.height);
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}
function background(node: HTMLElement | undefined): string {
  if (node) { const color = getComputedStyle(node).backgroundColor; if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color; }
  return '#f7f8f6';
}
function radius(node: HTMLElement | undefined, fallback: string): string { return node ? getComputedStyle(node).borderRadius || fallback : fallback; }
function placeCopy(copy: VisualCopy, box: Box, parent: HTMLElement): void {
  Object.assign(copy.content.style, { position: 'absolute', inset: 'auto', left: '0', top: '0', width: box.width + 'px', height: box.height + 'px', minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none', margin: '0', boxSizing: 'border-box', transform: 'none', scale: 'none', translate: 'none', rotate: 'none', opacity: '1', visibility: 'visible' });
  parent.append(copy.element); copy.restoreScroll();
}

/** One visual operation per host; navigation and media stay in their real Vue
 * owners. Card boundaries morph, while text retains its final layout width. */
function runClassroomMotion(options: Options, returning: boolean): PageMotionHandle {
  cancelPageTransition(); entries.get(options.host)?.();
  const source = returning ? (options as PageReturnOptions).source : (options as PageEntryOptions).trigger;
  // Whole pages belong to their real app CSS context. The shared dialog host
  // carries legacy domain classes which would restyle the copied student deck.
  const host = source.closest<HTMLElement>('[data-kdl-dialog-host]') ?? source.closest<HTMLElement>('#app') ?? options.host;
  const controller = new AbortController(), { signal } = controller;
  const held = new Map<HTMLElement, HeldElement>(), effects: Animation[] = [], completions: Promise<unknown>[] = [];
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  let cover: HTMLElement | undefined, panel: HTMLElement | undefined, target: HTMLElement | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  let observer: ResizeObserver | undefined, cleaned = false, suppressed = preference.matches;
  const initialHost = host.getBoundingClientRect();
  const hold = (node: HTMLElement | undefined, hide = false) => {
    if (!node || node === host || node.contains(host)) return;
    let state = held.get(node);
    if (!state) { state = { visibility: node.style.getPropertyValue('visibility'), priority: node.style.getPropertyPriority('visibility'), hide: false, inert: node.inert, hidden: node.hidden }; held.set(node, state); }
    node.inert = true;
    if (hide) { state.hide = true; node.style.setProperty('visibility', 'hidden', 'important'); }
  };
  const finishEffects = () => {
    suppressed = true;
    for (const effect of effects) { try { effect.finish(); } catch { effect.cancel(); } }
  };
  const cleanup = () => {
    if (cleaned) return; cleaned = true;
    clearTimeout(waitTimer); clearTimeout(deadline); observer?.disconnect();
    for (const effect of effects) effect.cancel(); panel?.remove(); cover?.remove();
    for (const [node, state] of held) {
      if (state.hide && node.style.getPropertyValue('visibility') === 'hidden' && node.style.getPropertyPriority('visibility') === 'important') {
        if (state.visibility) node.style.setProperty('visibility', state.visibility, state.priority); else node.style.removeProperty('visibility');
      }
      // A retained Vue page may have become hidden/inert during update. Do not
      // undo that new lifecycle state when restoring our temporary input lock.
      if (node.inert && !(node.hidden && !state.hidden && !state.inert)) node.inert = state.inert;
    }
    if (entries.get(options.host) === cancel) entries.delete(options.host);
    options.signal?.removeEventListener('abort', cancel); window.removeEventListener('resize', resized);
    window.visualViewport?.removeEventListener('resize', resized); window.visualViewport?.removeEventListener('scroll', resized);
    document.removeEventListener('visibilitychange', hidden); preference.removeEventListener('change', reduced);
    controller.abort();
  };
  const cancel = () => { controller.abort(); cleanup(); };
  const resized = () => cancel();
  const hidden = () => { if (document.hidden) cancel(); };
  const reduced = () => { if (preference.matches) finishEffects(); };
  entries.set(options.host, cancel); options.signal?.addEventListener('abort', cancel, { once: true });
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Page motion canceled', 'AbortError')), { once: true }));
  void aborted.catch(() => {});
  const timedOut = new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new DOMException(returning ? '课堂列表读取尚未完成，请稍后查看。' : '课堂读取尚未完成，请稍后查看。', 'TimeoutError')), options.timeoutMs ?? 15000); });
  void timedOut.catch(() => {});
  const animate = (node: HTMLElement, frames: Keyframe[], duration: number, delay = 0) => {
    if (suppressed || document.hidden || !node.animate) return;
    const effect = node.animate(frames, { duration, delay, fill: 'both', easing: 'linear' }); effects.push(effect); completions.push(effect.finished.catch(() => {}));
  };
  const addCover = (source: HTMLElement | undefined) => {
    let snapshot: VisualCopy | undefined;
    cover = document.createElement('div');
    if (returning) cover.dataset.kdlPageReturnCover = ''; else cover.dataset.kdlPageEntryCover = '';
    cover.setAttribute('aria-hidden', 'true');
    Object.assign(cover.style, { position: 'absolute', inset: '0', overflow: 'clip', background: '#f7f8f6', pointerEvents: 'auto', zIndex: '49' });
    if (source && !source.contains(host)) {
      snapshot = visualCopy(source); const box = restingBox(host, source) ?? viewportBox(host);
      placeCopy(snapshot, box, cover); Object.assign(snapshot.content.style, { left: box.x + 'px', top: box.y + 'px' });
    }
    host.append(cover); snapshot?.restoreScroll();
  };
  const makePanel = (from: Box, to: Box, fromRadius: string, toRadius: string) => {
    panel = document.createElement('div');
    if (returning) panel.dataset.kdlPageReturn = ''; else panel.dataset.kdlPageEntry = '';
    panel.dataset.classroomMorph = returning ? 'return' : 'enter'; panel.dataset.taskMotion = 'classroom-card';
    panel.dataset.motionState = returning ? 'closing' : 'opening'; panel.dataset.morph = returning ? 'closing' : 'opening';
    panel.inert = true; panel.setAttribute('aria-hidden', 'true');
    Object.assign(panel.style, { position: 'absolute', left: to.x + 'px', top: to.y + 'px', width: to.width + 'px', height: to.height + 'px', borderRadius: toRadius, margin: '0', padding: '0', border: '0', boxSizing: 'border-box', overflow: 'clip', background: '#f7f8f6', pointerEvents: 'none', zIndex: '50', transform: 'none', scale: 'none', filter: 'none' });
    host.append(panel);
    return [frame(from, fromRadius), frame(to, toRadius)];
  };
  const finished = (async () => {
    try {
      if (options.signal?.aborted) { cancel(); return; }
      clearKdlPress(source);
      const sourceBox = restingBox(host, source) ?? (returning ? viewportBox(host) : centerCard(host));
      const sourceRadius = radius(source, returning ? '0px' : '16px'), sourceBackground = background(source);
      const sourceCopy = visualCopy(source);
      const outgoing = returning ? source : source.closest<HTMLElement>('[data-kdl-ui="page"]') ?? source.parentElement ?? undefined;
      addCover(outgoing); hold(outgoing); if (!returning) hold(source, true);
      waitTimer = setTimeout(() => {
        if (!cover || signal.aborted) return;
        const status = document.createElement('span'); status.dataset.classroomMotionWait = ''; status.textContent = returning ? '正在返回课堂列表' : '正在打开课堂';
        Object.assign(status.style, { position: 'absolute', bottom: '18px', left: '50%', transform: 'translateX(-50%)', padding: '8px 16px', borderRadius: '18px', background: '#ffffffed', color: '#344654', font: '13px/1.5 sans-serif', boxShadow: '0 2px 12px #18232d15' }); cover.append(status);
      }, 300);
      window.addEventListener('resize', resized); window.visualViewport?.addEventListener('resize', resized); window.visualViewport?.addEventListener('scroll', resized);
      document.addEventListener('visibilitychange', hidden); preference.addEventListener('change', reduced);
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => { const box = host.getBoundingClientRect(); if (!host.isConnected || Math.abs(box.width - initialHost.width) > .5 || Math.abs(box.height - initialHost.height) > .5) cancel(); }); observer.observe(host);
      }
      await Promise.race([Promise.resolve(options.update()), aborted, timedOut]); await nextTick();
      if (signal.aborted || document.hidden) { cancel(); return; }
      target = await Promise.race([Promise.resolve(options.page(signal)), aborted, timedOut]);
      if (signal.aborted || !target.isConnected) return;
      clearTimeout(waitTimer); clearTimeout(deadline); cover?.querySelector('[data-classroom-motion-wait]')?.remove();
      const targetBox = restingBox(host, target) ?? viewportBox(host);
      if (returning) {
        let anchor: HTMLElement | undefined;
        try { anchor = (options as PageReturnOptions).anchor(target); } catch { /* A missing visual anchor is not a failed business navigation. */ }
        const measured = restingBox(host, anchor), to = measured ?? centerCard(host), targetRadius = radius(measured ? anchor : undefined, '14px');
        const anchorCopy = measured && anchor ? visualCopy(anchor) : undefined;
        // The destination snapshot has a reserved hole for its real card. The
        // shrinking page hands that hole back only when its outline reaches it.
        hold(anchor, true); const destinationCopy = visualCopy(target); hold(target, true);
        cover!.replaceChildren(); placeCopy(destinationCopy, targetBox, cover!);
        Object.assign(destinationCopy.content.style, { left: targetBox.x + 'px', top: targetBox.y + 'px' });
        const frames = makePanel(sourceBox, to, sourceRadius, targetRadius); panel!.dataset.classroomMorphAnchor = measured ? 'card' : 'fallback';
        panel!.style.background = background(measured ? anchor : undefined);
        placeCopy(sourceCopy, sourceBox, panel!); sourceCopy.content.dataset.classroomMorphContent = 'page';
        animate(sourceCopy.content, [{ opacity: 1 }, { opacity: 0 }], 160);
        if (anchorCopy) { placeCopy(anchorCopy, to, panel!); anchorCopy.content.dataset.classroomMorphContent = 'card'; animate(anchorCopy.content, [{ opacity: 0 }, { opacity: 1 }], 120, 180); }
        animate(panel!, [{ ...frames[0]!, backgroundColor: sourceBackground, boxShadow: '0 0 0 #18232d00', easing: 'cubic-bezier(.4,0,.2,1)' }, { ...frames[1]!, backgroundColor: background(measured ? anchor : undefined), boxShadow: '0 0 0 #18232d00' }], 300);
      } else {
        const targetCopy = visualCopy(target), targetRadius = radius(target, '0px'); hold(target, true);
        const frames = makePanel(sourceBox, targetBox, sourceRadius, targetRadius); panel!.dataset.classroomMorphAnchor = 'card';
        panel!.style.background = background(target);
        placeCopy(targetCopy, targetBox, panel!); targetCopy.content.dataset.classroomMorphContent = 'page';
        placeCopy(sourceCopy, sourceBox, panel!); sourceCopy.content.dataset.classroomMorphContent = 'card';
        animate(sourceCopy.content, [{ opacity: 1 }, { opacity: 0 }], 150);
        animate(targetCopy.content, [{ opacity: 0 }, { opacity: 1 }], 260, 110);
        animate(panel!, [{ ...frames[0]!, backgroundColor: sourceBackground, boxShadow: '0 5px 20px #18232d24', easing: 'cubic-bezier(.16,1,.3,1)' }, { ...frames[1]!, backgroundColor: background(target), boxShadow: '0 0 0 #18232d00' }], 440);
      }
      if (document.hidden) { cancel(); return; }
      await Promise.race([Promise.all(completions), aborted]);
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) throw error; }
    finally { cleanup(); }
  })();
  return { finished, cancel };
}

export function runPageEntry(options: PageEntryOptions): PageMotionHandle { return runClassroomMotion(options, false); }
export function runPageReturn(options: PageReturnOptions): PageMotionHandle { return runClassroomMotion(options, true); }
