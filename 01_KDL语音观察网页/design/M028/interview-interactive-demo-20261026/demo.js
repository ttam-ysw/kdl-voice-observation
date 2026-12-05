/* Standalone fictional demo. No microphone, account, storage, ASR, WSS or business API. */
(function(){
  'use strict';
  const $=s=>document.querySelector(s);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=n=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+(icons[n]||icons.file)+'</svg>';
  const button=(text,action,kind='',ico='',attrs='')=>'<button class="button '+kind+'" data-action="'+action+'" '+attrs+'>'+(ico?icon(ico):'')+text+'</button>';
  const linkButton=(text,action,ico='')=>'<button class="text-button" data-action="'+action+'">'+(ico?icon(ico):'')+text+'</button>';
  const clock=s=>Math.floor(Math.max(0,s)/60).toString().padStart(2,'0')+':'+Math.floor(Math.max(0,s)%60).toString().padStart(2,'0');
  const names={teacher:'周老师',lin:'林同学',zhang:'张同学',unknown:'声音 A · 待确认',unrelated:'无关人员'};
  const script=[
    ['teacher','刚才你们是怎么配合的？'],
    ['teacher','说说你当时的想法。'],
    ['lin','我先传给小宇，再跑到空位接球。'],
    ['lin','他看到我举手，就把球传了过来。'],
    ['lin','这样我们就有了更多的传球机会。'],
    ['teacher','这一次，你们做了什么调整？'],
    ['unknown','我们提前说好了往哪个方向跑。']
  ];
  let serial=20, lastTick=performance.now(), audioRange=null, playbackTarget=null, audioToken=0, toastTimer;
  const audio=$('#sample-player');
  const s={view:'list',role:new URLSearchParams(location.search).get('role')==='admin'?'admin':'observer',current:'sample-a',sessions:[],modal:null,edit:null,network:true,saveError:false,asrUnknown:false,reconciled:false,format:'audio',auto:true,speechWait:0,typeMs:0,playing:false,busy:false,scroll:{},returnView:'capture',modalReturn:null};
  function sample(id,title,student='lin'){
    return {id,title,phase:'ended',seconds:38,index:script.length,draft:null,turns:script.slice(0,4).map((x,i)=>({id:id+'-t'+i,speaker:x[0]==='lin'?student:x[0],voiceKey:'voice-a',text:x[1],first:x[1],start:i*6,end:i*6+5,history:[]}))};
  }
  function reset(){
    stopAudio();s.sessions=[sample('sample-a','足球配合练习'),sample('sample-b','小组练习后的交流','zhang')];s.current='sample-a';s.view='list';s.modal=null;s.edit=null;s.network=true;s.saveError=false;s.asrUnknown=false;s.reconciled=false;s.auto=true;s.speechWait=0;s.typeMs=0;s.scroll={};s.busy=false;render();
  }
  const current=()=>s.sessions.find(x=>x.id===s.current);
  const live=()=>current()?.phase==='recording';
  const readonly=()=>s.role==='reader';
  function header(title,subtitle,action='back',right=''){
    return '<div class="safe-top"></div><header class="screen-header"><button class="back" data-action="'+action+'" aria-label="返回">'+icon('back')+'</button><div class="header-main"><h2>'+title+'</h2><p>'+esc(subtitle)+'</p></div>'+(right||'<img class="header-logo" src="kdl-logo.png" alt="KDL">')+'</header>';
  }
  function footer(content,note=''){return '<footer class="screen-footer">'+content+(note?'<div class="footer-note">'+note+'</div>':'')+'</footer><div class="safe-bottom"></div>';}
  function prompt(){return '<div class="prompt"><div class="prompt-label">'+icon('question')+'可选追问</div><p>你当时为什么决定这样配合？</p></div>';}
  function groups(){
    const session=current(),turns=[...session.turns];
    if(session.draft)turns.push({...session.draft,pending:true,end:session.seconds});
    const output=[];
    turns.forEach(t=>{
      const key=t.speaker==='unknown'?t.voiceKey:t.speaker;
      const last=output.at(-1);
      if(last&&last.key===key){last.turns.push(t);last.end=t.end;}
      else output.push({id:t.id,key,speaker:t.speaker,turns:[t],start:t.start,end:t.end});
    });
    return output;
  }
  function rowMarkup(group){
    const unknown=group.speaker==='unknown'||group.speaker==='unrelated';
    const cls=group.speaker==='teacher'?'teacher':unknown?'unknown':'student';
    return '<article class="talk '+cls+'" data-group="'+group.id+'"><div class="talk-label"><span class="avatar">'+(unknown?'?':esc(names[group.speaker][0]))+'</span><span class="talk-name">'+esc(names[group.speaker])+'</span><span class="talk-time"></span><button class="play-inline" data-action="play-group" data-group="'+group.id+'" aria-label="回听'+esc(names[group.speaker])+'这段发言">'+icon('play')+'</button></div><div class="bubble"></div></article>';
  }
  function syncConversation(initial=false){
    const host=$('#talks');if(!host)return;
    const area=$('.screen-content'),follow=area&&area.scrollHeight-area.scrollTop-area.clientHeight<65;
    const data=groups(),valid=new Set(data.map(g=>g.id));
    [...host.children].forEach(el=>{if(!valid.has(el.dataset.group))el.remove();});
    const empty=$('#empty-conversation');if(empty)empty.hidden=data.length>0;
    for(const [index,g] of data.entries()){
      let row=host.querySelector('[data-group="'+g.id+'"]');
      if(!row){row=document.createElement('div');row.innerHTML=rowMarkup(g);row=row.firstElementChild;host.append(row);if(!initial)DemoMotion.arrival(row);}
      if(host.children[index]!==row)host.insertBefore(row,host.children[index]||null);
      const meta=clock(g.start)+'–'+clock(g.end);if(row.querySelector('.talk-time').textContent!==meta)row.querySelector('.talk-time').textContent=meta;
      const play=row.querySelector('.play-inline');play.hidden=live()||!g.turns.some(t=>!t.pending);play.classList.toggle('is-playing',s.playing&&playbackTarget===g.id);
      const bubble=row.querySelector('.bubble'),wanted=new Set(g.turns.map(t=>t.id));
      [...bubble.children].forEach(el=>{if(!wanted.has(el.dataset.turn))el.remove();});
      for(const turn of g.turns){
        let node=bubble.querySelector('[data-turn="'+turn.id+'"]');
        if(turn.pending){
          if(!node||!node.classList.contains('draft-wrap')){
            if(node)node.remove();node=document.createElement('div');node.className='draft-wrap';node.dataset.turn=turn.id;node.innerHTML='<div class="partial"></div><div class="draft-label"></div>';bubble.append(node);
          }
          const text=turn.text||'…';if(node.firstElementChild.textContent!==text)node.firstElementChild.textContent=text;
          node.lastElementChild.textContent=!s.network?'转写已暂停':live()?'正在转写 · 模拟':'待继续';
        }else{
          if(!node||node.classList.contains('draft-wrap')){
            if(node)node.remove();node=document.createElement('button');node.type='button';node.className='utterance';node.dataset.action='edit-turn';node.dataset.turn=turn.id;bubble.append(node);
          }
          node.disabled=readonly();if(node.textContent!==turn.text)node.textContent=turn.text;
        }
      }
    }
    if(follow&&area&&!s.modal)area.scrollTop=area.scrollHeight;
  }
  function listPage(){
    const admin=s.role==='admin',reader=readonly();
    return header(admin?'访谈资料':'课堂访谈',(admin?'管理端 · ':reader?'同课只读 · ':'')+'足球 · 四年级（2）班','demo-menu')+
      '<main class="screen-content"><div class="page-heading">'+(admin?'同课访谈':'本课访谈')+'</div><p class="page-subtitle">打开示例记录，或体验一场模拟访谈。</p><div class="section-label">演示记录</div><div class="record-list">'+s.sessions.slice().reverse().map(x=>'<button class="record-item" data-action="open-session" data-session="'+x.id+'"><span class="record-icon">'+icon('mic')+'</span><span class="record-copy"><h3>'+esc(x.title)+'</h3><p>周老师、'+(x.id==='sample-b'?'张同学':'林同学')+'<br>'+clock(x.seconds)+' · '+(x.phase==='ended'?'已结束':'已暂停')+'</p>'+(x.id.startsWith('new-')?'<span class="badge">本次演示创建</span>':'')+'</span>'+icon('next')+'</button>').join('')+'</div><p class="demo-notice">全部为虚构示例，刷新页面会恢复初始状态。</p></main>'+
      footer(admin||reader?'':button('开始新访谈','start','primary full','mic'),'仅模拟操作，不申请麦克风权限');
  }
  function capturePage(){
    const session=current(),ended=session.phase==='ended'||readonly();
    let html=header('课堂访谈','足球 · 四年级（2）班','back',session.phase==='paused'&&!s.saveError?linkButton('资料','archive'):'');
    html+=ended?'<div class="mini-complete">'+icon('check')+(readonly()?'同课访谈 · 只读':'访谈已结束')+'<span>'+clock(session.seconds)+' · 演示</span></div>':
      '<div class="status-row"><span class="status-dot capture-dot '+(!live()?'paused':'')+'"></span><span class="capture-status '+(live()?'red':'muted')+'">'+(live()?'录音中':'已暂停')+'</span><strong class="duration">'+clock(session.seconds)+'</strong><span class="saved">'+icon('check')+'原音保存 · 模拟</span></div>';
    if(!s.network)html+='<div class="notice-row">'+icon('offline')+'模拟断网，原音继续保存，转写暂停</div>';
    if(readonly())html+='<div class="readonly-note">同课只读 · 可回听和导出</div>';
    html+='<main class="screen-content conversation" tabindex="0" aria-label="对话记录"><p class="conversation-intro">'+esc(session.title)+'</p><div id="talks"></div><div id="empty-conversation" class="demo-empty">'+icon('mic')+'<h3>开始模拟对话</h3><p>字幕会自动出现。<br>同一人继续说，文字留在同一个框。</p></div></main>';
    if(ended)return html+footer('<div class="end-note">'+icon('check')+'原音与文字已保存 · 模拟</div>'+button('资料与导出','archive','primary full','file'));
    return html+footer(prompt()+'<div class="button-row">'+button(live()?'暂停':'继续访谈',live()?'pause':'resume','primary',live()?'pause':'mic')+button('结束访谈','end','stop','stop')+'</div>','点已保存文字，可回听、改字或确认发言人');
  }
  function waveform(){return '<div class="waveform" aria-hidden="true">'+Array.from({length:40},(_,i)=>'<i style="height:'+(12+(i*17)%37)+'px"></i>').join('')+'</div>';}
  function archivePage(){
    return header('资料与导出',current().title,'back')+'<main class="screen-content"><div class="section-label">保存情况 · 模拟</div><div class="status-checks" style="margin-top:0"><div class="check-line">'+icon('check')+'本机原音<span class="value">已保存</span></div><div class="check-line">'+icon(s.network?'check':'cloud')+'服务器原音<span class="value">'+(s.network?'已保存':'等待联网')+'</span></div><div class="check-line">'+icon(s.asrUnknown?'alert':'check')+'访谈文字'+(s.asrUnknown?linkButton('待核对','asr-sheet'):'<span class="value">已保存</span>')+'</div></div><section class="player"><div class="player-top">'+icon('headphones')+'回听示例音效<span class="tag">非真实录音</span></div>'+waveform()+'<input class="player-range" type="range" min="0" max="24" step=".1" value="'+(audio.currentTime||0)+'" aria-label="播放位置"><div class="player-times"><span class="play-position">'+clock(audio.currentTime||0)+'</span><span>00:24</span></div><div class="player-actions"><button data-action="seek-back" aria-label="后退10秒">'+icon('rewind')+'</button><button class="main-play" data-action="play-audio" aria-label="播放或暂停示例音效">'+icon(s.playing?'pause':'play')+'</button><button data-action="seek-next" aria-label="前进10秒">'+icon('forward')+'</button></div></section><div class="section-label">导出内容</div><div class="export-options">'+['text','audio'].map((f,i)=>'<button class="export-option '+(s.format===f?'active':'')+'" data-action="format" data-format="'+f+'" aria-pressed="'+(s.format===f)+'"><i class="choice-dot"></i><strong>'+(i?'文字＋示例音效':'文字记录')+'</strong><span>'+(i?'ZIP 演示包':'TXT 演示文件')+'</span></button>').join('')+'</div><p class="bottom-help">下载只包含当前虚构文字和本地生成的音效，<br>不会读取或导出你的真实资料。</p></main>'+footer(button(s.busy?'正在打包…':'导出演示资料','download','primary full','download',s.busy?'disabled':''),'刷新页面将重置本次演示修改');
  }
  function recoveryPage(){
    const seconds=current().seconds;
    return header('原音待保存','模拟保存失败','blocked-back')+'<main class="screen-content"><div class="recovery-hero"><div class="recovery-icon">'+icon('alert')+'</div><h3>录音已暂停</h3><p>演示最近一小段原音尚未保存。<br>可以重试保存，或导出演示尾音。</p></div><div class="saved-range"><div class="range-row"><span>'+icon('check')+' 模拟已保存</span><strong class="green">'+clock(Math.max(0,seconds-3))+'</strong></div><div class="range-row"><span>模拟待保存尾音</span><strong class="red">约3秒</strong></div></div><p class="bottom-help">这是故障演示，没有真实录音丢失。<br>恢复后由你点击继续，不自动开始。</p></main>'+footer('<div class="stack">'+button('重试保存','retry-save','primary full','refresh')+button('导出演示尾音','export-tail','full','download')+'</div>');
  }
  function sheet(title,body,foot,close='close-modal'){
    return '<div class="sheet-backdrop"><section class="sheet" role="dialog" aria-modal="true" aria-label="'+title+'"><div class="sheet-handle"></div><header class="sheet-heading"><h3>'+title+'</h3><button class="icon-button neutral" data-action="'+close+'" aria-label="关闭">'+icon('close')+'</button></header><div class="sheet-body">'+body+'</div><footer class="sheet-footer">'+foot+'</footer></section></div>';
  }
  function modalMarkup(){
    if(s.modal==='edit'){
      const t=current().turns.find(t=>t.id===s.edit.id);
      return sheet('整理这句话','<div class="field-label"><span>'+clock(t.start)+'–'+clock(t.end)+'</span>'+linkButton(live()?'暂停并回听':'回听示例','play-selected',s.playing?'pause':'play')+'</div><label class="field-label" for="sentence">这句话的文字</label><textarea id="sentence" class="text-editor" maxlength="1000">'+esc(s.edit.text)+'</textarea><label class="field-label" for="speaker">发言人</label><select id="speaker" class="identity-select">'+Object.entries(names).map(([id,name])=>'<option value="'+id+'" '+(s.edit.speaker===id?'selected':'')+'>'+esc(name)+'</option>').join('')+'</select><p class="scope-note">仅修改这一句，其他发言保持原样。<br>回听播放预置音效，不使用麦克风。</p><p class="field-error" id="edit-error"></p>',button('保存修改','save-edit','primary full'));
    }
    if(s.modal==='leave')return sheet('访谈还在进行','<p class="confirm-copy">先结束并保存这次模拟访谈，再返回记录列表。</p>','<div class="button-row">'+button('继续访谈','close-modal','primary')+button('结束并返回','finish-leave','stop')+'</div>');
    if(s.modal==='asr')return sheet('这段文字还需核对','<div class="info-banner">原音已保存 · 模拟<br>'+(s.reconciled?'原请求仍未知。':'部分文字结果待确认。')+'</div><p class="confirm-copy">'+(s.reconciled?'真实应用中重新转写可能重复计费。本 Demo 只演示这个选择，不调用服务，不产生费用。':'先核对已有请求，不直接重新发送。这里所有结果均为模拟。')+'</p>',s.reconciled?'<div class="button-row">'+button('稍后处理','close-modal','secondary')+button('模拟重新转写','retry-asr','primary')+'</div>':button('核对已有转写','reconcile','primary full','refresh'));
    if(s.modal==='reset')return sheet('重置本次演示','<p class="confirm-copy">会清空本页的虚构修改与新建示例，恢复初始 Demo。真实账号和资料不受影响。</p>','<div class="button-row">'+button('取消','close-modal','secondary')+button('重置 Demo','confirm-reset','primary')+'</div>');
    if(s.modal==='demo')return sheet('演示选项','<p class="demo-menu-description">只操控虚构场景。不会录音、连接转写或保存到真实资料。刷新会重置。</p><div class="menu-label">自动字幕</div><div class="menu-row">'+button(s.auto?'暂停自动演示':'开启自动演示','toggle-auto','secondary')+'</div><div class="menu-label">模拟下一段讲话</div><div class="demo-menu-grid">'+button('同一个人再说一句','append-same','')+button('换一位发言人','append-other','')+'</div><div class="menu-label">体验状态</div><div class="demo-menu-grid">'+[['normal','正常访谈'],['offline','网络断开'],['recovery','保存失败'],['asr','转写待核对']].map(([id,label])=>button(label,'scenario','','','data-scenario="'+id+'"')).join('')+'</div><div class="menu-label">查看角色</div><div class="demo-menu-grid">'+[['observer','观察端'],['admin','管理端'],['reader','同课只读']].map(([id,label])=>button(label,'role',s.role===id?'active':'','','data-role="'+id+'"')).join('')+'</div><p class="action-note">回听为电脑生成的轻声音效，不是真人录音。导出可下载虚构 TXT／ZIP 文件。</p>',button('重置 Demo','ask-reset','full'));
    return '';
  }
  function render(){
    const previous=DemoMotion.before();
    const old=$('.screen-content'),oldView=$('.screen')?.dataset.view;if(old&&oldView)s.scroll[oldView]=old.scrollTop;
    const html=s.view==='list'?listPage():s.view==='archive'?archivePage():s.view==='recovery'?recoveryPage():capturePage();
    $('#demo-app').innerHTML='<section class="screen" data-view="'+s.view+'" data-modal="'+(s.modal||'')+'" data-phase="'+current().phase+'">'+html+modalMarkup()+'</section>';
    const area=$('.screen-content');if(area)area.scrollTop=s.scroll[s.view]||0;
    syncConversation(true);
    const backdrop=$('.sheet-backdrop');
    if(backdrop){[...backdrop.parentElement.children].forEach(el=>{if(el!==backdrop)el.inert=true;});$('.sheet-heading button')?.focus({preventScroll:true});}
    $('.demo-ribbon button').disabled=Boolean(s.modal);
    if(!s.modal){const target=s.focusTurn&&$('[data-turn="'+s.focusTurn+'"]');target?.focus({preventScroll:true});s.focusTurn=null;}
    updatePlayback();
    DemoMotion.after(previous,$('#demo-app > .screen'));
  }
  function notify(text){
    $('.toast')?.remove();const el=document.createElement('div');el.className='toast';el.role='status';el.textContent=text;$('.screen').append(el);
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.remove(),2600);
  }
  function navigate(view){stopAudio();s.modal=null;s.view=view;render();}
  function pause(){if(live())current().phase='paused';lastTick=performance.now();}
  function commitDraft(){
    const session=current(),d=session.draft;
    if(d?.text){session.turns.push({id:d.id,speaker:d.speaker,voiceKey:d.voiceKey,text:d.text,first:d.text,start:d.start,end:session.seconds,history:[]});}
    session.draft=null;s.typeMs=0;s.speechWait=.7;
  }
  function finish(){pause();commitDraft();current().phase='ended';stopAudio();}
  function start(){
    pause();stopAudio();const id='new-'+(++serial);
    s.sessions.push({id,title:'新访谈 · 演示 '+(serial-20),phase:'recording',seconds:0,index:0,draft:null,turns:[]});
    s.current=id;s.view='capture';s.modal=null;s.network=true;s.saveError=false;s.asrUnknown=false;s.auto=true;s.speechWait=.7;s.typeMs=0;lastTick=performance.now();render();
  }
  function nextDraft(forcedSpeaker=null){
    const session=current(),item=script[session.index%script.length];
    const speaker=forcedSpeaker||item[0],text=forcedSpeaker?(speaker==='teacher'?'这一次，你们做了什么调整？':'后来我们又试了一次，配合得更好了。'):item[1];
    session.draft={id:'turn-'+(++serial),speaker,voiceKey:'demo-voice-a',text:'',full:text,start:session.seconds};
    session.index++;s.typeMs=0;
  }
  function inject(other){
    if(s.view==='list')s.current='sample-a';
    stopAudio();current().phase='recording';commitDraft();s.auto=false;s.network=true;s.saveError=false;
    const previous=current().turns.at(-1)?.speaker||'teacher',speaker=other?(previous==='teacher'?'lin':'teacher'):previous;
    nextDraft(speaker);current().draft.text=current().draft.full;current().seconds+=4;commitDraft();s.modal=null;s.view='capture';render();
    notify(other?'已切换发言人，新开一个对话框。':'同一人继续讲话，追加在原对话框。');
  }
  function scenario(kind){
    if(readonly()){notify('同课只读模式可回听和导出；先切回观察端再体验录音场景。');return;}
    if(s.view==='list')s.current='sample-a';
    stopAudio();s.modal=null;s.saveError=false;
    if(kind==='normal'){s.network=true;s.asrUnknown=false;current().phase='recording';s.view='capture';s.auto=true;}
    if(kind==='offline'){s.network=false;current().phase='recording';s.view='capture';}
    if(kind==='recovery'){pause();s.saveError=true;s.view='recovery';}
    if(kind==='asr'){pause();s.network=true;s.asrUnknown=true;s.reconciled=false;s.view='archive';}
    lastTick=performance.now();render();
  }
  function stopAudio(){audioToken++;audio.pause();s.playing=false;audioRange=null;playbackTarget=null;}
  async function play(target,range){
    if(s.playing&&playbackTarget===target){stopAudio();updatePlayback();return;}
    stopAudio();pause();const token=audioToken;
    playbackTarget=target;audioRange=range;audio.currentTime=range?range[0]:Math.min(audio.currentTime||0,23.9);
    try{await audio.play();if(token!==audioToken)return;s.playing=true;updatePlayback();notify('正在播放预置演示音效，不是真人录音。');}
    catch{if(token===audioToken){s.playing=false;notify('浏览器未播放音效，请再点一次播放。');}}
  }
  function updatePlayback(){
    const p=$('.play-position'),range=$('.player-range'),b=$('.main-play');
    if(p)p.textContent=clock(audio.currentTime);if(range&&document.activeElement!==range)range.value=String(audio.currentTime||0);if(b)b.innerHTML=icon(s.playing?'pause':'play');
    const editPlay=$('[data-action="play-selected"]');if(editPlay)editPlay.innerHTML=icon(s.playing?'pause':'play')+(s.playing?'暂停回听':live()?'暂停并回听':'回听示例');
    document.querySelectorAll('.play-inline').forEach(el=>{const active=s.playing&&playbackTarget===el.dataset.group;el.classList.toggle('is-playing',active);el.innerHTML=icon(active?'pause':'play');});
    const status=$('.capture-status'),dot=$('.capture-dot');
    if(status){status.textContent=live()?'录音中':'已暂停';status.className='capture-status '+(live()?'red':'muted');}
    if(dot)dot.classList.toggle('paused',!live());
    $('.screen')?.classList.toggle('is-recording',live());
    $('.player')?.classList.toggle('is-playing',s.playing);
  }
  audio.addEventListener('timeupdate',()=>{if(audioRange&&audio.currentTime>=audioRange[1])stopAudio();updatePlayback();});
  audio.addEventListener('ended',()=>{stopAudio();audio.currentTime=0;updatePlayback();});
  audio.addEventListener('error',()=>{stopAudio();updatePlayback();notify('演示音效未加载，可继续查看页面与文字。');});
  const encoder=new TextEncoder();
  function crc(bytes){let value=0xffffffff;for(const x of bytes){value^=x;for(let i=0;i<8;i++)value=(value>>>1)^((value&1)?0xedb88320:0);}return (value^0xffffffff)>>>0;}
  function zip(files){
    let offset=0;const parts=[],centers=[];
    for(const [name,bytes] of files){const filename=encoder.encode(name),hash=crc(bytes),head=new Uint8Array(30+filename.length),dv=new DataView(head.buffer);
      dv.setUint32(0,0x04034b50,true);dv.setUint16(4,20,true);dv.setUint16(6,0x0800,true);dv.setUint32(14,hash,true);dv.setUint32(18,bytes.length,true);dv.setUint32(22,bytes.length,true);dv.setUint16(26,filename.length,true);head.set(filename,30);
      const central=new Uint8Array(46+filename.length),cd=new DataView(central.buffer);cd.setUint32(0,0x02014b50,true);cd.setUint16(4,20,true);cd.setUint16(6,20,true);cd.setUint16(8,0x0800,true);cd.setUint32(16,hash,true);cd.setUint32(20,bytes.length,true);cd.setUint32(24,bytes.length,true);cd.setUint16(28,filename.length,true);cd.setUint32(42,offset,true);central.set(filename,46);
      parts.push(head,bytes);centers.push(central);offset+=head.length+bytes.length;
    }
    const size=centers.reduce((a,x)=>a+x.length,0),end=new Uint8Array(22),ed=new DataView(end.buffer);ed.setUint32(0,0x06054b50,true);ed.setUint16(8,files.length,true);ed.setUint16(10,files.length,true);ed.setUint32(12,size,true);ed.setUint32(16,offset,true);
    return new Blob([...parts,...centers,end],{type:'application/zip'});
  }
  async function download(tail=false){
    if(s.busy)return;s.busy=true;
    const snapshot=JSON.parse(JSON.stringify(current()));
    const text='KDL 交互 Demo · 全部为虚构示例\n不是实际录音或识别结果。\n\n'+snapshot.turns.map(t=>clock(t.start)+' '+names[t.speaker]+'\n'+t.text+(t.history.length?'\n[首次文字] '+t.first:'')).join('\n\n');
    const sourceButton=$('[data-action="'+(tail?'export-tail':'download')+'"]');if(sourceButton){sourceButton.disabled=true;sourceButton.textContent='正在准备…';}
    try{
      let blob,name;
      if(s.format==='text'&&!tail){blob=new Blob(['\uFEFF'+text],{type:'text/plain;charset=utf-8'});name='KDL-demo-transcript.txt';}
      else{
        // The only fetch in this demo: a bundled, synthetic WAV; no credentials.
        const response=await fetch(new URL('sample.wav',location.href),{credentials:'omit',cache:'force-cache'});
        if(!response.ok)throw Error('sample not available');
        const bytes=new Uint8Array(await response.arrayBuffer());
        if(tail){blob=new Blob([bytes],{type:'audio/wav'});name='KDL-demo-sample-NOT-real-tail.wav';}
        else{blob=zip([['transcript.txt',encoder.encode(text)],['sample-NOT-real-recording.wav',bytes],['README.txt',encoder.encode('虚构交互 Demo。音频为离线生成的轻声音效，不对应真实人物、麦克风或转写。\n')]]);name='KDL-demo-materials.zip';}
      }
      const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);notify('已生成演示文件，只包含虚构资料。');
    }catch{notify('演示文件暂未生成，请重新点击导出。');}
    finally{s.busy=false;if(sourceButton?.isConnected){sourceButton.disabled=false;sourceButton.innerHTML=icon('download')+(tail?'导出演示尾音':'导出演示资料');}}
  }
  document.addEventListener('input',event=>{
    if(event.target.id==='sentence'&&s.edit)s.edit.text=event.target.value;
    if(event.target.id==='speaker'&&s.edit)s.edit.speaker=event.target.value;
    if(event.target.classList.contains('player-range')){audio.currentTime=Number(event.target.value);updatePlayback();}
  });
  document.addEventListener('change',event=>{if(event.target.id==='speaker'&&s.edit)s.edit.speaker=event.target.value;});
  document.addEventListener('click',event=>{
    const target=event.target.closest('[data-action]');if(!target||target.disabled)return;
    const action=target.dataset.action;
    if(action==='demo-menu'){s.modalReturn=s.modal;s.modal='demo';render();return;}
    if(action==='close-modal'){const was=s.modal;s.modal=s.modalReturn;s.modalReturn=null;if(was==='edit'){stopAudio();s.focusTurn=s.edit.id;s.edit=null;}render();return;}
    if(action==='start'){start();return;}
    if(action==='open-session'){pause();s.current=target.dataset.session;s.saveError=false;s.asrUnknown=false;navigate('capture');return;}
    if(action==='pause'){pause();render();return;}
    if(action==='resume'){if(s.saveError||readonly())return;stopAudio();current().phase='recording';lastTick=performance.now();render();return;}
    if(action==='end'){finish();s.modal=null;render();return;}
    if(action==='finish-leave'){finish();navigate('list');return;}
    if(action==='back'){
      if(s.view==='archive'){navigate('capture');return;}
      if(s.saveError){notify('这是保存失败演示，请先重试或在演示选项切换场景。');return;}
      if(live()){s.modal='leave';render();return;}
      navigate('list');return;
    }
    if(action==='archive'){pause();navigate('archive');return;}
    if(action==='edit-turn'){
      if(readonly())return;const t=current().turns.find(t=>t.id===target.dataset.turn);if(!t)return;
      stopAudio();s.edit={id:t.id,text:t.text,speaker:t.speaker};s.modal='edit';render();return;
    }
    if(action==='save-edit'){
      if(readonly())return;const text=s.edit.text.trim();if(!text){$('#edit-error').textContent='请保留这句话的内容。';return;}
      const t=current().turns.find(t=>t.id===s.edit.id);t.history.push({text:t.text,speaker:t.speaker});t.text=text;t.speaker=s.edit.speaker;stopAudio();s.focusTurn=t.id;s.modal=null;s.edit=null;render();notify('已修改这一句，其他发言不变。');return;
    }
    if(action==='play-selected'){const i=current().turns.findIndex(t=>t.id===s.edit.id);play('selected',[i%6*3,Math.min(24,i%6*3+3)]);return;}
    if(action==='play-group'){const index=groups().findIndex(g=>g.id===target.dataset.group);play(target.dataset.group,[Math.max(0,index*6%18),Math.min(24,index*6%18+6)]);return;}
    if(action==='play-audio'){play('full',null);return;}
    if(action==='seek-back'||action==='seek-next'){audio.currentTime=Math.min(24,Math.max(0,audio.currentTime+(action==='seek-back'?-10:10)));updatePlayback();return;}
    if(action==='format'){s.format=target.dataset.format;render();return;}
    if(action==='download'){download();return;}
    if(action==='export-tail'){download(true);return;}
    if(action==='retry-save'){s.saveError=false;current().phase='paused';navigate('capture');notify('模拟保存完成。点击继续才会恢复演示录音。');return;}
    if(action==='blocked-back'){notify('先处理演示尾音，或从演示选项切回正常场景。');return;}
    if(action==='asr-sheet'){s.modal='asr';render();return;}
    if(action==='reconcile'){s.reconciled=true;render();return;}
    if(action==='retry-asr'){s.asrUnknown=false;s.modal=null;render();notify('模拟转写已补齐，没有发送音频或产生费用。');return;}
    if(action==='toggle-auto'){s.auto=!s.auto;s.modal=null;render();return;}
    if(action==='append-same'||action==='append-other'){if(readonly()){notify('切回观察端后可模拟追加发言。');return;}inject(action==='append-other');return;}
    if(action==='scenario'){scenario(target.dataset.scenario);return;}
    if(action==='role'){pause();stopAudio();s.role=target.dataset.role;s.modal=null;s.view='list';render();return;}
    if(action==='ask-reset'){s.modal='reset';render();return;}
    if(action==='confirm-reset'){reset();}
  });
  function tick(now){
    const dt=Math.min(.3,(now-lastTick)/1000);lastTick=now;
    if(!live()||document.hidden)return;
    current().seconds+=dt;
    const duration=$('.duration');if(duration&&duration.textContent!==clock(current().seconds))duration.textContent=clock(current().seconds);
    if(!s.auto||!s.network||s.modal==='demo'||s.modal==='reset')return;
    if(s.speechWait>0){s.speechWait-=dt;return;}
    if(!current().draft){nextDraft();}
    const d=current().draft;s.typeMs+=dt*1000;
    const count=Math.floor(s.typeMs/110);
    if(count>d.text.length){d.text=d.full.slice(0,count);if(d.text===d.full)commitDraft();syncConversation();}
  }
  setInterval(()=>tick(performance.now()),100);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&live()){pause();if(!s.modal)render();else updatePlayback();}if(document.hidden){stopAudio();updatePlayback();}});
  document.addEventListener('keydown',e=>{
    const sheet=$('.sheet');if(!sheet)return;
    if(e.key==='Escape'){e.preventDefault();$('[data-action="close-modal"]')?.click();return;}
    if(e.key==='Tab'){const items=[...sheet.querySelectorAll('button:not(:disabled),textarea,select')],first=items[0],last=items.at(-1);
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}
  });
  const viewport=()=>document.documentElement.style.setProperty('--demo-height',(window.visualViewport?.height||innerHeight)+'px');
  window.visualViewport?.addEventListener('resize',viewport);window.addEventListener('resize',viewport);
  window.addEventListener('pagehide',stopAudio);
  window.KdlInterviewDemo={state:()=>JSON.parse(JSON.stringify({view:s.view,role:s.role,phase:current()?.phase,seconds:current()?.seconds,turns:current()?.turns,draft:current()?.draft,network:s.network,saveError:s.saveError,asrUnknown:s.asrUnknown,playing:s.playing,groups:groups().map(g=>({id:g.id,key:g.key,count:g.turns.length})),sessions:s.sessions.length,modal:s.modal})),fixtureOnly:true};
  viewport();reset();
})();
