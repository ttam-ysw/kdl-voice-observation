import { motionTokens } from './interaction-tokens.js';

// Capture before switching the page. Only visible, identity-matched card faces fly.
// Cards on the other side of the deck or outside the horizontal viewport settle
// directly in their slots; they must never borrow another player's card face.
export function capturePlayerCards(root, ids) {
  return ids.flatMap(id=>{
    const node=[...root.querySelectorAll('.subject-card[data-subject]')].find(n=>n.dataset.subject===id&&!n.closest('[hidden]'));
    if(!node)return [];
    const box=node.getBoundingClientRect(),clip=node.parentElement.getBoundingClientRect();
    if(!box.width||box.right<=clip.left||box.left>=clip.right)return [];
    const face=node.querySelector('.card-face[aria-hidden="false"]')||node;
    const clone=face.cloneNode(true);
    const originals=[face,...face.querySelectorAll('*')],copies=[clone,...clone.querySelectorAll('*')];
    originals.forEach((n,i)=>{
      const style=getComputedStyle(n);
      for(const key of style)copies[i].style.setProperty(key,style.getPropertyValue(key));
      copies[i].removeAttribute('id');copies[i].removeAttribute('data-testid');
    });
    const matrix=new DOMMatrixReadOnly(getComputedStyle(node).transform);
    return [{id,clone,box,width:node.offsetWidth,height:node.offsetHeight,angle:Math.atan2(matrix.b,matrix.a)*180/Math.PI}];
  });
}

export function flyPlayerCards({host,sources,destination,reduced=false}) {
  const flights=[],targets=[],animations=[];
  let finished=false;
  function finish(){
    if(finished)return;finished=true;
    animations.forEach(a=>a.cancel());flights.forEach(n=>n.remove());targets.forEach(n=>n.style.visibility='');
    window.removeEventListener('resize',finish);window.visualViewport?.removeEventListener('resize',finish);
    host.dataset.playerTransition='settled';
  }
  host.dataset.playerTransition='moving';
  if(reduced){finish();return {finished:Promise.resolve(),cancel:finish};}
  try{
    for(const source of sources){
      const target=[...destination.querySelectorAll('[data-player]')].find(n=>n.dataset.player===source.id);
      if(!target)continue;
      const to=target.getBoundingClientRect(),from=source.box;if(!to.width)continue;
      const frame=document.createElement('div');frame.className='observation-player-flight';frame.setAttribute('aria-hidden','true');frame.inert=true;
      frame.dataset.player=source.id;
      Object.assign(frame.style,{left:(from.x+from.width/2-source.width/2)+'px',top:(from.y+from.height/2-source.height/2)+'px',width:source.width+'px',height:source.height+'px'});
      Object.assign(source.clone.style,{position:'absolute',inset:'0',width:'100%',height:'100%',margin:'0',transform:'none',visibility:'visible',opacity:'1',transition:'none',boxSizing:'border-box'});
      frame.append(source.clone);host.append(frame);flights.push(frame);targets.push(target);target.style.visibility='hidden';
      const x=to.x+to.width/2-(from.x+from.width/2),y=to.y+to.height/2-(from.y+from.height/2);
      animations.push(frame.animate([
        {transform:`translate(0px,0px) rotate(${source.angle}deg) scale(1,1)`},
        {transform:`translate(${x}px,${y}px) rotate(0deg) scale(${to.width/source.width},${to.height/source.height})`}
      ],{duration:720,easing:motionTokens.glide,fill:'both'}));
      const caption=source.clone.querySelector('em');if(caption)animations.push(caption.animate([{opacity:1},{opacity:0}],{duration:450,fill:'both'}));
    }
    window.addEventListener('resize',finish);window.visualViewport?.addEventListener('resize',finish);
    return {finished:Promise.all(animations.map(a=>a.finished.catch(()=>{}))).finally(finish),cancel:finish};
  }catch{finish();return {finished:Promise.resolve(),cancel:finish};}
}
