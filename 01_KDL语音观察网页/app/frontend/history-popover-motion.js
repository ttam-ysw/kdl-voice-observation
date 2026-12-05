import { motionTokens as t } from './interaction-tokens.js';
import { clearPressMotion } from './interaction-motion.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const px = value => `${value}px`;
const rectFrame = (box, radius, shadow) => ({
  left: px(box.x), top: px(box.y), width: px(box.width), height: px(box.height),
  borderRadius: px(radius), boxShadow: shadow,
});
const capsuleShadow = '0 5px 14px rgb(24 35 45 / 9%)';
const menuShadow = '0 14px 30px rgb(24 35 45 / 15%)';
const capsuleOwners = new WeakMap();

// One continuous damped response gives expansion a visible acceleration, braking
// and small rebound. Sampling the same response avoids restarting an ease per phase.
function expansionFrames(start, target, radius = 22, shadow = menuShadow) {
  const duration = t.historyPopoverEnter - t.historyPopoverRelease;
  const damping = .8, frequency = 18, root = Math.sqrt(1 - damping ** 2);
  const response = seconds => 1 - Math.exp(-damping * frequency * seconds) *
    (Math.cos(frequency * root * seconds) + damping / root * Math.sin(frequency * root * seconds));
  // Keep the response shape when the entire gesture is retimed.
  const end = response(.55);
  return Array.from({ length: 61 }, (_, index) => {
    const progress = response(index / 60 * .55) / end;
    const box = Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, start[key] + (target[key] - start[key]) * progress]));
    return { ...rectFrame(box, 24 + (radius - 24) * progress, shadow), offset: (t.historyPopoverRelease + index / 60 * duration) / t.historyPopoverEnter };
  });
}

