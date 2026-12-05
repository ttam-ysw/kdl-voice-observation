interface PlayerSource { id: string; clone: HTMLElement; box: DOMRect; width: number; height: number; angle: number }
export interface PlayerFlight { finished: Promise<void>; cancel(): void }

/** Snapshot only the visible face of each identity before its page is hidden. */
export function capturePlayerCards(root: HTMLElement, ids: string[]): PlayerSource[] {
  return ids.flatMap(id => {
    const node = [...root.querySelectorAll<HTMLElement>('.subject-card[data-subject]')].find(value => value.dataset.subject === id && value.getClientRects().length && !value.closest('[hidden]'));
    if (!node || !node.parentElement) return [];
    const box = node.getBoundingClientRect(), clip = node.parentElement.getBoundingClientRect();
    if (!box.width || box.right <= clip.left || box.left >= clip.right) return [];
    const face = node.querySelector<HTMLElement>('.card-face[aria-hidden="false"]') ?? node;
    const clone = face.cloneNode(true) as HTMLElement, originals = [face, ...face.querySelectorAll<HTMLElement>('*')], copies = [clone, ...clone.querySelectorAll<HTMLElement>('*')];
    originals.forEach((original, index) => {
      const copy = copies[index]!, css = getComputedStyle(original);
      for (const name of css) copy.style.setProperty(name, css.getPropertyValue(name));
      copy.removeAttribute('id'); copy.removeAttribute('data-testid'); copy.removeAttribute('tabindex');
    });
    const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform);
    return [{ id, clone, box, width: node.offsetWidth, height: node.offsetHeight, angle: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI }];
  });
}

/** Both local and online GO use app-local coordinates, including phone preview scale. */
export function flyPlayerCards({ host, sources, destination, reduced = false }: { host: HTMLElement; sources: PlayerSource[]; destination: HTMLElement; reduced?: boolean }): PlayerFlight {
  const app = destination.closest<HTMLElement>('#app') ?? host, rect = app.getBoundingClientRect();
  const sx = rect.width / (app.offsetWidth || rect.width), sy = rect.height / (app.offsetHeight || rect.height);
  const layer = document.createElement('div'), effects: Animation[] = [], targets: { node: HTMLElement; visibility: string }[] = [];
  layer.className = 'kdl-player-flight-layer'; layer.inert = true; layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '250', overflow: 'hidden' });
  let settled = false;
  function finish() {
    if (settled) return; settled = true;
    effects.forEach(effect => effect.cancel()); layer.remove();
    targets.forEach(({ node, visibility }) => { node.style.visibility = visibility; });
    window.removeEventListener('resize', finish); window.visualViewport?.removeEventListener('resize', finish);
    host.dataset.playerTransition = 'settled';
  }
  host.dataset.playerTransition = 'moving';
  if (reduced || !sources.length) { finish(); return { finished: Promise.resolve(), cancel: finish }; }
  app.append(layer);
  try {
    for (const source of sources) {
      const target = [...destination.querySelectorAll<HTMLElement>('[data-player]')].find(node => node.dataset.player === source.id);
      if (!target) continue;
      const to = target.getBoundingClientRect(); if (!to.width || !to.height) continue;
      const from = source.box, startX = (from.left + from.width / 2 - rect.left) / sx, startY = (from.top + from.height / 2 - rect.top) / sy;
      const endX = (to.left + to.width / 2 - rect.left) / sx, endY = (to.top + to.height / 2 - rect.top) / sy;
      const frame = document.createElement('div'); frame.className = 'observation-player-flight'; frame.dataset.player = source.id;
      Object.assign(frame.style, { position: 'absolute', left: startX - source.width / 2 + 'px', top: startY - source.height / 2 + 'px', width: source.width + 'px', height: source.height + 'px', transformOrigin: 'center', pointerEvents: 'none' });
      Object.assign(source.clone.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', margin: '0', transform: 'none', visibility: 'visible', opacity: '1', transition: 'none', boxSizing: 'border-box' });
      frame.append(source.clone); layer.append(frame); targets.push({ node: target, visibility: target.style.visibility }); target.style.visibility = 'hidden';
      effects.push(frame.animate([
        { transform: `translate(0,0) rotate(${source.angle}deg) scale(1)` },
        { transform: `translate(${endX - startX}px,${endY - startY}px) rotate(0deg) scale(${to.width / sx / source.width},${to.height / sy / source.height})` },
      ], { duration: 720, easing: 'cubic-bezier(.22,.75,.2,1)', fill: 'both' }));
      const caption = source.clone.querySelector('em');
      if (caption) effects.push(caption.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, fill: 'both' }));
    }
    window.addEventListener('resize', finish); window.visualViewport?.addEventListener('resize', finish);
    return { finished: Promise.all(effects.map(effect => effect.finished.catch(() => {}))).then(() => { finish(); }), cancel: finish };
  } catch { finish(); return { finished: Promise.resolve(), cancel: finish }; }
}
