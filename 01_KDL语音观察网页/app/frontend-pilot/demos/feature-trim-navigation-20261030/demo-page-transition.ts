import {runPageTransition,type PageTransition} from '../../src/ui/motion/page-transition.ts';
export type {PageTransition};

// The shared visual clone copies live inputs but not select.selectedOptions.
// Mirror only the demo's selected attributes while it takes its two pictures.
// Keep the real selected values, and restore form defaults after the motion.
function reflectSelection(root?:HTMLElement){
 const fields=[...(root?.querySelectorAll('select')??[])].map(select=>({
  select,options:[...select.options],defaults:[...select.options].map(option=>option.defaultSelected),selected:[...select.options].map(option=>option.selected),
 }));
 for(const field of fields){field.options.forEach((option,i)=>option.defaultSelected=field.selected[i]!);field.options.forEach((option,i)=>option.selected=field.selected[i]!);}
 return()=>{for(const field of fields){const live=field.options.map(option=>option.selected);field.options.forEach((option,i)=>option.defaultSelected=field.defaults[i]!);field.options.forEach((option,i)=>option.selected=live[i]!);}};
}

export function transitionPage(source:HTMLElement|undefined,update:()=>unknown,direction:1|-1=1,target?:()=>HTMLElement|undefined):PageTransition{
 const cleanups=[reflectSelection(source)];const restore=()=>{while(cleanups.length)cleanups.pop()!();};
 const motion=runPageTransition({source,update,direction,page:signal=>{
  const page=target?.()??source;if(!signal.aborted)cleanups.push(reflectSelection(page));return page;
 }});
 return{finished:motion.finished.finally(restore),cancel(){motion.cancel();restore();}};
}
