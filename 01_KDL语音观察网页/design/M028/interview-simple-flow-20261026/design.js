/* Offline design prototype. All names/audio/states below are fictional.
   No microphone, database, network, cloud provider or production code is used. */
(function () {
  'use strict';
  var icons = {
    back:'<path d="m14 6-6 6 6 6"/>',
    next:'<path d="m9 6 6 6-6 6"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    mic:'<rect x="8" y="3" width="8" height="12" rx="4"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
    pause:'<path d="M8 5v14M16 5v14" stroke-width="3"/>',
    play:'<path d="m9 5 10 7-10 7Z" fill="currentColor" stroke="none"/>',
    stop:'<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
    file:'<path d="M7 3h7l4 4v14H7Z"/><path d="M14 3v5h4M10 12h5M10 16h5"/>',
    headphones:'<path d="M4 14v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="12" width="4" height="8" rx="2"/><rect x="17" y="12" width="4" height="8" rx="2"/>',
    question:'<circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 4.2 1.8c-1.3.8-1.8 1-1.8 2.4M12 16h.01"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    download:'<path d="M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5"/>',
    cloud:'<path d="M7 18H6a4 4 0 0 1-.8-7.9A7 7 0 0 1 19 9a4.5 4.5 0 0 1 0 9h-2M12 12v9m-3-3 3 3 3-3"/>',
    offline:'<path d="m3 3 18 18M7 7a10 10 0 0 1 13 2M3 9l1-1M6 13a9 9 0 0 1 5-2m5 1 2 1M9 17a5 5 0 0 1 6 0M12 21h.01"/>',
    shield:'<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/>',
    alert:'<path d="m12 3 10 18H2Z"/><path d="M12 9v5m0 3h.01"/>',
    refresh:'<path d="M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6M4 13a8 8 0 0 0 14 5l3-3m0 6v-6h-6"/>',
    person:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    rewind:'<path d="m10 6-7 6 7 6ZM20 6l-7 6 7 6Z"/>',
    forward:'<path d="m4 6 7 6-7 6ZM14 6l7 6-7 6Z"/>',
    volume:'<path d="m11 5-5 4H3v6h3l5 4ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
    edit:'<path d="m16 3 5 5-12 12-6 1 1-6ZM13 6l5 5"/>'
  };
  function ic(name,cls){return '<svg class="'+(cls||'')+'" viewBox="0 0 24 24" aria-hidden="true">'+(icons[name]||icons.file)+'</svg>';}
  function esc(value){return String(value).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function btn(label,action,kind,icon,extra){return '<button class="button '+(kind||'')+'" data-action="'+action+'" '+(extra||'')+'>'+(icon?ic(icon):'')+label+'</button>';}
  function textBtn(label,action,icon){return '<button class="text-button" data-action="'+action+'">'+(icon?ic(icon):'')+label+'</button>';}
  function header(title,subtitle,right,back){return '<div class="safe-top"></div><header class="screen-header"><button class="back" data-action="'+(back||'back')+'" aria-label="返回">'+ic('back')+'</button><div class="header-main"><h2>'+title+'</h2><p>'+subtitle+'</p></div>'+(right||'<img class="header-logo" src="kdl-logo.png" alt="KDL">')+'</header>';}
  function foot(content,note){return '<footer class="screen-footer">'+content+(note?'<div class="footer-note">'+note+'</div>':'')+'</footer><div class="safe-bottom"><div class="home-bar"></div></div>';}
  var baseTurns = [
    {id:'t1',speaker:'teacher',name:'周老师',time:'02:51',end:'02:58',text:'刚才你们是怎么配合的？'},
    {id:'t2',speaker:'teacher',name:'周老师',time:'02:58',end:'03:02',text:'说说你当时的想法。'},
    {id:'t3',speaker:'lin',name:'林同学',time:'03:08',end:'03:16',text:'我先传给小宇，再跑到空位接球。'},
    {id:'t4',speaker:'lin',name:'林同学',time:'03:16',end:'03:24',text:'他看到我举手，就把球传了过来。'}
  ];
  var state={screen:'recording',previous:'recording',returnTo:'paused',turns:baseTurns.map(function(x){return Object.assign({},x);}),selected:'t3',extra:[],format:'audio',playing:false,toast:'',draft:'这样我们就能',role:'observer',reconciled:false};
  var screens=[
    {id:'recording',n:'01',title:'录音中',section:'核心操作',note:'只看对话、只管录音。',detail:'同一位发言人的连续讲话放在同一个框里；底部只保留暂停和结束。',rule:'两句老师提问，一个框。\n两句学生回答，仍是一个框。'},
    {id:'paused',n:'02',title:'已暂停',section:'核心操作',note:'相同的位置，切换为继续。',detail:'暂停后出现回听入口。原音保存状态与录音状态分开表达，继续开麦必须由用户点击。',rule:'录音时不摆回听按钮。\n暂停后回听，不会自动开麦。'},
    {id:'edit',n:'03',title:'整理一句话',section:'核心操作',note:'点文字，一处改字、确认人。',detail:'同一个轻弹层完成回听、文字修改和发言人确认。当前选中一句，修改不会悄悄扩大到整场访谈。',rule:'一个对话框可以有多句话。\n合框显示，仍能单句修改。'},
    {id:'list',n:'04',title:'访谈记录',section:'资料去向',note:'旧记录与新访谈只有一个入口。',detail:'列表直接打开访谈；底部开始新访谈。不再同时出现下拉选访谈、新访谈和历史入口。',rule:'开始新访谈 → 开始录音。\n不增加一页配置向导。'},
    {id:'ended',n:'05',title:'访谈结束',section:'资料去向',note:'原地收尾，资料一处带走。',detail:'结束后保留当前对话和阅读位置；底部变为资料与导出。不跳出一页重复的统计和完成按钮。',rule:'结束是保存收尾。\n不清空，不重置，不自动开新访谈。'},
    {id:'archive',n:'06',title:'资料与导出',section:'资料去向',note:'回听原音与导出放在同一页。',detail:'先看资料是否保存，再回听整段原音，最后选择文字或文字加原音。格式、分段和校验不变成一排操作按钮。',rule:'选择导出内容 → 导出。\n长原音自动按现有规则分段。'},
    {id:'offline',n:'07',title:'离线录音',section:'必要状态',note:'一句状态说明，不打断访谈。',detail:'网络断开时保留正常录音操作；本机原音照常保存。联网后恢复传输，界面不要求用户反复点重试。',rule:'断网不等于保存失败。\n不在录音区堆放转写重试按钮。'},
    {id:'recovery',n:'08',title:'原音未保存',section:'必要状态',note:'真正影响原音时才进入保护页。',detail:'本机保存失败会明确暂停；只提供重试保存与导出未保存原音。已保存部分和不确定尾部单独说明。',rule:'此时只处理原音。\n不混入转写、身份和导出全资料。'},
    {id:'admin',n:'09',title:'管理端 · 访谈资料',section:'管理端',note:'管理端复用资料页。',detail:'管理员按访谈记录查看、核对和导出，声纹档案与基础提纲仍由原管理功能维护，不挤进现场访谈。',rule:'观察端负责采集。\n管理入口保持资料与维护归属。'},
    {id:'transcript',n:'10',title:'文字待核对',section:'必要状态',note:'保留原音，先核对原请求。',detail:'仅当转写结果未知时显示此状态。核对仍未知才可明确选择重新转写，并提示可能重复计费。',rule:'没有字幕不等于没有提交。\n正常录音页没有收费重试按钮。'},
    {id:'leave',n:'11',title:'录音时返回',section:'必要状态',note:'离开录音页前明确收尾。',detail:'只有离开正在录音的访谈时才显示这个确认。选择继续访谈返回原页，结束并返回先保存尾音。',rule:'不在普通结束按钮之后再确认一次。\n有未保存尾音时进入保存恢复。'}
  ];
  var screenMap=Object.fromEntries(screens.map(function(x){return [x.id,x];}));
  var boards={
    main:{title:'访谈，回到对话本身。',subtitle:'一个主界面，两枚录音按钮。同一个人连续讲话，始终留在同一个对话框。',ids:['recording','paused','edit'],file:'01-main-flow.png'},
    materials:{title:'开始简单，结束也简单。',subtitle:'访谈记录 → 访谈 → 资料与导出。整个日常流程只需三类页面。',ids:['list','ended','archive'],file:'02-materials-flow.png'},
    exceptions:{title:'有问题时，只处理这一件。',subtitle:'网络、原音和文字各自说明状态；正常录音界面不会堆出一排重试按钮。',ids:['offline','recovery','transcript'],file:'03-exception-states.png'}
  };
  function groupTurns(turns) {
    var result=[];
    turns.forEach(function(turn){
      var previous=result[result.length-1];
      var speakerKey=turn.speaker==='unknown'?(turn.voiceKey||'unknown:'+turn.id):turn.speaker;
      // Prototype identity keys are explicit; equal display names alone never merge.
      if(previous&&previous.speakerKey===speakerKey){previous.turns.push(turn);previous.end=turn.end;}
      else result.push({id:turn.id,speaker:turn.speaker,speakerKey:speakerKey,name:turn.name,time:turn.time,end:turn.end,turns:[turn]});
    });
    return result;
  }
  function talkList(mode){
    var turns=state.turns.concat(state.extra);
    var groups=groupTurns(turns);
    return groups.map(function(g,index){
      var isTeacher=g.speaker==='teacher', cls=isTeacher?'teacher':g.speaker==='unknown'?'unknown':'student';
      var live=(mode==='recording'||mode==='offline')&&index===groups.length-1;
      var playable=mode==='paused'||mode==='ended';
      return '<article class="talk '+cls+'" data-group="'+g.id+'"><div class="talk-label"><span class="avatar">'+(g.speaker==='unknown'?'?':esc(g.name[0]))+'</span><span class="talk-name">'+esc(g.name)+'</span><span class="talk-time">'+g.time+'–'+g.end+'</span>'+
        (playable?'<button class="play-inline" data-action="play-group" data-group-id="'+g.id+'" aria-label="回听'+esc(g.name)+'这段对话">'+ic('play')+'</button>':'')+
        '</div><div class="bubble">'+g.turns.map(function(t){return '<button class="utterance" data-action="edit-turn" data-turn="'+t.id+'">'+esc(t.text)+'</button>';}).join('')+
        (live&&state.draft?'<div class="partial">'+esc(state.draft)+'</div><div class="draft-label">正在转写</div>':'')+'</div></article>';
    }).join('');
  }
  function prompt(){return '<div class="prompt"><div class="prompt-label">'+ic('question')+'可选追问</div><p>你当时为什么决定这样配合？</p></div>';}
  function capture(mode) {
    var isLive=mode==='recording'||mode==='offline', paused=mode==='paused', ended=mode==='ended';
    var content=header('课堂访谈','足球 · 四年级（2）班',paused?textBtn('资料','archive'):null,isLive?'leave':state.role==='admin'?'admin':'list');
    content+=ended?'<div class="mini-complete">'+ic('check')+'访谈已结束<span>10月26日 · 03:24</span></div>':
      '<div class="status-row"><span class="status-dot '+(paused?'paused':'')+'"></span><span class="'+(isLive?'red':'muted')+'">'+(paused?'已暂停':'录音中')+'</span><strong class="duration">03:24</strong><span class="saved">'+ic('check')+(isLive?'原音存于本机':'本机原音已保存')+'</span></div>';
    if(mode==='offline')content+='<div class="notice-row">'+ic('offline')+'网络已断开，原音继续保存</div>';
    content+='<main class="screen-content conversation" tabindex="0" aria-label="对话记录"><p class="conversation-intro">'+(ended?'轻点文字可回听或修改':'今天 15:30')+'</p>'+talkList(mode)+'</main>';
    var footer=ended?'<div class="end-note">'+ic('check')+'原音与文字已保存</div>'+btn('资料与导出','archive','primary full','file'):
      prompt()+'<div class="button-row">'+btn(paused?'继续访谈':'暂停',paused?'resume':'pause','primary',paused?'mic':'pause')+btn('结束访谈','end','stop','stop')+'</div>';
    return content+foot(footer,ended?'':'轻点已保存的文字，可回听或修改');
  }
  function listPage(admin) {
    var item=function(title,subtitle,tag,action){return '<button class="record-item" data-action="'+action+'"><span class="record-icon">'+ic('mic')+'</span><span class="record-copy"><h3>'+title+'</h3><p>'+subtitle+'</p>'+(tag?'<span class="badge">'+tag+'</span>':'')+'</span>'+ic('next','chevron')+'</button>';};
    var html=header(admin?'访谈资料':'课堂访谈',admin?'管理端 · 四年级（2）班':'足球 · 四年级（2）班',null,'exit-demo');
    html+='<main class="screen-content"><div class="page-heading">'+(admin?'同课访谈':'本课访谈')+'</div><p class="page-subtitle">'+(admin?'打开记录，回听、整理或导出资料。':'打开已有记录，或开始一次新访谈。')+'</p><div class="list-top"><span class="section-label">最近访谈</span></div><div class="record-list">'+
      item('足球配合练习','今天 15:30 · 周老师、林同学<br>03:24 · '+(admin?'采集人：周老师':'已结束'),'资料已保存','ended')+
      item('小组练习后的交流','10月25日 16:12 · 周老师、张同学<br>08:16 · 已结束','','ended')+'</div></main>';
    if(admin)return html+foot('');
    return html+foot(btn('开始新访谈','start','primary full','mic'),'开始后请求麦克风权限');
  }
  function waveform(){var values=[12,18,24,16,28,36,25,44,21,15,29,47,33,53,42,25,17,26,37,24,13,20,38,51,34,29,48,42,25,16,30,47,54,34,27,16,33,45,27,17,35,45,24,18,34,23,16];return '<div class="waveform" aria-hidden="true">'+values.map(function(h,i){return '<i class="'+(i<17?'past':'')+'" style="height:'+h+'px"></i>';}).join('')+'</div>';}
  function archive(unknown) {
    unknown=Boolean(unknown);
    var html=header('资料与导出','足球配合练习 · 03:24',null,'return-capture');
    html+='<main class="screen-content"><div class="section-label">保存情况</div><div class="status-checks" style="margin-top:0"><div class="check-line">'+ic('check')+'本机原音<span class="value">已保存</span></div><div class="check-line">'+ic('check')+'服务器原音<span class="value">已保存</span></div><div class="check-line">'+ic(unknown?'alert':'check')+'访谈文字<span class="value '+(unknown?'amber':'')+'">'+(unknown?'部分待核对':'已保存')+'</span></div></div>'+
      '<section class="player" aria-label="原音播放器"><div class="player-top">'+ic('headphones')+'完整原音<span class="tag">03:24</span></div>'+waveform()+'<div class="player-times"><span>01:12</span><span>03:24</span></div><div class="player-actions"><button data-action="seek-back" aria-label="后退10秒">'+ic('rewind')+'</button><button class="main-play" data-action="play-audio" aria-label="'+(state.playing?'暂停原音':'播放原音')+'">'+ic(state.playing?'pause':'play')+'</button><button data-action="seek-next" aria-label="前进10秒">'+ic('forward')+'</button></div></section>'+
      '<div class="section-label">导出内容</div><div class="export-options"><button class="export-option '+(state.format==='text'?'active':'')+'" data-action="export-text" aria-pressed="'+(state.format==='text')+'"><i class="choice-dot"></i><strong>文字记录</strong><span>发言人 · 原话</span></button><button class="export-option '+(state.format==='audio'?'active':'')+'" data-action="export-audio" aria-pressed="'+(state.format==='audio')+'"><i class="choice-dot"></i><strong>文字＋原音</strong><span>完整访谈资料</span></button></div><p class="bottom-help">长原音按不超过10分钟分段导出。<br>文字修订记录随资料保留。</p></main>';
    return html+foot(btn('导出资料','download','primary full','download'),'导出不会删除原有资料');
  }
  function recovery() {
    return header('原音待保存','足球配合练习',null,'stay-recovery')+'<main class="screen-content"><div class="recovery-hero"><div class="recovery-icon">'+ic('alert')+'</div><h3>录音已暂停</h3><p>最近一小段原音还没有保存。<br>请先保留这个页面，处理好再离开。</p></div><div class="saved-range"><div class="range-row"><span>'+ic('check')+' 已保存到本机</span><strong class="green">03:21</strong></div><div class="range-row"><span>尚未确认保存的尾音</span><strong class="red">约3秒</strong></div></div><p class="bottom-help">已有原音和文字仍在。保存完成后，<br>由你决定是否继续访谈。</p></main>'+foot('<div class="stack">'+btn('重试保存','retry-save','primary full','refresh')+btn('导出未保存原音','export-tail','full','download')+'</div>','此处只处理未保存的原音');
  }
  function sheetWrap(title,body,footer,close) {
    return '<div class="sheet-backdrop"><section class="sheet" role="dialog" aria-modal="true" aria-label="'+title+'"><div class="sheet-handle"></div><header class="sheet-heading"><h3>'+title+'</h3><button class="icon-button neutral" data-action="'+(close||'close-sheet')+'" aria-label="关闭">'+ic('close')+'</button></header><div class="sheet-body">'+body+'</div><footer class="sheet-footer">'+footer+'</footer></section></div>';
  }
  function editSheet() {
    var turn=state.turns.concat(state.extra).find(function(t){return t.id===state.selected;})||state.turns[2];
    var isLive=state.returnTo==='recording'||state.returnTo==='offline';
    var body='<div class="field-label"><span>'+turn.time+'–'+turn.end+'</span>'+textBtn(isLive?'暂停并回听':'回听这句话','play-selected',isLive?'pause':'play')+'</div><label class="field-label" for="sentence">这句话的文字</label><textarea class="text-editor" id="sentence">'+esc(turn.text)+'</textarea><label class="field-label" for="speaker">发言人</label><select class="identity-select" id="speaker"><option value="teacher" '+(turn.speaker==='teacher'?'selected':'')+'>周老师 · 观察员</option><option value="lin" '+(turn.speaker==='lin'?'selected':'')+'>林同学 · 学生</option><option value="unknown" '+(turn.speaker==='unknown'?'selected':'')+'>身份待确认</option><option value="unrelated">无关人员 · 仅本次访谈</option></select><p class="scope-note">只修改这句话，首次文字与修改记录保留。<br>确认姓名不会自动登记长期声纹。</p>';
    return capture(isLive?state.returnTo:state.returnTo==='ended'?'ended':'paused')+sheetWrap('整理这句话',body,btn('保存修改','save-edit','primary full'));
  }
  function transcript() {
    if(state.reconciled)return archive(true)+sheetWrap('这段文字还需核对','<div class="info-banner">原音已保存，原请求结果仍未知。</div><p class="confirm-copy">如选择重新转写，可能重复计费。已有原文和原请求记录会保留。</p>',
      '<div class="button-row">'+btn('稍后处理','close-transcript','secondary')+btn('重新转写','retry-transcript','primary')+'</div>','close-transcript');
    return archive(true)+sheetWrap('这段文字还需核对','<div class="info-banner">03:08–03:24 的原音已保存。<br>转写结果暂时无法确认。</div><p class="confirm-copy">先核对原请求，不会重复发送音频。核对后仍无结果，可以稍后处理。</p>',
      btn('核对已有转写','reconcile','primary full','refresh'),'close-transcript');
  }
  function leave() {
    return capture('recording')+sheetWrap('录音还在进行','<p class="confirm-copy">返回记录列表前，先结束并保存这次访谈。</p>','<div class="button-row">'+btn('继续访谈','close-leave','primary')+btn('结束并返回','finish-leave','stop')+'</div>','close-leave');
  }
  function content(id){if(id==='list'||id==='admin')return listPage(id==='admin');if(id==='archive')return archive();if(id==='edit')return editSheet();if(id==='recovery')return recovery();if(id==='transcript')return transcript();if(id==='leave')return leave();return capture(id);}
  function phone(id){return '<div class="phone" data-screen="'+id+'"><section class="screen" aria-label="'+screenMap[id].title+'">'+content(id)+(state.toast?'<div class="toast" role="status">'+state.toast+'</div>':'')+'</section></div>';}
  function render(){
    var params=new URLSearchParams(location.search), board=params.get('board'), mode=params.get('mode');
    var app=document.getElementById('app');
    if(board&&boards[board]){
      var b=boards[board];
      app.innerHTML='<main class="board"><header class="board-heading"><div><div class="eyebrow">KDL / INTERVIEW · 2026.10</div><h1>'+b.title+'</h1><p>'+b.subtitle+'</p></div><div class="board-logo"><img src="kdl-logo.png" alt="KDL"><span>功能减法 · 设计提案<br>虚构资料 / 尚未接入应用</span></div></header><div class="board-grid">'+b.ids.map(function(id){var s=screenMap[id];return '<article class="board-item">'+phone(id)+'<div class="board-caption"><h2><span>'+s.n+'</span>'+s.title+'</h2><p>'+s.note+'</p></div></article>';}).join('')+'</div><footer class="board-bottom"><span>3类页面 · 1个整理弹层 · 原音与首文保留</span><span>正常操作简洁，异常状态按需出现</span></footer></main>';
      return;
    }
    if(mode==='canvas'){document.body.className='single-canvas';app.innerHTML=phone(state.screen);finishRender();return;}
    var selected=screenMap[state.screen], visible=screens.filter(function(s){return state.role==='admin'?['admin','ended','archive','edit'].includes(s.id):s.id!=='admin';});
    var groups={};visible.forEach(function(s){(groups[s.section]||(groups[s.section]=[])).push(s);});
    app.innerHTML='<main class="review-shell"><aside class="sidebar"><img class="brand" src="kdl-logo.png" alt="KDL"><h1>访谈，做减法。</h1><p class="intro">三类页面，一个整理弹层。<br>让按钮回到真正需要它的时刻。</p><nav class="role-switch" aria-label="预览角色"><a href="?role=observer#recording" class="'+(state.role==='observer'?'active':'')+'">观察端</a><a href="?role=admin#admin" class="'+(state.role==='admin'?'active':'')+'">管理端</a></nav>'+Object.entries(groups).map(function(pair){return '<div class="nav-label">'+pair[0]+'</div><nav class="design-nav">'+pair[1].map(function(s){return '<button data-screen-link="'+s.id+'" class="'+(s.id===state.screen?'active':'')+'"><span>'+s.n+'</span>'+s.title+'</button>';}).join('')+'</nav>';}).join('')+'<footer>以上是预览导航，不属于产品按钮。<br>所有人物与资料均为虚构。<br>本稿未接入麦克风、存储或云服务。</footer></aside><div class="stage"><div class="stage-label">KDL · MOBILE INTERVIEW</div>'+phone(state.screen)+'</div><aside class="annotation"><div class="index">'+selected.n+'</div><h2>'+selected.title+'</h2><p>'+selected.detail+'</p><div class="rule">'+selected.rule.replace(/\n/g,'<br>')+'</div><p>蓝：当前主操作<br>绿：原音已保存<br>红：结束或需保护的原音</p>'+(state.screen==='recording'?'<div class="prototype-controls"><small>分组交互演示 · 非产品功能</small><button data-action="append-same">'+ic('plus')+'同一人再说一句</button><button data-action="append-other">'+ic('person')+'换一位发言人</button><button data-action="reset-demo">'+ic('refresh')+'还原示例</button></div>':'')+'<div class="design-footer">设计提案 · 待用户评阅<br>界面预览不代表真机、录音或识别验证。</div></aside></main>';
    finishRender();
  }
  var scrollPositions={};
  function finishRender(){
    var content=document.querySelector('.screen-content');
    if(content)content.scrollTop=scrollPositions[state.screen]||0;
    var sheet=document.querySelector('.sheet-backdrop');
    if(sheet){
      [...sheet.parentElement.children].forEach(function(el){if(el!==sheet&&!el.classList.contains('toast'))el.inert=true;});
      var close=sheet.querySelector('.sheet-heading button');if(close)close.focus({preventScroll:true});
    }
  }
  function navigate(id){if(!screenMap[id])return;var scroll=document.querySelector('.screen-content');if(scroll)scrollPositions[state.screen]=scroll.scrollTop;state.previous=state.screen;state.screen=id;state.toast='';location.hash=id;render();}
  function toast(message){state.toast=message;document.querySelector('.toast')?.remove();var notice=document.createElement('div');notice.className='toast';notice.setAttribute('role','status');notice.textContent=message;document.querySelector('.screen').appendChild(notice);clearTimeout(state.toastTimer);state.toastTimer=setTimeout(function(){state.toast='';notice.remove();},3000);}
  function downloadDemo(tail) {
    var text=tail?'设计预览：未保存尾音导出入口；无真实音频。':'KDL 访谈设计预览\n虚构资料，不含真实原音。\n\n'+state.turns.map(function(t){return t.time+' '+t.name+'\n'+t.text;}).join('\n\n');
    var a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.href=url;a.download='KDL-设计预览-虚构资料.txt';a.click();setTimeout(function(){URL.revokeObjectURL(url);},1000);
    toast(tail?'预览：已演示尾音导出入口，未生成真实音频。':'已下载虚构文字示例。设计稿不包含真实音频。');
  }
  document.addEventListener('click',function(event){
    var nav=event.target.closest('[data-screen-link]');if(nav){if(nav.dataset.screenLink==='edit')state.returnTo='paused';navigate(nav.dataset.screenLink);return;}
    var button=event.target.closest('[data-action]');if(!button)return;var action=button.dataset.action;
    if(['list','admin','archive','ended','leave'].includes(action)){
      if(action==='archive')state.returnTo=state.screen==='ended'?'ended':'paused';
      navigate(action);return;
    }
    if(action==='start'){state.turns=baseTurns.map(function(x){return Object.assign({},x);});state.extra=[];state.draft='这样我们就能';navigate('recording');toast('预览进入虚构录音示例；不会申请麦克风或创建记录。');return;}
    if(action==='pause'){state.playing=false;navigate('paused');return;}
    if(action==='resume'){state.playing=false;navigate('recording');return;}
    if(action==='end'){state.playing=false;state.draft='';navigate('ended');return;}
    if(action==='return-capture'){navigate(state.returnTo==='ended'?'ended':'paused');return;}
    if(action==='edit-turn'){state.selected=button.dataset.turn;state.returnTo=state.screen;state.playing=false;navigate('edit');return;}
    if(action==='close-sheet'){state.playing=false;navigate(state.returnTo);return;}
    if(action==='play-selected'){
      var editor=document.getElementById('sentence'),draft=editor?editor.value:null;
      if(state.returnTo==='recording'||state.returnTo==='offline')state.returnTo='paused';
      state.playing=!state.playing;render();toast(state.playing?'预览：先保存尾音并保持暂停，再回听所选范围。':'预览：已暂停回听，麦克风保持关闭。');
      if(draft!==null)document.getElementById('sentence').value=draft;
      return;
    }
    if(action==='save-edit'){
      var turn=state.turns.concat(state.extra).find(function(t){return t.id===state.selected;});
      var text=document.getElementById('sentence').value.trim(),speaker=document.getElementById('speaker').value;
      if(!text){toast('请保留这句话的内容。');return;}
      turn.text=text;turn.speaker=speaker;turn.name={teacher:'周老师',lin:'林同学',unknown:'身份待确认',unrelated:'无关人员'}[speaker];
      navigate(state.returnTo);toast('预览中已修改这一句；真实资料未写入。');return;
    }
    if(action==='play-group'){toast('预览：回听这一位发言人的连续已保存范围，麦克风保持关闭。');return;}
    if(action==='export-text'||action==='export-audio'){state.format=action==='export-text'?'text':'audio';render();return;}
    if(action==='play-audio'){state.playing=!state.playing;render();return;}
    if(action==='seek-back'||action==='seek-next'){toast('预览：'+(action==='seek-back'?'后退':'前进')+'10秒。');return;}
    if(action==='download'){downloadDemo(false);return;}
    if(action==='export-tail'){downloadDemo(true);return;}
    if(action==='retry-save'){navigate('paused');toast('预览保存成功状态；需要点击继续访谈才会开麦。');return;}
    if(action==='stay-recovery'){toast('请先重试保存，或导出尚未保存的尾音。');return;}
    if(action==='close-transcript'){navigate('archive');return;}
    if(action==='reconcile'){state.reconciled=true;render();toast('预览：核对后仍未知，不自动重新转写。');return;}
    if(action==='retry-transcript'){navigate('archive');toast('仅演示明确选择后的入口；未发送音频、未调用供应商。');return;}
    if(action==='close-leave'){navigate('recording');return;}
    if(action==='finish-leave'){navigate('list');return;}
    if(action==='refresh-list'){toast('虚构示例列表已刷新。');return;}
    if(action==='exit-demo'){toast('预览边界：此处返回原课堂页面，不另造一套课堂界面。');return;}
    if(action==='append-same'){
      var previous=state.turns.concat(state.extra).at(-1);state.extra.push({id:'extra'+(state.extra.length+1),speaker:previous.speaker,name:previous.name,time:'03:24',end:'03:30',text:'后来我们又试了一次，配合得更好了。'});
      state.draft='';render();return;
    }
    if(action==='append-other'){var previousSpeaker=state.turns.concat(state.extra).at(-1).speaker,speaker=previousSpeaker==='teacher'?'lin':'teacher';state.extra.push({id:'extra'+(state.extra.length+1),speaker:speaker,name:speaker==='teacher'?'周老师':'林同学',time:'03:30',end:'03:36',text:speaker==='teacher'?'这一次，你们做了什么调整？':'我们提前说好了往哪个方向跑。'});state.draft='';render();return;}
    if(action==='reset-demo'){state.turns=baseTurns.map(function(x){return Object.assign({},x);});state.extra=[];state.draft='这样我们就能';render();return;}
    if(action==='back'){navigate(state.role==='admin'?'admin':'list');}
  });
  function initial(){var params=new URLSearchParams(location.search);state.role=params.get('role')==='admin'?'admin':'observer';var id=location.hash.slice(1)||params.get('screen')||(state.role==='admin'?'admin':'recording');state.screen=screenMap[id]?id:'recording';if(state.screen==='edit')state.returnTo='paused';render();}
  addEventListener('hashchange',function(){var id=location.hash.slice(1);if(screenMap[id]&&id!==state.screen){state.screen=id;render();}});
  addEventListener('keydown',function(e){
    if(e.key==='Escape'&&state.screen==='edit'){navigate(state.returnTo);return;}
    if(e.key==='Escape'&&state.screen==='leave'){navigate('recording');return;}
    if(e.key==='Escape'&&state.screen==='transcript'){navigate('archive');return;}
    var sheet=document.querySelector('.sheet');
    if(e.key==='Tab'&&sheet){
      var focusable=[...sheet.querySelectorAll('button:not([disabled]),select,textarea')];
      var first=focusable[0],last=focusable[focusable.length-1];
      if(e.shiftKey&&document.activeElement===first){last.focus();e.preventDefault();}
      else if(!e.shiftKey&&document.activeElement===last){first.focus();e.preventDefault();}
    }
  });
  window.KdlDesign={screens:screens,boards:boards,groupTurns:groupTurns,getState:function(){return state;},go:navigate};
  initial();
})();
