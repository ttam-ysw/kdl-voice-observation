// A fixed set of pigment contours persists from splash through the marbled card.
// No replacement texture, opacity crossfade, particle creation or deletion.
export const MATERIAL_MORPH_MS = 1000;
export const MATERIAL_GATHER_MS = 360;
export const MATERIAL_STRETCH_START_MS = 180;
export const MATERIAL_POINTS = 256;
const clamp = x => Math.max(0, Math.min(1, x));
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const mix = (a, b, t) => a + (b - a) * t;

export function splashContour(p, spec) {
  if (!spec.major) return Array.from({length: MATERIAL_POINTS}, (_, i) => {
    const angle = i / MATERIAL_POINTS * Math.PI * 2;
    return {x: p.x + Math.cos(angle) * p.r, y: p.y + Math.sin(angle) * p.r};
  });
  const controls = spec.rim.map((rim, i) => {
    const a = i / spec.rim.length * Math.PI * 2 + spec.phase;
    const r = p.r * mix(1, rim, p.spread);
    return {x: p.x + Math.cos(a) * r * mix(1, spec.aspect, p.spread), y: p.y + Math.sin(a) * r};
  });
  const points = [];
  for (let i = 0; i < controls.length; i++) {
    const before = controls[(i + controls.length - 1) % controls.length], b = controls[i], after = controls[(i + 1) % controls.length];
    const a = {x: (before.x + b.x) / 2, y: (before.y + b.y) / 2}, c = {x: (after.x + b.x) / 2, y: (after.y + b.y) / 2};
    for (let j = 0; j < 4; j++) {
      const t = j / 4;
      points.push({x: (1-t)**2*a.x+2*(1-t)*t*b.x+t*t*c.x, y: (1-t)**2*a.y+2*(1-t)*t*b.y+t*t*c.y});
    }
  }
  return points;
}

// Integrate a bounded circulation field. Its normal velocity is zero on every
// edge, so neighbouring strips keep shared edges and cover the same rectangle.
function velocity(x, y) {
  const p = Math.PI, sx = Math.sin(p*x), sy = Math.sin(p*y), cx = Math.cos(p*x), cy = Math.cos(p*y);
  return {x: sx*cy + .55*Math.sin(2*p*x)*cy + .22*sx*Math.cos(2*p*y)*2,
    y: -cx*sy - 1.1*Math.cos(2*p*x)*sy - .22*cx*Math.sin(2*p*y)};
}
function foldStages(x, y) {
  const stages=[{x,y}];
  for (let i = 0; i < 32; i++) {
    const dt = .035, a = velocity(x,y), b = velocity(clamp(x+a.x*dt/2),clamp(y+a.y*dt/2));
    x = clamp(x+b.x*dt); y = clamp(y+b.y*dt);
    if(i%2===1)stages.push({x,y});
  }
  return stages;
}
const center = points => points.reduce((a,p)=>({x:a.x+p.x/points.length,y:a.y+p.y/points.length}),{x:0,y:0});

export function createPigmentMesh(particles) {
  if (!particles.length) return null;
  // Every large splat retains a broad stream; small droplets join neighbouring
  // streams of their own color without losing their own contour or identity.
  const majors = particles.filter(p=>p.major), groups = (majors.length ? majors : particles).map(p=>[p]);
  for (const p of particles) if (!groups.some(g=>g[0]===p)) {
    const matching = groups.filter(g=>g[0].c===p.c);
    const group = (matching.length ? matching : groups).reduce((a,b)=>a.length<=b.length?a:b);
    group.push(p);
  }
  const ordered = groups.flat(), weight = p=>p.major ? 1 : .1;
  const total = ordered.reduce((sum,p)=>sum+weight(p),0); let level = 0;
  const bands = new Map(), half=MATERIAL_POINTS/2;
  const edge=level=>Array.from({length:half},(_,i)=>foldStages(i/(half-1),level));
  let previous=edge(0);
  for (const p of ordered) {
    level += weight(p)/total;
    const next=edge(level);
    bands.set(p.id,[...previous,...next.slice().reverse()]);previous=next;
  }
  const material = particles.map(p=>{
    const sourceCenter = center(p.points), target = bands.get(p.id), initialTarget=target.map(stages=>stages[0]),targetCenter = center(initialTarget);
    const desired = Math.atan2(initialTarget[0].y-targetCenter.y,initialTarget[0].x-targetCenter.x);
    let shift = 0, best = Infinity;
    p.points.forEach((q,i)=>{const a=Math.atan2(q.y-sourceCenter.y,q.x-sourceCenter.x)-desired,d=Math.abs(Math.atan2(Math.sin(a),Math.cos(a)));if(d<best){best=d;shift=i;}});
    const source = p.points.map((_,i)=>p.points[(i+shift)%p.points.length]);
    return {id:p.id,c:p.c,source,target,sourceCenter};
  });
  return {
    ids: material.map(p=>p.id),
    frame(age, time=0, originShift={x:0,y:0}) {
      const gather = smooth(age/MATERIAL_GATHER_MS), stretch = smooth((age-MATERIAL_STRETCH_START_MS)/(MATERIAL_MORPH_MS-MATERIAL_STRETCH_START_MS));
      const fold=smooth((stretch-.7)/.3)*16,step=Math.min(15,Math.floor(fold)),fraction=fold-step;
      return material.map(p=>({id:p.id,c:p.c,alpha:1,points:p.source.map((a,i)=>{
        const source = {x:a.x+originShift.x,y:a.y+originShift.y};
        const compact = {x:.5+(p.sourceCenter.x+originShift.x-.5)*.46+(a.x-p.sourceCenter.x)*.94, y:.48+(p.sourceCenter.y+originShift.y-.48)*.4+(a.y-p.sourceCenter.y)*.94};
        const stages=p.target[i],a0=stages[step],b0=stages[step+1];
        const b={x:mix(a0.x,b0.x,fraction),y:mix(a0.y,b0.y,fraction)};
        // Slow bounded shears continue the very same ribbons after formation.
        const x=b.x+.075*Math.sin(Math.PI*b.x)*Math.sin(2*Math.PI*b.y+time*.3)*Math.sin(time*.26);
        const y=b.y+.07*Math.sin(Math.PI*b.y)*Math.sin(2*Math.PI*x+time*.23)*Math.sin(time*.21);
        return {x:mix(mix(source.x,compact.x,gather),x,stretch),y:mix(mix(source.y,compact.y,gather),y,stretch)};
      })}));
    }
  };
}
