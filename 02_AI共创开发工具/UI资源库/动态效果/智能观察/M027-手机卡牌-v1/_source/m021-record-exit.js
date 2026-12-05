/** Presentation only: run after a confirmed revoke and after its dialog closes. */
export function createM021RecordExit(list, onSettled) {
  const exits = new Map(), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let destroyed = false;
  function clear(root, hide) {
    const entry = exits.get(root); if (!entry) return;
    exits.delete(root); entry.animation?.cancel();
    root.classList.remove('m021-card-exiting'); root.inert = false;
    delete root.dataset.exitPhase; root.hidden = hide;
    if (!exits.size) list.style.removeProperty('overflow-anchor');
  }
  function complete(root) { clear(root, true); if (!destroyed) onSettled(); }
  function start(root, entry) {
    if (entry.animation || !exits.has(root)) return;
    if (reduced.matches || !root.animate || !root.isConnected) { complete(root); return; }
    const s = getComputedStyle(root), height = root.getBoundingClientRect().height;
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    root.inert = true; root.dataset.exitPhase = 'leaving'; root.classList.add('m021-card-exiting');
    list.style.overflowAnchor = 'none';
    const size = { height: `${height}px`, minHeight: '0px', paddingTop: s.paddingTop, paddingBottom: s.paddingBottom,
      borderTopWidth: s.borderTopWidth, borderBottomWidth: s.borderBottomWidth, marginBottom: '0px' };
    const animation = root.animate([
      { ...size, opacity: 1, transform: 'translateY(0) scale(1)', offset: 0 },
      { ...size, opacity: .7, transform: 'translateY(-4px) scale(.99)', offset: .24 },
      { height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px',
        marginBottom: `${-gap}px`, opacity: 0, transform: 'translateY(-10px) scale(.975)', offset: 1 },
    ], { duration: 360, easing: 'cubic-bezier(.25,.7,.25,1)', fill: 'both' });
    entry.animation = animation;
    animation.finished.then(() => { if (exits.get(root) === entry) complete(root); }, () => {});
  }
  const preferenceChanged = () => { if (reduced.matches) for (const [root, entry] of [...exits]) if (entry.animation) complete(root); };
  reduced.addEventListener('change', preferenceChanged);
  return {
    has: root => exits.has(root),
    queue(root, deferred) { if (exits.has(root)) return; const entry = {}; exits.set(root, entry); root.dataset.exitPhase = 'waiting'; if (!deferred) start(root, entry); },
    flush() { for (const [root, entry] of [...exits]) start(root, entry); },
    cancel(root) { clear(root, false); },
    destroy() { destroyed = true; for (const root of [...exits.keys()]) clear(root, false); reduced.removeEventListener('change', preferenceChanged); },
  };
}
