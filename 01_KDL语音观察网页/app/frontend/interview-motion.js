import { createHistoryPopoverMotion } from './history-popover-motion.js';
import { installPressMotion } from './interaction-motion.js';

// Use the same sampled expansion, return path and button spring as the workbench.
// Only the interview's viewport and scroll body belong to this adapter.
export function mountInterviewMotion({ dialog, body, trigger, shell }) {
  let motion, disposed = false, closing;
  const bounds = () => {
    const viewport = window.visualViewport;
    const width = viewport?.width || innerWidth, height = viewport?.height || innerHeight;
    const w = Math.min(430, width - 32), h = Math.min(820, height - 48);
    return { x: (viewport?.offsetLeft || 0) + (width - w) / 2,
      y: (viewport?.offsetTop || 0) + (height - h) / 2, width: w, height: h };
  };
  const sizeBody = target => {
    body.style.width = target.width + 'px'; body.style.height = target.height + 'px';
  };
  const target = bounds(); sizeBody(target);
  Object.assign(dialog.style, { left: target.x + 'px', top: target.y + 'px', width: target.width + 'px', height: target.height + 'px' });
  dialog.showModal(); dialog.inert = true;
  const press = installPressMotion(dialog);
  motion = createHistoryPopoverMotion({ surface: dialog, body, capsule: trigger, trigger, shell, target,
    viewport: true, retargetOnResize: true, appearance: { radius: 22 },
    onOpened() { if (!disposed && !closing) { dialog.inert = false; dialog.querySelector('[data-testid="interview-close"]')?.focus({ preventScroll: true }); } } });
  const resize = () => {
    if (disposed || closing) return;
    press.clear(); const next = bounds(); sizeBody(next); motion.settle(next);
  };
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('scroll', resize);
  const destroy = () => {
    if (disposed) return;
    disposed = true; press.destroy(); motion.destroy();
    window.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('scroll', resize);
  };
  return {
    close() {
      if (disposed) return Promise.resolve();
      if (!closing) {
        dialog.inert = true; press.clear();
        closing = new Promise(resolve => motion.close(() => { destroy(); resolve(); }));
      }
      return closing;
    },
    destroy,
  };
}
