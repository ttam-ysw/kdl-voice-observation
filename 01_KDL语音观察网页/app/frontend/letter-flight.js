import { motionTokens as t } from './interaction-tokens.js';

// One continuous flight curve. All letters charge straight up, then depart together.
export function letterFlightFrames(sign, finalX, finalY) {
  const startX = 0, startY = -28;
  const frames = [
    { opacity: 0, transform: 'translate3d(0,0,0) scale(1)', offset: 0 },
    { opacity: 0, transform: 'translate3d(0,0,0) scale(1)', offset: 219 / t.letterDuration },
    { opacity: 1, transform: 'translate3d(0,0,0) scale(1)', offset: 220 / t.letterDuration },
    { opacity: 1, transform: 'translate3d(0,0,0) scale(1)', offset: t.letterChargeStart, easing: t.glide },
    { opacity: 1, transform: `translate3d(${startX}px,${startY}px,0) scale(.96)`, offset: t.letterRunStart },
  ];
  for (let i = 1; i <= 96; i++) {
    const progress = i / 96, u = progress * progress, v = 1 - u;
    // Side letters stay vertically aligned while charging, then curve outward.
    const x = startX * (v ** 3 + 3 * v * v * u) + finalX * .18 * 3 * v * u * u + finalX * u ** 3;
    const y = startY + (finalY - startY) * u;
    frames.push({ opacity: 1, transform: `translate3d(${x}px,${y}px,0) scale(${.96 + .04 * u})`, offset: t.letterRunStart + (1 - t.letterRunStart) * progress });
  }
  return frames;
}
