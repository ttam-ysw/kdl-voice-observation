import { nextTick } from 'vue';
import type { CardEntry, CardScene } from './scene.ts';
import { setCardDock } from './scene.ts';
import type { CardDock } from './types.ts';
import { cardMotion } from './types.ts';
export interface CardWorld { matrix: DOMMatrix; base: DOMMatrix; transform: DOMMatrix; width: number; height: number; ox: number; oy: number }
export function individualScale(node:HTMLElement):number{const value=getComputedStyle(node).scale;return value&&value!=='none'?Number.parseFloat(value)||1:1;}
function ancestorScale(node:HTMLElement){let x=1,y=1;if(node instanceof HTMLDialogElement&&node.matches(':modal'))return{x,y};for(let parent=node.parentElement;parent;parent=parent.parentElement){const css=getComputedStyle(parent),matrix=new DOMMatrix(css.transform==='none'?undefined:css.transform),scale=individualScale(parent);x*=Math.hypot(matrix.a,matrix.b)*scale;y*=Math.hypot(matrix.c,matrix.d)*scale;if(parent instanceof HTMLDialogElement&&parent.matches(':modal'))break;}return{x,y};}
export function cardWorld(node: HTMLElement): CardWorld {
  const style = getComputedStyle(node), rect = node.getBoundingClientRect(), origin = style.transformOrigin.split(' ').map(Number.parseFloat);
  const ox = origin[0] || 0, oy = origin[1] || 0, transform = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
  const local = new DOMMatrix().translate(ox, oy).scale(individualScale(node)).multiply(transform).translate(-ox, -oy),scale=ancestorScale(node);
  const scaled=new DOMMatrix().scale(scale.x,scale.y).multiply(local);
  const corners = [[0, 0], [node.offsetWidth, 0], [0, node.offsetHeight], [node.offsetWidth, node.offsetHeight]].map(([x, y]) => scaled.transformPoint({ x: x!, y: y! }));
  const base = new DOMMatrix().translate(rect.left - Math.min(...corners.map(p => p.x)), rect.top - Math.min(...corners.map(p => p.y))).scale(scale.x,scale.y);
  return { matrix: base.multiply(local), base, transform, width: node.offsetWidth, height: node.offsetHeight, ox, oy };
}
export function createCardMovement() {
  const effects = new Map<HTMLElement, Animation>(); let disposed = false;
  const capture = (nodes: Iterable<HTMLElement>) => new Map([...nodes].filter(n => n.isConnected && !n.hidden && n.getBoundingClientRect().width > 0).map(n => [n, cardWorld(n)]));
  const stop = (nodes: Iterable<HTMLElement>) => { for (const n of nodes) { effects.get(n)?.cancel(); effects.delete(n); } };
  async function settle(before: Map<HTMLElement, CardWorld>, duration = 520) {
    const promises: Promise<unknown>[] = [];
    for (const [node, from] of before) {
      if (!node.isConnected || node.hidden) continue;
      stop([node]);
      if (disposed || matchMedia('(prefers-reduced-motion: reduce)').matches) continue;
      const to = cardWorld(node); if (!to.width || !to.height) continue;
      const scaled = to.base.inverse().multiply(from.matrix).scale(from.width / to.width, from.height / to.height);
      const start = new DOMMatrix().translate(-to.ox, -to.oy).multiply(scaled).translate(to.ox, to.oy);
      const animation = node.animate([{ transform: start.toString() }, { transform: to.transform.toString() }], { duration, easing: cardMotion.relocate, fill: 'both' });
      effects.set(node, animation);
      promises.push(animation.finished.catch(() => {}).then(() => { if (effects.get(node) === animation) { effects.delete(node); animation.cancel(); } }));
    }
    await Promise.all(promises);
  }
  const tickets = new Map<CardEntry, number>();
  /** Target and overlay are Vue-owned docking elements. Only geometry/styles
   * animate; the original button's Teleport instance survives every transition. */
  async function dock(entry: CardEntry, target: HTMLElement, destination: CardDock, overlay?: HTMLElement, duration = 520, captured?: Map<HTMLElement, CardWorld>) {
    if (!entry.node) return;
    const generation = (tickets.get(entry) ?? 0) + 1; tickets.set(entry, generation);
    const before = captured ? new Map([...captured].filter(([node]) => node === entry.node)) : capture([entry.node]); stop([entry.node]);
    entry.style = {}; setCardDock(entry, target, destination); await nextTick();
    if (!entry.node || disposed || tickets.get(entry) !== generation) return;
    if (!overlay || destination === 'fan' || matchMedia('(prefers-reduced-motion: reduce)').matches) { await settle(before, duration); return; }
    const final = cardWorld(entry.node),overlayWorld=cardWorld(overlay);
    entry.style = { position: 'absolute', left: '0px', top: '0px', margin: '0', width: final.width + 'px', height: final.height + 'px', transformOrigin: '0 0', zIndex: '30',
      transform: overlayWorld.matrix.inverse().multiply(final.matrix).toString() };
    setCardDock(entry, overlay, 'floating'); await nextTick(); await settle(before, duration);
    if (disposed || tickets.get(entry) !== generation) return;
    entry.style = {}; setCardDock(entry, target, destination); await nextTick();
  }
  return { capture, stop, settle, dock, get active() { return effects.size > 0; },
    destroy(scene?: CardScene) { disposed = true; stop([...effects.keys()]); tickets.clear(); if (scene) for (const e of scene.entries) e.style = {}; } };
}
