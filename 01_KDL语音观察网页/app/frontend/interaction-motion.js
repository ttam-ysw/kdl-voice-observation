import { element } from './components.js';
import { motionTokens as t } from './interaction-tokens.js';
import { introTokens, splashParticles } from './motion-tokens.js';
import { logoUrl, logoGeometry } from './brand-asset.js';
import { letterFlightFrames } from './letter-flight.js';

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Nested roots share ownership so a bubbling press produces just one copy.
const pressOwners = new Map();
let controlChanges;
export function clearPressMotion(scope = document) {
  for (const [button, owner] of [...pressOwners]) if (scope.contains(button)) owner.cancel(button);
}
function watchControlChanges() {
  if (controlChanges) return;
  // Observe ancestors too: a copy may be drawn outside its owning press root.
  controlChanges = new MutationObserver(records => {
    if (records.some(record => record.attributeName === 'open' && record.target instanceof HTMLDialogElement && record.target.open)) clearPressMotion();
    for (const [button, owner] of [...pressOwners]) {
      if (!button.isConnected || button.disabled || !owner.copy.isConnected || !button.getClientRects().length || button.checkVisibility?.() === false ||
          button.closest('[hidden],[inert],[data-morph="active"]') || getComputedStyle(button).visibility === 'hidden') owner.cancel(button);
      else if (records.some(record => button.contains(record.target))) refreshCopy(button, owner.copy);
    }
  });
  controlChanges.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true,
    attributeFilter: ['hidden', 'style', 'class', 'disabled', 'inert', 'open', 'data-morph'] });
}

function run(node, frames, options) {
  const a = node.animate(frames, { fill: 'both', ...options });
  a.finished.catch(() => {});
  return a;
}

// Visual copies are pointer-inert. The actual button rectangle never changes.
function visualCopy(button, root) {
  const box = button.getBoundingClientRect(), origin = root.getBoundingClientRect();
  const scaleX = origin.width / root.offsetWidth || 1, scaleY = origin.height / root.offsetHeight || 1;
  const s = getComputedStyle(button);
  const copy = element('div', { className: `${button.className} press-copy`, 'aria-hidden': 'true' });
  copy.append(...Array.from(button.childNodes, node => node.cloneNode(true)));
  copy.querySelectorAll('[id], [data-testid]').forEach(n => { n.removeAttribute('id'); n.removeAttribute('data-testid'); });
  Object.assign(copy.style, {
    left: `${(box.left - origin.left) / scaleX + root.scrollLeft - root.clientLeft}px`, top: `${(box.top - origin.top) / scaleY + root.scrollTop - root.clientTop}px`,
    width: `${box.width / scaleX}px`, height: `${box.height / scaleY}px`,
    margin: '0',
  });
  for (const key of ['background', 'border', 'borderRadius', 'boxShadow', 'font', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'padding', 'display', 'alignItems', 'justifyContent', 'textAlign', 'gap', 'letterSpacing']) copy.style[key] = s[key];
  if (s.display === 'inline' || s.display === 'block') { copy.style.display = 'grid'; copy.style.placeItems = 'center'; }
  root.append(copy);
  return copy;
}

function refreshCopy(button, copy) {
  const style = getComputedStyle(button);
  for (const key of ['background','border','boxShadow','color']) copy.style[key] = style[key];
  copy.replaceChildren(...Array.from(button.childNodes, node => node.cloneNode(true)));
  copy.querySelectorAll('[id], [data-testid]').forEach(n => { n.removeAttribute('id'); n.removeAttribute('data-testid'); });
}