// Animate the outline's actual dimensions. The text keeps its final width throughout.
// This also lets a reversal start at the currently painted outline, without a jump.
export function createHistoryPopoverMotion({ surface, body, capsule, trigger, shell, target, viewport = false, direction = 'down', onOpened = () => {}, appearance = {}, retargetOnResize = false, exitSpeed = 1 }) {
  clearPressMotion();
  const radius = appearance.radius ?? 22, shadow = appearance.shadow ?? menuShadow;
  let animations = [], disposed = false;
  let opened = false;
  let openingOutline, openingSource, openingSeed;
  let closingOutline = null, closingStart = null;
  const owner = {};
  const targetBackground = getComputedStyle(surface).backgroundColor;
  const sourceBackground = () => { const value = getComputedStyle(capsule).backgroundColor; return value === 'rgba(0, 0, 0, 0)' ? targetBackground : value; };
  function hideCapsule() {
    const previous = capsuleOwners.get(capsule);
    capsuleOwners.set(capsule, { owner, value: previous?.value ?? capsule.style.getPropertyValue('visibility'), priority: previous?.priority ?? capsule.style.getPropertyPriority('visibility') });
    capsule.style.setProperty('visibility', 'hidden', 'important'); capsule.dataset.morph = 'active';
  }
  function restoreCapsule() {
    const held = capsuleOwners.get(capsule); if (!held || held.owner !== owner) return;
    if (held.value) capsule.style.setProperty('visibility', held.value, held.priority); else capsule.style.removeProperty('visibility');
    capsuleOwners.delete(capsule); delete capsule.dataset.morph;
  }
  const ghost = document.createElement('div');
  ghost.className = 'obs-history-morph-icons';
  ghost.setAttribute('aria-hidden', 'true');
  if (!capsule.classList.contains('obs-history-capsule')) {
    const copy = capsule.cloneNode(true);
    const originals = [capsule, ...capsule.querySelectorAll('*')], copies = [copy, ...copy.querySelectorAll('*')];
    originals.forEach((node, index) => { const style = getComputedStyle(node); for (const key of style) copies[index].style.setProperty(key, style.getPropertyValue(key)); });
    copy.classList.remove('press-hidden');
    Object.assign(copy.style, { position: 'relative', inset: 'auto', margin: '0', width: '100%', height: '100%', minWidth: '0', minHeight: '0', transform: 'none', scale: 'none', opacity: '1', visibility: 'visible', background: 'transparent', borderColor: 'transparent', boxShadow: 'none' });
    copy.inert = true;
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      for (const a of [...node.attributes]) if (a.name==='id'||a.name.startsWith('data-')) node.removeAttribute(a.name);
    }
    ghost.append(copy);
  } else for (const button of capsule.children) {
    const icon = document.createElement('span');
    icon.style.color = getComputedStyle(button).color;
    icon.append(button.firstElementChild.cloneNode(true));
    ghost.append(icon);
  }
  surface.append(ghost);
  const nativeScale = () => viewport && surface instanceof HTMLDialogElement ? Number.parseFloat(getComputedStyle(surface).scale) || 1 : 1;
  // Native modal top layers escape the preview's ancestor transform but retain
  // their own CSS scale. Convert screen rectangles into that layer exactly once.
  const fromViewport = box => { const scale = nativeScale(), width = box.width / scale, height = box.height / scale; return { x: box.x - (width - box.width) / 2, y: box.y - (height - box.height) / 2, width, height }; };
  const origin = () => viewport ? { left: 0, top: 0 } : shell.getBoundingClientRect();
  let lastSource, lastSeed;
  const source = () => {
    if (!capsule.isConnected && lastSource) return lastSource;
    const root = origin(), box = capsule.getBoundingClientRect();
    const value = { x: box.left - root.left, y: box.top - root.top, width: box.width, height: box.height };
    return lastSource = viewport ? fromViewport(value) : value;
  };
  const seed = () => {
    if (!trigger.isConnected && lastSeed) return lastSeed;
    const root = origin(), box = trigger.getBoundingClientRect();
    const scale = nativeScale();
    const value = { x: box.left - root.left + (box.width - 44 * scale) / 2, y: (direction === 'up' ? box.bottom - 54 * scale : box.top + 10 * scale) - root.top, width: 44 * scale, height: 44 * scale };
    return lastSeed = viewport ? fromViewport(value) : value;
  };
  function play(node, frames, options) {
    const animation = node.animate(frames, { fill: 'both', ...options });
    animations.push(animation);
    animation.finished.catch(() => {});
    return animation;
  }
  function cancel() { animations.forEach(a => a.cancel()); animations = []; }
  function settle() {
    cancel();
    Object.assign(surface.style, rectFrame(target, radius, shadow));
    body.style.opacity = '1'; ghost.style.opacity = '0';
    surface.dataset.morph = 'open';
    surface.dataset.motionState = 'open';
    if (!opened) { opened = true; onOpened(); }
  }
  function destroy() {
    if (disposed) return;
    disposed = true; cancel(); ghost.remove(); restoreCapsule();
  }
  function open() {
    hideCapsule();
    ghost.style.width = px(source().width);
    ghost.style.height = px(source().height);
    if (reduced() || !surface.animate) { settle(); return; }
    surface.dataset.morph = 'opening';
    surface.dataset.motionState = 'opening';
    openingSource = source(); openingSeed = seed();
    const outline = play(surface, openingFrames(), { duration: t.historyPopoverEnter });
    openingOutline = outline;
    play(ghost, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(3px)' }], { duration: 90 });
    play(body, [{ opacity: 0, transform: 'translateX(10px)', filter: 'blur(3px)' }, { opacity: 1, transform: 'translateX(0)', filter: 'blur(0px)' }], {
      duration: t.historyPopoverContentDuration, delay: t.historyPopoverContentDelay, easing: 'cubic-bezier(.2,.7,.3,1)',
    });
    outline.finished.then(() => { if (!disposed && surface.dataset.morph === 'opening') settle(); }, () => {});
  }
  function openingFrames() {
    return [
      { ...rectFrame(openingSource, 24, capsuleShadow), backgroundColor: sourceBackground(), offset: 0, easing: 'cubic-bezier(.45,0,.55,1)' },
      { ...rectFrame(openingSeed, 24, shadow), backgroundColor: targetBackground, offset: t.historyPopoverCharge / t.historyPopoverEnter },
      ...expansionFrames(openingSeed, target, radius, shadow).map(frame => ({ ...frame, backgroundColor: targetBackground })),
    ];
  }
  function close(done) {
    if (reduced() || !surface.animate) { destroy(); done(); return; }
    const s = getComputedStyle(surface), b = getComputedStyle(body), g = getComputedStyle(ghost);
    const current = Object.fromEntries(['left', 'top', 'width', 'height', 'borderRadius', 'boxShadow', 'backgroundColor'].map(key => [key, s[key]]));
    const content = { opacity: b.opacity, transform: b.transform, filter: b.filter }, ghostOpacity = g.opacity;
    cancel(); surface.dataset.morph = 'closing';
    surface.dataset.motionState = 'closing';
    closingStart = { ...current, offset: 0, easing: 'cubic-bezier(.5,0,.7,.6)' };
    const outline = play(surface, [
      closingStart,
      { ...rectFrame(seed(), 24, shadow), backgroundColor: targetBackground, offset: .68, easing: 'cubic-bezier(.18,.8,.3,1)' },
      { ...rectFrame(source(), 24, capsuleShadow), backgroundColor: sourceBackground(), offset: 1 },
    ], { duration: t.historyPopoverExit / exitSpeed });
    closingOutline = outline;
    play(body, [content, { opacity: 0, transform: 'translateX(8px)', filter: 'blur(3px)' }], { duration: 140 / exitSpeed });
    play(ghost, [{ opacity: ghostOpacity }, { opacity: 0, offset: .55 }, { opacity: 1 }], { duration: t.historyPopoverExit / exitSpeed });
    outline.finished.then(() => { if (!disposed) { destroy(); done(); } }, () => {});
  }
  open();
  return { close, destroy, followTrigger() {
    if (disposed || !closingOutline) return;
    closingOutline.effect.setKeyframes([closingStart,
      { ...rectFrame(seed(), 24, shadow), backgroundColor: targetBackground, offset: .68, easing: 'cubic-bezier(.18,.8,.3,1)' },
      { ...rectFrame(source(), 24, capsuleShadow), backgroundColor: sourceBackground(), offset: 1 },
    ]);
  }, settle(next) {
    target = next;
    if (retargetOnResize && surface.dataset.morph === 'opening' && openingOutline?.playState === 'running' && !reduced()) {
      openingOutline.effect.setKeyframes(openingFrames()); return;
    }
    settle();
  }, reanchor(nextTrigger, nextCapsule) {
    restoreCapsule(); trigger = nextTrigger; capsule = nextCapsule; hideCapsule();
  } };
}
