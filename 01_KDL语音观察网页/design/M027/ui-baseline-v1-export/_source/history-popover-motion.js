import { motionTokens as t } from './interaction-tokens.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const px = value => `${value}px`;
const rectFrame = (box, radius, shadow) => ({
  left: px(box.x), top: px(box.y), width: px(box.width), height: px(box.height),
  borderRadius: px(radius), boxShadow: shadow,
});
const capsuleShadow = '0 5px 14px rgb(24 35 45 / 9%)';
const menuShadow = '0 14px 30px rgb(24 35 45 / 15%)';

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
  const radius = appearance.radius ?? 22, shadow = appearance.shadow ?? menuShadow;
  let animations = [], disposed = false;
  let opened = false;
  let openingOutline, openingSource, openingSeed;
  let closingOutline = null, closingStart = null;
  const ghost = document.createElement('div');
  ghost.className = 'obs-history-morph-icons';
  ghost.setAttribute('aria-hidden', 'true');
  if (!capsule.classList.contains('obs-history-capsule')) {
    const copy = capsule.cloneNode(true);
    copy.classList.remove('press-hidden');
    copy.style.cssText = 'margin:0;width:100%;height:100%;background:transparent;border-color:transparent;box-shadow:none';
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
  const origin = () => viewport ? { left: 0, top: 0 } : shell.getBoundingClientRect();
  let lastSource, lastSeed;
  const source = () => {
    if (!capsule.isConnected && lastSource) return lastSource;
    const root = origin(), box = capsule.getBoundingClientRect();
    return lastSource = { x: box.left - root.left, y: box.top - root.top, width: box.width, height: box.height };
  };
  const seed = () => {
    if (!trigger.isConnected && lastSeed) return lastSeed;
    const root = origin(), box = trigger.getBoundingClientRect();
    return lastSeed = { x: box.left - root.left + (box.width - 44) / 2, y: (direction === 'up' ? box.bottom - 54 : box.top + 10) - root.top, width: 44, height: 44 };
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
    if (!opened) { opened = true; onOpened(); }
  }
  function destroy() {
    if (disposed) return;
    disposed = true; cancel(); ghost.remove(); delete capsule.dataset.morph;
  }
  function open() {
    capsule.dataset.morph = 'active';
    ghost.style.width = px(source().width);
    ghost.style.height = px(source().height);
    if (reduced() || !surface.animate) { settle(); return; }
    surface.dataset.morph = 'opening';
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
      { ...rectFrame(openingSource, 24, capsuleShadow), offset: 0, easing: 'cubic-bezier(.45,0,.55,1)' },
      { ...rectFrame(openingSeed, 24, shadow), offset: t.historyPopoverCharge / t.historyPopoverEnter },
      ...expansionFrames(openingSeed, target, radius, shadow),
    ];
  }
  function close(done) {
    if (reduced() || !surface.animate) { destroy(); done(); return; }
    const s = getComputedStyle(surface), b = getComputedStyle(body), g = getComputedStyle(ghost);
    const current = Object.fromEntries(['left', 'top', 'width', 'height', 'borderRadius', 'boxShadow'].map(key => [key, s[key]]));
    const content = { opacity: b.opacity, transform: b.transform, filter: b.filter }, ghostOpacity = g.opacity;
    cancel(); surface.dataset.morph = 'closing';
    closingStart = { ...current, offset: 0, easing: 'cubic-bezier(.5,0,.7,.6)' };
    const outline = play(surface, [
      closingStart,
      { ...rectFrame(seed(), 24, shadow), offset: .68, easing: 'cubic-bezier(.18,.8,.3,1)' },
      { ...rectFrame(source(), 24, capsuleShadow), offset: 1 },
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
      { ...rectFrame(seed(), 24, shadow), offset: .68, easing: 'cubic-bezier(.18,.8,.3,1)' },
      { ...rectFrame(source(), 24, capsuleShadow), offset: 1 },
    ]);
  }, settle(next) {
    target = next;
    if (retargetOnResize && surface.dataset.morph === 'opening' && openingOutline?.playState === 'running' && !reduced()) {
      openingOutline.effect.setKeyframes(openingFrames()); return;
    }
    settle();
  }, reanchor(nextTrigger, nextCapsule) {
    delete capsule.dataset.morph; trigger = nextTrigger; capsule = nextCapsule; capsule.dataset.morph = 'active';
  } };
}
