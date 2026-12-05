import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,dirname} from 'node:path';
const dir=dirname(fileURLToPath(import.meta.url));
const logo=readFileSync(join(dir,'../../../app/frontend/assets/kdl-logo-hd.png')).toString('base64');
const paths={
 back:'<path d="m14 5-7 7 7 7"/>',
 more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>',
 chevron:'<path d="m9 5 7 7-7 7"/>',
 check:'<path d="m5 12 4 4L19 6"/>',
 pause:'<path d="M8 6v12M16 6v12" stroke-width="3.4"/>',
 stop:'<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
 play:'<path d="m9 6 9 6-9 6Z" fill="currentColor" stroke="none"/>',
 people:'<circle cx="9" cy="7.5" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5"/>',
 question:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 16h.01"/>',
 list:'<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
 edit:'<path d="m15 4 5 5M4 20l1-5L16 4a2.1 2.1 0 0 1 3 3L8 18Z"/>',
 arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',
 mic:'<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 10v2a6 6 0 0 0 12 0v-2M12 18v3M9 21h6"/>'
};
const icon=(name,cls='')=>'<svg class="icon '+cls+'" viewBox="0 0 24 24" aria-hidden="true">'+paths[name]+'</svg>';
const wave=(cls='')=>'<span class="wave '+cls+'" aria-hidden="true">'+[8,15,9,22,33,17,26,41,25,49,34,18,31,46,22,35,18,28,42,21,12,23,14,8].map((h,i)=>'<i style="height:'+h+'px;--i:'+i+'"></i>').join('')+'</span>';
const saved='<span class="saved">'+icon('check')+'原音已保存</span>';
const labelSaved='<span class="word-saved">'+icon('check')+'已保存</span>';
function header(){return '<header class="app-head"><button aria-label="返回课堂" class="icon-btn">'+icon('back')+'</button><img class="logo" src="data:image/png;base64,'+logo+'" alt="KDL"><div class="head-copy"><h2>课堂访谈</h2><span>足球 · 四年级</span></div><button aria-label="更多" class="icon-btn">'+icon('more')+'</button></header><div class="record-status"><span class="record-label"><i></i>录音中</span><strong>03:24</strong>'+saved+'</div>';}
function tabs(active='访谈'){return '<nav class="tabs" aria-label="访谈任务">'+['访谈','原话','原音'].map(s=>'<button class="'+(s===active?'active':'')+'">'+s+'</button>').join('')+'</nav>';}
function followup(cls=''){return '<aside class="followup '+cls+'"><div class="followup-icon">'+icon('question')+'</div><div><span class="eyebrow">可选追问</span><p>当时你是怎么决定的？</p></div><button class="small-icon" aria-label="查看追问">'+icon('chevron')+'</button></aside>';}
function footer(){return '<footer class="bottom"><button class="identity-notice">'+icon('people')+'<span>声音 A <small>待确认身份</small></span>'+icon('chevron')+'</button><div class="controls"><button class="pause">'+icon('pause')+'暂停</button><button class="finish">'+icon('stop')+'结束访谈</button></div><span class="home-indicator"></span></footer>';}
const meta=(name,time,cls='')=>'<div class="turn-meta '+cls+'"><strong>'+name+'</strong><span>'+time+'</span></div>';
const variants=[
 {id:'01',slug:'dialogue',name:'对话气泡',caption:'问与答放在一起，读起来最自然。',body:
 '<main class="content dialogue"><div class="chat-log"><article class="chat teacher"><span class="avatar green">周</span><div>'+meta('周老师','02:51')+'<p class="bubble">刚才你们是怎么配合的？</p><span class="quiet-saved">已保存</span></div></article><article class="chat student"><div>'+meta('林同学','03:08')+'<p class="bubble">我先传给小宇，<br>再跑到空位接球。</p><span class="quiet-saved">已保存</span></div><span class="avatar blue">林</span></article><article class="live-chat"><div class="live-meta"><span class="live-dot"></span>正在转写 <span>尚未确定</span></div><p>后来我们又试了一次<span class="cursor"></span></p></article></div>'+followup()+'</main>'},
 {id:'02',slug:'caption',name:'实时字幕',caption:'当前发言放大，适合现场快速扫读。',body:
 '<main class="content caption"><div class="focus-quote"><div class="speaker-line"><span class="avatar blue">林</span><div><strong>林同学</strong><span>当前发言</span></div><span class="focus-time">03:08</span></div><p class="large-quote">我先传给小宇，<br>再跑到<span>空位</span><br>接球。</p><div class="caption-meta">'+labelSaved+'</div><div class="live-caption"><span>正在转写 · 尚未确定</span><p>后来我们又试了一次<span class="cursor"></span></p></div>'+wave('focus-wave')+'</div>'+followup('plain')+'</main>'},
 {id:'03',slug:'cards',name:'人物卡片',caption:'用熟悉的三色卡牌，突出当前说话人。',body:
 '<main class="content cards"><section class="speaker-fan" aria-label="本次访谈人物"><article class="speaker-card teacher-card"><small>观察员</small><b>周</b><strong>周老师</strong></article><article class="speaker-card student-card"><small>正在发言</small><b>07</b><strong>林同学</strong><span class="mini-wave"><i></i><i></i><i></i><i></i><i></i></span></article><article class="speaker-card unknown-card"><small>未确认</small><b>A</b><strong>声音 A</strong></article></section><section class="speaker-quote"><div class="quote-meta"><strong>林同学</strong><span>03:08</span>'+labelSaved+'</div><p class="quote-text">我先传给小宇，再跑到空位接球。</p><div class="live-compact"><small>正在转写 · 尚未确定</small><p>后来我们又试了一次…</p></div><button class="all-words">查看全部原话'+icon('arrow')+'</button></section>'+followup()+'</main>'},
 {id:'04',slug:'timeline',name:'访谈时间线',caption:'原话与录音时点对齐，方便回看定位。',body:
 '<main class="content timeline"><section class="timeline-log"><article class="timeline-row"><div class="time">02:51</div><i class="node green-node"></i><div class="timeline-turn"><div class="timeline-who"><strong>周老师</strong><button aria-label="回听周老师原话" class="play">'+icon('play')+'</button></div><p>刚才你们是怎么配合的？</p><span class="quiet-saved">原话已保存</span></div></article><article class="timeline-row"><div class="time">03:08</div><i class="node"></i><div class="timeline-turn"><div class="timeline-who"><strong>林同学</strong><button aria-label="回听林同学原话" class="play">'+icon('play')+'</button></div><p>我先传给小宇，再跑到空位接球。</p><span class="quiet-saved">原话已保存</span></div></article><article class="timeline-row current"><div class="time">03:24</div><i class="node red-node"></i><div class="timeline-turn"><span class="live-meta">正在转写 · 尚未确定</span><p>后来我们又试了一次<span class="cursor"></span></p></div></article></section>'+followup('plain')+'</main>'},
 {id:'05',slug:'guide',name:'提问引导',caption:'问题在上、回答在下，适合按提纲访谈。',body:
 '<main class="content guide"><section class="question-card"><div class="question-caption"><span>'+icon('list')+'访谈提纲</span><small>1 / 4</small></div><h3>刚才你们是<br>怎么配合的？</h3><div class="question-nav"><button aria-label="上一题" class="previous">'+icon('back')+'</button><span>团队配合</span><button aria-label="下一题">'+icon('chevron')+'</button></div></section>'+followup('compact')+'<section class="answer-card"><div class="answer-head"><span class="avatar blue">林</span><strong>林同学</strong>'+labelSaved+'</div><p>我先传给小宇，<br>再跑到空位接球。</p><div class="live-compact"><small>正在转写 · 尚未确定</small><p>后来我们又试了一次…</p></div></section></main>'}
];
const css=readFileSync(join(dir,'style.css'),'utf8');
const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KDL 访谈界面 · 五个候选</title><style>'+css+'</style></head><body><div class="board"><header class="board-head"><div><div class="board-kicker"><span></span>KDL INTERVIEW / UI EXPLORATION</div><h1>课堂访谈，五种界面方向</h1><p>同一场访谈，不同的信息重心。</p></div><div class="board-note"><b>HTML / CSS 浏览器渲染</b><span>静态设计候选 · 虚构资料 · 2026.10.25</span></div></header><div class="candidates">'+variants.map(v=>'<article class="candidate" data-design="'+v.id+'"><div class="candidate-heading"><span>'+v.id+'</span><h2>'+v.name+'</h2></div><div class="phone"><div class="screen v'+v.id+'">'+header()+tabs()+v.body+footer()+'</div></div><p class="candidate-caption">'+v.caption+'</p></article>').join('')+'</div><footer class="board-footer"><span>红 · 录音与结束</span><span>蓝 · 操作与原话</span><span>绿 · 保存与提问</span><p>所有候选保留：原话 / 原音入口、身份待确认、暂停 / 结束访谈</p></footer></div></body></html>';
writeFileSync(join(dir,'index.html'),html,'utf8');
writeFileSync(join(dir,'candidates.json'),JSON.stringify(variants.map(({id,slug,name,caption})=>({id,slug,name,caption})),null,2),'utf8');
console.log('Built five static HTML design candidates.');

