import { element } from './components.js';
import { PAINT_COLORS } from './m021-paint.js';
import { createPigmentMesh, MATERIAL_MORPH_MS, MATERIAL_POINTS, MATERIAL_STRETCH_START_MS } from './m021-pigment-mesh.js';
const clamp = x => Math.max(0,Math.min(1,x));
const smooth = x => { x=clamp(x);return x*x*(3-2*x); };

/** The original splash contours deform into this card; no texture crossfade. */
export function createM021PaintCard(item, splash, { onReviewReady = () => {} } = {}) {
  const root=element('article',{className:'m021-paint-card',testId:`paint-card-${item.id}`,tabindex:'-1'});
  root.dataset.recordId=item.id;root.dataset.pendingId=item.id;
  const canvas=element('canvas',{className:'m021-card-pigment','aria-hidden':'true'});
  const heading=element('span',{className:'m021-paint-card-number',text:`第 ${item.sequence} 条`});
  const label=element('p',{className:'m021-paint-card-label',role:'status'});
  root.append(canvas,heading,label);
  const ctx=canvas.getContext('2d'),reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let host=root,createdAt=performance.now(),finishedAt=null,frame=0,dead=false,review=false,reviewNotified=false,reviewSettled=false;
  let width=0,height=0,pad=0,frames=0,lastDraw=-Infinity,mesh,sourceRect;
  function measure(){
    if(dead||!host.isConnected)return;
    const r=host.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
    width=host.clientWidth;height=host.clientHeight;if(!width||!height)return;
    if(!mesh){
      sourceRect=r;
      let particles=(splash?.particles||[]).map(p=>({...p,points:p.points.map(q=>({x:(q.x+splash.bounds.left-r.left)/width,y:(q.y+splash.bounds.top-r.top)/height}))}));
      canvas.dataset.materialSource=particles.length?'splash':'static-fallback';
      if(!particles.length) particles=Array.from({length:9},(_,i)=>({id:`static:${i}`,c:i%3,major:true,points:Array.from({length:MATERIAL_POINTS},(_,j)=>({x:.5+Math.cos(j/MATERIAL_POINTS*Math.PI*2)*.04,y:.5+Math.sin(j/MATERIAL_POINTS*Math.PI*2)*.04}))}));
      mesh=createPigmentMesh(particles);
      pad=Math.ceil(Math.max(8,...particles.flatMap(p=>p.points.flatMap(q=>[-q.x*width,(q.x-1)*width,-q.y*height,(q.y-1)*height])))+2);
      canvas.dataset.materialIds=mesh.ids.join(',');canvas.dataset.materialCount=String(mesh.ids.length);
    }
    canvas.style.inset='auto';canvas.style.left=`${-pad}px`;canvas.style.top=`${-pad}px`;
    canvas.style.width=`${width+pad*2}px`;canvas.style.height=`${height+pad*2}px`;
    canvas.width=Math.round((width+pad*2)*dpr);canvas.height=Math.round((height+pad*2)*dpr);
    refresh();
  }
  function draw(now){
    if(!mesh||!width||!height||dead)return;
    canvas.dataset.frames=String(++frames);
    const staticView=reduced.matches||canvas.dataset.materialSource==='static-fallback';
    const age=staticView?MATERIAL_MORPH_MS:now-createdAt;
    const form=smooth((age-MATERIAL_STRETCH_START_MS)/(MATERIAL_MORPH_MS-MATERIAL_STRETCH_START_MS));
    const finish=finishedAt===null?0:reduced.matches?1:smooth((now-finishedAt)/460);
    const time=staticView||review?0:Math.max(0,age-MATERIAL_MORPH_MS)/1000;
    const r=host.getBoundingClientRect();
    const pigments=mesh.frame(age,time,{x:(sourceRect.left-r.left)/width,y:(sourceRect.top-r.top)/height});
    canvas.dataset.morphProgress=String(form);canvas.dataset.materialOpacity='1';
    const dpr=Math.min(devicePixelRatio||1,2);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width+pad*2,height+pad*2);ctx.translate(pad,pad);
    ctx.save();
    const margin=pad*(1-form);
    ctx.beginPath();ctx.roundRect(-margin,-margin,width+margin*2,height+margin*2,22*form);ctx.clip();
    // All original materials stay opaque and keep their own color during
    // gathering/stretching. Only the later ASR-success transition blends white.
    for(const p of pigments){
      const rgb=PAINT_COLORS[p.c].slice(1).match(/../g).map(v=>parseInt(v,16));
      ctx.fillStyle=finish?`rgb(${rgb.map(v=>Math.round(v+(255-v)*finish)).join(',')})`:PAINT_COLORS[p.c];
      ctx.beginPath();p.points.forEach((q,i)=>{if(i===0)ctx.moveTo(q.x*width,q.y*height);else ctx.lineTo(q.x*width,q.y*height);});ctx.closePath();ctx.fill();
      if(form>0){ctx.strokeStyle=ctx.fillStyle;ctx.lineJoin='round';ctx.lineWidth=.65*form;ctx.stroke();}
    }
    ctx.restore();
    if(review&&form===1&&!reviewNotified){reviewNotified=true;queueMicrotask(()=>{if(!dead)onReviewReady();});}
    if(finishedAt!==null&&finish===1){host.classList.remove('m021-card-revealing');destroy();}
  }
  function stop(){cancelAnimationFrame(frame);frame=0;}
  function tick(now){
    frame=0;
    if(now-lastDraw>=1000/30||now-createdAt<MATERIAL_MORPH_MS||finishedAt!==null){draw(now);lastDraw=now;}
    if(!dead&&!document.hidden&&!reduced.matches&&!reviewSettled)frame=requestAnimationFrame(tick);
  }
  function refresh(){stop();lastDraw=-Infinity;if(!document.hidden)tick(performance.now());}
  function visibility(){if(document.hidden)stop();else refresh();}
  const resize=new ResizeObserver(measure);resize.observe(root);
  document.addEventListener('visibilitychange',visibility);reduced.addEventListener('change',refresh);
  function update(next){
    review=next.paintPhase==='review';
    root.dataset.paintPhase=next.paintPhase;label.textContent=review?(next.reason.includes('25秒')?'已达25秒 · 待处理':'录音中断 · 待处理'):next.paintPhase==='saving'?'正在保存':'正在转写';
    root.setAttribute('aria-label',`第 ${next.sequence} 条，${label.textContent}`);
    if(!mesh&&root.isConnected)measure();
    else if(review)refresh();
  }
  function destroy(){if(dead)return;dead=true;stop();resize.disconnect();document.removeEventListener('visibilitychange',visibility);reduced.removeEventListener('change',refresh);canvas.remove();}
  update(item);
  return {root,update,destroy,reviewInto(target){
    // Form the abnormal card fully first. It keeps the source pigment as a
    // quiet backdrop; it never executes the successful-transcription whitening.
    host=target;reviewSettled=true;host.classList.add('m021-card-review');canvas.classList.add('m021-card-pigment-review');host.append(canvas);
    resize.disconnect();resize.observe(host);measure();
  },completeInto(target){
    host=target;finishedAt=performance.now();host.classList.add('m021-card-revealing');canvas.classList.add('m021-card-pigment-completing');host.append(canvas);
    resize.disconnect();resize.observe(host);measure();
  }};
}
