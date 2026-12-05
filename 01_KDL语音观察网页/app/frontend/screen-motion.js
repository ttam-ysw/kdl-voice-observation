import { clearPressMotion } from './interaction-motion.js';

// Fixed-size task surfaces animate without relaying out their contents each frame.
const running = new WeakMap();
const departures = new WeakMap();
let activeDeparture;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function revealTask(node, direction = 1) {
  running.get(node)?.cancel();
  if (reduced() || !node?.isConnected) return;
  const animation = node.animate([
    { opacity: 0, transform: `translateX(${direction * 18}px) scale(.985)` },
    { opacity: 1, transform: 'translateX(0) scale(1)' },
  ], { duration: 240, easing: 'cubic-bezier(.16,1,.3,1)' });
  running.set(node, animation);
  animation.finished.catch(() => {}).finally(() => { if (running.get(node) === animation) { running.delete(node); animation.cancel(); } });
}

export function mountTaskSurface(node, trigger, { navigation = false } = {}) {
  clearPressMotion();
  let animation, closing, disposed = false;
  const source = trigger?.getBoundingClientRect();
  const pose = () => {
    const box = node.getBoundingClientRect();
    if (!source?.width || !box.width) return 'translateY(20px) scale(.96)';
    return `translate(${source.x + source.width / 2 - box.x - box.width / 2}px,${source.y + source.height / 2 - box.y - box.height / 2}px) scale(${Math.max(.14, Math.min(1, source.width / box.width))},${Math.max(.1, Math.min(1, source.height / box.height))})`;
  };
  const origin = navigation ? 'translateX(100%)' : pose();
  node.dataset.motionState = 'opening';
  if (!reduced()) {
    animation = node.animate([{ opacity: .15, transform: origin }, { opacity: 1, transform: 'none' }],
      { duration: 340, easing: 'cubic-bezier(.16,1,.3,1)' });
    animation.finished.catch(() => {}).then(() => { if (!disposed && !closing) node.dataset.motionState = 'open'; });
  } else node.dataset.motionState = 'open';
  return {
    close() {
      if (closing) return closing;
      clearPressMotion(node);
      const transform = getComputedStyle(node).transform, opacity = getComputedStyle(node).opacity;
      animation?.cancel(); node.inert = true; node.dataset.motionState = 'closing';
      if (reduced()) return closing = Promise.resolve();
      animation = node.animate([{ opacity, transform }, { opacity: 0, transform: origin }],
        { duration: 220, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
      return closing = animation.finished.catch(() => {});
    },
    destroy() { disposed = true; animation?.cancel(); running.get(node)?.cancel(); },
  };
}

// Keep the departing content's motion; obsolete controls disappear immediately.
export function transitionTask(node, update, direction = 1) {
  clearPressMotion();
  activeDeparture?.();
  departures.get(node)?.();
  if (!node?.isConnected || reduced()) { update(); return; }
  const box = node.getBoundingClientRect();
  if (!box.width || !box.height) { update(); return; }
  const modal = node.closest('dialog[open]'), parent = modal || document.body;
  const parentBox = modal?.getBoundingClientRect(), scale = modal ? Number.parseFloat(getComputedStyle(modal).scale) || 1 : 1;
  const width = box.width / scale, height = box.height / scale;
  const clip = document.createElement('div'); clip.dataset.pageDepartureClip = 'true'; clip.inert = true; clip.setAttribute('aria-hidden', 'true');
  Object.assign(clip.style, { position: modal ? 'absolute' : 'fixed', left: (modal ? (box.left - parentBox.left) / scale + modal.scrollLeft - modal.clientLeft : box.left) + 'px', top: (modal ? (box.top - parentBox.top) / scale + modal.scrollTop - modal.clientTop : box.top) + 'px', width: width + 'px', height: height + 'px', margin: '0', padding: '0', pointerEvents: 'none', zIndex: '15', overflow: 'hidden' });
  const ghost = node.cloneNode(true);
  const originals = [node, ...node.querySelectorAll('*')], copies = [ghost, ...ghost.querySelectorAll('*')], scroll = [];
  originals.forEach((original, index) => { const copy = copies[index], css = getComputedStyle(original); for (const key of css) copy.style.setProperty(key, css.getPropertyValue(key)); scroll.push([copy, original.scrollLeft, original.scrollTop]); });
  for (const child of copies) {
    child.removeAttribute('id'); child.removeAttribute('data-testid'); child.removeAttribute('autofocus');
    for (const name of ['data-card-render-id','data-card-dock','data-student-id','data-subject','data-front','data-back']) child.removeAttribute(name);
    child.classList.remove('press-hidden'); delete child.dataset.pressing;
  }
  ghost.querySelectorAll('.press-copy').forEach(copy => copy.remove());
  for (const control of [ghost,...ghost.querySelectorAll('button,a,input,select,textarea,[role="button"],[role="checkbox"],[role="slider"]')]) if(control.matches('button,a,input,select,textarea,[role="button"],[role="checkbox"],[role="slider"]')) for(const child of [control,...control.querySelectorAll('*')])child.style.setProperty('visibility','hidden','important');
  ghost.inert = true; ghost.setAttribute('aria-hidden', 'true');
  const logicalWidth = node.offsetWidth || width, logicalHeight = node.offsetHeight || height;
  Object.assign(ghost.style, { position: 'absolute', inset: 'auto', left: '0', top: '0', width: logicalWidth + 'px', height: logicalHeight + 'px', minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none', scale: 'none', transformOrigin: '0 0',
    margin: '0', pointerEvents: 'none', zIndex: '15', overflow: 'hidden', opacity: '1', visibility: 'visible', transform: `scale(${width/logicalWidth},${height/logicalHeight})`, background: getComputedStyle(node).backgroundColor });
  // The clip stays in the original screen rectangle; only its inert visual child
  // leaves. Body mounting avoids applying the phone ancestor's scale twice.
  const flight = document.createElement('div');flight.dataset.pageGhost='true';Object.assign(flight.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none'});flight.append(ghost);clip.append(flight);
  try { update(); } catch (error) { clip.remove(); throw error; }
  parent.append(clip);for(const [copy,left,top]of scroll){copy.scrollLeft=left;copy.scrollTop=top;}
  const animation = flight.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${direction < 0 ? 105 : -25}%)`, opacity: 0 }],
    { duration: 300, easing: 'cubic-bezier(.22,.7,.2,1)', fill: 'forwards' });
  const preference=matchMedia('(prefers-reduced-motion: reduce)');
  const cleanup = () => { animation.cancel(); clip.remove(); window.removeEventListener('resize',cleanup);window.visualViewport?.removeEventListener('resize',cleanup);preference.removeEventListener('change',changed);if (departures.get(node) === cleanup) departures.delete(node);if(activeDeparture===cleanup)activeDeparture=null; };
  const changed=()=>{if(preference.matches)cleanup();};
  window.addEventListener('resize',cleanup);window.visualViewport?.addEventListener('resize',cleanup);preference.addEventListener('change',changed);
  departures.set(node, cleanup);
  activeDeparture=cleanup;
  animation.finished.catch(() => {}).finally(cleanup);
}
