// Continuous gradient and spring motion adapted from frozen M027 mobile v1.
export function createDirectionSlider({id,value:initialValue,title,onChange=()=>{}}) {
const directions=['reverse','neutral','support'];let initialized=false;
const container=document.createElement('div');container.className='fusion-direction';
container.innerHTML='<div class="direction"><div class="rail"><span class="tick">反</span><span class="tick">中</span><span class="tick">正</span><button type="button" class="thumb" role="slider" aria-valuemin="-1" aria-valuemax="1"><span></span></button></div></div><label class="fusion-unable"><input type="checkbox"><span>无法评价</span></label>';
const root=container.querySelector('.direction');root.dataset.initial=String(Math.max(0,directions.indexOf(initialValue))-1);
if(initialValue==='not_evaluable')root.dataset.initial='0';
const slider=container.querySelector('.thumb');slider.id=id;slider.dataset.testid=id;slider.dataset.motion='none';slider.setAttribute('aria-label',title+' · 教师判断');
container.querySelector('input').dataset.testid=id+'-unavailable';
const COLORS=[[201,52,48],[21,94,239],[36,134,65]];
const WORDS=['反','中','正'],LABELS=['反向','中性','正向'];
const clamp=(n,lo=0,hi=1)=>Math.min(hi,Math.max(lo,n));
function colorAt(p){const i=p<=.5?0:1,t=clamp((p-i*.5)*2);return COLORS[i].map((v,c)=>Math.round(v+(COLORS[i+1][c]-v)*t));}
 const rail=root.querySelector('.rail'),thumb=root.querySelector('.thumb'),label=thumb.firstElementChild,checkbox=container.querySelector('input');
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let value=Number(root.dataset.initial),p=(value+1)/2,target=p,velocity=0,scale=1,targetScale=1,scaleVelocity=0,held=false,pointer=null,offset=0,raf=0,last=0,disabled=false,previousP=p,lift=0,liftVelocity=0,tickCount=0,lastTick=-1;
 const tickArmed=[true,true,true],tickPositions=[0,.5,1];
 const travel=()=>Math.max(1,rail.clientWidth-thumb.offsetWidth-8);
 function paint(){const rgb=colorAt(clamp(p));root.style.setProperty('--thumb-color',`rgb(${rgb.join(' ')})`);thumb.style.transform=`translateX(${p*travel()}px) translateY(${lift}px) scale(${scale})`;const index=Math.round(clamp(p)*2);label.textContent=WORDS[index];root.dataset.position=p.toFixed(4);root.dataset.scale=scale.toFixed(4);root.dataset.color=rgb.join(',');root.dataset.lift=lift.toFixed(3);}
 function frame(time){const dt=Math.min((time-last)/1000||1/60,1/30);last=time;for(let step=0;step<4;step++){const d=dt/4;if(!held){velocity+=(410*(target-p)-31*velocity)*d;p+=velocity*d;}scaleVelocity+=(520*(targetScale-scale)-27*scaleVelocity)*d;scale+=scaleVelocity*d;liftVelocity+=(-720*lift-28*liftVelocity)*d;lift=clamp(lift+liftVelocity*d,-9,3);}paint();if(Math.abs(target-p)<.00008&&Math.abs(velocity)<.001&&Math.abs(targetScale-scale)<.00015&&Math.abs(scaleVelocity)<.002&&Math.abs(lift)<.015&&Math.abs(liftVelocity)<.1){if(!held)p=target;scale=targetScale;lift=liftVelocity=0;paint();raf=0;}else raf=requestAnimationFrame(frame);}
 function wake(){if(reduced.matches){p=target;scale=1;velocity=scaleVelocity=lift=liftVelocity=0;paint();return;}if(!raf){last=performance.now();raf=requestAnimationFrame(frame);}}
 function bump(index){if(reduced.matches||disabled)return;lastTick=index;tickCount++;root.dataset.tickCount=String(tickCount);root.dataset.tick=WORDS[index];liftVelocity=Math.min(liftVelocity,-210);wake();}
 function position(next){const previous=p;p=target=next;for(const [i,tick]of tickPositions.entries()){if(Math.abs(previous-tick)>.06)tickArmed[i]=true;if(tickArmed[i]&&((previous<tick&&next>=tick)||(previous>tick&&next<=tick))){tickArmed[i]=false;bump(i);}}paint();}
 function commit(next,feedback=false){const old=value;value=clamp(next,-1,1);target=(value+1)/2;thumb.setAttribute('aria-valuenow',String(value));thumb.setAttribute('aria-valuetext',LABELS[value+1]);root.dataset.value=String(value);if(initialized)onChange(disabled?'not_evaluable':directions[value+1],disabled?'无法评价':LABELS[value+1]);if(feedback&&value!==old)bump(value+1);wake();}
 function fromPointer(event){const box=rail.getBoundingClientRect();return clamp((event.clientX-box.left-4-thumb.offsetWidth/2-offset)/travel());}
 rail.addEventListener('pointerdown',event=>{if(disabled||pointer!==null||!event.isPrimary||event.button!==0)return;event.preventDefault();thumb.focus({preventScroll:true});pointer=event.pointerId;rail.setPointerCapture(pointer);held=true;previousP=target;velocity=0;lastTick=-1;tickPositions.forEach((tick,i)=>tickArmed[i]=Math.abs(p-tick)>.02);const box=rail.getBoundingClientRect();offset=event.target.closest('.thumb')?event.clientX-(box.left+4+p*travel()+thumb.offsetWidth/2):0;if(!event.target.closest('.thumb'))position(fromPointer(event));targetScale=1.14;thumb.classList.add('is-held');paint();wake();});
 rail.addEventListener('pointermove',event=>{if(pointer!==event.pointerId||!held)return;position(fromPointer(event));});
 function release(event,cancel=false){if(pointer!==event.pointerId)return;held=false;pointer=null;targetScale=1;thumb.classList.remove('is-held');if(rail.hasPointerCapture(event.pointerId))rail.releasePointerCapture(event.pointerId);const index=Math.round((cancel?previousP:p)*2);if(!cancel&&lastTick!==index&&Math.abs(p-index/2)>.015)bump(index);commit(index-1);}
 rail.addEventListener('pointerup',event=>release(event));rail.addEventListener('pointercancel',event=>release(event,true));rail.addEventListener('lostpointercapture',event=>{if(pointer===event.pointerId)release(event,true);});
 thumb.addEventListener('keydown',event=>{if(disabled)return;const next=event.key==='ArrowLeft'||event.key==='ArrowDown'?value-1:event.key==='ArrowRight'||event.key==='ArrowUp'?value+1:event.key==='Home'?-1:event.key==='End'?1:null;if(next!==null){event.preventDefault();commit(next,true);}});
 checkbox.addEventListener('change',()=>{disabled=checkbox.checked;root.classList.toggle('is-disabled',disabled);thumb.disabled=disabled;thumb.setAttribute('aria-disabled',String(disabled));if(pointer!==null)release({pointerId:pointer},true);paint();if(initialized)onChange(disabled?'not_evaluable':directions[value+1],disabled?'无法评价':LABELS[value+1]);});
 const observer=new ResizeObserver(paint);observer.observe(rail);commit(value);initialized=true;checkbox.checked=initialValue==='not_evaluable';checkbox.dispatchEvent(new Event('change'));
 container.dispose=()=>{cancelAnimationFrame(raf);observer.disconnect();};

return container;
}
