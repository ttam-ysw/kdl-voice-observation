import { element } from './components.js';
import { createHistoryPopoverMotion } from './history-popover-motion.js';

/** Shared local action dialog. Only the caller's explicit confirm callback commits. */
export function createTranscriptionDialog({ shell, trigger, title, description, text = null, missingAudio = false, confirmLabel = '确认', onConfirm, onClose = () => {} }) {
  const node = element('dialog', { className: 'obs-dialog obs-anchored-dialog obs-compact-dialog transcription-dialog', 'aria-labelledby': 'transcription-dialog-title', testId: 'transcription-dialog' });
  const body = element('div', { className: 'obs-dialog-content obs-compact-editor obs-manual-editor' });
  const toolbar = element('div', { className: 'obs-editor-toolbar' });
  const cancel = element('button', { type: 'button', className: 'obs-button obs-editor-exit', text: '×', 'aria-label': '取消并关闭', testId: 'transcription-cancel' });
  const confirm = element('button', { type: 'button', className: 'obs-button obs-save-check', text: '✓', 'aria-label': confirmLabel, testId: 'transcription-confirm' });
  toolbar.append(cancel, confirm); body.append(toolbar, element('h2', { id: 'transcription-dialog-title', text: title }), element('p', { className: 'obs-dialog-description', text: description }));
  let textarea, acknowledge, motion, disposed = false, closing = false, submitting = false;
  if (text !== null) {
    textarea = element('textarea', { className: 'obs-text-editor', 'aria-label': '首次原始文字', maxlength: '2000', placeholder: '按观察原意输入，不作分析', testId: 'transcription-text' });
    textarea.value = text; body.append(textarea);
  }
  if (missingAudio) {
    const label = element('label', { className: 'obs-acknowledge' });
    acknowledge = element('input', { type: 'checkbox', testId: 'transcription-missing-confirm' });
    label.append(acknowledge, element('span', { text: '此条没有可播放原音，仍按手动输入记录' })); body.append(label);
  }
  const error = element('p', { className: 'obs-review-note', role: 'status', hidden: '' }); body.append(error);
  const ready = () => { confirm.disabled = submitting || !!textarea && !textarea.value.trim() || !!acknowledge && !acknowledge.checked; };
  textarea?.addEventListener('input', ready); acknowledge?.addEventListener('change', ready); ready();
  node.append(body); document.body.append(node); node.showModal();
  function position() {
    const v = window.visualViewport, left = (v?.offsetLeft || 0) + 12, top = (v?.offsetTop || 0) + 12;
    const width = Math.min(360, (v?.width || innerWidth) - 24, shell.getBoundingClientRect().width - 16);
    const bottom = (v?.offsetTop || 0) + (v?.height || innerHeight) - 12;
    const box = trigger.getBoundingClientRect(), down = box.top + box.height / 2 < (top + bottom) / 2;
    body.style.width = `${width - 2}px`; body.style.maxHeight = `${Math.max(80, bottom - top - 2)}px`;
    const height = Math.min(body.scrollHeight + 2, bottom - top);
    const target = { x: Math.max(left, Math.min(box.right - width, left + (v?.width || innerWidth) - 24 - width)), y: Math.max(top, Math.min(bottom - height, down ? box.bottom + 10 : box.top - height - 10)), width, height };
    node.dataset.direction = down ? 'down' : 'up'; return target;
  }
  const finish = (restore = true) => {
    if (disposed) return; disposed = true; motion?.destroy(); node.close(); node.remove();
    window.removeEventListener('resize', layout); window.visualViewport?.removeEventListener('resize', layout); window.visualViewport?.removeEventListener('scroll', layout);
    if (restore) { const next = trigger.isConnected && !trigger.disabled && !trigger.hidden ? trigger : shell.querySelector('[data-testid="record-button"]'); next?.focus({ preventScroll: true }); }
    onClose();
  };
  function close(immediate = false) { if (disposed || closing || submitting) return; closing = true; node.inert = true; if (immediate) finish(false); else if (motion) motion.close(() => finish()); else finish(); }
  function layout() { if (!disposed && !closing) motion?.settle(position()); }
  cancel.addEventListener('click', () => close());
  node.addEventListener('cancel', event => { event.preventDefault(); close(); });
  node.addEventListener('click', event => { if (event.target !== node) return; const b = node.getBoundingClientRect(); if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) close(); });
  confirm.addEventListener('click', async () => {
    if (confirm.disabled || closing) return;
    submitting = true; confirm.disabled = cancel.disabled = true;
    let accepted;
    try { accepted = await onConfirm?.(textarea?.value, acknowledge?.checked); } catch { accepted = false; }
    submitting = false; cancel.disabled = false;
    if (disposed) return;
    if (accepted === false) { error.textContent = '本次保存尚未完成，输入已保留。请核对页面提示后重试。'; error.hidden = false; ready(); layout(); return; }
    close();
  });
  window.addEventListener('resize', layout); window.visualViewport?.addEventListener('resize', layout); window.visualViewport?.addEventListener('scroll', layout);
  queueMicrotask(() => {
    if (disposed) return; const target = position();
    motion = createHistoryPopoverMotion({ surface: node, body, capsule: trigger, trigger, shell, target, viewport: true, direction: node.dataset.direction,
      onOpened: () => { if (!closing && !disposed) (textarea || cancel).focus({ preventScroll: true }); } });
  });
  return { destroy: () => finish(false), close };
}
