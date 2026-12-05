/** The source page stays painted during preparation. Once Vue exposes the
 * recorder, move its full content without briefly fading the only page to zero. */
export function revealObservationEntry(node: HTMLElement) {
  if (!node.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const animation = node.animate([
    { transform: 'translateX(18px) scale(.985)' },
    { transform: 'translateX(0) scale(1)' },
  ], { duration: 240, easing: 'cubic-bezier(.16,1,.3,1)' });
  void animation.finished.catch(() => {}).finally(() => animation.cancel());
}
