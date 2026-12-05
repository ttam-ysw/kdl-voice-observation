/* Visual feedback only. No data, device or network ownership. */
(function(){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const running=new Set();
  const ease='cubic-bezier(.22,.75,.22,1)';
  function animate(el,frames,duration=280,done){
    if(!el||reduced.matches||document.hidden||!el.animate){done?.();return;}
    const a=el.animate(frames,{duration,easing:ease});running.add(a);
    const finish=()=>{running.delete(a);done?.();};
    a.finished.then(finish,finish);return a;
  }
  function clean(){running.forEach(a=>a.cancel());running.clear();document.querySelectorAll('.motion-ghost').forEach(el=>el.remove());}
  function ghost(node){
    const clone=node.cloneNode(true);clone.classList.add('motion-ghost');clone.inert=true;clone.setAttribute('aria-hidden','true');
    [clone,...clone.querySelectorAll('*')].forEach(el=>{el.removeAttribute('id');el.removeAttribute('data-action');el.removeAttribute('data-turn');el.removeAttribute('data-group');});
    clone.querySelectorAll('button,input,select,textarea').forEach(el=>el.disabled=true);
    return clone;
  }
  function before(){
    clean();const screen=document.querySelector('#demo-app > .screen');if(!screen)return null;
    const sheet=screen.querySelector('.sheet-backdrop');
    return {view:screen.dataset.view,modal:screen.dataset.modal,phase:screen.dataset.phase,scroll:screen.querySelector('.screen-content')?.scrollTop||0,sheetScroll:sheet?.querySelector('.sheet-body')?.scrollTop||0,groups:new Set([...screen.querySelectorAll('.talk')].map(el=>el.dataset.group)),screen:ghost(screen),sheet:sheet?ghost(sheet):null};
  }
  function after(previous,screen){
    if(!previous||reduced.matches||document.hidden)return;
    const nextModal=screen.dataset.modal;
    if(previous.view!==screen.dataset.view){
      const depth={list:0,capture:1,archive:2,recovery:2};
      const direction=depth[screen.dataset.view]>=depth[previous.view]?1:-1;
      const old=previous.screen;old.querySelector('.sheet-backdrop')?.remove();
      document.querySelector('#demo-app').append(old);
      const area=old.querySelector('.screen-content');if(area)area.scrollTop=previous.scroll;
      animate(old,[{opacity:1,transform:'translateX(0)'},{opacity:0,transform:`translateX(${-direction*28}px)`}],260,()=>old.remove());
      animate(screen,[{opacity:.45,transform:`translateX(${direction*35}px)`},{opacity:1,transform:'translateX(0)'}],320);
    }else if(previous.modal&&!nextModal&&previous.sheet){
      const old=previous.sheet;screen.append(old);
      old.querySelector('.sheet-body').scrollTop=previous.sheetScroll;
      animate(old,[{opacity:1},{opacity:0}],240,()=>old.remove());
      animate(old.querySelector('.sheet'),[{transform:'translateY(0)'},{transform:'translateY(100%)'}],240);
    }
    if(previous.view===screen.dataset.view&&!nextModal){screen.querySelectorAll('.talk').forEach(el=>{if(!previous.groups.has(el.dataset.group))arrival(el);});}
    if(nextModal&&previous.modal!==nextModal){
      const backdrop=screen.querySelector('.sheet-backdrop:not(.motion-ghost)');
      animate(backdrop,[{backgroundColor:'#20333800'},{backgroundColor:'#20333832'}],260);
      animate(backdrop?.querySelector('.sheet'),[{transform:'translateY(70px)',opacity:.65},{transform:'translateY(0)',opacity:1}],340);
    }else if(previous.phase!==screen.dataset.phase&&previous.view===screen.dataset.view&&!nextModal){
      animate(screen.querySelector('.status-row'),[{opacity:.55},{opacity:1}],220);
      animate(screen.querySelector('.button-row'),[{transform:'translateY(3px)',opacity:.7},{transform:'translateY(0)',opacity:1}],220);
    }
  }
  function arrival(el){animate(el,[{opacity:0,transform:'translateY(9px)'},{opacity:1,transform:'translateY(0)'}],320);}
  reduced.addEventListener('change',()=>{if(reduced.matches)clean();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clean();});
  window.addEventListener('pagehide',clean);
  window.DemoMotion={before,after,arrival};
})();
