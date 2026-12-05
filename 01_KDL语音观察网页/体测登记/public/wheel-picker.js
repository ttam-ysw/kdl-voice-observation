import {projects,isSecondsProject,isClockProject,isDistanceProject} from './domain.js';
// Transform-based wheels: no scroll container, so the fixed page never moves.
export function createScoreWheels(host,onChange){
  let project='run1000',changed=false,locked=false,columns=[];
  const clamp=(n,max)=>Math.max(0,Math.min(max,n));
  function column(label,max,padded,value){
    const el=document.createElement('div');el.className='number-wheel';el.tabIndex=0;el.setAttribute('role','spinbutton');el.setAttribute('aria-label',label);el.setAttribute('aria-valuemin','0');el.setAttribute('aria-valuemax',String(max));
    const unit=document.createElement('span');unit.className='wheel-unit';unit.textContent=label;el.append(unit);
    const rows=Array.from({length:7},()=>{const row=document.createElement('span');row.className='wheel-number';row.setAttribute('aria-hidden','true');el.append(row);return row;});
    let position=value,selected=value,drag=null,frame=0;
    const height=()=>Math.max(20,el.clientHeight/5);
    function draw(){const center=Math.round(position);rows.forEach((row,i)=>{const n=center+i-3,d=n-position;row.textContent=n<0||n>max?'':padded?String(n).padStart(2,'0'):String(n);row.style.transform=`translateY(${d*height()}px) rotateX(${Math.max(-75,Math.min(75,d*23))}deg)`;row.style.opacity=String(Math.max(0,1-Math.abs(d)*.32));row.classList.toggle('selected',Math.abs(d)<.5);});el.setAttribute('aria-valuenow',String(selected));el.setAttribute('aria-valuetext',String(selected)+' '+label);}
    function stop(){cancelAnimationFrame(frame);frame=0;}
    function choose(n,animate=true){stop();selected=clamp(Math.round(n),max);changed=true;draw();const start=position,time=performance.now(),duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:230;onChange();function tick(now){const t=duration?Math.min(1,(now-time)/duration):1;position=start+(selected-start)*(1-Math.pow(1-t,3));draw();if(t<1)frame=requestAnimationFrame(tick);}if(animate)frame=requestAnimationFrame(tick);else{position=selected;draw();}}
    el.onpointerdown=e=>{if(locked||!e.isPrimary||e.button!==0)return;e.preventDefault();stop();el.setPointerCapture(e.pointerId);drag={id:e.pointerId,y:e.clientY,start:position,lastY:e.clientY,lastTime:performance.now(),velocity:0,moved:false};};
    el.onpointermove=e=>{if(!drag||e.pointerId!==drag.id)return;e.preventDefault();const now=performance.now(),dt=now-drag.lastTime;if(dt>0)drag.velocity=(drag.lastY-e.clientY)/height()/dt;drag.lastY=e.clientY;drag.lastTime=now;drag.moved ||=Math.abs(e.clientY-drag.y)>4;position=clamp(drag.start+(drag.y-e.clientY)/height(),max);draw();};
    function end(e,cancelled=false){if(!drag||e.pointerId!==drag.id)return;const d=drag;drag=null;if(el.hasPointerCapture(e.pointerId))el.releasePointerCapture(e.pointerId);const inertia=!cancelled&&performance.now()-d.lastTime<90?clamp(Math.abs(d.velocity)*120,8)*Math.sign(d.velocity):0;const tap=!cancelled&&!d.moved?Math.round((e.clientY-el.getBoundingClientRect().top-el.clientHeight/2)/height()):0;choose(position+(d.moved?inertia:tap));}
    el.onpointerup=e=>end(e);el.onpointercancel=e=>end(e,true);el.onlostpointercapture=e=>{if(drag)end(e,true);};
    el.onwheel=e=>{e.preventDefault();if(!locked&&!e.ctrlKey&&!e.metaKey)choose(selected+Math.sign(e.deltaY));};
    el.onkeydown=e=>{if(locked)return;const values={ArrowUp:selected-1,ArrowDown:selected+1,PageUp:selected-10,PageDown:selected+10,Home:0,End:max};if(e.key in values){e.preventDefault();choose(values[e.key]);}};
    host.append(el);const observer=new ResizeObserver(draw);observer.observe(el);draw();return {get value(){return selected;},stop(){stop();observer.disconnect();},lock(v){el.setAttribute('aria-disabled',String(v));el.tabIndex=v?-1:0;if(v){drag=null;stop();position=selected;draw();}}};
  }
  return {set(key,value){columns.forEach(c=>c.stop());host.replaceChildren();project=key;changed=false;const normal=Number.isFinite(value),n=normal?Math.round(isSecondsProject(key)?value*100:value):0;columns=isClockProject(key)?[column('分',Math.floor(projects[key].max/60),false,Math.floor(n/60)),column('秒',59,true,n%60)]:isDistanceProject(key)?[column('整数',Math.floor(projects[key].max/100),false,Math.floor(n/100)),column('小数',99,true,n%100)]:[column('秒',projects[key].max,false,Math.floor(n/100)),column('小数',99,true,n%100)];columns.forEach(c=>c.lock(locked));onChange();},get value(){if(columns.length<2)return 0;return isClockProject(project)?columns[0].value*60+columns[1].value:isDistanceProject(project)?columns[0].value*100+columns[1].value:Math.round(columns[0].value*100+columns[1].value)/100;},get changed(){return changed;},lock(v){locked=v;columns.forEach(c=>c.lock(v));}};
}