export function installPressMotion(root) {
  const active = new Map();
  function cancel(button) {
    const item = active.get(button);
    if (!item) return;
    item.animation?.cancel(); item.copy.remove(); button.classList.remove('press-hidden');
    delete button.dataset.pressing; active.delete(button);
    if (pressOwners.get(button)?.cancel === cancel) pressOwners.delete(button);
    if (!pressOwners.size) { controlChanges?.disconnect(); controlChanges = null; }
  }
  function clear() { for (const button of [...active.keys()]) cancel(button); }
  function down(button) {
    if (!button || button.disabled || button.closest('[inert]') || button.dataset.motion === 'none') return;
    if (pressOwners.has(button) && pressOwners.get(button).cancel !== cancel) return;
    const previous = active.get(button);
    const fromScale = previous ? new DOMMatrixReadOnly(getComputedStyle(previous.copy).transform).a : 1;
    cancel(button);
    if (reducedMotion() || typeof button.animate !== 'function') return;
    // A native dialog is a browser top layer; draw the copy inside its own coordinates.
    const drawingRoot = button.closest('.obs-recorder') || button.closest('dialog[open]') || button.closest('.obs-pending-card,.obs-record-card,.export-panel,.export-ended,.export-cleanup-sheet') || root;
    const copy = visualCopy(button, drawingRoot);
    button.classList.add('press-hidden'); button.dataset.pressing = 'true';
    const peak = button.dataset.press === 'soft' ? t.softPressPeak : t.pressPeak;
    active.set(button, { copy, animation: null });
    pressOwners.set(button, { cancel, copy });
    watchControlChanges();
    try {
      active.get(button).animation = run(copy, [{ transform: `scale(${fromScale})` }, { transform: `scale(${peak})` }], { duration: t.pressIn, easing: t.land });
    } catch { cancel(button); }
  }
  function up(button, cancelled = false) {
    const item = active.get(button);
    if (!item) return;
    if (cancelled || !button.isConnected || reducedMotion()) { cancel(button); return; }
    if (item.releasing) return;
    item.releasing = true;
    const fromScale = new DOMMatrixReadOnly(getComputedStyle(item.copy).transform).a;
    item.animation.cancel();
    const scales = button.dataset.press === 'soft' ? t.softReleaseScales : t.releaseScales;
    button.dataset.pressing = 'releasing';
    // Let the same release event update the recording state before showing its feedback.
    queueMicrotask(() => { if (active.get(button) === item && button.isConnected) refreshCopy(button, item.copy); });
    item.animation = run(item.copy, scales.map((scale, index) => ({
      transform: `scale(${index === 0 ? fromScale : scale})`, offset: t.releaseOffsets[index], easing: t.releaseEase,
    })), { duration: t.releaseBounce, easing: 'linear' });
    item.animation.finished.then(() => cancel(button)).catch(() => {});
  }
  const find = event => event.target.closest?.('button');
  const onDown = e => { if (e.button === 0) down(find(e)); };
  const onUp = e => {
    for (const b of active.keys()) {
      const r = b.getBoundingClientRect();
      up(b, e.type === 'pointercancel' || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    }
  };
  const keyDown = e => { if (['Enter', ' '].includes(e.key) && !e.repeat) down(find(e)); };
  const keyUp = e => { if (['Enter', ' '].includes(e.key)) for (const b of active.keys()) up(b); };
  const visibility = () => { if (document.hidden) clear(); };
  root.addEventListener('pointerdown', onDown); window.addEventListener('pointerup', onUp, true); window.addEventListener('pointercancel', onUp, true);
  root.addEventListener('keydown', keyDown); window.addEventListener('keyup', keyUp, true);
  window.addEventListener('resize', clear); document.addEventListener('visibilitychange', visibility);
  window.addEventListener('blur', clear); window.addEventListener('scroll', clear, true);
  const preference = matchMedia('(prefers-reduced-motion: reduce)'); preference.addEventListener('change', clear);
  return { clear, destroy() { clear(); root.removeEventListener('pointerdown', onDown); window.removeEventListener('pointerup', onUp, true); window.removeEventListener('pointercancel', onUp, true); root.removeEventListener('keydown', keyDown); window.removeEventListener('keyup', keyUp, true); window.removeEventListener('resize', clear); window.removeEventListener('blur', clear); window.removeEventListener('scroll', clear, true); document.removeEventListener('visibilitychange', visibility); preference.removeEventListener('change', clear); } };
}

export function createGoActivation(shell, button) {
  let animations = [], layer;
  const stop = () => { animations.forEach(a => a.cancel()); animations = []; layer?.remove(); layer = null; shell.dataset.goActivation = 'idle'; };
  function play() {
    stop();
    if (reducedMotion() || !button.animate) return;
    shell.dataset.goActivation = 'running'; shell.dataset.goActivationRuns = String(1 + Number(shell.dataset.goActivationRuns || 0));
    layer = element('div', { className: 'activation-layer', 'aria-hidden': 'true', testId: 'go-activation' });
    shell.append(layer);
    const rect = button.getBoundingClientRect(), origin = shell.getBoundingClientRect();
    const disc = element('div', { className: 'intro-disc activation-disc' });
    Object.assign(disc.style, { left: `${rect.left - origin.left}px`, top: `${rect.top - origin.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    const label = element('span', { className: 'intro-go', text: 'GO!' }); label.style.fontSize = getComputedStyle(button).fontSize;
    disc.append(label); layer.append(disc);
    animations.push(run(disc, [
      { transform: 'scale(.08)', opacity: 0, offset: 0, easing: introTokens.land },
      { transform: `scale(${introTokens.buttonPeak})`, opacity: 1, offset: .6, easing: introTokens.glide },
      { transform: 'scale(1)', opacity: 1, offset: 1 },
    ], { duration: introTokens.buttonDuration, easing: 'linear' }));
    for (const p of splashParticles(rect.width / 2 * 1.14)) {
      const drop = element('i', { className: 'intro-particle' });
      Object.assign(drop.style, { left: `${rect.left - origin.left + rect.width / 2}px`, top: `${rect.top - origin.top + rect.height / 2}px`, width: `${p.width}px`, height: `${p.height}px` });
      layer.append(drop);
      animations.push(run(drop, [
        { transform: `translate(${p.x}px,${p.y}px) rotate(${p.angle}deg) scale(.6)`, opacity: 0 },
        { transform: `translate(${p.x + p.dx * .3}px,${p.y + p.dy * .3}px) rotate(${p.angle}deg) scale(1)`, opacity: .9, offset: .2 },
        { transform: `translate(${p.x + p.dx}px,${p.y + p.dy + 8}px) rotate(${p.angle + 10}deg) scale(.2)`, opacity: 0 },
      ], { delay: 220, duration: 430, easing: 'ease-out' }));
    }
    Promise.all(animations.map(a => a.finished)).then(stop).catch(() => {});
  }
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  preference.addEventListener('change', stop);
  window.addEventListener('resize', stop);
  const hide = () => { if (document.hidden) stop(); };
  document.addEventListener('visibilitychange', hide);
  return { play, stop, destroy() { stop(); preference.removeEventListener('change', stop); window.removeEventListener('resize', stop); document.removeEventListener('visibilitychange', hide); } };
}

export function createPageTransition(viewport) {
  let finishCurrent = null;
  async function toObservation(home, next) {
    finishCurrent?.('replaced');
    const rect = viewport.getBoundingClientRect();
    const logo = home.querySelector('.kdl-brand__logo');
    const logoBox = logo.getBoundingClientRect();
    // object-fit: contain may leave empty space in a compact logo box. Crop the
    // painted image, not that box, so the outgoing letters never stretch.
    const ratio = Math.min((logoBox.width || Math.min(180, rect.width - 32)) / logoGeometry.width, (logoBox.height || 80) / logoGeometry.height);
    const brand = {
      width: logoGeometry.width * ratio, height: logoGeometry.height * ratio,
      left: logoBox.width ? logoBox.left + (logoBox.width - logoGeometry.width * ratio) / 2 : rect.left + (rect.width - logoGeometry.width * ratio) / 2,
      top: logoBox.height ? logoBox.top + (logoBox.height - logoGeometry.height * ratio) / 2 : rect.top + 16,
    };
    const clipHeight = Math.min(window.innerHeight - Math.max(0, rect.top), rect.height);
    const flightHeight = Math.max(400, clipHeight);
    const layer = element('div', { className: 'flight-layer', 'aria-hidden': 'true', testId: 'flight-layer' });
    layer.style.height = `${flightHeight}px`;
    const incoming = element('div', { className: 'incoming-page' }); incoming.append(next); viewport.append(incoming, layer);
    incoming.inert = true; home.inert = true; viewport.dataset.transition = 'running';
    const skip = element('button', { className: 'transition-skip', type: 'button', text: '跳过转场', 'data-motion': 'none', testId: 'transition-skip' }); viewport.append(skip);
    let animations = [], finished = false;
    return new Promise(resolve => {
      const preference = matchMedia('(prefers-reduced-motion: reduce)');
      let watchdog;
      const finish = reason => {
        if (finished) return;
        finished = true; clearTimeout(watchdog); animations.forEach(a => a.cancel());
        home.remove(); layer.remove(); skip.remove(); incoming.replaceWith(next); next.inert = false; home.inert = false;
        viewport.dataset.transition = reason; finishCurrent = null;
        window.removeEventListener('resize', interrupt); document.removeEventListener('visibilitychange', hide); preference.removeEventListener('change', reduce);
        const focus = next.querySelector('h1,h2'); if (focus) { focus.tabIndex = -1; focus.focus({ preventScroll: true }); }
        resolve(reason);
      };
      const interrupt = () => finish('resized'), hide = () => { if (document.hidden) finish('hidden'); }, reduce = () => { if (preference.matches) finish('reduced'); };
      finishCurrent = finish; skip.addEventListener('click', () => finish('skipped'));
      window.addEventListener('resize', interrupt); document.addEventListener('visibilitychange', hide); preference.addEventListener('change', reduce);
      const animate = (node, frames, options) => { const a = run(node, frames, options); animations.push(a); return a; };
      if (reducedMotion() || !logo.complete || !logo.naturalWidth || !home.animate) { finish('reduced-or-static'); return; }
      watchdog = setTimeout(() => finish('watchdog'), t.pageTransition + 900);
      try {
        const start = home.querySelector('.kdl-start__button');
        animate(start, [{ transform: 'scale(1)' }, { transform: 'scale(1.24)', opacity: 0 }], { duration: 260, easing: t.glide });
        for (const node of home.querySelectorAll('.home-fields,.home-footer,.kdl-brand__title,.kdl-brand__subtitle,.kdl-start__caption,.kdl-start__ring')) animate(node, [{ opacity: 1 }, { opacity: 0 }], { delay: 100, duration: 200 });
        animate(logo, [{ opacity: 1 }, { opacity: 0 }], { delay: 220, duration: 1 });
        for (let i = 0; i < 3; i++) {
          const left = logoGeometry.cuts[i], right = logoGeometry.cuts[i + 1];
          const tile = element('div', { className: 'flight-letter', 'data-letter': 'KDL'[i] });
          Object.assign(tile.style, { left: `${brand.left - rect.left + left * ratio}px`, top: `${brand.top - rect.top}px`, width: `${(right-left)*ratio}px`, height: `${brand.height}px` });
          const img = element('img', { src: logoUrl, alt: '', draggable: 'false' });
          Object.assign(img.style, { width: `${brand.width}px`, height: `${brand.height}px`, left: `${-left*ratio}px` }); tile.append(img); layer.append(tile);
          const sign = i === 0 ? -1 : i === 2 ? 1 : 0;
          const finalX = sign * (rect.width * .58), finalY = flightHeight + brand.height - (brand.top - rect.top);
          animate(tile, letterFlightFrames(sign, finalX, finalY), { duration: t.letterDuration, easing: 'linear' });
        }
        // Let the letters travel visibly before the observation canvas or its controls enter.
        animate(incoming, [{ opacity: 0 }, { opacity: 1 }], { delay: t.pageRevealDelay, duration: 180 });
        const nodes = [...next.querySelectorAll('[data-page-enter]')];
        nodes.forEach((node, i) => {
          const numberedIndex = Number(node.dataset.pageEnter);
          const entryIndex = Number.isFinite(numberedIndex) ? numberedIndex : i;
          const ordinaryDelay = t.pageEnterDelay + entryIndex * t.enterStagger;
          const delay = node.hasAttribute('data-page-enter-after-flight')
            ? Math.max(ordinaryDelay, t.letterDuration + t.recorderRevealDelay)
            : ordinaryDelay;
          return animate(node, [
          { transform: `scale(${t.pageEnterStartScale})`, opacity: 0, easing: 'cubic-bezier(.18,.76,.28,1)' },
          { transform: `scale(${t.pageEnterPeak})`, opacity: 1, offset: .78, easing: 'cubic-bezier(.34,0,.66,1)' },
          { transform: 'scale(1)', opacity: 1 },
          ], { delay, duration: t.pageEnterDuration, easing: 'linear', fill: 'backwards' });
        });
        // The marker guarantees a stable end even when an empty page has few groups.
        animate(layer, [{ visibility: 'visible' }, { visibility: 'visible' }], { duration: t.pageTransition });
        Promise.all(animations.map(a => a.finished)).then(() => finish('completed')).catch(() => finish('cancelled'));
      } catch { finish('fallback'); }
    });
  }
  return { toObservation, stop: () => finishCurrent?.('skipped') };
}
