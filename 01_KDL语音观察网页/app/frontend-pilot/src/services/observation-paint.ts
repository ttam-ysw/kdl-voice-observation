import { createM021Paint, PAINT_COLORS } from '../../../frontend/m021-paint.js';
import { createPigmentMesh, MATERIAL_MORPH_MS, MATERIAL_POINTS, MATERIAL_STRETCH_START_MS } from '../../../frontend/m021-pigment-mesh.js';

export interface PigmentPoint { x: number; y: number }
export interface PigmentParticle { id: string; c: number; major?: boolean; points: PigmentPoint[] }
export interface PigmentSnapshot { particles: PigmentParticle[]; bounds: { left: number; top: number }; width: number; top: number }
export const mountRecorderPigment = createM021Paint;
const smooth = (value: number) => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };

/** Canvas-only effect. Vue owns the article, labels, controls and capture state.
 * The existing contour algorithm is retained as a presentation dependency. */
export function mountRecordPigment(root: HTMLElement, splash: PigmentSnapshot | null, onReviewReady: () => void) {
  const canvas = document.createElement('canvas');
  canvas.className = 'm021-card-pigment'; canvas.setAttribute('aria-hidden', 'true'); root.append(canvas);
  const context = canvas.getContext('2d'), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let createdAt = performance.now(), finishedAt: number | null = null, frame = 0, dead = false, review = false, notified = false, settled = false;
  let width = 0, height = 0, pad = 0, frames = 0, lastDraw = -Infinity;
  let mesh: ReturnType<typeof createPigmentMesh> = null, sourceRect: DOMRect | undefined;
  function measure() {
    if (dead || !root.isConnected) return;
    const box = root.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    width = root.clientWidth; height = root.clientHeight; if (!width || !height) return;
    if (!mesh) {
      sourceRect = box;
      let particles = (splash?.particles ?? []).map(particle => ({ ...particle, points: particle.points.map(point => ({
        x: (point.x + (splash?.bounds.left ?? 0) - box.left) / width,
        y: (point.y + (splash?.bounds.top ?? 0) - box.top) / height,
      })) }));
      canvas.dataset.materialSource = particles.length ? 'splash' : 'static-fallback';
      if (!particles.length) particles = Array.from({ length: 9 }, (_, index) => ({ id: `static:${index}`, c: index % 3, major: true,
        points: Array.from({ length: MATERIAL_POINTS }, (_, point) => ({ x: .5 + Math.cos(point / MATERIAL_POINTS * Math.PI * 2) * .04, y: .5 + Math.sin(point / MATERIAL_POINTS * Math.PI * 2) * .04 })) }));
      mesh = createPigmentMesh(particles);
      pad = Math.ceil(Math.max(8, ...particles.flatMap(particle => particle.points.flatMap(point => [-point.x * width, (point.x - 1) * width, -point.y * height, (point.y - 1) * height]))) + 2);
      canvas.dataset.materialIds = mesh?.ids.join(',') ?? ''; canvas.dataset.materialCount = String(mesh?.ids.length ?? 0);
    }
    canvas.style.inset = 'auto'; canvas.style.left = `${-pad}px`; canvas.style.top = `${-pad}px`;
    canvas.style.width = `${width + pad * 2}px`; canvas.style.height = `${height + pad * 2}px`;
    canvas.width = Math.round((width + pad * 2) * dpr); canvas.height = Math.round((height + pad * 2) * dpr); refresh();
  }
  function draw(now: number) {
    if (!mesh || !sourceRect || !context || !width || !height || dead) return;
    canvas.dataset.frames = String(++frames);
    const staticView = reduced.matches || canvas.dataset.materialSource === 'static-fallback';
    const age = staticView ? MATERIAL_MORPH_MS : now - createdAt;
    const form = smooth((age - MATERIAL_STRETCH_START_MS) / (MATERIAL_MORPH_MS - MATERIAL_STRETCH_START_MS));
    const finish = finishedAt === null ? 0 : reduced.matches ? 1 : smooth((now - finishedAt) / 460);
    const box = root.getBoundingClientRect(), time = staticView || review ? 0 : Math.max(0, age - MATERIAL_MORPH_MS) / 1000;
    const pigments = mesh.frame(age, time, { x: (sourceRect.left - box.left) / width, y: (sourceRect.top - box.top) / height });
    canvas.dataset.morphProgress = String(form); canvas.dataset.materialOpacity = '1';
    const dpr = Math.min(devicePixelRatio || 1, 2); context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width + pad * 2, height + pad * 2); context.translate(pad, pad); context.save();
    const margin = pad * (1 - form); context.beginPath(); context.roundRect(-margin, -margin, width + margin * 2, height + margin * 2, 22 * form); context.clip();
    for (const particle of pigments) {
      const color = PAINT_COLORS[particle.c] ?? PAINT_COLORS[0], rgb = color.slice(1).match(/../g)?.map(value => parseInt(value, 16)) ?? [];
      context.fillStyle = finish ? `rgb(${rgb.map(value => Math.round(value + (255 - value) * finish)).join(',')})` : color;
      context.beginPath(); particle.points.forEach((point, index) => { if (!index) context.moveTo(point.x * width, point.y * height); else context.lineTo(point.x * width, point.y * height); });
      context.closePath(); context.fill(); if (form > 0) { context.strokeStyle = context.fillStyle; context.lineJoin = 'round'; context.lineWidth = .65 * form; context.stroke(); }
    }
    context.restore();
    if (review && form === 1 && !notified) { notified = true; queueMicrotask(() => { if (!dead) onReviewReady(); }); }
    if (finishedAt !== null && finish === 1) { root.classList.remove('m021-card-revealing'); destroy(); }
  }
  function stop() { cancelAnimationFrame(frame); frame = 0; }
  function tick(now: number) {
    frame = 0; if (now - lastDraw >= 1000 / 30 || now - createdAt < MATERIAL_MORPH_MS || finishedAt !== null) { draw(now); lastDraw = now; }
    if (!dead && !document.hidden && !reduced.matches && !settled) frame = requestAnimationFrame(tick);
  }
  function refresh() { stop(); lastDraw = -Infinity; if (!document.hidden) tick(performance.now()); }
  function visibility() { if (document.hidden) stop(); else refresh(); }
  const resize = new ResizeObserver(measure); resize.observe(root);
  document.addEventListener('visibilitychange', visibility); reduced.addEventListener('change', refresh);
  function destroy() { if (dead) return; dead = true; stop(); resize.disconnect(); document.removeEventListener('visibilitychange', visibility); reduced.removeEventListener('change', refresh); canvas.remove(); }
  measure();
  return {
    update(phase: string | null) { review = phase === 'review'; if (review) refresh(); },
    review() { settled = true; root.classList.add('m021-card-review'); canvas.classList.add('m021-card-pigment-review'); measure(); },
    complete() { finishedAt = performance.now(); root.classList.add('m021-card-revealing'); canvas.classList.add('m021-card-pigment-completing'); measure(); },
    destroy,
  };
}
