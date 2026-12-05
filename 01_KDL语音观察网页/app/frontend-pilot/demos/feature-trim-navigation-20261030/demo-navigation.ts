import {nextTick} from 'vue';
import {transitionPage,type PageTransition} from './demo-page-transition.ts';

type ViewState<T>={scroll:number[];details:boolean[];focus?:string;ui?:T};
/** Demo-only view restoration; business data remains owned by the existing stores. */
export function createDemoNavigation<T>(options:{element:()=>HTMLElement|undefined;key:()=>string;active:()=>boolean;storage:()=>string;capture?:()=>T;restore?:(state:T|undefined)=>void;focus?:()=>void}){
 const caches=new Map<string,Record<string,ViewState<T>>>();let motion:PageTransition|undefined,generation=0;
 const cache=()=>{const key=options.storage();if(!caches.has(key)){try{caches.set(key,JSON.parse(sessionStorage.getItem(key)||'{}'));}catch{caches.set(key,{});}}return caches.get(key)!;};
 const regions=(el:HTMLElement)=>[...el.querySelectorAll<HTMLElement>('[data-kdl-ui="scroll"],.full-scroll,.conversation-scroll')];
 function remember(){const el=options.element();if(!el||!options.active())return;const focused=document.activeElement as HTMLElement|null;const testId=focused&&el.contains(focused)?focused.getAttribute('data-testid'):null;
  cache()[options.key()]={scroll:regions(el).map(r=>r.scrollTop),details:[...el.querySelectorAll('details')].map(d=>d.open),focus:testId??undefined,ui:options.capture?.()};
  try{sessionStorage.setItem(options.storage(),JSON.stringify(cache()));}catch{/* View restoration must not block saved business data. */}
 }
 async function restore(focus=false){const saved=cache()[options.key()];await nextTick();options.restore?.(saved?.ui);await nextTick();const el=options.element();if(!el)return;
  if(saved){el.querySelectorAll('details').forEach((d,i)=>{d.open=saved.details[i]??false;});regions(el).forEach((r,i)=>{r.scrollTop=saved.scroll[i]??0;});}
  else regions(el).forEach(r=>{r.scrollTop=0;});
  if(focus&&options.active()&&!document.activeElement?.closest('[data-kdl-ui="dialog"]')){const target=saved?.focus?el.querySelector<HTMLElement>('[data-testid="'+CSS.escape(saved.focus)+'"]'):null;if(target?.getClientRects().length&&!target.closest('[inert]'))target.focus({preventScroll:true});else options.focus?.();}
 }
 async function go(update:()=>void|Promise<void>,direction:1|-1=1){remember();motion?.cancel();const current=++generation;let failure:unknown;const change=async()=>{try{await update();}catch(error){failure=error;}await restore();};
  if(options.active()){const own=motion=transitionPage(options.element(),change,direction);await own.finished;if(motion===own)motion=undefined;}else await change();
  if(current===generation)await restore(true);if(failure)throw failure;
 }
 function cancel(){generation++;motion?.cancel();motion=undefined;}
 const onHide=()=>remember();window.addEventListener('pagehide',onHide);
 return{go,remember,restore,cancel,dispose(){remember();cancel();window.removeEventListener('pagehide',onHide);}};
}
