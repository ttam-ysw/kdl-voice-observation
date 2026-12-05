export function installFixedScreen(onResize=()=>{}){
  const root=document.documentElement;let previousSize='';
  function resize(){const v=window.visualViewport,height=v?.height||innerHeight,size=innerWidth+':'+height;root.style.setProperty('--app-height',height+'px');root.style.setProperty('--app-top',(v?.offsetTop||0)+'px');root.dataset.keyboard=String(!!document.activeElement?.matches('input:not([readonly])')&&height<Math.max(screen.height,innerHeight)*.65);if(size!==previousSize){previousSize=size;onResize();}}
  const prevent=e=>{if(e.cancelable)e.preventDefault();};
  for(const type of ['touchmove','wheel'])document.addEventListener(type,e=>{const list=e.target.closest?.('[data-scroll-region]');if(list&&!e.ctrlKey&&!e.metaKey&&(!e.touches||e.touches.length===1))return;prevent(e);},{passive:false});
  for(const type of ['gesturestart','gesturechange','dblclick'])document.addEventListener(type,prevent,{passive:false});
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&['+','-','=','0'].includes(e.key))prevent(e);});
  window.visualViewport?.addEventListener('resize',resize);window.visualViewport?.addEventListener('scroll',resize);window.addEventListener('resize',resize);document.addEventListener('focusin',resize);document.addEventListener('focusout',resize);resize();
}
