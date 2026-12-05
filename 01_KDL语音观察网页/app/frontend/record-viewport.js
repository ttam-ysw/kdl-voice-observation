/** Reserve animation room and reveal the newest item before its first painted frame. */
export function createRecordViewport(list) {
  let frame = 0, disposed = false, focusKey = null;
  const fixed = () => Boolean(list.closest('[data-fixed]'));
  function fit() {
    if (!fixed() || !list.clientHeight) return;
    const height = list.clientHeight;
    const top = Math.min(16, Math.max(4, height * .05));
    const bottom = Math.min(24, Math.max(6, height * .07));
    list.style.setProperty('--record-gutter-top', `${top}px`);
    list.style.setProperty('--record-gutter-bottom', `${bottom}px`);
    // Long cards scroll internally when the available canvas is short or text is enlarged.
    list.style.setProperty('--record-content-height', `${Math.max(20, height - top - bottom - 36)}px`);
  }
  function cancel() { cancelAnimationFrame(frame); frame = 0; focusKey = null; delete list.dataset.following; }
  function centerFocused() {
    if (focusKey === null || !fixed()) return;
    const card = [...list.children].find(node => node.dataset.motionKey === focusKey);
    if (!card) return;
    const box = card.getBoundingClientRect(), canvas = list.getBoundingClientRect();
    list.scrollTop += box.top - canvas.top - Math.max(12, (list.clientHeight - box.height) / 2);
  }
  function focusRecord(key) {
    cancel(); focusKey = String(key); fit(); centerFocused();
  }
  function reveal() {
    cancel(); fit();
    if (!fixed()) { list.lastElementChild?.scrollIntoView({ block: 'end', behavior: 'instant' }); return; }
    list.scrollTop = list.scrollHeight;
    list.dataset.following = 'latest';
    const started = performance.now();
    const follow = () => {
      if (disposed) return;
      list.scrollTop = list.scrollHeight;
      const running = list.getAnimations({ subtree: true }).some(animation => animation.playState === 'running' || animation.pending);
      if (running && performance.now() - started < 1600) frame = requestAnimationFrame(follow);
      else cancel();
    };
    frame = requestAnimationFrame(follow);
  }
  const resize = new ResizeObserver(() => { fit(); if (list.dataset.following) list.scrollTop = list.scrollHeight; else centerFocused(); }); resize.observe(list);
  list.addEventListener('pointerdown', cancel, { passive: true });
  list.addEventListener('wheel', cancel, { passive: true });
  return { fit, reveal, focusRecord, cancel, destroy() { disposed = true; cancel(); resize.disconnect(); list.removeEventListener('pointerdown', cancel); list.removeEventListener('wheel', cancel); } };
}
