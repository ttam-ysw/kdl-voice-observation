import { element } from './components.js';
import { createHistoryPopoverMotion } from './history-popover-motion.js';
import { installCompactDismiss } from './compact-dialog.js';

// Track the actual input method, including programmatic focus restoration.
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { document.documentElement.dataset.m021Input = 'pointer'; }, true);
  document.addEventListener('keydown', () => { document.documentElement.dataset.m021Input = 'keyboard'; }, true);
}

export function action(text, id, run, primary = false) {
  const b = element('button', { type: 'button', text, testId: id, className: `obs-button m021-action${primary ? ' m021-primary' : ''}`, 'data-motion': 'none' });
  b.addEventListener('click', () => run?.(b)); return b;
}
export function glyph(kind) {
  const paths = { pencil: 'M4 16v4h4L20 8l-4-4L4 16Zm9-9 4 4', more: 'M5 12h.01M12 12h.01M19 12h.01', undo: 'M9 4 3 10l6 6M3 10h10a7 7 0 0 1 0 14', redo: 'm15 4 6 6-6 6m6-6H11a7 7 0 0 0 0 14', close: 'm6 6 12 12M6 18 18 6', play: 'm8 5 11 7-11 7Z', pause: 'M8 5v14M16 5v14', mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-4 0h8' };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 26', 'aria-hidden': 'true', width: '24', height: '26', fill: 'none', stroke: 'currentColor', 'stroke-width': kind === 'more' ? '4' : '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  if (kind === 'more') {
    svg.setAttribute('viewBox', '0 0 25 26'); svg.setAttribute('width', '25'); svg.setAttribute('stroke', 'none');
    for (const [index, color] of ['green', 'blue', 'red'].entries()) {
      const dot = document.createElementNS(svg.namespaceURI, 'circle');
      dot.setAttribute('cx', String(2.5 + index * 10)); dot.setAttribute('cy', '13'); dot.setAttribute('r', '2.5'); dot.style.fill = `var(--m021-${color})`; svg.append(dot);
    }
    return svg;
  }
  const extra = { trash: 'M4 7h16M9 7V4h6v3M6 7l1 16h10l1-16M10 11v8M14 11v8', check: 'm5 13 4 4L19 7', file: 'M14 3H5v20h14V8l-5-5Zm0 0v5h5M8 13h8M8 17h6' };
  const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('d', extra[kind] || paths[kind]); svg.append(p); return svg;
}

