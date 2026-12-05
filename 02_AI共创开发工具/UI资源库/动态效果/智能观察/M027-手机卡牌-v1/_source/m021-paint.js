import { splashContour } from './m021-pigment-mesh.js';
import { MIN_CAPTURE_MS } from './m021-capture-rules.js';
/** Presentation only. Never delays, starts or stops capture, storage or transcription. */
const COLORS = ['#248641', '#155eef', '#c93430'];
const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
// A quick initial press, followed by a slow loaded squeeze. Keep the full
// 800 ms gate; both the visible button and the pigment use this same curve.
const chargeProgress = ms => ms <= 280
  ? .76 * (1 - (1 - clamp(ms / 280)) ** 2)
  : .76 + .24 * smooth((ms - 280) / (MIN_CAPTURE_MS - 280));
// Reduce the settled paint footprint by one quarter in area, not button size.
const SPREAD_SCALE = Math.sqrt(.75);
// Continuous velocity: squeeze, pressure release, then a long viscous deceleration.
// These clocks belong only to decoration; the recording starts independently.
function jetTravel(ms) {
  const stops = [[0, 0, 0], [65, .18, .006], [170, .83, .0013], [520, 1, 0]];
  if (ms <= stops[0][0]) return 0;
  for (let i = 1; i < stops.length; i++) {
    const [a, y0, m0] = stops[i - 1], [b, y1, m1] = stops[i];
    if (ms > b) continue;
    const t = (ms - a) / (b - a), t2 = t * t, t3 = t2 * t;
    return clamp((2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * (b - a) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * (b - a) * m1);
  }
  return 1;
}

function droplets(seed) {
  let s = seed;
  const random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const drops = Array.from({ length: 33 }, (_, i) => {
    const major = i < 9, body = i >= 9 && i < 14, c = [0, 2, 1, 0, 1, 2, 1, 0, 2, 0, 2, 1][i % 12];
    const landing = [[.32,.60],[.64,.65],[.48,.55],[.16,.36],[.76,.40],[.45,.29],[.24,.80],[.62,.82],[.86,.73]][i];
    const rimPhase = random() * Math.PI * 2;
    const lobes = Array.from({length: 5 + Math.floor(random() * 5)}, () => ({ angle: random() * Math.PI * 2, rise: .16 + random() * .43, width: .09 + random() * .18 }));
    return { id: `${seed}:${i}`, c, major, body, x: major ? landing[0] + (random() - .5) * .055 : .07 + ((i * .381966 + random() * .12) % 1) * .86,
      height: major ? landing[1] + (random() - .5) * .06 : .37 + random() * .53,
      r: major ? 6 + random() * 7 : body ? 5 + random() * 4 : 1.8 + random() * 3.2,
      bend: (random() - .5) * 32, delay: random() * .13,
      phase: random() * Math.PI * 2, anchor: (random() - .5) * 42,
      aspect: 1.05 + random() * .35,
      rim: Array.from({length: 64}, (_, j) => {
        const a = j / 64 * Math.PI * 2;
        const bump = lobes.reduce((sum, lobe) => { const d = Math.atan2(Math.sin(a - lobe.angle), Math.cos(a - lobe.angle)); return sum + lobe.rise * Math.exp(-((d / lobe.width) ** 2)); }, 0);
        return .86 + Math.sin(a * 2 + rimPhase) * .12 + Math.cos(a * 3 - rimPhase) * .08 + Math.min(.7, bump);
      }) };
  });
  for (const c of [0, 1, 2]) {
    const same = drops.filter(p => p.c === c), total = same.reduce((n,p) => n + (p.major ? 1 : .08), 0);
    let edge = 0;
    for (const p of same) { p.poolStart = edge / total; edge += p.major ? 1 : .08; p.poolEnd = edge / total; }
  }
  return drops;
}

// Uneven rounded lobes spread into a flat stain; every outline has its own seed.
function splat(ctx, p, s, spread) {
  const points = s.rim.map((rim, i) => {
    const a = i / s.rim.length * Math.PI * 2 + s.phase, r = p.r * mix(1, rim, spread);
    return [p.x + Math.cos(a) * r * mix(1, s.aspect, spread), p.y + Math.sin(a) * r];
  });
  const last = points[points.length - 1];
  ctx.beginPath(); ctx.moveTo((last[0] + points[0][0]) / 2, (last[1] + points[0][1]) / 2);
  for (let i = 0; i < points.length; i++) {
    const b = points[i], c = points[(i + 1) % points.length];
    ctx.quadraticCurveTo(...b, (b[0] + c[0]) / 2, (b[1] + c[1]) / 2);
  }
  ctx.closePath(); ctx.fill();
}

/** Flat round head and a narrow elastic neck, attached to a broad foot. */
function tongue(ctx, from, to, radius, base, bend = 0) {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  if (length < radius * 1.5) { ctx.beginPath(); ctx.arc(to.x, to.y, Math.max(.1, radius), 0, Math.PI * 2); ctx.fill(); return; }
  const ux = dx / length, uy = dy / length, nx = -uy, ny = ux;
  const p = (a, b) => [from.x + ux * a + nx * b, from.y + uy * a + ny * b];
  ctx.beginPath(); ctx.moveTo(...p(0, -base));
  ctx.bezierCurveTo(...p(length * .17, -base + bend * .5), ...p(length * .34, bend - .7), ...p(length * .52, bend - .7));
  ctx.bezierCurveTo(...p(length * .72, bend - .6), ...p(length - radius * 1.3, -radius * .1), ...p(length - radius * .28, -radius));
  ctx.bezierCurveTo(...p(length + radius * .45, -radius * 1.04), ...p(length + radius, -radius * .5), ...p(length + radius, 0));
  ctx.bezierCurveTo(...p(length + radius, radius * .62), ...p(length + radius * .2, radius * 1.08), ...p(length - radius * .3, radius));
  ctx.bezierCurveTo(...p(length - radius * 1.4, radius * .1), ...p(length * .72, bend + .6), ...p(length * .52, bend + .7));
  ctx.bezierCurveTo(...p(length * .34, bend + .7), ...p(length * .17, base + bend * .5), ...p(0, base));
  ctx.quadraticCurveTo(...p(-base * .6, 0), ...p(0, -base)); ctx.fill();
}

export function createM021Paint(root, button, { saveDurationMs = 420 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'm021-paint-canvas'; canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.testid = 'paint-canvas'; root.prepend(canvas); root.dataset.paint = 'true';
  const ctx = canvas.getContext('2d'), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let phase = 'unprepared', phaseAt = 0, flightAt = 0, frame = 0, alive = true, seed = 91, specs = droplets(seed);
  let width = 0, height = 0, top = 0, cardHeight = 72, pressX = .5, pressY = .5, returnFrom = [], lastPositions = [], frames = 0;
  let squeeze = 0, returnSqueeze = 0, overflowAt = -Infinity, cancelledGather = 0, shortCancel = false;
  let lastParticles = [], returnParticles = [], cancelParticles = [], cancellationTimer, cancellationResolve;
  function measure() {
    if (!alive) return;
    width = root.clientWidth; height = canvas.clientHeight;
    top = button.offsetTop + height - root.clientHeight; cardHeight = button.offsetHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * dpr)); canvas.height = Math.max(1, Math.round(height * dpr));
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0); draw(performance.now());
  }
  function position(s, i, now) {
    const age = now - flightAt - MIN_CAPTURE_MS, t = jetTravel((age * 1.15 - s.delay * 120) / (1 + s.delay));
    const spread = s.major ? smooth((age - 180 - s.delay * 180) / 180) : 0;
    const origin = pressX * width + s.anchor;
    return { x: mix(origin, width / 2 + (s.x - .5) * width * SPREAD_SCALE, t) + Math.sin(t * Math.PI) * s.bend,
      y: top + 6 - Math.max(12, top - 12) * s.height * t * SPREAD_SCALE,
      r: s.r * clamp(width / 365, .67, 1.15) * Math.min(1, top / 120) * t * (1 + 1.35 * spread) * SPREAD_SCALE, spread, c: s.c, major: s.major, i };
  }
  function buttonPaint(fill, dent = 0, ripple = 0) {
    ctx.save(); ctx.beginPath(); ctx.roundRect(0, top, width, cardHeight, Math.min(22, cardHeight / 2)); ctx.clip();
    ctx.fillStyle = '#fff'; ctx.fillRect(0, top, width, cardHeight);
    if (fill > 0) {
      // One liquid surface masks all three colors, avoiding seams or white gaps.
      ctx.beginPath();
      for (let x = 0; x <= width + 3; x += 3) {
        const xx = Math.min(x, width), depression = dent * Math.exp(-(((xx / width - pressX) / .15) ** 2));
        const y = top + cardHeight * (1 - fill) + depression + Math.sin(xx / width * Math.PI * 3) * ripple;
        if (x === 0) ctx.moveTo(xx, y); else ctx.lineTo(xx, y);
      }
      ctx.lineTo(width, top + cardHeight); ctx.lineTo(0, top + cardHeight); ctx.closePath(); ctx.clip();
      ctx.fillStyle = COLORS[2]; ctx.fillRect(0, top, width, cardHeight);
      for (const c of [1, 0]) {
        const x = width * (c + 1) / 3, a = Math.min(width * .028, cardHeight * .18) * (c === 0 ? 1 : -1);
        ctx.fillStyle = COLORS[c]; ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(x, top);
        ctx.bezierCurveTo(x + a * 1.4, top + cardHeight * .17, x + a * 1.4, top + cardHeight * .33, x, top + cardHeight * .5);
        ctx.bezierCurveTo(x - a * 1.4, top + cardHeight * .67, x - a * 1.4, top + cardHeight * .83, x, top + cardHeight);
        ctx.lineTo(0, top + cardHeight); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }
  // The very same 33 pieces tile the three wavy reservoir strips. This also
  // supplies real source contours when release occurs exactly at 800 ms.
  function reservoir(s, gather) {
    const radius = Math.min(22, cardHeight / 2), outletX = pressX * width;
    const warp = (u, v) => {
      const y = v * cardHeight;
      const inset = y < radius ? radius - Math.sqrt(Math.max(0, radius ** 2 - (radius-y) ** 2)) : y > cardHeight-radius ? radius - Math.sqrt(Math.max(0, radius ** 2 - (y-cardHeight+radius) ** 2)) : 0;
      const seam = c => c === 0 ? 0 : c === 3 ? width : width*c/3 + Math.sin(v*Math.PI*2)*Math.min(width*.028,cardHeight*.18)*(c===1?1:-1);
      const x = clamp(mix(seam(s.c), seam(s.c+1), u), inset, width-inset);
      const horizontal = (x-width/2)/(width/2), vertical = v*2-1;
      const roundX = horizontal*Math.sqrt(Math.max(0,1-vertical*vertical/2));
      const roundY = vertical*Math.sqrt(Math.max(0,1-horizontal*horizontal/2));
      return { x:mix(x,outletX+roundX*(8+Math.min(28,width*.08)*smooth(v/.7)),gather),
        y:mix(top+y,top+24+roundY*22,gather) };
    };
    return Array.from({length:256},(_,j)=>{
      const side=Math.floor(j/64),t=(j%64)/64;
      return side===0?warp(t,s.poolStart):side===1?warp(1,mix(s.poolStart,s.poolEnd,t)):side===2?warp(1-t,s.poolEnd):warp(0,mix(s.poolEnd,s.poolStart,t));
    });
  }
  function fillContour(points, c) {
    ctx.fillStyle=COLORS[c];ctx.beginPath();points.forEach((p,j)=>j?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.fill();
    // Cover raster seams between neighboring pieces of the same strip.
    ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=.8;ctx.stroke();
  }
  function draw(now) {
    if (!alive || !ctx || !width || !cardHeight) return;
    frames++; canvas.dataset.frames = String(frames);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const age = now - phaseAt, airborne = phase === 'recording', returning = phase === 'saving', cancelling = phase === 'cancelled';
    const heldAge = Math.max(0, now-flightAt), jetAge = heldAge-MIN_CAPTURE_MS;
    const gathering = chargeProgress(heldAge);
    const progress = returning ? .95 * (1 - Math.exp(-age / (saveDurationMs / 3))) : 0;
    squeeze = reduced.matches ? 0 : airborne ? gathering * (1-smooth(jetAge/260)) : returning ? returnSqueeze*(1-smooth(age/180)) : cancelling && shortCancel ? returnSqueeze*(1-smooth(age/240))-.06*Math.sin(clamp((age-150)/210)*Math.PI) : 0;
    const scaleX = 1 - .42 * squeeze, scaleY = 1 - .32 * squeeze;
    // Deform only the painted face and its border. The button and cancel bounds
    // keep their original geometry, including when a finger moves near an edge.
    root.style.setProperty('--m021-paint-sx', String(scaleX));
    root.style.setProperty('--m021-paint-sy', String(scaleY));
    root.style.setProperty('--m021-paint-ix', String(1 / scaleX));
    root.style.setProperty('--m021-paint-iy', String(1 / scaleY));
    root.style.setProperty('--m021-paint-ox', `${pressX * 100}%`);
    root.style.setProperty('--m021-paint-oy', `${pressY * 100}%`);
    ctx.translate(pressX * width, top + pressY * cardHeight);
    ctx.scale(scaleX, scaleY);
    ctx.translate(-pressX * width, -top - pressY * cardHeight);
    canvas.dataset.motion = cancelling ? shortCancel ? 'rebound' : 'cancel-refill' : returning ? 'refilling' : airborne ? jetAge<0 ? 'gathering' : 'splash' : phase;
    canvas.dataset.splashStarted = String(airborne && jetAge>=0 && !reduced.matches);
    canvas.dataset.gatherProgress = String(airborne ? gathering : 0);
    if (!['ready', 'starting', 'recording', 'saving', 'cancelled'].includes(phase)) return;
    if (phase === 'ready') {
      buttonPaint(1); lastPositions = []; lastParticles = [];
      const burst = (now - overflowAt) / 300;
      if (!reduced.matches && burst >= 0 && burst < 1) for (let i = 0; i < 12; i++) {
        const x = width * (.1 + i / 12 * .8), lift = Math.sin(burst * Math.PI) * (8 + i % 3 * 3);
        ctx.save(); ctx.globalAlpha = 1 - burst; ctx.fillStyle = COLORS[Math.floor(i / 4)]; ctx.beginPath(); ctx.arc(x, top - lift, 1.6 + i % 2, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
      return;
    }
    if (phase === 'starting') { buttonPaint(1, reduced.matches ? 0 : 12); return; }
    if (cancelling) {
      lastPositions=[];lastParticles=[];
      if (shortCancel && !reduced.matches) {
        buttonPaint(0);const gather=cancelledGather*(1-smooth(age/300));
        for(const s of specs)fillContour(reservoir(s,gather),s.c);
      } else if (!reduced.matches && cancelParticles.length) {
        // Keep the actual airborne contours: return the same material to its
        // reservoir instead of clearing it and revealing a separate refill.
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        buttonPaint(0);
        const travel = smooth(age / 420);
        for (const [i, particle] of cancelParticles.entries()) {
          const target = reservoir(specs[i], 0);
          const center = points => points.reduce((a, p) => ({ x: a.x + p.x / points.length, y: a.y + p.y / points.length }), { x: 0, y: 0 });
          const from = center(particle.points), to = center(target), blend = smooth((age - 140) / 280);
          const x = mix(from.x, to.x, travel), y = mix(from.y, to.y, travel), shrink = 1 - .6 * travel;
          fillContour(particle.points.map((p, j) => ({ x: x + mix((p.x - from.x) * shrink, target[j].x - to.x, blend),
            y: y + mix((p.y - from.y) * shrink, target[j].y - to.y, blend) })), particle.c);
        }
        canvas.dataset.cancelProgress = String(travel);
        canvas.dataset.cancelMaterials = String(cancelParticles.length);
      } else buttonPaint(reduced.matches ? 1 : smooth(age/420));
      return;
    }
    if (reduced.matches) { buttonPaint(returning ? .18 : 0); lastPositions = []; lastParticles=[]; return; }
    canvas.dataset.returnProgress = String(Math.round(progress * 1000) / 1000);
    // The upper pigment has moved to its own observation card. Refill this
    // control independently; only the adapter's ready event can complete it.
    if (returning) { buttonPaint(.94 * smooth(progress / .95), 0, 2 * (1 - progress)); return; }
    buttonPaint(0);
    const sourceX = pressX * width;
    const positions = specs.map((s, i) => position(s, i, now));
    const particles = specs.map((s,i) => {
      const from=reservoir(s,gathering),to=splashContour(positions[i],s),travel=smooth(jetAge/150);
      return {id:s.id,c:s.c,major:s.major,points:from.map((p,j)=>({x:mix(p.x,to[j].x,travel),y:mix(p.y,to[j].y,travel)}))};
    });
    // Before 800 ms all material stays inside the button. The gathered source
    // contours then flow directly into droplets, including at the boundary.
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i], p = positions[i];
      ctx.fillStyle = COLORS[s.c];
      if (jetAge>=0 && p.r>=.15) {
        const detach = smooth((jetAge - 140 - s.delay * 100) / 130);
        if (detach < 1) {
          ctx.save(); ctx.globalAlpha = 1 - detach;
          if (s.major) tongue(ctx, { x: mix(sourceX + s.anchor, p.x, detach), y: mix(top + 5, p.y + p.r * 2, detach) }, p, p.r, (2.5 + p.r * .18) * (1 - detach), s.bend * (1 - detach));
          else if (s.body || i % 3 === 0) tongue(ctx, { x: p.x - s.bend * .3, y: p.y + p.r * 4 }, p, p.r, .2, s.bend * .12);
          ctx.restore();
        }
      }
      fillContour(particles[i].points,s.c);
    }
    lastPositions = positions;
    lastParticles = particles.map(p=>({...p,points:p.points.map(q=>({x:pressX*width+(q.x-pressX*width)*scaleX,y:top+pressY*cardHeight+(q.y-top-pressY*cardHeight)*scaleY}))}));
  }
  function stop() { cancelAnimationFrame(frame); frame = 0; canvas.dataset.animating = 'false'; }
  function tick(now) {
    frame = 0; draw(now);
    if (alive && !document.hidden && !reduced.matches && (phase === 'saving' || phase === 'cancelled' && now-phaseAt<420 || phase === 'recording' && now - flightAt < MIN_CAPTURE_MS+620 || phase === 'ready' && now - overflowAt < 300)) { frame = requestAnimationFrame(tick); canvas.dataset.animating = 'true'; }
    else canvas.dataset.animating = 'false';
  }
  function refresh() { stop(); if (!document.hidden) tick(performance.now()); }
  const resize = new ResizeObserver(measure); resize.observe(root); resize.observe(button);
  const visibility = () => { if (document.hidden) stop(); else refresh(); };
  document.addEventListener('visibilitychange', visibility); reduced.addEventListener('change', refresh);
  function contact(clientX, clientY) {
    const r = button.getBoundingClientRect();
    pressX = clamp(Number.isFinite(clientX) ? (clientX - r.left) / r.width : .5, .02, .98);
    pressY = clamp(Number.isFinite(clientY) ? (clientY - r.top) / r.height : .5, .02, .98);
    canvas.dataset.pressX = String(pressX); canvas.dataset.pressY = String(pressY);
  }
  return {
    press(clientX, clientY) { contact(clientX, clientY); specs = droplets(++seed); canvas.dataset.materialIds = specs.map(s=>s.id).join(','); },
    move(clientX, clientY) { if (phase === 'starting' || phase === 'recording' && performance.now() - flightAt < MIN_CAPTURE_MS) contact(clientX, clientY); },
    snapshot() {
      const positions = phase === 'saving' ? returnFrom : lastPositions;
      return { positions: positions.map(p=>({...p})), specs, bounds: canvas.getBoundingClientRect().toJSON(), width, top,
        particles: (phase==='saving'?returnParticles:lastParticles).map(p=>({...p,points:p.points.map(q=>({...q}))})) };
    },
    settleCancellation() {
      if(reduced.matches)return Promise.resolve();
      return new Promise(resolve=>{cancellationResolve=resolve;cancellationTimer=setTimeout(()=>{cancellationResolve=null;resolve();},shortCancel?360:420);});
    },
    setPhase(next, capture = {}) {
      if (!alive || next === phase) return;
      if (next === 'saving') { returnFrom = lastPositions.map(p => ({ ...p })); returnParticles=lastParticles; returnSqueeze = squeeze; }
      if (next === 'cancelled') { shortCancel=capture.elapsed<MIN_CAPTURE_MS;cancelledGather=chargeProgress(capture.elapsed);returnSqueeze=squeeze;cancelParticles=lastParticles.map(p=>({...p,points:p.points.map(q=>({...q}))})); }
      if (next === 'ready' && phase === 'saving') overflowAt = performance.now();
      else if (next !== 'ready') overflowAt = -Infinity;
      phase = next; phaseAt = performance.now(); if (next === 'recording') flightAt = Number.isFinite(capture.startedAt)?capture.startedAt:phaseAt;
      refresh();
    },
    destroy() { alive = false; stop(); clearTimeout(cancellationTimer);cancellationResolve?.(); resize.disconnect(); document.removeEventListener('visibilitychange', visibility); reduced.removeEventListener('change', refresh); canvas.remove(); }
  };
}
export { COLORS as PAINT_COLORS, splat as drawPaintSplat };
