// Capture guards block background actions while leaving native list panning available.
export function installCompactDismiss({ dialog, panel, onDismiss }) {
  const surface = document.createElement('div');
  surface.className = 'obs-compact-dismiss-surface';
  surface.setAttribute('aria-hidden', 'true');
  document.body.append(surface);
  let origin = null, disposed = false;
  // A nested modal can temporarily suspend this parent without replacing its motion.
  const active = () => !disposed && dialog.open && !dialog.inert;
  const inside = event => {
    if (dialog.contains(event.target)) return true;
    const box = dialog.getBoundingClientRect();
    return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
  };
  const consumeClick = () => {
    let timer;
    const clear = () => { clearTimeout(timer); document.removeEventListener('click', click, true); document.removeEventListener('pointerdown', clear, true); };
    const click = event => {
      // Touch click retargeting can change pointerId/detail after a keyboard resize.
      // Consume the completed outside gesture, including a click retargeted to Save.
      event.preventDefault(); event.stopImmediatePropagation(); clear();
    };
    document.addEventListener('click', click, true);
    document.addEventListener('pointerdown', clear, true);
    timer = setTimeout(clear, 800);
  };
  const dismiss = event => {
    if (!active()) { origin = null; return; }
    if (event.pointerId !== undefined) consumeClick();
    origin = null;
    onDismiss({ restoreFocus: event.type === 'keydown' });
  };
  const down = event => {
    if (!active()) { origin = null; return; }
    if (!event.isPrimary || event.button > 0) return;
    origin = inside(event) ? null : { id: event.pointerId, x: event.clientX, y: event.clientY };
    if (origin) event.stopPropagation();
  };
  const move = event => {
    if (!active()) { origin = null; return; }
    if (origin?.id === event.pointerId && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >= 6) dismiss(event);
  };
  const up = event => {
    if (!active()) { origin = null; return; }
    if (origin?.id !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation(); dismiss(event);
  };
  const cancel = event => { if (active() && origin?.id === event.pointerId) dismiss(event); };
  const wheel = event => { if (active() && !inside(event)) dismiss(event); };
  const key = event => {
    if (!active()) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (dialog.dataset.keyboard === 'open' && dialog.querySelector('textarea')) { dialog.querySelector('textarea').blur(); return; }
      dismiss(event); return;
    }
    if (event.key !== 'Tab') return;
    const items = [...(panel.tabIndex === 0 ? [panel] : []), ...panel.querySelectorAll('button:not(:disabled),textarea:not(:disabled),input:not(:disabled),[tabindex="0"]')];
    if (!items.length) { event.preventDefault(); dialog.focus({ preventScroll: true }); return; }
    const current = items.indexOf(document.activeElement);
    if (current === -1 || (!event.shiftKey && current === items.length - 1) || (event.shiftKey && current === 0)) {
      event.preventDefault(); items[event.shiftKey ? items.length - 1 : 0].focus({ preventScroll: true });
    }
  };
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointermove', move, { capture: true, passive: true });
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener('wheel', wheel, { capture: true, passive: true });
  document.addEventListener('keydown', key, true);
  return { destroy() {
    if (disposed) return; disposed = true; origin = null; surface.remove();
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', cancel, true);
    document.removeEventListener('wheel', wheel, true);
    document.removeEventListener('keydown', key, true);
  } };
}