/** One shared modal lifecycle for manual input, editing, history and end actions. */
export function createM021Dialog({ shell, trigger, title, build, variant = 'standard', onClose = () => {}, measureBounds }) {
  const node = element('dialog', { className: 'obs-dialog obs-anchored-dialog obs-compact-dialog m021-dialog', testId: 'm021-dialog', 'aria-labelledby': 'm021-dialog-title' });
  const editing = variant === 'edit';
  if (editing) node.classList.add('m021-edit-dialog');
  const body = element('div', { className: 'obs-dialog-content m021-dialog-body' });
  const head = element('div', { className: 'm021-dialog-head' });
  const heading = element('h2', { id: 'm021-dialog-title', text: title, tabindex: '-1' });
  const dismiss = action('', 'dialog-close', () => close()); dismiss.append(glyph('close')); dismiss.setAttribute('aria-label', '关闭窗口');
  head.append(heading, dismiss); body.append(head);
  if (editing) { head.prepend(dismiss); dismiss.setAttribute('aria-label', '取消修改'); }
  let disposed = false, closing = false, busy = false, motion, dismissGuard, keyboard = false;
  let frame = 0, closeTimer = 0, closeDeadline = 0, awaitingKeyboard = false;
  const error = element('p', { className: 'm021-error', role: 'alert', hidden: '' });
  function position() {
    if (measureBounds) {
      const target = measureBounds();
      body.style.width = `${target.width - 2}px`;
      body.style.maxHeight = `${target.height - 2}px`;
      node.dataset.direction = trigger.getBoundingClientRect().top > target.y + target.height / 2 ? 'up' : 'down';
      return target;
    }
    const v = window.visualViewport, left = (v?.offsetLeft || 0) + 12, top = (v?.offsetTop || 0) + 12;
    const vw = v?.width || innerWidth, bottom = top + (v?.height || innerHeight) - 24;
    const width = Math.max(160, Math.min(360, vw - 24));
    const box = trigger.getBoundingClientRect(), down = keyboard || box.top + box.height / 2 < (top + bottom) / 2;
    body.style.width = `${width - 2}px`; body.style.maxHeight = `${Math.max(80, bottom - top - 2)}px`;
    const height = Math.min(body.scrollHeight + 2, bottom - top);
    node.dataset.direction = down ? 'down' : 'up';
    return { x: keyboard ? left + (vw - 24 - width) / 2 : Math.max(left, Math.min(box.right - width, left + vw - 24 - width)), y: keyboard ? top : Math.max(top, Math.min(bottom - height, down ? box.bottom + 10 : box.top - height - 10)), width, height };
  }
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  function layout() {
    if (disposed) return;
    if (closing) {
      if (awaitingKeyboard) { clearTimeout(closeTimer); closeTimer = setTimeout(exitMotion, 120); }
      return; // Never retarget a shrinking surface to a moving trigger.
    }
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { if (!disposed && !closing) motion?.settle(position()); });
  }
  function exitMotion() {
    if (disposed || !awaitingKeyboard) return;
    awaitingKeyboard = false; clearTimeout(closeTimer); clearTimeout(closeDeadline);
    motion.close(() => finish());
  }
  function finish(restore = true) {
    if (disposed) return; disposed = true; cancelAnimationFrame(frame); clearTimeout(closeTimer); clearTimeout(closeDeadline);
    motion?.destroy(); dismissGuard?.destroy(); delete trigger.dataset.morph; node.close(); node.remove();
    if (keyboard) { delete document.documentElement.dataset.m021KeyboardModal; window.dispatchEvent(new Event('resize')); }
    window.removeEventListener('resize', layout); window.visualViewport?.removeEventListener('resize', layout); window.visualViewport?.removeEventListener('scroll', layout); preference.removeEventListener('change', layout);
    if (restore) (trigger.isConnected && !trigger.disabled && !trigger.hidden ? trigger : shell.querySelector('[data-testid="record-button"],h1,h2'))?.focus({ preventScroll: true });
    // Let the background return to its final viewport before revealing a card.
    if (keyboard) requestAnimationFrame(() => requestAnimationFrame(onClose)); else onClose();
  }
  function close(immediate = false) {
    if (disposed || closing || busy) return;
    closing = true;
    const hadKeyboard = keyboard && (window.visualViewport?.height || innerHeight) < innerHeight - 80;
    if (node.contains(document.activeElement)) document.activeElement.blur();
    node.inert = true;
    if (immediate || !motion) finish();
    else if (hadKeyboard && !preference.matches) {
      awaitingKeyboard = true;
      closeTimer = setTimeout(exitMotion, 200); closeDeadline = setTimeout(exitMotion, 650);
    } else motion.close(() => finish());
  }
  async function submit(run, { closeAfter = true } = {}) {
    if (busy || closing || disposed) return; busy = true; body.inert = true; node.setAttribute('aria-busy', 'true'); error.hidden = true;
    let result;
    try { result = await run(); } catch { result = { error: '操作未完成，请重试。' }; }
    busy = false; if (disposed) return;
    body.inert = false; node.setAttribute('aria-busy', 'false');
    if (result === false || result?.error) { error.textContent = result?.error || '操作尚未完成，请核对后重试。'; error.hidden = false; layout(); return; }
    if (closeAfter) close(); else layout();
  }
  const initial = build({ body, head, close, submit, layout, error }); body.append(error); node.append(body); document.body.append(node);
  keyboard = !!body.querySelector('textarea,input:not([type="checkbox"]):not([type="radio"])');
  if (keyboard) { node.classList.add('m021-keyboard-dialog'); document.documentElement.dataset.m021KeyboardModal = 'true'; }
  // Focus synchronously in the user gesture: iPhone keyboard must not wait for animation.
  node.showModal(); (initial || heading).focus({ preventScroll: true });
  const target = position();
  motion = createHistoryPopoverMotion({ surface: node, body, capsule: trigger, trigger, shell, target, viewport: true, direction: node.dataset.direction, retargetOnResize: true,
    appearance: editing ? { radius: 24, shadow: '0 16px 36px rgba(24,35,45,.14)' } : {}, exitSpeed: 1.5 });
  dismissGuard = installCompactDismiss({ dialog: node, panel: body, onDismiss: () => close() });
  node.addEventListener('cancel', e => { e.preventDefault(); if (document.activeElement?.tagName === 'TEXTAREA') { document.activeElement.blur(); dismiss.focus({ preventScroll: true }); } else close(); });
  let outside = false;
  node.addEventListener('pointerdown', e => { if(node.inert){outside=false;return;}const b = node.getBoundingClientRect(); outside = e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom; });
  node.addEventListener('click', e => { if(node.inert){outside=false;return;}if (outside) { e.preventDefault(); e.stopPropagation(); outside = false; close(); } });
  window.addEventListener('resize', layout); window.visualViewport?.addEventListener('resize', layout); window.visualViewport?.addEventListener('scroll', layout); preference.addEventListener('change', layout);
  return { close, destroy: () => finish(false), layout, node };
}
