import { cardWorld } from './card-relocation.js';
import { motionTokens } from './interaction-tokens.js';

// M027 review-card timing, with the actual selected card as the front face.
export function mountStudentCardSurface(dialog, card) {
  const source = cardWorld(card), parent = card.parentElement;
  const bounds = dialog.getBoundingClientRect(), appearance = getComputedStyle(dialog);
  const target = { left: bounds.left + 'px', top: bounds.top + 'px', width: bounds.width + 'px', height: bounds.height + 'px', transform: 'none' };
  const pose = value => ({ left: value.base.m41 + 'px', top: value.base.m42 + 'px', width: value.width + 'px', height: value.height + 'px', transform: value.transform.toString() });
  const placeholder = document.createElement('span');
  placeholder.className = card.className; placeholder.style.cssText = card.style.cssText;
  placeholder.style.visibility = 'hidden'; placeholder.setAttribute('aria-hidden', 'true'); card.before(placeholder);
  const rotor = document.createElement('div'), front = document.createElement('div'), back = document.createElement('div');
  rotor.className = 'online-card-detail-rotor'; front.className = 'online-card-detail-front online-student-deck'; back.className = 'online-card-detail-back';
  front.inert = true; front.setAttribute('aria-hidden', 'true');
  Object.assign(back.style, { padding: appearance.padding, gap: appearance.gap });
  back.append(...dialog.childNodes); front.append(card); rotor.append(front, back); dialog.append(rotor);
  dialog.classList.add('online-card-detail');
  Object.assign(dialog.style, target, { transformOrigin: source.ox + 'px ' + source.oy + 'px' });
  rotor.style.transform = 'rotateY(180deg)';
  let effects = [], closing, disposed = false;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cancel = () => { for (const effect of effects) effect.cancel(); effects = []; };
  const animate = async (node, frames, duration) => {
    if (reduced()) return;
    const effect = node.animate(frames, { duration, easing: motionTokens.glide, fill: 'both' }); effects.push(effect);
    await effect.finished.catch(() => {});
  };
  const resize = () => {
    if (closing || disposed) return;
    // Let the normal single-screen rules measure the new phone bounds.
    const saved = dialog.style.cssText; dialog.style.cssText = ''; dialog.classList.remove('online-card-detail');
    const next = dialog.getBoundingClientRect(); dialog.classList.add('online-card-detail'); dialog.style.cssText = saved;
    Object.assign(target, { left: next.left + 'px', top: next.top + 'px', width: next.width + 'px', height: next.height + 'px' });
    Object.assign(dialog.style, target); Object.assign(back.style, { width: target.width, height: target.height });
  };
  Object.assign(back.style, { width: target.width, height: target.height });
  dialog.dataset.motionState = 'opening';
  const opening = Promise.all([
    animate(dialog, [pose(source), target], 850 / 1.15),
    animate(rotor, [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }], 850 / 1.15),
  ]).then(() => {
    if (disposed || closing) return;
    cancel(); dialog.dataset.motionState = 'open';
    back.querySelector('[data-testid="online-materials-close"]')?.focus({ preventScroll: true });
  });
  window.addEventListener('resize', resize);
  return {
    opening,
    close() {
      if (closing) return closing;
      const style = getComputedStyle(dialog), from = Object.fromEntries(['left', 'top', 'width', 'height', 'transform'].map(key => [key, style[key]]));
      const rotation = getComputedStyle(rotor).transform;
      // Layout can change while reading; use the live original slot on return.
      placeholder.style.cssText = card.style.cssText; placeholder.style.visibility = 'hidden';
      const destination = pose(cardWorld(placeholder)); cancel();
      dialog.dataset.motionState = 'closing'; back.inert = true;
      Object.assign(dialog.style, destination); rotor.style.transform = 'rotateY(0deg)';
      return closing = Promise.all([
        animate(dialog, [from, destination], 480 / 1.15),
        animate(rotor, [{ transform: rotation }, { transform: 'rotateY(0deg)' }], 480 / 1.15),
      ]);
    },
    destroy() {
      if (disposed) return; disposed = true; cancel(); window.removeEventListener('resize', resize);
      if (placeholder.isConnected) placeholder.replaceWith(card); else if (parent.isConnected) parent.append(card);
    },
  };
}
