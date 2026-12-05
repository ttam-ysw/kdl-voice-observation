import { createM021Dialog } from './m021-dialog.js';
import { installPressMotion } from './interaction-motion.js';
import { revealEditedCard } from './m021-edit-reveal.js';

// M025 library primitives are reused unchanged. This adapter owns only M027 UI.
export function enableFusionPress(button) {
  button.dataset.motion = 'press';
  button.dataset.press = 'soft';
  return button;
}

export { installPressMotion };

export function createFusionDialog({ shell, trigger, title, build, onClose = () => {}, closeTestId = 'detail-close', testId = 'fusion-dialog', focusInput = false, bounded = false }) {
  let afterClose, disposed = false, press, dialogNode;
  // Fusion details add selects/disclosures to the library's compact editor.
  // Keep only visible controls in the focus loop; collapsed editors are skipped.
  const tab = event => {
    if (event.key !== 'Tab' || !dialogNode?.open || dialogNode.inert) return;
    const controls = [...dialogNode.querySelectorAll('button,input,textarea,select,summary,a[href],[tabindex]')]
      .filter(node => !node.disabled && node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden');
    if (!controls.length) return;
    const index = controls.indexOf(document.activeElement);
    const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
    event.preventDefault();event.stopImmediatePropagation();controls[next].focus({preventScroll:true});
  };
  document.addEventListener('keydown', tab, true);
  const handle = createM021Dialog({
    shell, trigger, title,
    measureBounds: bounded ? () => {
      const v = window.visualViewport, vw = v?.width || innerWidth, vh = v?.height || innerHeight;
      const width = Math.min(358, vw - 32), height = Math.min(680, Math.max(160, vh - 128));
      return { x: (v?.offsetLeft || 0) + (vw - width) / 2, y: (v?.offsetTop || 0) + (vh - height) / 2, width, height };
    } : undefined,
    build({ body, head, close, layout, submit, error }) {
      body.classList.add('fusion-motion-body');
      head.classList.add('fusion-dialog-head');
      const dismiss = head.querySelector('button');
      dismiss.dataset.testid = closeTestId;
      dismiss.setAttribute('aria-label', '关闭窗口');
      const api = {
        head,
        append: (...nodes) => body.append(...nodes),
        close(next) { afterClose = typeof next === 'function' ? next : undefined; close(); },
        layout,
        clearError() { error.hidden = true; error.textContent = ''; },
        clearPress() { press?.clear(); },
        submit(run, next) { return submit(async () => { let result; try { result = await run(); } catch (error) { return { error: error.message || '操作未完成，请重试。' }; } if(result === false || result?.error) return result; afterClose = next; return true; }); },
      };
      build(api);
      // A details disclosure changes the measured outline, including on mobile.
      body.addEventListener('toggle', layout, true);
      for (const button of body.querySelectorAll('button:not([role="slider"]):not([data-testid="' + closeTestId + '"])')) enableFusionPress(button);
      return focusInput ? body.querySelector('input:not([type="checkbox"]),textarea,select') : undefined;
    },
    onClose() {
      document.removeEventListener('keydown', tab, true);
      press?.destroy();
      if (disposed) return;
      disposed = true;
      onClose();
      afterClose?.();
    },
  });
  dialogNode = handle.node;
  handle.node.classList.add('fusion-dialog', 'fusion-motion-dialog');
  handle.node.dataset.testid = testId;
  press = installPressMotion(handle.node);
  handle.layout();
  return {
    node: handle.node,
    close: handle.close,
    destroy() { disposed = true; document.removeEventListener('keydown', tab, true); press.destroy(); handle.destroy(); },
  };
}

export function createFusionCardFeedback(root) {
  let stopReveal, timer, highlighted, marker, markerText;
  function clear() {
    stopReveal?.(); stopReveal = null;
    clearTimeout(timer);
    highlighted?.classList.remove('m021-just-edited');
    if(marker)marker.textContent=markerText;
    marker=null;
    highlighted = null;
  }
  return {
    show(id) {
      clear();
      const card = [...root.querySelectorAll('.m021-card[data-record-id]')].find(node => node.dataset.recordId === id);
      const list = root.querySelector('.obs-records');
      if (!card || card.hidden || !list) return;
      highlighted = card;
      marker=card.querySelector('.m021-edited-marker');
      if(marker){markerText=marker.textContent;marker.textContent='刚刚更新';}
      card.classList.add('m021-just-edited');
      stopReveal = revealEditedCard(card, list);
      timer = setTimeout(clear, 2000);
    },
    destroy: clear,
  };
}
