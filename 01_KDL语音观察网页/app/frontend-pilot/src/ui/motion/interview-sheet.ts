import {hostCoordinates} from '../dialog/host.ts';
import type {DialogMotion,DialogMotionContext} from '../dialog/types.ts';
/** Bottom sheet geometry only; KdlDialog/Reka retain dismissal and focus. */
export function createInterviewSheet({panel,body,overlay,host}:DialogMotionContext):DialogMotion {
  const preference=matchMedia('(prefers-reduced-motion: reduce)');let effects:Animation[]=[],disposed=false;
  function cancel(){effects.forEach(a=>a.cancel());effects=[];}
  function layout(){
    if(disposed)return;cancel();const c=hostCoordinates(host),v=visualViewport;
    const left=Math.max(0,((v?.offsetLeft??0)-c.left)/c.scaleX),top=Math.max(0,((v?.offsetTop??0)-c.top)/c.scaleY);
    const bottom=Math.min(c.height,((v?.offsetTop??0)+(v?.height??innerHeight)-c.top)/c.scaleY);
    const right=Math.min(c.width,((v?.offsetLeft??0)+(v?.width??innerWidth)-c.left)/c.scaleX);
    const width=Math.max(120,right-left),height=Math.max(80,bottom-top-38);
    Object.assign(panel.style,{left:left+'px',top:'auto',bottom:Math.max(0,c.height-bottom)+'px',width:width+'px',height:'auto',maxHeight:height+'px',borderRadius:'24px 24px 0 0',padding:'0'});
    Object.assign(body.style,{width:'100%',height:'auto',maxHeight:height+'px',display:'flex',flexDirection:'column'});
  }
  function move(out=false){cancel();if(preference.matches||document.hidden||!panel.animate)return Promise.resolve();
    const options={duration:out?240:340,easing:'cubic-bezier(.22,.75,.22,1)'};
    effects=[panel.animate(out?[{transform:'translateY(0)'},{transform:'translateY(100%)'}]:[{transform:'translateY(70px)',opacity:.65},{transform:'translateY(0)',opacity:1}],options),overlay.animate(out?[{opacity:1},{opacity:0}]:[{opacity:0},{opacity:1}],options)];
    return Promise.all(effects.map(a=>a.finished.catch(()=>{}))).then(()=>{});
  }
  const onVisibility=()=>{if(document.hidden)cancel();};const onPreference=()=>{if(preference.matches)cancel();};
  layout();const opening=move();window.addEventListener('resize',layout);visualViewport?.addEventListener('resize',layout);visualViewport?.addEventListener('scroll',layout);document.addEventListener('visibilitychange',onVisibility);preference.addEventListener('change',onPreference);
  return {opening,layout,close(){return move(true);},reopen(){layout();return move();},destroy(){disposed=true;cancel();window.removeEventListener('resize',layout);visualViewport?.removeEventListener('resize',layout);visualViewport?.removeEventListener('scroll',layout);document.removeEventListener('visibilitychange',onVisibility);preference.removeEventListener('change',onPreference);}};
}
