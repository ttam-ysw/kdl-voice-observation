import { createCardWave } from './card-wave.js';
import { revealTask } from './screen-motion.js';
import { motionTokens as originalMotion } from './interaction-tokens.js';
import { createFusionWorkspace } from './fusion-workspace.js';
import { openFusionRecordDetail } from './fusion-record-detail.js';
import { openFusionProcessing } from './fusion-processing-panel.js';
import { openFusionCoverage } from './fusion-coverage-panel.js';
import { capturePlayerCards, flyPlayerCards } from './fusion-player-transition.js';

// M027 mobile v1 presentation; every record and write uses real controllers.
export function createFusionCardPortal({ account, candidateRoster, candidateTones = {}, classes: storedClasses,
  persist, createController, openController, prepareMicrophone, onSettings, onMessages, noticeText, mount,
  onlineState = null, onOpenOnline, onRefreshOnline, initialClassId, onBrowseClasses, onRecordDetail, onProgress, onReview }) {
const host=mount||document.querySelector('#app');
host.innerHTML='<div class="m027-card-portal"><p class="service-notice" role="status"></p><main class="phone-shell"><section class="view active" data-view="workbench" data-testid="workbench"></section><section class="view observe-live" data-view="observe"></section><dialog id="subject-panel" aria-label="对象观察记录"><div class="subject-scene"><div class="subject-flipper"><div class="subject-front" aria-hidden="true"></div><div class="subject-back"><section class="records-panel"></section></div></div></div></dialog><dialog id="panel"><div class="panel-content"></div></dialog><div id="toast" role="status" aria-live="polite"></div></main></div>';
const portal=host.firstElementChild, $=s=>portal.querySelector(s), $$=s=>[...portal.querySelectorAll(s)];
$('.service-notice').textContent=noticeText || '';
$('.service-notice').hidden=!noticeText;
const reduced=matchMedia('(prefers-reduced-motion: reduce)'),ease=originalMotion.land,glide=originalMotion.glide;
const CANDIDATE_LIMIT=10,PAGE_SIZE=5,subjects=[];
const tones=new Map(Object.entries(candidateTones)),palette=['green','blue','red'];
let toneBag=[];
function subjectFor(name){
 let s=subjects.find(x=>x.name===name);if(s)return s;
 if(!palette.includes(tones.get(name))){
  if(!toneBag.length){toneBag=[...palette];for(let i=toneBag.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[toneBag[i],toneBag[j]]=[toneBag[j],toneBag[i]];}}
  tones.set(name,toneBag.pop());
 }
 const numbered=name.match(/^([绿蓝红])?(?:队)?\s*0*(\d+)(?:号)?$/u);
 const corner=numbered?(numbered[1]?numbered[1]+Number(numbered[2]):Number(numbered[2])+'号'):name;
 s={id:'subject-'+subjects.length,name,tone:tones.get(name),corner,number:name.replace(/^[蓝红绿](?:队)?\s*/,'')||name};subjects.push(s);return s;
}
const candidateIds=candidateRoster.map(name=>subjectFor(name).id);
const classes=storedClasses.map((c,i)=>({...c,origin:c,name:c.title,short:c.title.slice(0,8),tone:c.tone||['green','blue','red'][i%3],selected:new Set(c.selected.map(name=>subjectFor(name).id)),records:[]})).sort((a,b)=>(Date.parse(a.createdAt)||0)-(Date.parse(b.createdAt)||0));
const label=s=>s==='draft'?'准备中':s==='ongoing'?'进行中':'已结束';
let classId=initialClassId??classes.at(-1)?.id,view='workbench',reviewSubject,entryTicket=0,flipTicket=0,toastTimer=0,busy=false,subjectPanel=null,workspace=null,detail=null,processing=null,coverage=null,playerFlight=null,destroyed=false,saveQueue=Promise.resolve();
const current=()=>classes.find(c=>c.id===classId),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const subjectName=id=>subjects.find(x=>x.id===id)?.name||id;
function toast(text){clearTimeout(toastTimer);$('#toast').textContent=text;$('#toast').classList.add('visible');toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),4200);}
function animate(node,keyframes,options={}){if(reduced.matches)return Promise.resolve();const{retain=false,...timing}=options;const a=node.animate(keyframes,{duration:480,easing:ease,fill:'both',...timing});return a.finished.catch(()=>{}).then(()=>{if(!retain)a.cancel();});}
function setView(next){view=next;for(const node of $$('.view'))node.classList.toggle('active',node.dataset.view===next);portal.dataset.view=next;}
function card(s,mode='select',count=0){return '<button type="button" class="subject-card tone-'+s.tone+'" data-subject="'+s.id+'" data-mode="'+mode+'" aria-label="'+esc(subjectName(s.id))+'，查看观察"><small class="card-corner">'+esc(s.corner)+'</small><strong>'+esc(s.number)+'</strong><em>'+count+' 条观察</em></button>';}
function syncClasses(){for(const c of classes){const state=c.origin.controller?.snapshot()||c.origin.summary;c.status=state?(state.ended?'ended':'ongoing'):'draft';c.progress=state?.progress||null;c.records=(state?.records||[]).map(r=>({...r,rawText:r.editedText??r.rawText,subjects:(r.subjectNames||[]).map(name=>subjectFor(name).id),confirmed:r.judgments?.length>0&&r.judgments.every(j=>j.accepted)}));}}
function save(){const value={candidates:candidateIds.map(subjectName),candidateTones:Object.fromEntries(tones),classes:classes.map(c=>{c.origin.selected=[...c.selected].map(subjectName);c.origin.tone=c.tone;const{controller,summary,...row}=c.origin;return row;})};const task=saveQueue.then(()=>persist(value));saveQueue=task.catch(()=>{});return task;}
async function withWork(fn){if(busy)return;busy=true;try{return await fn();}catch(e){toast(e.message||'操作未完成，原记录已保留。');}finally{busy=false;}}
let workbenchMode=initialClassId?'classroom':'classes';
function renderClassrooms(){
 const tabs=$('.classrooms');if(!tabs)return;
 // Remote summaries are presentation only: save() continues to serialize local classes.
 const online=[...(onlineState?.classes||[])].sort((a,b)=>Number(b.visibility==='public')-Number(a.visibility==='public')
   ||(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0)||a.id.localeCompare(b.id));
 const rows=[...online.map(c=>({id:c.id,title:c.title,source:'online',status:({open:'开放中',closing:'收尾中',closed:'已结束'})[c.status]||c.status,
   detail:c.joined?'已加入':c.canJoin?'可加入':'仅受邀'})),...classes.map(c=>({id:c.id,title:c.name,source:'local',status:label(c.status),detail:'本机保存'}))];
 const keys=new Set(rows.map(c=>c.source+':'+c.id));
 for(const node of [...tabs.children])if(!keys.has(node.dataset.classKey))node.remove();
 rows.forEach((row,index)=>{
  let node=[...tabs.children].find(n=>n.dataset.classKey===row.source+':'+row.id);
  if(!node){node=document.createElement('button');node.type='button';node.dataset.classKey=row.source+':'+row.id;node.dataset.classSource=row.source;
   if(row.source==='online'){node.dataset.onlineClass=row.id;node.dataset.testid='online-card-'+row.id;}else node.dataset.class=row.id;
   node.innerHTML='<span class="class-card-source"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+(row.source==='online'
    ?'<path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 17a4 4 0 0 1 6 0"/><circle cx="12" cy="20" r=".7"/>'
    :'<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/>')+'</svg><span></span></span><strong></strong><small></small>';
  }
  const active=row.source==='local'&&classId===row.id;
  node.className='class-card tone-'+(row.source==='online'?'green':'red')+(active?' active':'');
  node.disabled=row.source==='online'&&!!onlineState?.loading;
  if(row.source==='local')node.setAttribute('aria-pressed',String(active));
  node.querySelector('.class-card-source span').textContent=row.source==='online'?'在线课堂':'本地课堂';
  node.querySelector('strong').textContent=row.title;node.title=row.title;
  node.querySelector('small').textContent=row.status+' · '+row.detail;
  node.setAttribute('aria-label',`${row.title}，${row.source==='online'?'在线课堂':'本地课堂'}，${row.status}，${row.detail}`);
  if(tabs.children[index]!==node)tabs.insertBefore(node,tabs.children[index]||null);
 });
 let status=$('.classrooms-status');
 if(!status){status=document.createElement('div');status.className='classrooms-status';status.innerHTML='<span class="class-page-status" role="status"></span><button type="button" data-action="refresh-online">刷新</button><span class="class-refresh-state" role="status"></span>';tabs.after(status);}
 status.hidden=false;status.querySelector('.class-refresh-state').textContent=onlineState?.error?'在线课堂暂未更新，请联网后刷新。':onlineState?.loading&&!online.length?'正在读取在线课堂…':!online.length?'暂时没有可见的在线课堂。':'在线课堂已更新';
 status.querySelector('.class-refresh-state').hidden=!!online.length&&!onlineState?.error;
 status.querySelector('[data-action="refresh-online"]').disabled=!!onlineState?.loading;
 [...tabs.children].forEach(node=>{node.hidden=false;});tabs.tabIndex=0;
 status.querySelector('.class-page-status').textContent=rows.length+' 节课堂';
 if(onBrowseClasses){tabs.hidden=true;status.hidden=true;}
}
function renderWorkbench({forceCandidates=false}={}){
 syncClasses(); portal.dataset.workbenchMode=workbenchMode; const c=current(),root=$('.view[data-view="workbench"]'),isDraft=!c||c.status==='draft',changed=new Set();
 if(!root.querySelector('.brand'))root.innerHTML='<header class="brand"><img src="./assets/kdl-logo-hd.png" alt="KDL"><div><h1>智能工作台</h1><p>课堂观察 · 随手记录</p></div><button class="standard class-list-toggle" data-action="toggle-class-list">切换课堂</button></header><div class="work-actions"><button class="standard" data-action="create">＋ 创建</button><button class="standard" data-action="objects">对象</button></div><div class="classrooms"></div><header class="class-heading"><div><h2></h2><span></span></div><p></p></header><div class="candidate-toolbar"><span class="candidate-range" role="status" aria-live="polite"></span><button class="standard manage-candidates" data-action="objects">对象</button><button class="flip-candidates" data-action="flip-candidates" aria-controls="candidate-deck"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 7a8 8 0 0 0-13-1L3 9m0-5v5h5m-3 8a8 8 0 0 0 13 1l3-3m0 5v-5h-5"/></svg><span>翻转</span></button></div><div class="deck" id="candidate-deck" aria-label="候选对象卡牌"></div><footer class="start-area"><p class="selection-label"></p><button class="go" data-action="go">GO!</button><small>准备好后，开始观察</small></footer><div class="review-deck" hidden></div><p class="review-caption" hidden>点开一张牌，查看与这个对象相关的记录</p><footer class="review-footer" hidden><button class="standard primary" data-action="continue">继续观察</button><button class="standard" data-action="export">导出账本与原音</button><div class="coverage-entry-row"><button type="button" class="review-caption processing-entry" data-action="progress">查看处理进度</button><button type="button" class="coverage-entry" data-action="coverage">观察回顾</button></div></footer>';
 const text=(node,value)=>{if(node.textContent!==value){node.textContent=value;changed.add(node);}};
 const show=(node,visible)=>{if(node.hidden===visible){node.hidden=!visible;if(visible)changed.add(node);}};
 renderClassrooms();
 if(!c){root.querySelector('.class-heading h2').textContent='创建你的第一节课';for(const n of root.querySelectorAll('.candidate-toolbar,.deck,.start-area,.review-deck,.review-footer,:scope>.review-caption'))n.hidden=true;return{changed,deal:false};}
 text(root.querySelector('.class-heading h2'),c.name);text(root.querySelector('.class-heading span'),label(c.status));text(root.querySelector('.class-heading p'),isDraft?'选择本节课要观察的对象':c.records.filter(r=>!r.revoked).length+' 条观察 · 按对象回看与复核');
 for(const selector of ['.candidate-toolbar','.deck','.start-area'])show(root.querySelector(selector),isDraft);
 for(const selector of ['.review-deck',':scope>.review-caption','.review-footer'])show(root.querySelector(selector),!isDraft);
 const deck=root.querySelector('.deck'),signature=candidateIds.join(','),deal=isDraft&&(forceCandidates||changed.has(deck)||deck.dataset.candidates!==signature);
 if(isDraft){if(forceCandidates||deck.dataset.candidates!==signature){renderCandidates();deck.dataset.candidates=signature;}else{const before=new Map([...deck.querySelectorAll('.candidate-card')].map(n=>[n,n.dataset.subject]));syncCandidatePage();for(const [node,id]of before)if(node.dataset.subject!==id&&!node.hidden)changed.add(node);}}
 else{const list=root.querySelector('.review-deck'),wanted=[...c.selected];for(const n of [...list.children])if(!wanted.includes(n.dataset.subject))n.remove();for(const id of wanted){const subject=subjects.find(s=>s.id===id);if(!subject)continue;let n=list.querySelector('[data-subject="'+id+'"]');const count=c.records.filter(r=>!r.revoked&&r.subjects.includes(id)).length;if(!n){list.insertAdjacentHTML('beforeend',card(subject,'review',count));n=list.lastElementChild;changed.add(n);}else text(n.querySelector('em'),count+' 条观察');}show(root.querySelector('[data-action="continue"]'),c.status==='ongoing');text(root.querySelector('.review-footer .review-caption'),c.progress ? `处理进度 · ${c.progress.needsAttention} 条待处理` : '查看处理进度');}
 return{changed,deal};
}
function renderCandidates(){candidateWave?.cancel();candidateWave=null;
 const c=current(),candidates=candidateIds.slice(0,CANDIDATE_LIMIT).map(id=>subjects.find(s=>s.id===id));c.candidatePage=Math.min(c.candidatePage||0,Math.max(0,Math.ceil(candidates.length/PAGE_SIZE)-1));
 const face=(subject,back=false)=>subject?'<span class="card-face '+(back?'face-back':'face-front')+' tone-'+subject.tone+'" data-face-subject="'+subject.id+'"><small class="card-corner">'+esc(subject.corner)+'</small><strong>'+esc(subject.number)+'</strong><em>点按选择</em></span>':'<span class="card-face face-back empty-face" aria-hidden="true"></span>';
 $('.deck').innerHTML=candidates.length?candidates.slice(0,PAGE_SIZE).map((subject,i)=>{const back=candidates[i+PAGE_SIZE];return '<button type="button" class="subject-card candidate-card" data-mode="select" data-front="'+subject.id+'" data-back="'+(back?.id||'')+'"><span class="card-turn">'+face(subject)+face(back,true)+'</span></button>';}).join(''):'<div class="empty-candidates"><p>还没有候选对象</p><button class="standard" data-action="objects">添加对象</button></div>';
 syncCandidatePage();
}
function syncCandidatePage(){
 const c=current(),count=candidateIds.length,start=(c.candidatePage||0)*PAGE_SIZE;
 for(const node of $('.deck').querySelectorAll('.candidate-card')){const id=c.candidatePage?node.dataset.back:node.dataset.front;node.dataset.subject=id;node.hidden=!id;node.disabled=!id;node.setAttribute('aria-label',id?subjectName(id)+'，点按选择':'空卡位');node.querySelector('.card-turn').style.transform='rotateY('+(c.candidatePage?180:0)+'deg)';for(const face of node.querySelectorAll('.card-face'))face.setAttribute('aria-hidden',String(!id||face.dataset.faceSubject!==id));}
 $('.candidate-range').textContent=count?'候选 '+(start+1)+'–'+Math.min(start+PAGE_SIZE,count)+' / '+count:'候选 0 / '+CANDIDATE_LIMIT;
 const flip=$('.flip-candidates');flip.disabled=count<=PAGE_SIZE;flip.setAttribute('aria-label','翻转，查看'+(c.candidatePage?'前':'后')+'五个候选对象');updateDeck();
}
let candidateWave = null;
async function flipCandidates(){
 const deck=$('.deck'),button=$('.flip-candidates');if(!deck||button.disabled)return;
 const c=current(),next=c.candidatePage?0:1;
 if(!candidateWave){
  const items=[...deck.querySelectorAll('.candidate-card')].map(node=>({node,turn:node.querySelector('.card-turn')}));
  candidateWave=createCardWave({items,
   paint(item,page){return page?item.node.dataset.back:item.node.dataset.front;},
   pose(item,page){const angle=item.node.style.getPropertyValue('--angle'),id=page?item.node.dataset.back:item.node.dataset.front,pull=c.selected.has(id)?-32:0;return{lift:'rotate('+angle+') translateY('+(pull-56)+'px) scale(1.045)',lower:'rotate('+angle+') translateY('+(pull-28)+'px) scale(1.02)',end:'rotate('+angle+') translateY('+pull+'px)'};},
   onBusy(){deck.dataset.flipping='true';deck.inert=true;$('.go').disabled=true;},
   onSettled(page){if(!deck.isConnected||view!=='workbench')return;c.candidatePage=page;for(const {node}of items){node.style.transform='';node.style.opacity='';}syncCandidatePage();deck.inert=false;delete deck.dataset.flipping;$('.go').disabled=!c.selected.size;}
  });
 }
 c.candidatePage=next;deck.dataset.targetPage=String(next);
 button.setAttribute('aria-label','翻转，查看'+(next?'前':'后')+'五个候选对象');
 const count=candidateIds.length;$('.candidate-range').textContent='候选 '+(next*PAGE_SIZE+1)+'–'+Math.min((next+1)*PAGE_SIZE,count)+' / '+count;
 candidateWave.enqueue(next,next?1:-1);
}
function updateDeck(){
 const c=current(),deck=$('.deck');if(!c||!deck||deck.hidden)return;
 const cards=[...deck.querySelectorAll('.candidate-card')],width=deck.clientWidth||342,height=deck.clientHeight;
 // Centre the actual rotated fan, reserving room for the selected card's lift.
 // Both poses share one anchor, so selecting never pushes a card off the screen.
 const bounds=(w,h,angle,pull)=>{
  const rad=angle*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
  const points=[[0,0],[w,0],[0,h],[w,h]].map(([x,y])=>({x:w/2+(x-w/2)*cos-(y-h*.9+pull)*sin,y:h*.9+(x-w/2)*sin+(y-h*.9+pull)*cos}));
  return {left:Math.min(...points.map(p=>p.x)),right:Math.max(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),bottom:Math.max(...points.map(p=>p.y))};
 };
 const w=cards[0]?.offsetWidth||108,h=cards[0]?.offsetHeight||170,n=cards.length;
 const spread=Math.min(55,Math.max(0,(width-w-24-2*Math.sin(Math.PI/15)*(h*.9+40))/Math.max(1,n-1)));
 const poses=cards.map((node,i)=>{const angle=n===1?0:(i/(n-1)-.5)*Math.min(24,(n-1)*12),arc=Math.abs(angle)*1.2;
  const a=bounds(w,h,angle,0),b=bounds(w,h,angle,-40);
  return {node,i,angle,x:i*spread,y:arc,left:i*spread+Math.min(a.left,b.left),right:i*spread+Math.max(a.right,b.right),top:arc+Math.min(a.top,b.top),bottom:arc+Math.max(a.bottom,b.bottom)};
 });
 const left=Math.min(0,...poses.map(p=>p.left)),right=Math.max(0,...poses.map(p=>p.right));
 const top=Math.min(0,...poses.map(p=>p.top)),bottom=Math.max(0,...poses.map(p=>p.bottom));
 const dx=(width-(right-left))/2-left,dy=Math.max(6,(height-(bottom-top))/2)-top;
 for(const {node:n,i,angle,x,y} of poses){
  const chosen=c.selected.has(n.dataset.subject);n.style.zIndex=String(i);n.classList.toggle('selected',chosen);n.setAttribute('aria-pressed',String(chosen));
  n.style.setProperty('--left',x+dx+'px');n.style.setProperty('--top',y+dy+'px');n.style.setProperty('--angle',angle+'deg');n.style.setProperty('--pull',chosen?'-32px':'0px');
  for(const face of n.querySelectorAll('.card-face[data-face-subject]')){const selected=c.selected.has(face.dataset.faceSubject);face.classList.toggle('selected',selected);face.querySelector('em').textContent=selected?'✓ 已选择':'点按选择';}
 }
 $('.selection-label').textContent=c.selected.size?'已选择 '+c.selected.size+' 位对象':'轻点卡牌，选中后向外抽出';$('.go').disabled=!c.selected.size;
}
function stopWorkbenchMotion(){candidateWave?.cancel();candidateWave=null;const root=$('.view[data-view="workbench"]');entryTicket++;flipTicket++;for(const n of root.querySelectorAll('*'))n.getAnimations().forEach(a=>a.cancel());const deck=root.querySelector('.deck');if(deck){deck.inert=false;delete deck.dataset.flipping;}return entryTicket;}
async function dealCandidates(ticket,audit,delay=0){
 const deck=$('.deck');if(deck.hidden)return;deck.inert=true;$('.flip-candidates').disabled=true;$('.go').disabled=true;
 const nodes=[...deck.querySelectorAll('.candidate-card:not([hidden])')].reverse();
 await Promise.all(nodes.map((n,i)=>{const angle=parseFloat(n.style.getPropertyValue('--angle')),pull=parseFloat(n.style.getPropertyValue('--pull')),x=deck.clientWidth-n.offsetLeft+100;
  return animate(n,[{opacity:1,transform:'translateX('+x+'px) rotate(0deg) translateY('+pull+'px)',offset:0,easing:glide},{opacity:1,transform:'translateX(8px) rotate('+(angle*.85)+'deg) translateY('+pull+'px)',offset:.72,easing:ease},{opacity:1,transform:'translateX(-2px) rotate('+(angle+.4)+'deg) translateY('+pull+'px)',offset:.9,easing:ease},{opacity:1,transform:'translateX(0px) rotate('+angle+'deg) translateY('+pull+'px)',offset:1}],{duration:560,delay:delay+i*70,easing:'linear'}).then(()=>audit.body.push(performance.now()));
 }));
 if(ticket===entryTicket){deck.inert=false;$('.flip-candidates').disabled=candidateIds.length<=PAGE_SIZE;$('.go').disabled=!current().selected.size;}
}
async function enterWorkbench({mode='full'}={}){
 const ticket=stopWorkbenchMotion(),root=$('.view[data-view="workbench"]'),change=renderWorkbench({forceCandidates:mode==='create'});setView('workbench');portal.dataset.entry='entering';
 const audit=root.__motionAudit={mode,started:performance.now(),body:[],tabs:[]};
 if(reduced.matches){portal.dataset.entry='settled';return;}
 const jobs=[];
 if(mode==='create'){jobs.push(dealCandidates(ticket,audit));}
 else if(mode==='full'){
  const parts=[...root.querySelectorAll('.brand>*,.work-actions>*,.class-heading>*,.candidate-toolbar>*,.review-deck>.subject-card,.review-caption,.start-area>*,.review-footer>*')].filter(n=>!n.closest('[hidden]'));
  for(const [i,n]of parts.entries()){const base=getComputedStyle(n).transform==='none'?'':getComputedStyle(n).transform;jobs.push(animate(n,[{opacity:0,transform:base+' translateY(-34px) rotateX(-82deg) scaleY(.3)',transformOrigin:'50% 0%'},{opacity:1,transform:base+' translateY(3px) rotateX(3deg) scaleY(1.025)',offset:.80},{opacity:1,transform:base+' translateY(0px) rotateX(0deg) scaleY(1)'}],{delay:i*40,duration:440}).then(()=>audit.body.push(performance.now())));}
  if(!$('.deck').hidden)jobs.push(dealCandidates(ticket,audit,140));
  for(const [i,n]of [...root.querySelectorAll('.class-card')].reverse().entries()){const delay=180+i*80;audit.tabs.push({start:performance.now()+delay});jobs.push(animate(n,[{opacity:0,transform:'translateX(170px) rotate(-3deg)'},{opacity:1,transform:'translateX(-4px) rotate(.4deg)',offset:.78},{opacity:1,transform:'translateX(0) rotate(0deg)'}],{delay,duration:460}));}
 }else{
  if(change.deal)jobs.push(dealCandidates(ticket,audit));
  const nodes=[...change.changed].filter(n=>!n.hidden&&!n.closest('[hidden]')&&!n.matches('.deck')&&!(change.deal&&n.closest('.deck')));
  for(const n of nodes){if(nodes.some(parent=>parent!==n&&parent.contains(n)))continue;const base=getComputedStyle(n).transform==='none'?'':getComputedStyle(n).transform;jobs.push(animate(n,[{opacity:0,transform:base+' translateY(12px)'},{opacity:1,transform:base+' translateY(0px)'}],{duration:300}).then(()=>audit.body.push(performance.now())));}
 }
 await Promise.all(jobs);if(ticket===entryTicket)portal.dataset.entry='settled';
}
const subjectMotion={open:850/1.15,close:480/1.15};
const boxStyle=box=>({left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px'});
function layoutSubject(){
 if(!subjectPanel||subjectPanel.closing)return;
 const target=reviewBounds();Object.assign($('.records-panel').style,{width:target.width+'px',height:target.height+'px'});
 if($('#subject-panel').dataset.morph==='open')Object.assign($('#subject-panel').style,boxStyle(target));
}
async function openSubject(node){
 if(busy||subjectPanel)return;busy=true;entryTicket++;
 const root=$('.view[data-view="workbench"]');for(const item of root.querySelectorAll('*'))item.getAnimations().forEach(a=>a.cancel());root.querySelectorAll('.class-card').forEach(n=>n.style.opacity='');
 reviewSubject=node.dataset.subject;renderRecords();
 const dialog=$('#subject-panel'),rotor=$('.subject-flipper'),front=$('.subject-front'),body=$('.records-panel'),box=node.getBoundingClientRect(),target=reviewBounds();
 const subject=subjects.find(s=>s.id===reviewSubject);dialog.className='tone-'+subject.tone;front.innerHTML=node.innerHTML;
 Object.assign(dialog.style,boxStyle(target));Object.assign(body.style,{width:target.width+'px',height:target.height+'px'});rotor.style.transform='rotateY(180deg)';body.inert=true;
 const context=subjectPanel={trigger:node,closing:false};node.style.visibility='hidden';dialog.inert=false;dialog.dataset.morph='opening';dialog.showModal();
 await Promise.all([
  animate(dialog,[{...boxStyle(box),offset:0,easing:glide},{...boxStyle({...target,y:target.y-4,height:target.height+4}),offset:.9,easing:ease},{...boxStyle(target),offset:1}],{duration:subjectMotion.open,easing:'linear'}),
  animate(rotor,[{transform:'rotateY(0deg)'},{transform:'rotateY(180deg)'}],{duration:subjectMotion.open,easing:glide})
 ]);
 if(subjectPanel!==context||context.closing)return;
 dialog.dataset.morph='open';body.inert=false;busy=false;layoutSubject();body.querySelector('[data-action="close-subject"]').focus({preventScroll:true});
}
async function closeSubject(){
 if(!subjectPanel||subjectPanel.closing)return;
 const context=subjectPanel,dialog=$('#subject-panel'),rotor=$('.subject-flipper'),box=dialog.getBoundingClientRect(),rotation=getComputedStyle(rotor).transform,target=context.trigger.getBoundingClientRect();
 context.closing=true;busy=true;dialog.dataset.morph='closing';$('.records-panel').inert=true;
 for(const item of [dialog,rotor])item.getAnimations().forEach(a=>a.cancel());
 Object.assign(dialog.style,boxStyle(target));rotor.style.transform='rotateY(0deg)';
 await Promise.all([animate(dialog,[boxStyle(box),boxStyle(target)],{duration:subjectMotion.close,easing:glide}),animate(rotor,[{transform:rotation},{transform:'rotateY(0deg)'}],{duration:subjectMotion.close,easing:glide})]);
 dialog.close();dialog.dataset.morph='closed';context.trigger.style.visibility='';subjectPanel=null;busy=false;context.trigger.focus({preventScroll:true});
}
$('#subject-panel').addEventListener('cancel',event=>{event.preventDefault();closeSubject();});
let subjectOutside=false;
$('#subject-panel').addEventListener('pointerdown',event=>{const b=event.currentTarget.getBoundingClientRect();subjectOutside=event.clientX<b.left||event.clientX>b.right||event.clientY<b.top||event.clientY>b.bottom;});
$('#subject-panel').addEventListener('click',event=>{if(subjectOutside){event.preventDefault();event.stopPropagation();subjectOutside=false;closeSubject();}});
window.addEventListener('resize',layoutSubject);window.visualViewport?.addEventListener('resize',layoutSubject);


function reviewBounds(){const phone=$('.phone-shell').getBoundingClientRect(),v=window.visualViewport,top=Math.max(phone.top,v?.offsetTop||0),bottom=Math.min(phone.bottom,(v?.offsetTop||0)+(v?.height||innerHeight)),available=Math.max(220,bottom-top),width=Math.min(358,phone.width-32),height=Math.min(680,Math.max(180,available-100));return{x:phone.left+(phone.width-width)/2,y:top+(available-height)/2,width,height};}
function renderRecords(){syncClasses();const c=current(),s=subjects.find(s=>s.id===reviewSubject),rows=c.records.filter(r=>!r.revoked&&r.subjects.includes(s.id));$('.records-panel').innerHTML=`<nav class="simple-nav"><span>${esc(c.name)}</span><button data-action="close-subject" aria-label="收起对象记录">×</button></nav><header class="record-header"><span class="chip tone-${s.tone}">${esc(s.name)}</span><div><h2>${rows.length} 条观察记录</h2><p>点右上角三个点，逐项复核</p></div></header><div class="record-list">${rows.map(r=>`<article class="record"><div class="record-meta"><span>#${r.sequence}　${esc(r.at)}</span><button data-record="${esc(r.id)}" aria-label="复核第 ${r.sequence} 条">•••</button></div><p>${esc(r.rawText)}</p><small>${esc(r.statusText||'原文已保存')}</small></article>`).join('')||'<article class="record"><p>暂时没有已归属于这个对象的记录。对象待确认的内容可在课堂记录中查看。</p></article>'}</div><button class="standard" data-action="view-all">查看本课全部记录</button>`;}
async function controller(c){if(!c.origin.controller)c.origin.controller=await openController(c.origin);return c.origin.controller;}
async function showObservation(){
 const c=current(),control=await controller(c);if(destroyed)return;
 stopWorkbenchMotion();playerFlight?.cancel();
 const selectedCards=[...c.selected].map(id=>subjects.find(s=>s.id===id)).filter(Boolean);
 const sources=capturePlayerCards($('.view[data-view="workbench"]'),selectedCards.map(s=>s.id));
 workspace?.destroy();
 const leave=()=>{playerFlight?.cancel();workspace.destroy();workspace=null;void enterWorkbench();};
 workspace=createFusionWorkspace({controller:control,selectedCards,onBack:leave,onEnd:leave,onRecordDetail,
   onMessages:onMessages ? trigger=>onMessages(trigger,{beforeNavigate:()=>{leave();return true;}}) : undefined,
   interviewContext:{scope:'local:'+c.id,classId:c.id,observerId:'local-observer',students:control.snapshot().subjects,
     members:[{id:'local-observer',name:account}],canRecord:()=>!control.snapshot().ended,indicatorIds:control.snapshot().guidanceState?.focus||[]},
   onSettings:onSettings?((trigger,done,extras)=>onSettings(control,trigger,$('.phone-shell'),done,extras)):undefined});
 $('.observe-live').replaceChildren(workspace.element);setView('observe');
 // Layout the destination first; animate the actual selected faces above both pages.
 playerFlight=flyPlayerCards({host:portal,sources,destination:workspace.element,reduced:reduced.matches});
 const currentFlight=playerFlight;
 await Promise.all([currentFlight.finished,animate(workspace.element.querySelector('.fusion-layout'),[{opacity:0},{opacity:1}],{duration:320})]);
 if(!destroyed&&playerFlight===currentFlight&&view==='observe')workspace.element.querySelector('[data-testid="back-workbench"]')?.focus({preventScroll:true});
}
function beginMicrophone(){
 // Invoke before any await: Safari needs the original trusted GO/continue gesture.
 try{return Promise.resolve(prepareMicrophone?.()).catch(e=>{if(e.code!=='CANCELLED')toast('麦克风未就绪，请在观察页点按重新准备。');});}
 catch(e){toast('麦克风未就绪，请在观察页点按重新准备。');return Promise.resolve();}
}
async function go(){if(busy||!current()?.selected.size)return;const preparation=beginMicrophone();await withWork(async()=>{const c=current();await saveQueue;c.origin.fictionalConfirmed=true;await save();c.origin.controller=await createController(c.origin);await save();await preparation;await showObservation();});}
function panel(title,body,ok='完成',submit=null){const d=$('#panel');$('.panel-content').innerHTML=`<h2>${esc(title)}</h2>${body}<p class="form-error" role="alert"></p><div class="panel-actions"><button class="standard" type="button" data-panel-cancel>取消</button><button class="standard primary" type="button" data-panel-ok>${ok}</button></div>`;d.showModal();animate(d,[{opacity:0,transform:'translateY(25px) scale(.94)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:360});$('[data-panel-cancel]').onclick=()=>d.close();$('[data-panel-ok]').onclick=async()=>{const b=$('[data-panel-ok]');b.disabled=true;try{if(submit&&await submit()===false)return;d.close();}catch(e){$('.form-error').textContent=e.message||'保存未完成，请重试。';}finally{b.disabled=false;}};}
function createClass(){panel('创建课堂','<label class="field">课堂名称<input id="class-name" placeholder="例如：足球 · 接传球" maxlength="80"></label>','创建并选人',async()=>{const name=$('#class-name').value.trim();if(!name){$('#class-name').focus();return false;}const origin={id:crypto.randomUUID(),title:name,selected:[],observer:account,createdAt:new Date().toISOString()};const c={origin,id:origin.id,name,short:name.slice(0,8),createdAt:origin.createdAt,status:'draft',tone:['green','blue','red'][classes.length%3],selected:new Set(),records:[]};classes.push(c);try{await save();}catch(e){classes.pop();throw e;}classId=c.id;void enterWorkbench({mode:'create'});});}
function manageObjects(){panel('候选对象',`<div class="object-items">${candidateIds.map(id=>`<span class="tone-${subjects.find(s=>s.id===id).tone}">${esc(subjectName(id))}<button class="remove-candidate" data-remove="${id}" aria-label="删除${esc(subjectName(id))}">×</button></span>`).join('')}</div><p>最多 10 个候选对象，每次展现 5 张牌。删除候选不会删除已经开始的课堂记录。</p><label class="field">添加对象<input id="candidate-names" maxlength="220" placeholder="例如：蓝07、红03、绿12"></label>`,'保存',async()=>{const names=[...new Set($('#candidate-names').value.split(/[\n,，、;；]+/).map(n=>n.trim()).filter(Boolean))];if(names.some(n=>n.length>20))throw Error('每个对象名称不超过20字。');const next=[...new Set([...candidateIds,...names.map(n=>subjectFor(n).id)])];if(next.length>10)throw Error('候选对象最多10个，请先删除不需要的对象。');const before=[...candidateIds];candidateIds.splice(0,candidateIds.length,...next);try{await save();}catch(e){candidateIds.splice(0,candidateIds.length,...before);throw e;}void enterWorkbench({mode:'changed'});});}
async function removeCandidate(id){const before=[...candidateIds],selection=classes.map(c=>new Set(c.selected));candidateIds.splice(candidateIds.indexOf(id),1);for(const c of classes)if(c.status==='draft')c.selected.delete(id);try{await save();$('#panel').close();manageObjects();renderWorkbench({forceCandidates:true});}catch(e){candidateIds.splice(0,candidateIds.length,...before);classes.forEach((c,i)=>c.selected=selection[i]);throw e;}}
async function showProcessing(trigger){const control=await controller(current());processing?.destroy();const onClose=()=>{processing=null;renderWorkbench();},onObserve=()=>{void showObservation().catch(e=>toast(e.message));};processing=onProgress?onProgress(control,trigger,$('.phone-shell'),onClose,onObserve):openFusionProcessing({controller:control,trigger,shell:$('.phone-shell'),onClose,onViewRecords:onObserve});}
async function showCoverage(trigger){const control=await controller(current());coverage?.destroy();const onClose=()=>{coverage=null;renderWorkbench();},onObserve=()=>{void showObservation().catch(e=>toast(e.message));};coverage=onReview?onReview(control,trigger,$('.phone-shell'),onClose,onObserve):openFusionCoverage({controller:control,trigger,shell:$('.phone-shell'),onClose,onObserve});}
async function showExport(trigger){const control=await controller(current());onSettings(control,trigger,$('.phone-shell'),()=>{});}
portal.addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;const task=async()=>{if(button.dataset.remove){await removeCandidate(button.dataset.remove);return;}if(button.dataset.onlineClass){if(!busy&&view==='workbench')await withWork(()=>onOpenOnline?.(button.dataset.onlineClass));return;}if(button.dataset.action==='refresh-online'){await onRefreshOnline?.();return;}if(button.dataset.class){if(busy)return;workbenchMode='classroom';classId=button.dataset.class;await enterWorkbench({mode:'changed'});return;}if(button.dataset.mode==='select'){if(busy||$('.deck').inert)return;const c=current(),id=button.dataset.subject,old=new Set(c.selected);c.selected.has(id)?c.selected.delete(id):c.selected.add(id);updateDeck();$('.go').disabled=true;try{await save();}catch(e){c.selected=old;updateDeck();throw e;}updateDeck();return;}if(button.dataset.mode==='review'){if(busy)return;await controller(current());await openSubject(button);return;}if(button.dataset.record){const control=await controller(current());if(onRecordDetail){detail?.destroy();detail=onRecordDetail(control,button.dataset.record,button,$('#subject-panel'),renderRecords);return;}detail?.destroy();detail=openFusionRecordDetail({controller:control,id:button.dataset.record,trigger:button,shell:$('#subject-panel'),onClose:()=>{detail=null;renderRecords();}});return;}switch(button.dataset.action){case'toggle-class-list':if(onBrowseClasses){onBrowseClasses();break;}workbenchMode=workbenchMode==='classes'&&current()?'classroom':'classes';portal.dataset.workbenchMode=workbenchMode;renderWorkbench();updateDeck();revealTask($('.view[data-view="workbench"]'));break;case'create':workbenchMode='classroom';createClass();break;case'objects':manageObjects();break;case'flip-candidates':await flipCandidates();break;case'go':await go();break;case'continue':if(!busy){const preparation=beginMicrophone();await withWork(async()=>{await preparation;await showObservation();});}break;case'view-all':await closeSubject();await showObservation();break;case'close-subject':await closeSubject();break;case'progress':await withWork(()=>showProcessing(button));break;case'coverage':await withWork(()=>showCoverage(button));break;case'export':await showExport(button);break;}};void task().catch(e=>toast(e.message||'操作暂未完成。'));});
void enterWorkbench();
// Color is assigned once and saved independently of names or record attribution.
if([...tones].some(([name,tone])=>candidateTones[name]!==tone))void save().catch(e=>toast(e.message));
const deckResize=new ResizeObserver(()=>{if($('.deck')?.dataset.flipping!=='true')updateDeck();});deckResize.observe($('.deck'));
return{refresh:()=>enterWorkbench(),setOnlineState(state){onlineState=state;renderClassrooms();},suspend(){playerFlight?.cancel();workspace?.recorder?.interrupt();for(const c of classes)c.origin.controller?.observation.capture.interrupt();},destroy(){destroyed=true;playerFlight?.cancel();clearTimeout(toastTimer);deckResize.disconnect();coverage?.destroy();processing?.destroy();detail?.destroy();workspace?.destroy();for(const c of classes)c.origin.controller?.destroy();window.removeEventListener('resize',layoutSubject);window.visualViewport?.removeEventListener('resize',layoutSubject);portal.remove();}};
}
