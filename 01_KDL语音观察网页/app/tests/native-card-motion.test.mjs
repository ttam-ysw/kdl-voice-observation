import test from 'node:test';
import assert from 'node:assert/strict';
import { fanGeometry, requestedPage } from '../frontend-pilot/src/cards/geometry.ts';
import { createWaveQueue } from '../frontend-pilot/src/cards/wave.ts';

test('fan selection envelopes stay inside phone widths with the original angle and layer order',()=>{
  for(const width of[288,358,398])for(let count=1;count<=5;count++){
    const w=width<300?92:100,h=width<300?154:162,poses=fanGeometry({width,height:260,cardWidth:w,cardHeight:h,count});
    assert.equal(poses.length,count);assert.deepEqual(poses.map(p=>p.layer),Array.from({length:count},(_,i)=>i));
    for(const p of poses)for(const pull of[0,-32,-40])for(const[x,y]of[[0,0],[w,0],[0,h],[w,h]]){
      const a=p.angle*Math.PI/180,dx=x-w/2,dy=y-h*.9+pull;
      const left=p.left+w/2+dx*Math.cos(a)-dy*Math.sin(a),top=p.top+h*.9+dx*Math.sin(a)+dy*Math.cos(a);
      assert.ok(left>=-1e-8&&left<=width+1e-8,`width ${width} count ${count} left ${left}`);assert.ok(top>=-1e-8&&top<=260+1e-8);
    }
  }
  assert.deepEqual(fanGeometry({width:358,height:260,cardWidth:100,cardHeight:162,count:5}).map(p=>p.angle),[-12,-6,0,6,12]);
  assert.throws(()=>fanGeometry({width:100,height:100,cardWidth:0,cardHeight:100,count:1}),/DIMENSIONS/);
});
test('page requests use the last requested target rather than the unfinished visible page',()=>{
  let target=0;for(const delta of[1,1,-1,1,-1,-1,1])target=requestedPage(target,delta,3);assert.equal(target,1);
  assert.equal(requestedPage(0,-1,3),0);assert.equal(requestedPage(2,1,3),2);assert.equal(requestedPage(1,1,2),0);
});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){const plays=[],settled=[],failures=[];let reduce=false;
  const queue=createWaveQueue({items:[0,1,2,3,4],now:()=>100,reduced:()=>reduce,busy(){},settled:p=>settled.push(p),failed:e=>failures.push(e),play(item,request){let resolve;const playback={item,request,rates:[],cancelled:false,finished:new Promise(done=>{resolve=done;}),finish(){resolve();},updateRate(rate){this.rates.push(rate);},cancel(){this.cancelled=true;resolve();}};plays.push(playback);return playback;}});
  return{queue,plays,settled,failures,reduce(){reduce=true;}};
}
test('three rapid clicks retain three per-card waves, stagger and a single final settlement',async()=>{
  const s=setup();s.queue.enqueue(1);const first=[...s.plays];s.queue.enqueue(0,-1);s.queue.enqueue(1);
  assert.equal(s.plays.length,5);assert.ok(first.every(p=>!p.cancelled));assert.deepEqual(first.map(p=>p.request.at),[440,355,270,185,100]);
  for(let wave=0;wave<3;wave++){for(const item of s.plays.slice(wave*5,wave*5+5))item.finish();await tick();if(wave<2)assert.equal(s.settled.length,0);}
  for(let item=0;item<5;item++)assert.deepEqual(s.plays.filter(p=>p.item===item).map(p=>p.request.page),[1,0,1]);
  assert.deepEqual(s.settled,[1]);assert.deepEqual(s.failures,[]);assert.equal(s.queue.active,false);
});
test('burst acceleration is bounded and cancellation fences late wave completions',async()=>{
  const s=setup();for(let i=0;i<50;i++)s.queue.enqueue(i%2);assert.ok(s.plays.every(p=>Math.max(...p.rates)===6));
  s.queue.cancel();await tick();assert.equal(s.queue.active,false);assert.deepEqual(s.settled,[]);s.queue.enqueue(2);
  for(const p of s.plays.slice(-5))p.finish();await tick();assert.deepEqual(s.settled,[2]);
});
test('reducing motion settles the latest target and cancels every active physical slot',async()=>{
  const s=setup();s.queue.enqueue(1);s.reduce();s.queue.enqueue(0,-1);await tick();assert.deepEqual(s.settled,[0]);assert.equal(s.plays.length,5);assert.ok(s.plays.every(p=>p.cancelled));
});
