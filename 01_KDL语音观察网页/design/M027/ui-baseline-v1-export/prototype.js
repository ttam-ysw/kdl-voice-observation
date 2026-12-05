import {createHistoryPopoverMotion} from './_source/history-popover-motion.js';
import {glyph} from './_source/m021-dialog.js';
import {motionTokens as originalMotion} from './_source/interaction-tokens.js';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const ease=originalMotion.land,glide=originalMotion.glide;
const CANDIDATE_LIMIT=10,PAGE_SIZE=5;
const subjects=[{id:'blue02',team:'蓝队',number:'02',tone:'blue'},{id:'red01',team:'红队',number:'01',tone:'red'},{id:'blue07',team:'蓝队',number:'07',tone:'blue'},{id:'red03',team:'红队',number:'03',tone:'red'},{id:'blue09',team:'蓝队',number:'09',tone:'blue'},{id:'green01',team:'绿队',number:'01',tone:'green'},{id:'blue04',team:'蓝队',number:'04',tone:'blue'},{id:'red06',team:'红队',number:'06',tone:'red'},{id:'green08',team:'绿队',number:'08',tone:'green'},{id:'red10',team:'红队',number:'10',tone:'red'}];
const candidateIds=subjects.map(s=>s.id);
const fixtures=[{id:'sample-7',sequence:7,rawText:'蓝07带球突破后传给红03，红03跑向空当接应。',subjects:['blue07','red03'],time:'15:24',confirmed:false},{id:'sample-6',sequence:6,rawText:'蓝07在丢球后快速回防，跟住持球人。',subjects:['blue07'],time:'15:22',confirmed:true},{id:'sample-3',sequence:3,rawText:'蓝07接球后观察队友位置，再向右侧传球。',subjects:['blue07','blue02'],time:'15:19',confirmed:true},{id:'sample-2',sequence:2,rawText:'红03回防后提醒同伴注意左侧空当。',subjects:['red03'],time:'15:18',confirmed:false},{id:'sample-1',sequence:1,rawText:'蓝02主动跑向空当接球。',subjects:['blue02'],time:'15:16',confirmed:true}];
const classes=[{id:'draft',name:'足球 · 小场赛',short:'足球小场赛',status:'draft',tone:'green',selected:new Set(),records:[]},{id:'active',name:'篮球 · 运传球',short:'篮球运传球',status:'ongoing',tone:'blue',selected:new Set(['blue07','red03','blue02']),records:structuredClone(fixtures)},{id:'ended',name:'足球 · 配合',short:'足球配合',status:'ended',tone:'red',selected:new Set(['blue07','red03','blue02']),records:structuredClone(fixtures)}];
const label=s=>s==='draft'?'准备中':s==='ongoing'?'进行中':'已结束';
let classId='draft',view='workbench',returnView='records',reviewSubject='blue07',reviewRecord=null,entryTicket=0,toastTimer=0,busy=false,phase='ready';
const recorderFrames=new Map([['draft',$('#recorder-frame')]]);$('#recorder-frame').dataset.classId='draft';
const current=()=>classes.find(c=>c.id===classId);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const subjectName=id=>{const s=subjects.find(x=>x.id===id);return s?s.team[0]+' '+s.number:id;};
function toast(text){clearTimeout(toastTimer);$('#toast').textContent=text;$('#toast').classList.add('visible');toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),2800);}
function animate(node,keyframes,options={}){if(reduced.matches){return Promise.resolve();}const {retain=false,...timing}=options;const a=node.animate(keyframes,{duration:480,easing:ease,fill:'both',...timing});return a.finished.catch(()=>{}).then(()=>{if(!retain)a.cancel();});}
function setView(next){if(view==='workbench'&&next!=='workbench'){entryTicket++;$$('.view[data-view="workbench"] *').forEach(n=>n.getAnimations().forEach(a=>a.cancel()));}view=next;for(const node of $$('.view'))node.classList.toggle('active',node.dataset.view===next);document.body.dataset.view=next;}
function card(s,mode='select',count=0){return `<button type="button" class="subject-card tone-${s.tone}" data-subject="${s.id}" data-mode="${mode}" aria-label="${subjectName(s.id)}${mode==='select'?'，点按选择':'，查看观察'}"><small>${s.team}</small><strong>${s.number}</strong><em>${mode==='select'?'点按选择':count+' 条观察'}</em></button>`;}
function renderWorkbench({forceCandidates=false}={}){
 const c=current(),root=$('.view[data-view="workbench"]'),isDraft=c.status==='draft',changed=new Set();
 if(!root.querySelector('.brand'))root.innerHTML='<header class="brand"><img src="./_source/assets/kdl-logo-hd.png" alt="KDL"><div><h1>智能工作台</h1><p>课堂观察 · 随手记录</p></div></header><div class="work-actions"><button class="standard" data-action="create">＋ 创建</button><button class="standard" data-action="objects">对象</button></div><div class="classrooms"></div><header class="class-heading"><div><h2></h2><span></span></div><p></p></header><div class="candidate-toolbar"><span class="candidate-range" role="status" aria-live="polite"></span><button class="flip-candidates" data-action="flip-candidates" aria-controls="candidate-deck"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 7a8 8 0 0 0-13-1L3 9m0-5v5h5m-3 8a8 8 0 0 0 13 1l3-3m0 5v-5h-5"/></svg><span>翻转</span></button></div><div class="deck" id="candidate-deck" aria-label="候选对象卡牌"></div><footer class="start-area"><p class="selection-label"></p><button class="go" data-action="go">GO!</button><small>准备好后，开始观察</small></footer><div class="review-deck" hidden></div><p class="review-caption" hidden>点开一张牌，查看与这个对象相关的记录</p><footer class="review-footer" hidden><button class="standard primary" data-action="continue">继续观察</button><button class="standard" data-action="export">导出 Excel 及账本</button><p class="review-caption"></p></footer>';
 const text=(node,value)=>{if(node.textContent!==value){node.textContent=value;changed.add(node);}};
 const show=(node,visible)=>{if(node.hidden===visible){node.hidden=!visible;if(visible)changed.add(node);}};
 const tabs=root.querySelector('.classrooms');
 for(const k of classes){let n=tabs.querySelector('[data-class="'+k.id+'"]');if(!n){n=document.createElement('button');n.type='button';n.dataset.class=k.id;n.innerHTML='<strong></strong><small></small>';tabs.append(n);}n.className='class-card tone-'+k.tone+(c.id===k.id?' active':'');n.setAttribute('aria-pressed',String(c.id===k.id));n.querySelector('strong').textContent=k.short;n.querySelector('small').textContent=label(k.status)+' · '+(k.id==='ended'?'昨天':'今天');}
 text(root.querySelector('.class-heading h2'),c.name);text(root.querySelector('.class-heading span'),label(c.status));text(root.querySelector('.class-heading p'),isDraft?'选择本节课要观察的对象':c.records.filter(r=>!r.revoked).length+' 条观察 · 按对象回看与复核');
 for(const selector of ['.candidate-toolbar','.deck','.start-area'])show(root.querySelector(selector),isDraft);
 for(const selector of ['.review-deck',':scope>.review-caption','.review-footer'])show(root.querySelector(selector),!isDraft);
 const deck=root.querySelector('.deck'),signature=candidateIds.join(','),deal=isDraft&&(forceCandidates||changed.has(deck)||deck.dataset.candidates!==signature);
 if(isDraft){if(forceCandidates||deck.dataset.candidates!==signature){renderCandidates();deck.dataset.candidates=signature;}else{const before=new Map([...deck.querySelectorAll('.candidate-card')].map(n=>[n,n.dataset.subject]));syncCandidatePage();for(const [node,id]of before)if(node.dataset.subject!==id&&!node.hidden)changed.add(node);}}
 else{const list=root.querySelector('.review-deck'),wanted=[...c.selected];for(const n of [...list.children])if(!wanted.includes(n.dataset.subject))n.remove();for(const id of wanted){const subject=subjects.find(s=>s.id===id);if(!subject)continue;let n=list.querySelector('[data-subject="'+id+'"]');const count=c.records.filter(r=>!r.revoked&&r.subjects.includes(id)).length;if(!n){list.insertAdjacentHTML('beforeend',card(subject,'review',count));n=list.lastElementChild;changed.add(n);}else text(n.querySelector('em'),count+' 条观察');}show(root.querySelector('[data-action="continue"]'),c.status==='ongoing');text(root.querySelector('.review-footer .review-caption'),label(c.status)+'课堂 · 记录已保留');}
 return{changed,deal};
}
function renderCandidates(){
 const c=current(),candidates=candidateIds.slice(0,CANDIDATE_LIMIT).map(id=>subjects.find(s=>s.id===id));c.candidatePage=Math.min(c.candidatePage||0,Math.max(0,Math.ceil(candidates.length/PAGE_SIZE)-1));
 const face=(subject,back=false)=>subject?'<span class="card-face '+(back?'face-back':'face-front')+' tone-'+subject.tone+'" data-face-subject="'+subject.id+'"><small>'+subject.team+'</small><strong>'+subject.number+'</strong><em>点按选择</em></span>':'<span class="card-face face-back empty-face" aria-hidden="true"></span>';
 $('.deck').innerHTML=candidates.length?candidates.slice(0,PAGE_SIZE).map((subject,i)=>{const back=candidates[i+PAGE_SIZE];return '<button type="button" class="subject-card candidate-card" data-mode="select" data-front="'+subject.id+'" data-back="'+(back?.id||'')+'"><span class="card-turn">'+face(subject)+face(back,true)+'</span></button>';}).join(''):'<div class="empty-candidates"><p>还没有候选对象</p><button class="standard" data-action="objects">添加对象</button></div>';
 syncCandidatePage();
}
function syncCandidatePage(){
 const c=current(),count=candidateIds.length,start=(c.candidatePage||0)*PAGE_SIZE;
 for(const node of $('.deck').querySelectorAll('.candidate-card')){const id=c.candidatePage?node.dataset.back:node.dataset.front;node.dataset.subject=id;node.hidden=!id;node.disabled=!id;node.setAttribute('aria-label',id?subjectName(id)+'，点按选择':'空卡位');node.querySelector('.card-turn').style.transform='rotateY('+(c.candidatePage?180:0)+'deg)';for(const face of node.querySelectorAll('.card-face'))face.setAttribute('aria-hidden',String(!id||face.dataset.faceSubject!==id));}
 $('.candidate-range').textContent=count?'候选 '+(start+1)+'–'+Math.min(start+PAGE_SIZE,count)+' / '+count:'候选 0 / '+CANDIDATE_LIMIT;
 const flip=$('.flip-candidates');flip.disabled=count<=PAGE_SIZE;flip.setAttribute('aria-label','翻转，查看'+(c.candidatePage?'前':'后')+'五个候选对象');updateDeck();
}
async function flipCandidates(){
 const deck=$('.deck'),button=$('.flip-candidates');if(!deck||button.disabled||deck.dataset.flipping==='true')return;
 const c=current(),ticket=entryTicket;deck.dataset.flipping='true';deck.inert=true;button.disabled=true;
 const goButton=$('.go'),from=c.candidatePage?180:0,to=c.candidatePage?0:180;goButton.disabled=true;deck.querySelectorAll('.candidate-card').forEach(n=>{n.hidden=false;});
 await Promise.all([...deck.querySelectorAll('.candidate-card')].map((node,i)=>{const angle=node.style.getPropertyValue('--angle'),startPull=c.selected.has(node.dataset.subject)?-32:0,nextId=c.candidatePage?node.dataset.front:node.dataset.back,endPull=c.selected.has(nextId)?-32:0,delay=i*85;
  const pose=(lift,scale=1)=>`rotate(${angle}) translateY(${lift}px) scale(${scale})`;
  return Promise.all([
   animate(node,[{transform:pose(startPull),offset:0,easing:glide},{transform:pose(startPull-56,1.045),offset:.27,easing:'cubic-bezier(.42,0,.7,1)'},{transform:pose(endPull-28,1.02),offset:.60,easing:'cubic-bezier(.25,.3,.4,1)'},{transform:pose(endPull+2,.995),offset:.88,easing:ease},{transform:pose(endPull),offset:1}],{duration:600,delay,easing:'linear',retain:true}),
   animate(node.querySelector('.card-turn'),[{transform:`rotateY(${from}deg)`,offset:0},{transform:`rotateY(${from}deg)`,offset:.04,easing:glide},{transform:`rotateY(${to}deg)`,offset:.76},{transform:`rotateY(${to}deg)`,offset:1}],{duration:600,delay,easing:'linear',retain:true})
  ]);
 }));
 if(!deck.isConnected||ticket!==entryTicket||view!=='workbench')return;
 c.candidatePage=c.candidatePage?0:1;syncCandidatePage();
 for(const node of [deck,...deck.querySelectorAll('*')])node.getAnimations().forEach(a=>a.cancel());
 deck.getBoundingClientRect();
 deck.inert=false;delete deck.dataset.flipping;button.disabled=candidateIds.length<=PAGE_SIZE;goButton.disabled=!c.selected.size;
}
function updateDeck(){const c=current(),deck=$('.deck');if(!deck||deck.hidden)return;const cards=[...deck.querySelectorAll('.candidate-card')],width=deck.clientWidth||342;cards.forEach((n,i)=>{const chosen=c.selected.has(n.dataset.subject),spread=Math.min(55,(width-parseFloat(getComputedStyle(n).width)-24)/Math.max(1,cards.length-1));const x=12+i*spread,y=[78,61,53,61,78][i%5],angle=[-12,-6,0,6,12][i%5];n.style.zIndex=String(i);n.classList.toggle('selected',chosen);n.setAttribute('aria-pressed',String(chosen));n.style.setProperty('--left',x+'px');n.style.setProperty('--top',y+'px');n.style.setProperty('--angle',angle+'deg');n.style.setProperty('--pull',chosen?'-32px':'0px');for(const face of n.querySelectorAll('.card-face[data-face-subject]')){const selected=c.selected.has(face.dataset.faceSubject);face.classList.toggle('selected',selected);face.querySelector('em').textContent=selected?'✓ 已选择':'点按选择';}});$('.selection-label').textContent=c.selected.size?`已选择 ${c.selected.size} 位对象`:'轻点卡牌，选中后向外抽出';$('.go').disabled=!c.selected.size;}
function stopWorkbenchMotion(){const root=$('.view[data-view="workbench"]');entryTicket++;for(const n of root.querySelectorAll('*'))n.getAnimations().forEach(a=>a.cancel());const deck=root.querySelector('.deck');if(deck){deck.inert=false;delete deck.dataset.flipping;}return entryTicket;}
async function dealCandidates(ticket,audit,delay=0){
 const deck=$('.deck');if(deck.hidden)return;deck.inert=true;$('.flip-candidates').disabled=true;$('.go').disabled=true;
 const nodes=[...deck.querySelectorAll('.candidate-card:not([hidden])')].reverse();
 await Promise.all(nodes.map((n,i)=>{const angle=parseFloat(n.style.getPropertyValue('--angle')),pull=parseFloat(n.style.getPropertyValue('--pull')),x=deck.clientWidth-n.offsetLeft+100;
  return animate(n,[{opacity:1,transform:'translateX('+x+'px) rotate(0deg) translateY('+pull+'px)',offset:0,easing:glide},{opacity:1,transform:'translateX(8px) rotate('+(angle*.85)+'deg) translateY('+pull+'px)',offset:.72,easing:ease},{opacity:1,transform:'translateX(-2px) rotate('+(angle+.4)+'deg) translateY('+pull+'px)',offset:.9,easing:ease},{opacity:1,transform:'translateX(0px) rotate('+angle+'deg) translateY('+pull+'px)',offset:1}],{duration:560,delay:delay+i*70,easing:'linear'}).then(()=>audit.body.push(performance.now()));
 }));
 if(ticket===entryTicket){deck.inert=false;$('.flip-candidates').disabled=candidateIds.length<=PAGE_SIZE;$('.go').disabled=!current().selected.size;}
}
async function enterWorkbench({mode='full'}={}){
 const ticket=stopWorkbenchMotion(),root=$('.view[data-view="workbench"]'),change=renderWorkbench({forceCandidates:mode==='create'});setView('workbench');document.body.dataset.entry='entering';
 const audit=window.__motionAudit={mode,started:performance.now(),body:[],tabs:[]};
 if(reduced.matches){document.body.dataset.entry='settled';return;}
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
 await Promise.all(jobs);if(ticket===entryTicket)document.body.dataset.entry='settled';
}
async function go(){
 if(busy||!current().selected.size)return;busy=true;stopWorkbenchMotion();const root=$('.view[data-view="workbench"]');
 const cards=[...root.querySelectorAll('.deck .candidate-card:not([hidden])')],jobs=cards.map((n,i)=>{const base=getComputedStyle(n).transform;return animate(n,[{opacity:1,transform:base},{opacity:0,transform:n.classList.contains('selected')?'translateY(-210px) rotateX(78deg) translateZ(-180px) scale(.1)':'translateX(140px) rotateY(86deg) scale(.25)'}],{duration:650,delay:n.classList.contains('selected')?90:i*35,easing:glide,retain:true});});
 // Preserve the original interaction-motion.js GO exit: 1 -> 1.24, 260ms, glide.
 jobs.push(animate($('.go'),[{transform:'scale(1)',opacity:1},{transform:'scale(1.24)',opacity:0}],{duration:260,easing:originalMotion.glide,retain:true}));
 for(const n of root.querySelectorAll('.start-area>p,.start-area>small'))jobs.push(animate(n,[{opacity:1},{opacity:0}],{delay:100,duration:200,retain:true}));
 for(const [i,n]of [...root.children].filter(n=>!n.hidden&&!n.matches('.deck,.start-area')).entries())jobs.push(animate(n,[{opacity:1,transform:'translateY(0) rotate(0)'},{opacity:0,transform:'translateY(-150px) rotate(7deg)'}],{delay:180+i*45,duration:420,easing:glide,retain:true}));
 await Promise.all(jobs);current().status='ongoing';showObservation();busy=false;
}
function ensureRecorder(){if(recorderFrames.has(classId))return recorderFrames.get(classId);const frame=document.createElement('iframe');frame.className='extra-recorder';frame.title='原版按住说话与颜料成卡效果';frame.src='./original-recorder.html';frame.dataset.classId=classId;$('.view[data-view="observe"]').append(frame);recorderFrames.set(classId,frame);return frame;}
function showObservation(){const c=current();ensureRecorder();for(const[id,frame]of recorderFrames)frame.style.display=id===classId?'block':'none';phase='ready';setView('observe');$('.observe-heading h1').textContent=c.name;$('.observe-heading p').textContent='观察对象：'+[...c.selected].map(subjectName).join('、');for(const b of $$('.simple-nav button'))b.disabled=false;animate($('.view[data-view="observe"]'),[{opacity:0,transform:'translateY(50px) scale(.985)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:620});}
function renderRecords(){const c=current(),s=subjects.find(s=>s.id===reviewSubject)||subjects[0],records=c.records.filter(r=>!r.revoked&&r.subjects.includes(s.id));$('.records-panel').innerHTML=`<nav class="simple-nav"><span>${esc(c.short)}</span><button data-action="close-subject" aria-label="收起对象记录">×</button></nav><header class="record-header"><span class="chip tone-${s.tone}">${subjectName(s.id)}</span><div><h2>${records.length} 条观察记录</h2><p>点右上角三个点，逐项复核</p></div></header><div class="record-list">${records.length?records.map(r=>`<article class="record"><div class="record-meta"><span>#${String(r.sequence).padStart(3,'0')}　${r.time||'刚刚'}</span><button data-record="${r.id}" aria-label="复核第 ${r.sequence} 条">•••</button></div><p>${esc(r.rawText)}</p><small>${r.confirmed?'已确认':'待复核'} · ${r.subjects.map(subjectName).join('、')}</small></article>`).join(''):'<article class="record"><p>暂时没有与这个对象相关的记录。</p></article>'}</div><button class="standard" data-action="export">导出该对象记录</button>`;}
let subjectPanel=null;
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
 if(!subjectPanel||subjectPanel.closing||reviewPanel)return;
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

let reviewPanel=null;
function reviewBounds(){
 const phone=$('.phone-shell').getBoundingClientRect(),v=window.visualViewport;
 const top=Math.max(phone.top,v?.offsetTop||0),bottom=Math.min(phone.bottom,(v?.offsetTop||0)+(v?.height||innerHeight));
 const available=Math.max(220,bottom-top),width=Math.min(358,phone.width-32),height=Math.min(680,Math.max(180,available-128));
 return{x:phone.left+(phone.width-width)/2,y:top+(available-height)/2,width,height};
}
function layoutReview(){
 if(!reviewPanel||reviewPanel.closing)return;
 reviewPanel.placeOrigin();const target=reviewBounds();
 Object.assign($('.review-panel-body').style,{width:target.width+'px',height:target.height+'px'});
 reviewPanel.motion?.settle(target);
}
function openReview(record,back=view,anchor=null){
 if(reviewPanel)return;
 reviewRecord=record;returnView=back;
 const dialog=$('#review-panel'),body=$('.review-panel-body'),frame=$('#detail-frame');
 const trigger=anchor?.frame?.contentDocument?.querySelector(`button[data-testid="details-${anchor.recordId}"]`)||anchor||$('[data-action="show-slider"]');
 if(!$('.phone-shell').contains(anchor?.frame||trigger))$('.phone-shell').scrollIntoView({block:'start',behavior:'instant'});
 const proxy=document.createElement('button');proxy.className='review-origin';proxy.tabIndex=-1;proxy.setAttribute('aria-hidden','true');proxy.append(glyph('more'));document.body.append(proxy);
 const placeOrigin=()=>{const b=trigger.getBoundingClientRect(),f=anchor?.frame?.getBoundingClientRect();Object.assign(proxy.style,{left:(b.left+(f?.left||0))+'px',top:(b.top+(f?.top||0))+'px',width:b.width+'px',height:b.height+'px'});};
 placeOrigin();const target=reviewBounds();Object.assign(body.style,{width:target.width+'px',height:target.height+'px'});
 frame.contentWindow.postMessage({source:'kdl-r1-parent',type:'review-record',record:{sequence:record.sequence,rawText:record.rawText,judgments:record.judgments||null}},location.origin);
 dialog.inert=false;dialog.showModal();
 reviewPanel={trigger,proxy,placeOrigin,closing:false,motion:null};
 reviewPanel.motion=createHistoryPopoverMotion({surface:dialog,body,capsule:proxy,trigger:proxy,shell:$('.phone-shell'),target,viewport:true,direction:proxy.getBoundingClientRect().top>target.y+target.height/2?'up':'down',retargetOnResize:true,exitSpeed:1.5,onOpened:()=>frame.contentDocument?.querySelector('.close')?.focus({preventScroll:true})});
}
function closeReview(after){
 if(!reviewPanel||reviewPanel.closing)return;
 const context=reviewPanel;context.closing=true;context.placeOrigin();$('#review-panel').inert=true;
 context.motion.close(()=>{const dialog=$('#review-panel');dialog.close();dialog.dataset.morph='closed';dialog.inert=false;context.proxy.remove();reviewPanel=null;after?.();if(context.trigger.isConnected)context.trigger.focus({preventScroll:true});});
}
$('#review-panel').addEventListener('cancel',e=>{e.preventDefault();closeReview();});
let reviewOutside=false;
$('#review-panel').addEventListener('pointerdown',e=>{const b=e.currentTarget.getBoundingClientRect();reviewOutside=e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom;});
$('#review-panel').addEventListener('click',e=>{if(reviewOutside){e.preventDefault();e.stopPropagation();reviewOutside=false;closeReview();}});
window.addEventListener('resize',layoutReview);window.visualViewport?.addEventListener('resize',layoutReview);window.visualViewport?.addEventListener('scroll',layoutReview);
function panel(title,body,ok='完成',submit=null){const d=$('#panel');d.className='';$('.panel-content').innerHTML=`<h2>${title}</h2>${body}<div class="panel-actions"><button class="standard" type="button" data-panel-cancel>取消</button><button class="standard primary" type="button" data-panel-ok>${ok}</button></div>`;d.showModal();animate(d,[{opacity:0,transform:'translateY(25px) scale(.94)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:360});$('[data-panel-cancel]').onclick=()=>d.close();$('[data-panel-ok]').onclick=()=>{if(submit&&submit()===false)return;d.close();};}
function createClass(){panel('创建课堂','<label class="field">课堂名称<input id="class-name" placeholder="例如：足球 · 接传球" maxlength="24" value="足球 · 接传球"></label>','创建并选人',()=>{const name=$('#class-name').value.trim();if(!name){$('#class-name').focus();return false;}const id='new-'+Date.now();classes.push({id,name,short:name.replaceAll(' · ','').slice(0,6),status:'draft',tone:['green','blue','red'][classes.length%3],selected:new Set(),records:[]});classId=id;enterWorkbench({mode:'create'});});}
function refreshObjectManager(){
 $('.candidate-count').textContent='候选对象 '+candidateIds.length+' / '+CANDIDATE_LIMIT+' · 每次最多展示 5 个';
 $('.object-manager').innerHTML=candidateIds.map(id=>{const subject=subjects.find(s=>s.id===id);return '<div class="object-item tone-'+subject.tone+'"><span>'+subjectName(id)+'</span><button type="button" class="remove-object" data-remove-candidate="'+id+'" aria-label="删除候选对象 '+subjectName(id)+'">删除</button></div>';}).join('')||'<p>还没有候选对象，可以在下方添加。</p>';
 $('.new-object-fields').hidden=candidateIds.length>=CANDIDATE_LIMIT;$('.candidate-limit').hidden=candidateIds.length<CANDIDATE_LIMIT;
}
function removeCandidate(id){
 const index=candidateIds.indexOf(id);if(index<0)return;candidateIds.splice(index,1);
 for(const course of classes)if(course.status==='draft'){course.selected.delete(id);course.candidatePage=Math.min(course.candidatePage||0,Math.max(0,Math.ceil(candidateIds.length/PAGE_SIZE)-1));}
 refreshObjectManager();renderWorkbench();$('.object-manager-note').textContent='已删除候选 '+subjectName(id)+'；已有课堂记录保留。';
}
function manageObjects(){
 panel('观察对象','<p class="candidate-count"></p><div class="object-items object-manager"></div><p class="candidate-limit">已达到 10 个候选对象上限。</p><div class="new-object-fields"><label class="field">新增队伍<select id="object-team"><option value="blue">蓝队</option><option value="red">红队</option><option value="green">绿队</option></select></label><label class="field">号码<input id="object-number" inputmode="numeric" maxlength="2" placeholder="例如 08"></label></div><p class="object-manager-note" role="status">删除候选不会删除已有课堂中的对象或记录。</p>','完成',()=>{const num=$('#object-number').value.trim();if(num&&!$('.new-object-fields').hidden){if(!/^\d{1,2}$/.test(num)){$('.object-manager-note').textContent='请输入一至两位号码';return false;}const tone=$('#object-team').value,number=num.padStart(2,'0'),id=tone+number;if(candidateIds.includes(id)){$('.object-manager-note').textContent='候选名单中已有这个对象';return false;}if(candidateIds.length>=CANDIDATE_LIMIT)return false;if(!subjects.some(s=>s.id===id))subjects.push({id,tone,number,team:({blue:'蓝队',red:'红队',green:'绿队'})[tone]});candidateIds.push(id);enterWorkbench({mode:'update'});}else renderWorkbench();});
 $('#panel').classList.add('object-management');$('[data-panel-cancel]').textContent='关闭';refreshObjectManager();
}
function showExport(){panel('导出课堂',`<p>${esc(current().name)}</p><p>Excel 报告与原始账本分别保留。</p><div class="object-items"><span class="tone-green">Excel 报告</span><span class="tone-blue">TXT / JSON 账本</span></div><p>这是导出入口的交互示例，本页不生成正式报告。</p>`,'返回');}
document.addEventListener('click',event=>{const node=event.target.closest('button');if(!node||node.disabled||busy)return;if(node.dataset.removeCandidate){removeCandidate(node.dataset.removeCandidate);return;}if(node.dataset.class){if(classId===node.dataset.class)return;classId=node.dataset.class;enterWorkbench({mode:'switch'});return;}if(node.dataset.subject){if(node.dataset.mode==='select'){const set=current().selected;set.has(node.dataset.subject)?set.delete(node.dataset.subject):set.add(node.dataset.subject);updateDeck();}else openSubject(node);return;}if(node.dataset.record){const r=current().records.find(r=>r.id===node.dataset.record);if(r)openReview(r,view,node);return;}const action=node.dataset.action;if(!action)return;if(['starting','recording','saving','cancelled'].includes(phase)&&view==='observe'&&action!=='show-slider'){toast('请先松开并完成这一条观察');return;}if(action==='close-subject')closeSubject();else if(action==='flip-candidates')flipCandidates();else if(action==='create')createClass();else if(action==='objects')manageObjects();else if(action==='go')go();else if(action==='continue'||action==='show-recording'){if(current().status==='ended'||!current().selected.size){classId='draft';current().selected=new Set(['blue07','red03']);current().status='ongoing';}showObservation();}else if(action==='back-workbench'||action==='replay-entry')enterWorkbench();else if(action==='end-class'){current().status='ended';enterWorkbench();}else if(action==='export')showExport();else if(action==='show-slider'){openReview(structuredClone(fixtures[0]),view,node);}});
window.addEventListener('message',event=>{if(event.origin!==location.origin||!event.data)return;const d=event.data;if(d.source==='kdl-r1-recorder'){const entry=[...recorderFrames].find(([,f])=>f.contentWindow===event.source);if(!entry)return;const c=classes.find(c=>c.id===entry[0]);if(d.type==='phase'&&c.id===classId){phase=d.phase;const locked=['starting','recording','saving','cancelled'].includes(phase);$$('.view[data-view="observe"] .simple-nav button').forEach(b=>b.disabled=locked);}if(d.type==='records'){for(const r of d.records){const id=c.id+'-'+r.id,old=c.records.find(x=>x.id===id);if(old)old.revoked=r.revoked;else c.records.push({...r,id,subjects:[...c.selected],confirmed:false,time:'刚刚'});}}if(d.type==='review'){const r=c.records.find(x=>x.id===c.id+'-'+d.record.id);if(r&&c.id===classId)openReview(r,'observe',{frame:entry[1],recordId:d.record.id});}}else if(d.source==='kdl-r1-judgment'&&event.source===$('#detail-frame').contentWindow&&reviewPanel&&!reviewPanel.closing){if(d.type==='close'){closeReview();}else if(d.type==='confirmed'){if(reviewRecord){reviewRecord.confirmed=true;reviewRecord.judgments=d.judgments;}closeReview(()=>{if(subjectPanel)renderRecords();toast('已确认这条示例的逐项判断');});}else if(d.type==='delete'){if(reviewRecord)reviewRecord.revoked=true;closeReview(()=>{if(subjectPanel)renderRecords();toast('已撤销这条示例，原始记录保留');});}}});
window.addEventListener('resize',()=>{if(view==='workbench')updateDeck();});
enterWorkbench();
