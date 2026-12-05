/** App-surface gestures only; scrollable records and modal fields keep their own scrolling. */
export function installFusionTouch() {
  const stop = event => event.preventDefault();
  const multipleTouches = event => { if (event.touches.length > 1) stop(event); };
  const pointer = () => { document.body.dataset.inputMode = 'pointer'; };
  const keyboard = event => { if (event.key === 'Tab') document.body.dataset.inputMode = 'keyboard'; };
  const wheel = event => { if (event.ctrlKey) stop(event); };
  const doubleClick = event => { if (event.target.closest('button,[role="button"]')) stop(event); };
  document.body.dataset.inputMode = 'pointer';
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', keyboard, true);
  document.addEventListener('dblclick', doubleClick);
  document.addEventListener('touchmove', multipleTouches, { passive: false });
  document.addEventListener('wheel', wheel, { passive: false });
  for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, stop, { passive: false });
  return () => {
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('keydown', keyboard, true);
    document.removeEventListener('dblclick', doubleClick);
    document.removeEventListener('touchmove', multipleTouches);
    document.removeEventListener('wheel', wheel);
    for (const type of ['gesturestart', 'gesturechange']) document.removeEventListener(type, stop);
  };
}
