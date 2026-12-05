// Matrix FLIP for the actual card nodes, including interrupted movement and
// changes of parent, scale and fan angle. No visual copies are manufactured.
function world(node) {
  const style = getComputedStyle(node), rect = node.getBoundingClientRect();
  const [ox, oy] = style.transformOrigin.split(' ').map(parseFloat);
  const transform = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
  const local = new DOMMatrix().translate(ox, oy).multiply(transform).translate(-ox, -oy);
  const points = [[0, 0], [node.offsetWidth, 0], [0, node.offsetHeight], [node.offsetWidth, node.offsetHeight]].map(([x, y]) => local.transformPoint({ x, y }));
  const base = new DOMMatrix().translate(rect.left - Math.min(...points.map(p => p.x)), rect.top - Math.min(...points.map(p => p.y)));
  return { matrix: base.multiply(local), base, ox, oy, transform, width: node.offsetWidth, height: node.offsetHeight };
}
export { world as cardWorld };
export function createCardRelocation() {
  const effects = new Map(), docks = new Map(); let disposed = false;
  function finishDock(node) {
    const dock = docks.get(node); if (!dock) return;
    docks.delete(node);
    if (!dock.inPlace) {
      node.removeAttribute('style'); node.classList.remove('is-floating-card');
      if (dock.parent.isConnected) dock.parent.append(node);
    }
    dock.restore?.();
  }
  return {
    get active() { return effects.size > 0; },
    capture(nodes) { return new Map([...nodes].filter(n => n.isConnected && !n.hidden && n.getBoundingClientRect().width).map(n => [n, world(n)])); },
    // The fan does not clip. Returning cards can already live in their proper
    // stacking context while moving, so landing never switches their layer.
    land(node, restore) {
      effects.get(node)?.cancel(); effects.delete(node);
      docks.set(node, { parent: node.parentElement, restore, inPlace: true });
    },
    // Call after placing the real node in its final layout. Temporarily keep it
    // above scroll clipping, then attach that same node to its final parent.
    float(node, root, restore) {
      effects.get(node)?.cancel(); effects.delete(node);
      const parent = node.parentElement, target = world(node), box = root.getBoundingClientRect();
      docks.set(node, { parent, restore }); root.append(node); node.classList.add('is-floating-card');
      Object.assign(node.style, { position: 'absolute', left: '0px', top: '0px', margin: '0', width: target.width + 'px', height: target.height + 'px', transformOrigin: '0 0', zIndex: '30',
        transform: new DOMMatrix().translate(-box.left, -box.top).multiply(target.matrix).toString() });
    },
    async settle(before, { duration = 520 } = {}) {
      const motions = [];
      for (const [node, from] of before) {
        if (!node.isConnected || node.hidden) continue;
        effects.get(node)?.cancel(); effects.delete(node);
        if (disposed || matchMedia('(prefers-reduced-motion: reduce)').matches) { finishDock(node); continue; }
        const to = world(node);
        const local = to.base.inverse().multiply(from.matrix).scale(from.width / to.width, from.height / to.height);
        const start = new DOMMatrix().translate(-to.ox, -to.oy).multiply(local).translate(to.ox, to.oy);
        const effect = node.animate([{ transform: start.toString() }, { transform: to.transform.toString() }],
          { duration, easing: 'cubic-bezier(.22,.75,.2,1)', fill: 'both' });
        effects.set(node, effect);
        motions.push(effect.finished.catch(() => {}).then(() => { if (effects.get(node) === effect) { effects.delete(node); effect.cancel(); finishDock(node); } }));
      }
      await Promise.all(motions);
    },
    stop(nodes) { for (const node of nodes) { effects.get(node)?.cancel(); effects.delete(node); } },
    destroy() { disposed = true; for (const effect of effects.values()) effect.cancel(); effects.clear(); },
  };
}
