/** Keep the edited card visible through keyboard dismissal, until the user takes over. */
export function revealEditedCard(card, list) {
  let stopped = false, frame = 0;
  const viewport = window.visualViewport;
  const events = ['pointerdown', 'touchstart', 'wheel', 'keydown'];
  function stop() {
    if (stopped) return; stopped = true; clearTimeout(timeout); cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    viewport?.removeEventListener('resize', resize); viewport?.removeEventListener('scroll', resize);
    events.forEach(type => document.removeEventListener(type, stop, true));
  }
  function ensureVisible() {
    if (stopped || !card.isConnected) return;
    const rect = card.getBoundingClientRect(), bounds = list.getBoundingClientRect();
    const top = Math.max(bounds.top, viewport?.offsetTop || 0) + 12;
    const bottom = Math.min(bounds.bottom, (viewport?.offsetTop || 0) + (viewport?.height || innerHeight)) - 12;
    const head = card.querySelector('.m021-card-meta')?.getBoundingClientRect().height || 44;
    const segment = Math.min(rect.height, head + 64, bottom - top);
    if (bottom > top && (rect.top < top - 1 || rect.top + segment > bottom + 1)) {
      list.scrollBy({ top: rect.top - top, behavior: 'instant' });
    }
  }
  function resize() {
    cancelAnimationFrame(frame);
    // The fixed shell also responds to visualViewport; measure after its layout frame.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(ensureVisible); });
  }
  const timeout = setTimeout(stop, 2000);
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  window.addEventListener('resize', resize);
  viewport?.addEventListener('resize', resize); viewport?.addEventListener('scroll', resize);
  events.forEach(type => document.addEventListener(type, stop, { capture: true, passive: true }));
  return stop;
}
