import { nextTick } from 'vue';
import { cardOwner, setCardDock } from './scene.ts';
import { cardWorld } from './relocation.ts';
import type { CardWorld } from './relocation.ts';
import { cardMotion } from './types.ts';
import { hostCoordinates, resolveDialogHost } from '../ui/dialog/host.ts';
export interface CardDetailMotion { opening: Promise<unknown>; close(): Promise<unknown>; destroy(): void; layout(): void }
/** Vue supplies rotor/front/back and Teleport owns the source button. This
 * service only measures and animates; it creates no duplicate card or markup. */
export async function startCardDetail(options:{dialog:HTMLElement;rotor:HTMLElement;front:HTMLElement;back:HTMLElement;trigger:HTMLElement}):Promise<CardDetailMotion>{
  const{dialog,rotor,front,back,trigger}=options,owner=cardOwner(trigger);if(!owner)throw Error('STUDENT_CARD_OWNER_REQUIRED');
  const{entry}=owner,source=cardWorld(trigger),home=entry.home??entry.target,appearance=getComputedStyle(dialog),host=resolveDialogHost(dialog);
  function pose(value:CardWorld){
    const coordinates=hostCoordinates(host),left=(value.base.m41-coordinates.left)/coordinates.scaleX,top=(value.base.m42-coordinates.top)/coordinates.scaleY;
    const toHost=new DOMMatrix().scale(1/coordinates.scaleX,1/coordinates.scaleY).translate(-coordinates.left,-coordinates.top);
    const transform=new DOMMatrix().translate(-left,-top).multiply(toHost).multiply(value.matrix);
    return{left:left+'px',top:top+'px',width:value.width+'px',height:value.height+'px',transform:transform.toString()};
  }
  // Computed styles are live: capture the reading inset before the motion class
  // intentionally removes the outer dialog's padding and gap.
  const readingPadding=appearance.padding,readingGap=appearance.gap;
  function readingTarget(){
    const viewport=window.visualViewport,coordinates=hostCoordinates(host),phone=host.getBoundingClientRect();
    const visible={left:viewport?.offsetLeft??0,top:viewport?.offsetTop??0,right:(viewport?.offsetLeft??0)+(viewport?.width??innerWidth),bottom:(viewport?.offsetTop??0)+(viewport?.height??innerHeight)};
    const left=Math.max(visible.left,phone?.left??visible.left),top=Math.max(visible.top,phone?.top??visible.top),right=Math.min(visible.right,phone?.right??visible.right),bottom=Math.min(visible.bottom,phone?.bottom??visible.bottom);
    const width=Math.min(dialog.offsetWidth,Math.max(120,(right-left)/coordinates.scaleX-20)),height=Math.min(dialog.offsetHeight,Math.max(120,(bottom-top)/coordinates.scaleY-20));
    return {left:((left-coordinates.left)/coordinates.scaleX+((right-left)/coordinates.scaleX-width)/2)+'px',top:((top-coordinates.top)/coordinates.scaleY+((bottom-top)/coordinates.scaleY-height)/2)+'px',width:width+'px',height:height+'px',transform:'none'};
  }
  const target=readingTarget();
  entry.reserved=true;entry.locked=true;setCardDock(entry,front,'detail');await nextTick();
  dialog.classList.add('online-card-detail');Object.assign(dialog.style,target,{transformOrigin:'0 0'});
  Object.assign(back.style,{padding:readingPadding,gap:readingGap,width:target.width,height:target.height});rotor.style.transform='rotateY(180deg)';
  let effects:Animation[]=[],closing:Promise<unknown>|undefined,disposed=false,readingFlat=false;
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cancel=()=>{for(const effect of effects)effect.cancel();effects=[];};
  function readingPlane(){readingFlat=true;rotor.style.transform='none';rotor.style.transformStyle='flat';back.style.transform='none';back.style.backfaceVisibility='visible';back.style.setProperty('-webkit-backface-visibility','visible');front.style.visibility='hidden';dialog.dataset.detailReading='flat';}
  function flipPlane(){if(!readingFlat)return;readingFlat=false;rotor.style.transform='rotateY(180deg)';rotor.style.transformStyle='';back.style.transform='';back.style.backfaceVisibility='';back.style.removeProperty('-webkit-backface-visibility');front.style.visibility='';delete dialog.dataset.detailReading;}
  async function animate(node:HTMLElement,frames:Keyframe[],duration:number){if(reduced())return;const effect=node.animate(frames,{duration,easing:cardMotion.glide,fill:'both'});effects.push(effect);await effect.finished.catch(()=>{});}
  function resize(){if(closing||disposed)return;const saved=dialog.style.cssText;dialog.style.cssText='';dialog.classList.remove('online-card-detail');const next=readingTarget();dialog.classList.add('online-card-detail');dialog.style.cssText=saved;Object.assign(target,next);Object.assign(dialog.style,target);Object.assign(back.style,{width:target.width,height:target.height});}
  dialog.dataset.motionState='opening';
  const opening=Promise.all([animate(dialog,[pose(source),target],cardMotion.detailOpen),animate(rotor,[{transform:'rotateY(0deg)'},{transform:'rotateY(180deg)'}],cardMotion.detailOpen)]).then(()=>{if(disposed||closing)return;cancel();readingPlane();dialog.dataset.motionState='open';back.querySelector<HTMLElement>('[data-testid="online-materials-close"],[data-action="close-subject"]')?.focus({preventScroll:true});});
  window.addEventListener('resize',resize);
  window.visualViewport?.addEventListener('resize',resize);
  return{opening,layout:resize,close(){if(closing)return closing;flipPlane();const css=getComputedStyle(dialog),from={left:css.left,top:css.top,width:css.width,height:css.height,transform:css.transform},rotation=getComputedStyle(rotor).transform;
    const destination=entry.anchor?.isConnected?pose(cardWorld(entry.anchor)):pose(source);cancel();dialog.dataset.motionState='closing';back.inert=true;Object.assign(dialog.style,destination);rotor.style.transform='rotateY(0deg)';
    return closing=Promise.all([animate(dialog,[from,destination],cardMotion.detailClose),animate(rotor,[{transform:rotation},{transform:'rotateY(0deg)'}],cardMotion.detailClose)]);
  },destroy(){if(disposed)return;disposed=true;cancel();window.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('resize',resize);entry.style={};entry.locked=false;entry.reserved=false;setCardDock(entry,home?.isConnected?home:null,home?.isConnected?'fan':'parked');}};
}
