import test from 'node:test';
import assert from 'node:assert/strict';
import {createPigmentMesh,MATERIAL_MORPH_MS,MATERIAL_POINTS,MATERIAL_GATHER_MS,MATERIAL_STRETCH_START_MS} from '../frontend/m021-pigment-mesh.js';
const particles=Array.from({length:33},(_,i)=>({id:`batch:${i}`,c:[0,2,1,0,1,2,1,0,2][i%9],major:i<9,
  points:Array.from({length:MATERIAL_POINTS},(_,j)=>{const a=j/MATERIAL_POINTS*Math.PI*2,r=i<9?.045:.01;return{x:.14+i%6*.13+Math.cos(a)*r,y:.2+Math.floor(i/6)*.1+Math.sin(a)*r};})}));
const mesh=createPigmentMesh(particles);
const area=p=>Math.abs(p.reduce((sum,q,i)=>{const next=p[(i+1)%p.length];return sum+q.x*next.y-next.x*q.y;},0)/2);
test('handoff starts at exactly the source contours, allowing cyclic vertex indexing',()=>{
  for(const p of mesh.frame(0)){const original=particles.find(q=>q.id===p.id);assert.equal(p.c,original.c);for(const v of p.points)assert.ok(original.points.some(q=>Math.hypot(q.x-v.x,q.y-v.y)<1e-12));}
});
test('every source pigment stays opaque, colored and present throughout gathering and stretching',()=>{
  for(let t=0;t<=MATERIAL_MORPH_MS;t+=10){const frame=mesh.frame(t);assert.deepEqual(frame.map(p=>p.id),particles.map(p=>p.id));for(const p of frame){assert.equal(p.alpha,1);assert.equal(p.c,particles.find(q=>q.id===p.id).c);assert.equal(p.points.length,MATERIAL_POINTS);assert.ok(area(p.points)>1e-8);}}
});
test('vertices do not jump at gather/stretch endpoints or when mixing starts',()=>{
  for(const t of [1,...[MATERIAL_STRETCH_START_MS,MATERIAL_GATHER_MS,MATERIAL_MORPH_MS].flatMap(t=>[t-1,t,t+1])]){const a=mesh.frame(t-1,Math.max(0,t-1-MATERIAL_MORPH_MS)/1000),b=mesh.frame(t,Math.max(0,t-MATERIAL_MORPH_MS)/1000);for(let i=0;i<a.length;i++)for(let j=0;j<MATERIAL_POINTS;j++)assert.ok(Math.hypot(a[i].points[j].x-b[i].points[j].x,a[i].points[j].y-b[i].points[j].y)<.01);}
});
test('final ribbons tile the card and remain bounded during mixing',()=>{
  const final=mesh.frame(MATERIAL_MORPH_MS);
  assert.ok(Math.abs(final.reduce((sum,p)=>sum+area(p.points),0)-1)<.01);
  for(const time of [0,1,5,60])for(const p of mesh.frame(MATERIAL_MORPH_MS,time))for(const q of p.points)assert.ok(q.x>=-1e-10&&q.x<=1+1e-10&&q.y>=-1e-10&&q.y<=1+1e-10);
});
