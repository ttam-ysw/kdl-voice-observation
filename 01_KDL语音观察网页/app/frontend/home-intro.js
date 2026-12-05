import { element } from './components.js';
import { introTokens as t, splashParticles } from './motion-tokens.js';

/** Presentation only. No timers or visual state can submit the observation form. */
export function createHomeIntro(shell) {
  const form = shell.querySelector('.home-form');
  const footer = shell.querySelector('.home-footer');
  const logo = shell.querySelector('.kdl-brand__logo');
  const input = shell.querySelector('input');
  const skip = element('button', { className: 'intro-skip', text: '跳过动画', type: 'button', testId: 'intro-skip' });
  skip.hidden = true;
  shell.append(skip);
  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let generation = 0, active = false, layer, watchdog, decodeTimer;
  let animations = [];
  shell.dataset.introState = 'idle';

  function finish(reason = 'skipped', focus = false) {
    generation++;
    active = false;
    clearTimeout(watchdog);
    clearTimeout(decodeTimer);
    for (const animation of animations) animation.cancel();
    animations = [];
    layer?.remove(); layer = null;
    shell.classList.remove('intro-preparing', 'intro-running');
    form.inert = false; footer.inert = false;
    skip.hidden = true;
    shell.dataset.introState = reason;
    if (focus) input.focus({ preventScroll: true });
  }

  skip.addEventListener('click', event => {
    event.preventDefault(); event.stopPropagation(); finish('skipped', true);
  });
  const onKey = event => {
    if (!active) return;
    if (event.key === 'Tab' || event.key === 'Escape') {
      event.preventDefault(); finish('keyboard', true);
    }
  };
  const onPreference = () => { if (active && preference.matches) finish('reduced-motion'); };
  const onPageHide = () => finish('interrupted');
  const onResize = () => { if (active) finish('resized'); };
  const onHidden = () => { if (document.hidden && active) finish('interrupted'); };
  document.addEventListener('keydown', onKey, true);
  preference.addEventListener('change', onPreference);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onHidden);

  function animate(node, frames, delay, duration, easing = 'linear') {
    const animation = node.animate(frames, { delay, duration, easing, fill: 'both' });
    // Attach a handler immediately: skip/cancel is normal, not an unhandled rejection.
    animation.finished.catch(() => {});
    animations.push(animation);
    return animation;
  }
  const fade = (node, delay, duration) => animate(node, [{ opacity: 0 }, { opacity: 1 }], delay, duration);
  const pop = (node, initial, peak, delay, duration) => animate(node, [
    { transform: `scale(${initial})`, opacity: 0, offset: 0, easing: t.land },
    { transform: `scale(${peak})`, opacity: 1, offset: .6, easing: t.glide },
    { transform: 'scale(1)', opacity: 1, offset: 1 },
  ], delay, duration);

  async function play() {
    finish('idle');
    if (preference.matches) { finish('reduced-motion'); return; }
    if (!logo.animate || !('inert' in form)) { finish('unsupported'); return; }
    const id = generation;
    active = true;
    shell.classList.add('intro-preparing');
    shell.dataset.introState = 'preparing';
    form.inert = true; footer.inert = true; skip.hidden = false;
    watchdog = setTimeout(() => { if (id === generation) finish('timeout'); }, t.watchdog);
    try {
      await Promise.race([
        logo.decode(),
        new Promise((_, reject) => { decodeTimer = setTimeout(() => reject(new Error('Logo timeout')), t.decodeLimit); }),
      ]);
      clearTimeout(decodeTimer);
      if (id !== generation) return;
      if (!logo.naturalWidth || document.hidden) { finish('unavailable'); return; }
      shell.classList.remove('intro-preparing');
      const bounds = shell.getBoundingClientRect();
      const logoBounds = logo.getBoundingClientRect();
      const button = shell.querySelector('.kdl-start__button');
      const buttonBounds = button.getBoundingClientRect();
      const visibleBottom = Math.min(bounds.bottom, window.innerHeight);
      const centerY = (Math.max(bounds.top, 0) + visibleBottom) / 2;
      const shift = Math.max(0, centerY - (logoBounds.top + logoBounds.height / 2));
      const scale = Math.min(bounds.width * t.logoWidthRatio, t.logoMaxWidth) / logoBounds.width;
      layer = element('div', { className: 'intro-stage', 'aria-hidden': 'true', testId: 'intro-stage' });
      const disc = element('div', { className: 'intro-disc', testId: 'intro-disc' });
      Object.assign(disc.style, { left: `${buttonBounds.left - bounds.left}px`, top: `${buttonBounds.top - bounds.top}px`, width: `${buttonBounds.width}px`, height: `${buttonBounds.height}px` });
      const lettering = element('span', { className: 'intro-go', text: 'GO!', testId: 'intro-go' });
      lettering.style.fontSize = getComputedStyle(button).fontSize;
      disc.append(lettering); layer.append(disc); shell.append(layer);
      shell.classList.add('intro-running');
      shell.dataset.introState = 'running';
      shell.dataset.introRuns = String(Number(shell.dataset.introRuns || 0) + 1);
      animate(logo, [
        { transform: `translateY(${shift}px) scale(${scale})`, opacity: 0, offset: 0 },
        { transform: `translateY(${shift}px) scale(${scale})`, opacity: 1, offset: .14 },
        { transform: `translateY(${shift}px) scale(${scale})`, opacity: 1, offset: t.logoHold / (t.logoHold + t.logoTravel), easing: t.glide },
        { transform: 'translateY(0) scale(1)', opacity: 1, offset: 1 },
      ], 0, t.logoHold + t.logoTravel);
      pop(disc, .08, t.buttonPeak, t.buttonDelay, t.buttonDuration);
      pop(lettering, .2, t.textPeak, t.textDelay, t.textDuration);
      pop(shell.querySelector('.kdl-brand__title'), .9, t.titlePeak, t.titleDelay, t.titleDuration);
      for (const data of splashParticles(buttonBounds.width / 2 * t.buttonPeak)) {
        const particle = element('i', { className: 'intro-particle' });
        Object.assign(particle.style, { left: `${buttonBounds.left - bounds.left + buttonBounds.width / 2}px`, top: `${buttonBounds.top - bounds.top + buttonBounds.height / 2}px`, width: `${data.width}px`, height: `${data.height}px` });
        layer.append(particle);
        animate(particle, [
          { transform: `translate(${data.x}px, ${data.y}px) rotate(${data.angle}deg) scale(.6)`, opacity: 0, offset: 0 },
          { transform: `translate(${data.x + data.dx * .3}px, ${data.y + data.dy * .3}px) rotate(${data.angle}deg) scale(1)`, opacity: .9, offset: .2 },
          { transform: `translate(${data.x + data.dx}px, ${data.y + data.dy + 8}px) rotate(${data.angle + 10}deg) scale(.2)`, opacity: 0, offset: 1 },
        ], t.splashDelay, t.splashDuration, 'ease-out');
      }
      shell.querySelectorAll('.kdl-field').forEach((field, index) => {
        const distance = Math.max(48, Math.min(844, visibleBottom - field.getBoundingClientRect().top + 30));
        animate(field, [{ transform: `translateY(${distance}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], t.fieldDelay + index * t.fieldStagger, t.fieldDuration, t.land);
      });
      for (const selector of ['.kdl-brand__subtitle', '.kdl-start__caption', '.home-help', '#home-feedback', '.home-footer', '.kdl-start__ring']) {
        fade(shell.querySelector(selector), t.settleDelay, t.settleDuration);
      }
      animate(layer, [{ opacity: 1 }, { opacity: 0 }], t.settleDelay, t.settleDuration);
      await Promise.all(animations.map(animation => animation.finished));
      if (id === generation) finish('completed');
    } catch {
      if (id === generation) finish('fallback');
    }
  }
  return { play, stop: () => finish('skipped'), destroy() {
    finish('destroyed');
    document.removeEventListener('keydown', onKey, true);
    preference.removeEventListener('change', onPreference);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onHidden);
  } };
}
