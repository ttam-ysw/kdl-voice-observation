const routes = {
  login:["教师登录","工作台",null],home:["教师工作台","工作台",null],
  classes:["我的班级","工作台","home"],class:["班级主页","工作台","classes"],
  roster:["学生名册","工作台","class"],identity:["历史记录关联","工作台","roster"],units:["单元与任务","备课与上课","class"],
  library:["任务库","备课与上课","units"],task:["任务卡","备课与上课","units"],
  setup:["课前准备","备课与上课","home"],pick:["选择学生","备课与上课","setup"],
  live:["课堂观察","备课与上课","pick"],record:["观察记录","采集与核对","live"],materials:["课堂资料","采集与核对","live"],
  match:["比赛与角色","采集与核对","live"],camera:["拍摄动作","采集与核对","live"],
  clip:["动作结果核对","采集与核对","camera"],interviews:["课堂访谈列表","采集与核对","class"],
  interview:["课堂访谈","采集与核对","interviews"],review:["待核对","采集与核对","home"],
  evidence:["指标与复核","采集与核对","review"],family:["家长周回顾","采集与核对","review"],
  reflection:["学生反思","采集与核对","review"],analysis:["课后分析","采集与核对","class"],feedback:["给学生反馈","采集与核对","student"],
  assessments:["专项测评","专项测评","home"],tgmd:["TGMD 评分","专项测评","assessments"],
  tgmdReport:["TGMD 报告","专项测评","assessments"],fitness:["体测登记","专项测评","assessments"],
  student:["个人成长档案","成长档案","roster"],archive:["班级成长档案","成长档案","class"],
  compare:["班级对照","成长档案","archive"],report:["成长报告预览","成长档案","archive"],
  settings:["教师设置","工作台","home"],menu:["界面目录","工作台","home"]
};
const sections={
  工作台:["login","home","review","evidence","family","reflection","settings","menu"],
  班级:["classes","class","roster","identity","units","library","task","setup","pick","live","record","materials","match","interviews","interview","analysis"],
  测评:["assessments","tgmd","tgmdReport","fitness","camera","clip"],
  档案:["archive","student","feedback","compare","report"]
};
const groups=Object.keys(sections);
const samples={
  primary:{label:"小学",grade:"四年级",cls:"四年级（2）班",short:"四（2）班",other:"四（1）班",size:40,unit:"跳绳 · 节奏与调整",lesson:"连续跳绳练习",task:"20 秒单摇跳绳",goal:"被绳绊住后，找回节奏再继续",criterion:"双脚跳起且绳从脚下完整通过，计 1 次。绊绳与无绳空跳另记。",condition:"20 秒 · 原地单摇 · 同一计时方式",unitName:"次",values:[18,22,26],check:[32,24,8,4,2,2],names:["许思齐","陆柔然","林知予","陈予安","沈知夏"],num:12,otherData:[30,21,32],quote:"第 2 次绊绳后，林知予先放慢摇绳，重新接上了连续跳。",reflect:"我一开始摇得太快。慢一点接上了，下次再把节奏稳住。",tip:"下一轮先稳住前 5 次的节奏，绊绳后按刚才的方法重新开始。",sport:"跳绳",fixture:"小组接力赛",cameraKind:"有效过绳",result:"26",extra:"本段绊绳 1 次",family1:"在小区空地练习跳绳",family2:"和家人一起散步"},
  junior:{label:"初中",grade:"七年级",cls:"七年级（1）班",short:"七（1）班",other:"七（2）班",size:42,unit:"篮球 · 传球与接应",lesson:"传球后跑到空位",task:"三人传接 · 5 次接应",goal:"传球后及时移动，给队友一个接应点",criterion:"在可观察的传球机会中，传球后移动到约定空位且面向持球队员，记本次做到。",condition:"三人定区练习 · 5 次机会 · 相同提示",unitName:"/ 5",values:[2,3,4],check:[34,23,11,5,2,1],names:["程以安","林宇辰","方予禾","许一诺","周子航"],num:16,otherData:[35,22,42],quote:"第一次传球后停在原地。第二轮提醒一次后，方予禾传完球跑向边线的空位。",reflect:"我传完球就停住了。后来我先看边线，下次想自己跑到空位。",tip:"下次出球后先看边线空位，走到接应点再回头看球。",sport:"篮球",fixture:"三对三教学赛",cameraKind:"完成接应",result:"4 / 5",extra:"有效机会 5 次",family1:"和同伴练习传接球",family2:"周末到社区球场投篮"}
};
const state={cohort:"junior",person:2,selected:[2],reviewFilter:"全部",recording:false,interviewOn:false,interviewTab:"访谈",taskKind:"体育学习",archiveFocus:"本单元",role:"",roster:"",showHistory:false,assessmentTab:"个人报告",compareMode:"横向",reportType:"班级报告",recordMethod:"一组汇总",attempts:[]};
const outcomes=[
  ["done","已观察并做到"],["notDone","已观察，尚未做到"],["unobserved","有机会但未观察到"],
  ["notReached","未轮到"],["badFrame","材料无法判断"],["absent","请假"]
];
const outcomeLabel=code=>outcomes.find(x=>x[0]===code)?.[1]||"";
const store=()=>demo.cohort(state.cohort);
const lesson=()=>store().lesson;
const lessonTitle=()=>lesson()?.title||s.lesson;
const teacherIndicatorMap=new Map(teacherIndicators.map(indicator=>[indicator.id,indicator]));
const teacherIndicator=id=>teacherIndicatorMap.get(id);
const defaultTask=()=>({title:s.task,goal:s.goal,criterion:s.criterion,
  indicatorId:state.cohort==="junior"?"a3-2":"a3-1"});
const lessonTask=()=>lesson()?.taskTitle||store().task?.title||s.task;
const taskGoal=()=>lesson()?.task?.goal||store().task?.goal||s.goal;
const taskCriterion=()=>lesson()?.task?.criterion||store().task?.criterion||s.criterion;
function taskIndicator(task){
  if(!task)return teacherIndicator(defaultTask().indicatorId);
  const {title,goal,criterion,indicatorId}=task;
  const sample=defaultTask();
  return teacherIndicator(indicatorId)||
    (title===sample.title&&goal===sample.goal&&criterion===sample.criterion?teacherIndicator(sample.indicatorId):undefined);
}
const currentTaskIndicator=()=>taskIndicator(lesson()?lesson().task||{
  title:lessonTask(),goal:taskGoal(),criterion:taskCriterion()
}:store().task);
const isBasketballExampleTask=()=>state.cohort==="junior"&&lessonTask()===s.task&&taskCriterion()===s.criterion&&currentTaskIndicator()?.id==="a3-2";
const preparationTask=()=>lesson()&&lesson().status!=="done"?{
  title:lessonTask(),goal:taskGoal(),criterion:taskCriterion(),indicatorId:currentTaskIndicator()?.id
}:store().task||defaultTask();
const classId=()=>lesson()?.id||state.cohort+"-sample";
const isSampleClass=()=>classId()===state.cohort+"-sample"&&lessonTask()===s.task&&taskCriterion()===s.criterion;
const byPerson=items=>items.filter(x=>x.person===state.person);
const inLesson=items=>items.filter(x=>x.lessonId===classId());
const editId=()=>location.hash.slice(1).split("/")[1]||"";
const entry=(kind,id=editId())=>store()[kind].find(x=>x.id===id);
const newId=()=>globalThis.crypto?.randomUUID?.()||("lesson-"+Date.now()+"-"+Math.random().toString(36).slice(2,8));
const dateLabel=value=>value?new Date(value).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}):"示例";
const published=()=>byPerson(store().feedback).filter(x=>x.status==="published");
const latestFeedback=()=>published().at(-1);
const draftFeedback=()=>byPerson(store().feedback).filter(x=>x.status==="draft").at(-1);
function coverage(){
  const sample=isSampleClass();
  const focusId=currentTaskIndicator()?.id;
  return demo.coverage(state.cohort,{total:s.size,base:sample?s.check:[0,0,0,s.size,0,0],personStatus:sample?["done","badFrame","done","notReached","absent"]:Array(5).fill("notReached")},
    record=>focusId?observationClassification(record).countIndicatorId===focusId:
      !observationFocusId(record)&&!observationClassification(record).indicatorIds.length&&record.taskTitle===lessonTask());
}
function activateLesson(){
  if(lesson()?.status==="done")return false;
  if(!lesson()){
    const task={title:lessonTask(),goal:taskGoal(),criterion:taskCriterion(),indicatorId:currentTaskIndicator()?.id};
    store().lesson={id:state.cohort+"-sample",title:s.lesson,unit:s.unit,start:"10:10",end:"10:50",scheduledAt:new Date().toISOString(),
      status:"active",selected:[...state.selected],taskTitle:task.title,task};
  }
  else {lesson().status="active";lesson().selected=[...new Set([...lesson().selected,...state.selected])];}
  if(s.names[state.person])lesson().person=state.person;
  demo.save();return true;
}
function changeStudent(index){
  if(!Number.isInteger(index)||!s.names[index])return;
  state.person=index;
}
function recordContext(student=state.person){
  return {person:student,lessonId:classId(),lessonTitle:lessonTitle(),taskTitle:lessonTask(),
    unit:lesson()?.unit||s.unit,taskGoal:taskGoal(),taskCriterion:taskCriterion(),focusIndicatorId:currentTaskIndicator()?.id||null,
    indicatorId:currentTaskIndicator()?.id};
}
let s;
let phone=document.querySelector("#phone");
let current="home", toastTimer;
const iconPaths={
  back:"M15 18l-6-6 6-6",right:"M9 18l6-6-6-6",grid:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",users:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8",chart:"M4 4v16h16 M8 15v-4 M13 15V7 M18 15V4",ruler:"M3 15L15 3l6 6L9 21z M12 6l2 2 M9 9l2 2 M6 12l2 2",book:"M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5",check:"M5 12l4 4L19 6",circlecheck:"M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0 M7 12l3 3 7-7",plus:"M12 5v14 M5 12h14",bell:"M5 17h14l-2-4V9a5 5 0 0 0-10 0v4z M10 20h4",cal:"M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5",mic:"M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3 M9 22h6",camera:"M3 7h4l2-3h6l2 3h4v13H3z M12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7",message:"M3 4h18v13H9l-5 4v-4H3z M7 8h10 M7 12h7",play:"M9 5l11 7-11 7z",edit:"M4 16L16 4l4 4L8 20H4z M13 7l4 4",flag:"M5 22V4 M5 5c4-4 8 4 14 0v10c-6 4-10-4-14 0",file:"M5 2h9l5 5v15H5z M14 2v6h5 M8 12h8 M8 16h8",settings:"M4 7h16 M4 17h16 M8 4v6 M16 14v6",upload:"M12 16V3 M7 8l5-5 5 5 M4 16v5h16v-5",download:"M12 3v13 M7 11l5 5 5-5 M4 17v4h16v-4",stop:"M6 6h12v12H6z",pause:"M9 5v14 M15 5v14",more:"M5 12h.2 M12 12h.2 M19 12h.2",frame:"M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",person:"M12 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M4 10l8-2 8 2 M12 8v6 M12 14l-5 7 M12 14l5 7",wifi:"M3 9a14 14 0 0 1 18 0 M6 13a9 9 0 0 1 12 0 M9 17a4.5 4.5 0 0 1 6 0 M12 21h.1"
};
const icon=(name,size=17,cls="")=>'<svg class="'+cls+'" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(iconPaths[name]||iconPaths.right)+'"/></svg>';
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const studentNumber=index=>index===2?s.num:index+5;
const idNum=()=>studentNumber(state.person);
const person=()=>s.names[state.person];
const classroomRoster=()=>s.names.map((name,index)=>({name,person:index,number:studentNumber(index)}));
const hasObservationStudent=record=>Number.isInteger(record.person)&&Boolean(s.names[record.person]);
const studentNameAndNumber=index=>s.names[index]+" "+studentNumber(index)+"号";
const observationSubject=record=>hasObservationStudent(record)?studentNameAndNumber(record.person):"未归属";
function spokenSubject(note){
  const subject=identifySpokenStudent(note,classroomRoster());
  return {person:subject.person,spokenStudentStatus:subject.status,spokenNumber:subject.number};
}
function spokenIssue(record){
  if(record.spokenStudentStatus==="ambiguous")return "编号不唯一";
  if(record.spokenStudentStatus==="unknown")return record.spokenNumber===null?"编号无法识别":record.spokenNumber+"号不在名册";
  return "未听到编号";
}
const action=(name,value="")=>'data-action="'+name+'" data-value="'+esc(value)+'"';
const btn=(label,target,tone="",symbol="")=>'<a class="btn '+tone+'" href="#'+target+'">'+(symbol?icon(symbol,16):"")+label+"</a>";
// The top-left back control already reaches the exact previous screen, including its saved view.
const otherDestinationButton=(label,target,tone)=>navigation.parent()===target?"":btn(label,target,tone);
const act=(label,name,value="",tone="",symbol="")=>'<button type="button" class="btn '+tone+'" '+action(name,value)+'>'+(symbol?icon(symbol,16):"")+label+"</button>";
const pill=(label,tone="")=>'<span class="pill '+tone+'">'+label+'</span>';
const h2=(label,link="",text="查看全部")=>'<h2 class="section">'+label+(link?'<a href="#'+link+'">'+text+' ›</a>':"")+'</h2>';
const card=(inner,classes="")=>'<section class="card '+classes+'">'+inner+'</section>';
const callout=(inner,tone="")=>'<p class="notice '+tone+'">'+inner+'</p>';
const box=(label,value,tone="")=>'<div class="metric'+(tone?' '+tone:'')+'"><strong>'+value+'</strong><span>'+label+'</span></div>';
const duo=(...items)=>'<div class="two">'+items.join("")+'</div>';
const trio=(...items)=>'<div class="three">'+items.join("")+'</div>';
const tile=(label,target,tone,symbol)=>'<a class="tile '+tone+'" href="#'+target+'">'+icon(symbol)+label+'</a>';
const progress=(...parts)=>'<div class="bar" aria-hidden="true">'+parts.map((p,i)=>'<i style="width:'+p+'%" class="'+(["","red","gray","blue"][i]||"")+'"></i>').join("")+"</div>";
const chips=(values,selected,handler,classes="chips")=>'<div class="'+classes+'">'+values.map(v=>'<button type="button" class="'+(v===selected?"active":"")+'" aria-pressed="'+(v===selected)+'" '+action(handler,v)+'>'+v+'</button>').join("")+'</div>';
const hero=(k,title,detail,footer="",tone="")=>'<section class="hero '+tone+'"><div class="type">'+k+'</div><h2>'+title+'</h2><p class="muted">'+detail+'</p>'+(footer?'<div class="gap">'+footer+'</div>':"")+'</section>';
const input=(label,value="",key="",type="text")=>'<label class="field">'+label+'<input type="'+type+'" data-field="'+key+'" value="'+esc(value)+'"></label>';
const field=(label,values,key="",selected=values[0])=>'<label class="field">'+label+'<select data-field="'+key+'">'+values.map(v=>'<option'+(selected===v?" selected":"")+'>'+esc(v)+'</option>').join("")+"</select></label>";
const area=(label,value,key)=>'<label class="field">'+label+'<textarea data-field="'+key+'">'+esc(value)+'</textarea></label>';
const check=(label,checked=false)=>'<label class="checkrow"><input type="checkbox" '+(checked?"checked":"")+'>'+label+'</label>';
const listItem=(title,detail,target,opts={})=>{
  const leading=opts.avatar?'<span class="round">'+opts.avatar+'</span>':opts.icon?'<span class="badge-icon '+(opts.color||"")+'">'+icon(opts.icon)+'</span>':"";
  const content='<div class="row-start">'+leading+'<div><strong>'+title+'</strong>'+(detail?'<small>'+detail+'</small>':"")+'</div></div>'+(opts.badge||icon("right",15));
  return opts.action?'<button type="button" class="item" '+action(opts.action,opts.value)+'>'+content+'</button>':'<a class="item" href="#'+target+'"'+(opts.recordId?' data-record-id="'+esc(opts.recordId)+'"':"")+'>'+content+'</a>';
};
const stack=(...children)=>'<div class="stack">'+children.join("")+'</div>';
const labelPerson=()=>String(idNum()).padStart(2,"0")+"号 · "+person();
const pageViews={};
const view=(name,body,options={})=>pageViews[name]=()=>({body:body(),...Object.fromEntries(Object.entries(options).map(([k,v])=>[k,typeof v==="function"?v():v]))});

view("login",()=>'<img class="login-logo" src="'+LOGO+'" alt="KDL"><div class="center"><h2 class="detail-title">体育行为成长平台</h2><p class="note">教师登录</p></div>'+
  card(stack(input("教师账号","zhou.teacher","account"),input("密码","","password","password"),btn("进入教师工作台","home","blue wide")))+callout("效果图使用示例账号，可直接进入。"),{title:"教师登录"});

const schoolDate=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"numeric",day:"numeric"});
const schoolDateLabel=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",month:"long",day:"numeric",weekday:"short"});
function scheduleDate(){
  const course=lesson(),now=new Date();
  const date=course?new Date(course.scheduledAt||course.endedAt||NaN):now;
  if(Number.isNaN(date.getTime()))return {today:false,label:""};
  return {today:schoolDate.format(date)===schoolDate.format(now),label:schoolDateLabel.format(date).replace(/(日)(周|星)/,"$1 $2")};
}
function isPassingTask(task,unit=s.unit){
  return state.cohort==="junior"&&unit===s.unit&&task.title===s.task&&task.goal===s.goal&&task.criterion===s.criterion&&taskIndicator(task)?.id==="a3-2";
}
function passingDiagram(){
  return '<figure class="play-diagram"><canvas width="408" height="300" role="img" aria-label="三人传接示意。持球队员传给右侧队友，随后跑向边线空位。"></canvas>'+
    '<figcaption><span>传球</span><span>跑位</span></figcaption></figure>';
}
view("home",()=>{
  const course=lesson(),active=course?.status==="active",ended=course?.status==="done";
  const unit=course?.unit||s.unit;
  const sport=unit===s.unit?s.sport:unit;
  const reminder=isBasketballExampleTask()&&taskGoal()===s.goal&&unit===s.unit?
    '传完球，<span class="schedule-question">学生有没有主动跑到空位接应？</span>':esc(taskGoal());
  const start=course?.start||"10:10",end=course?.end||"10:50";
  return '<section class="today-lesson" aria-labelledby="schedule-class"><p class="schedule-time"><time>'+esc(start)+'</time><span>–</span><time>'+esc(end)+'</time></p>'+
    '<h2 id="schedule-class">'+esc(s.cls)+' <span>·</span> '+esc(sport)+'</h2>'+
    '<p class="schedule-note">'+(ended||!scheduleDate().today?"本课重点":"今天留意")+'：'+reminder+'</p>'+
    '<a class="lesson-entry" href="#'+(active||ended?'live':'setup')+'">'+(ended?'看本课记录':active?'继续观察':'课前准备')+icon("right",18)+'</a></section>'+
    homeReviewLink();
},{title:()=>scheduleDate().today?"今天的课":"我的课表",sub:()=>scheduleDate().label,tabs:"home",
  headerAction:()=>'<a href="#settings" class="schedule-account" aria-label="周老师，教师设置">周老师'+icon("right",13)+'</a>'});

view("classes",()=>h2("任教班级")+hero(icon("users",14)+"  本学期",s.cls,s.size+" 名学生 · "+s.unit,btn("进入班级","class","blue")),
  {sub:"学生名册、教学单元与课堂",tabs:"classes"});

view("class",()=>hero(s.grade,s.cls,s.size+" 人 · 2026—2027 学年第一学期",
    duo(btn("安排课堂","setup","blue","plus"),btn("学生名册","roster","pale","users")))+
  h2("当前单元")+listItem(s.unit,"第 4 / 6 课 · "+s.lesson,"units",{icon:"book",color:"blue",badge:pill("进行中","blue")})+
  h2("课堂记录")+stack(listItem("11月17日 · "+esc(lessonTitle()),"本课 · "+esc(lessonTask()),lesson()?.status==="done"?"analysis":"pick",{icon:"cal",color:"blue",badge:pill(lesson()?.status==="done"?"已结束":"今日","blue")}),
    listItem("课堂访谈","查看原话、回听、整理归属","interviews",{icon:"mic",color:"blue"})),
  {sub:()=>s.cls});

view("roster",()=>'<input class="search" type="search" value="'+esc(state.roster)+'" data-search aria-label="搜索学生" placeholder="按姓名或编号搜索">'+
  callout("本班 "+s.size+" 人 · 下方展示 5 名可操作的示例学生。")+
  '<div class="stack" id="roster-list">'+rosterItems()+'</div>'+
  '<div class="list-empty" id="roster-empty" hidden>没有匹配的学生</div>'+
  listItem("历史记录关联","核对课堂、TGMD 和体测中的姓名及编号","identity",{icon:"file",color:"blue"}),
  {sub:()=>s.cls});
function rosterItems(){
  const statuses=["已有记录","画面待补","已有记录","待安排","请假"];
  return s.names.map((name,i)=>{
    const currentRecord=inLesson(store().records).filter(x=>x.person===i).at(-1);
    const label=currentRecord?(currentRecord.status==="confirmed"?"已整理":"待核对"):isSampleClass()?statuses[i]:"待观察";
    const tone=currentRecord?.status==="confirmed"||label==="已有记录"?"green":label==="待核对"?"red":"blue";
    return '<div data-roster-row="'+name+' '+studentNumber(i)+'">'+listItem(name,"学号 "+String(studentNumber(i)).padStart(2,"0")+" · "+label,"student",{avatar:name.slice(-1),action:"student",value:i,badge:pill(label,tone)})+"</div>";
  }).join("");
}

view("units",()=>hero("本学期 · 第 4 周单元",s.unit,"已安排 6 课 · 当前第 4 课",
    progress(67))+
  h2("本单元任务","library","打开任务库")+stack(
    listItem(s.task,"体育学习 · "+s.condition,"task",{icon:"book",color:"blue",badge:pill("本课")}),
    listItem("自由练习小结","学生反思 · 下一次练习","reflection",{icon:"message",color:"blue"}),
    listItem(s.fixture,"体育竞赛 · 上场与服务角色","match",{icon:"flag",color:"red"}))+
  h2("学期单元")+stack(listItem("基本动作与安全","已结束 · 查看档案","archive",{icon:"book"}),card('<b>复习与展示</b><p class="note gap">待安排</p>')),
  {sub:()=>s.cls,bottom:()=>btn("安排课堂","setup","blue")});

const teacherDomains=["体育学习","体育锻炼","体育竞赛"];
const indicatorName=indicator=>indicator?indicator.id+" "+indicator.label:"";
const indicatorTag=indicator=>indicator?'<span class="pill blue" data-task-indicator>'+esc(indicatorName(indicator))+'</span>':"";
const observationIndicators=record=>observationClassification(record).indicatorIds.map(teacherIndicator).filter(Boolean);
const observationLabels=record=>observationIndicators(record).map(indicatorName).join("、")||"未归类";
function archiveSamples(){
  const focusId=defaultTask().indicatorId;
  const rows=[["sample-observed",2,"10:26",s.quote]];
  if(state.cohort==="junior")rows.push(
    ["sample-help",2,"10:31","16号，队友接不稳球，他主动帮同伴调整手型，陪他再练了一次。"],
    ["sample-safety",3,"10:34","8号，练习前检查了场地，提醒队友保持安全间距。"]);
  return rows.map(([id,person,time,note])=>{
    const item={id,person,note,lessonTitle:s.lesson,taskTitle:s.task,focusIndicatorId:focusId,
      createdAt:"2026-11-17T"+time+":00+08:00",sample:true,mode:"typical"};
    return {...item,...classifyObservation(item)};
  });
}

view("library",()=>{
  const rows=teacherIndicators.filter(indicator=>indicator.domain===state.taskKind);
  const categories=[...new Set(rows.map(indicator=>indicator.group))];
  return chips(teacherDomains,state.taskKind,"taskKind")+
    h2("教师可采 · "+rows.length+" 项")+
    stack(...categories.map(group=>{
      const items=rows.filter(indicator=>indicator.group===group);
      return '<details class="card capture-extras" data-indicator-group data-details-key="indicators-'+esc(group)+'"><summary>'+
        esc(group)+' · '+items.length+' 项</summary><div class="stack gap">'+
        items.map(indicator=>'<a class="item" data-indicator-id="'+esc(indicator.id)+'" href="#task/'+esc(indicator.id)+'">'+
          '<div class="grow"><b>'+esc(indicatorName(indicator))+'</b><p class="note">'+esc(indicator.observation)+'</p></div>'+
          icon("right",15)+'</a>').join("")+'</div></details>';
    }))+
    '<p class="note">指标来源 · 《中小学生体育行为评价指标体系的构建研究》表 17</p>';
},{sub:"课内与校内可观察内容"});

function taskDraft(){
  const saved=store().task||defaultTask();
  const chosen=teacherIndicator(editId());
  if(!chosen||taskIndicator(saved)?.id===chosen.id)return saved;
  if(chosen.id===defaultTask().indicatorId)return defaultTask();
  return {title:chosen.label,goal:chosen.observation,criterion:"",indicatorId:chosen.id};
}
view("task",()=>{
  const draft=taskDraft();
  const indicator=taskIndicator(draft);
  const isSample=draft.title===s.task&&draft.criterion===s.criterion;
  return hero((indicator?.domain||"体育观察")+" · "+s.grade,esc(draft.title),s.unit)+
    (indicator?card('<div class="row"><b>重点观察</b>'+indicatorTag(indicator)+'</div><p class="note gap">'+esc(indicator.observation)+'</p><p class="note gap">'+
      esc(indicator.method)+'</p>'+(isPassingTask(draft)?passingDiagram():"")) : "")+
    card(stack(input("任务名称",draft.title,"taskTitle"),area("学生目标",draft.goal,"taskGoal"),
      area("怎样判断",draft.criterion,"criterion")))+
    card(stack(field("采集方式",["短语音记录","现场观察＋短片","教师点选记录"],"collection",draft.collection),
      field("与既往结果对照",["同一任务条件","本次仅作观察记录"],"comparison",draft.comparison),
      isSample?'<p class="note">'+s.condition+'</p><p class="note">整组示例目标 · '+successCriterion()+'。</p>':""))+
    callout("未轮到、未观察到和画面看不清，可在课堂页单独记录。");
},{sub:()=>s.cls,bottom:()=>act("保存任务","saveTask","","pale")+act("用于本课","saveTask","setup","blue")});

view("setup",()=>{
  const draft=preparationTask();
  const indicator=taskIndicator(draft);
  return card(stack('<div class="row"><b>'+s.cls+'</b>'+pill("体育 · 篮球")+'</div>',
  field("教学单元",[s.unit,"基本动作与安全"],"unit",lesson()?.unit),input("课次名称",lesson()&&lesson().status!=="done"?lessonTitle():s.lesson,"lessonTitle"),
  duo(input("开始",lesson()?.start||"10:10","start","time"),input("结束",lesson()?.end||"10:50","end","time"))))+
  h2("重点观察")+card('<div class="row"><b data-setup-task-label>'+esc(draft.title)+'</b>'+indicatorTag(indicator)+'</div>'+
    '<p class="note gap" data-setup-goal-label>'+esc(draft.goal)+'</p>'+
    '<details data-details-key="task-setup" class="capture-extras gap"><summary>查看与调整任务卡</summary><div class="stack gap">'+
      '<div data-setup-diagram hidden></div>'+
      input("观察任务",draft.title,"setupTask")+area("学生要做什么",draft.goal,"setupGoal")+
      area("怎样判断一次做到",draft.criterion,"setupCriterion")+'</div></details>'+
    (lesson()?.status==="active"?"":'<div class="gap">'+btn("更换观察指标","library","tint small")+'</div>'));
},{title:"课前准备",sub:"设置课次与本课观察任务",bottom:()=>act("保存课堂并选学生","saveLesson","","blue")});

view("pick",()=>'<div class="row"><b>'+esc(lessonTitle())+'</b>'+pill(lesson()?.status==="done"?"已结束":lesson()?.status==="active"?"进行中":"准备中","blue")+'</div>'+
  renderStudentDeck({students:classroomRoster().map(({name,person,number})=>({name,index:person,number})),selected:state.selected,active:state.person}),
  {sub:()=>s.cls+" · 本轮重点观察",customFoot:()=>
  (lesson()?.status==="done"?'<div class="center">'+btn("查看课后分析","analysis","blue")+'</div>':
  '<div class="center deck-start"><button type="button" class="round-go" '+action("beginLesson")+' aria-label="开始观察">GO!</button><p class="note">'+(state.selected.length?"已选 "+state.selected.map(i=>s.names[i]).join("、"):"请至少选择一名学生")+'</p></div>')});

function liveGuide(){
  const indicator=currentTaskIndicator();
  const task={title:lessonTask(),goal:taskGoal(),criterion:taskCriterion(),indicatorId:indicator?.id};
  const captureCue=isBasketballExampleTask()?"先说编号，再说次数或行为。比如「16号，5次接应机会，3次做到」。":
    "先说编号，再说实际表现。"+(indicator?.method||"");
  return '<div class="live-guide"><details class="task-prompt" data-details-key="live-task"><summary>'+
    '<span class="task-prompt-copy"><span class="type">重点观察 · '+esc(lessonTask())+'</span><strong>'+esc(taskGoal())+'</strong></span>'+
    '<span class="task-prompt-toggle" aria-hidden="true">'+icon("right",14)+'</span></summary>'+
    '<div class="task-prompt-detail">'+indicatorTag(indicator)+'<p><b>判定</b> '+esc(taskCriterion())+'</p>'+
      '<p><b>记录</b> '+esc(captureCue)+' 看到其他行为也可以直接说。</p>'+(isPassingTask(task,lesson()?.unit||s.unit)?passingDiagram():"")+'</div>'+
  '</details></div>';
}
function liveControls(){
  if(lesson()?.status==="done")return '<div class="foot">'+btn("课后小结","analysis","blue")+'</div>';
  return '<div class="live-controls"><div class="live-capture-row">'+
    renderHoldVoice()+btn("访谈","interview","tint","message")+'</div></div>';
}
function lessonLogLine(time,subject,source,note,tail="",sample=false){
  return '<article class="log-line"><div class="log-rail"><time>'+esc(time)+'</time>'+(sample?'<span>示例</span>':'')+'</div>'+
    '<div class="log-body"><header><strong>'+esc(subject)+'</strong><small>'+esc(source)+'</small></header>'+
    '<p class="quote">'+esc(note)+'</p>'+tail+'</div></article>';
}
function lessonLog(records,interviews,roles,sampleRecord){
  const entries=[
    ...records.map(x=>({x,source:x.captureKind==="short-audio"?"短录音":"教师观察",tail:'<p class="log-indicators">'+esc(observationLabels(x))+'</p><div class="log-links"><span class="note '+(hasObservationStudent(x)?'filed':'unassigned')+'">'+esc(recordSummary(x))+
      '</span><a class="link" data-record-id="'+esc(x.id)+'" href="#evidence/'+esc(x.id)+'">查看记录 ›</a></div>'})),
    ...interviews.map(x=>({x,source:"课堂访谈",tail:'<a class="link" href="#interview/'+esc(x.id)+'">查看访谈 ›</a>'})),
    ...roles.map(x=>({x,source:x.role,tail:'<p class="log-indicators">'+esc(observationLabels(x))+'</p><a class="link" href="#match/'+esc(x.id)+'">查看记录 ›</a>'}))
  ].sort((a,b)=>(b.x.createdAt||"").localeCompare(a.x.createdAt||""));
  const lines=entries.map(({x,source,tail})=>{
    const when=new Date(x.createdAt);
    const time=Number.isNaN(when.getTime())?"—":when.toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false});
    return lessonLogLine(time,observationSubject(x),source,x.note,tail);
  });
  if(sampleRecord)lines.push(lessonLogLine("10:26",studentNameAndNumber(2),"教师观察",s.quote,
    '<div class="log-links"><button class="ghost" '+action("play","原音")+'>'+icon("play",13)+'回听</button><a class="link" href="#evidence">指标与复核 ›</a></div>',true));
  return lines.length?'<div class="lesson-log">'+lines.join("")+'</div>':callout(lesson()?.status==="done"?"这节课还没有留下课堂记录。":"按住说话，先报编号，再说看到的表现。");
}
view("live",()=>{
  const selected=lesson()?.selected?.length?lesson().selected:state.selected;
  const inputs=currentLessonInputs();
  const records=inputs.records.slice().reverse();
  const interviews=inputs.interviews.slice().reverse();
  const roles=inputs.roles.slice().reverse();
  const sampleRecord=isSampleClass()&&selected.includes(2);
  const listed=[...new Set([...selected,...records.filter(hasObservationStudent).map(x=>x.person)])].filter(i=>s.names[i]);
  return '<div class="roster-line"><small>观察对象</small><div class="rail live-roster" aria-label="观察对象">'+listed.map(i=>
    '<span class="observation-tag" data-observation-person="'+i+'" data-student-number="'+studentNumber(i)+'">'+esc(s.names[i])+' <b>'+studentNumber(i)+'号</b></span>').join("")+'</div></div>'+
    (lesson()?.status==="done"?"":'<a class="analysis-entry" href="#analysis"><strong>查看本课分析</strong><span>'+(inputs.records.length+roles.length)+' 条观察 · '+inputs.interviews.length+' 段访谈</span>'+icon("right",14)+'</a>')+
    h2("本节记录")+
    lessonLog(records,interviews,roles,sampleRecord)+
    (lesson()?.status==="done"?"":'<details class="card capture-extras" data-details-key="live-extras"><summary>其他采集</summary><div class="stack gap">'+
    duo(tile("拍摄动作","camera","blue","camera"),tile("比赛与角色","match","ink","flag"))+
    btn("课堂资料","materials","pale small","file")+
    '<label class="field">模拟转写<input type="text" data-spoken-transcript placeholder="如 16号，5次机会，3次做到"></label></div></details>');
},{title:()=>lesson()?.status==="done"?"本课记录":"课堂观察",sub:()=>esc(lessonTitle())+" · "+s.cls,headerAction:()=>lesson()?.status==="done"?"":act("结束课堂","finishLesson","","red small live-finish"),
  above:()=>lesson()?.status==="done"?"":liveGuide(),customFoot:liveControls});

const hasObservationCounts=x=>x.mode==="planned"&&Number.isSafeInteger(x.opportunities)&&x.opportunities>0&&
  Number.isSafeInteger(x.successes)&&x.successes>=0&&x.successes<=x.opportunities;
function recordSummary(x){
  if(x.spokenStudentStatus&&x.spokenStudentStatus!=="matched")return spokenIssue(x);
  return [x.mode==="typical"?"原话描述":outcomeLabel(x.outcome),
    hasObservationCounts(x)?x.successes+" / "+x.opportunities+" 次":"",
    x.support&&x.support!=="未评"?x.support:""].filter(Boolean).join(" · ");
}

function fixtureQuote(){
  return state.person===2?s.quote:person()+"完成了一次练习，并在老师提醒后又尝试了一次。";
}
function saveShortObservation({durationMs}){
  if(current!=="live"||isClosed()||!activateLesson())return;
  const voiceRecords=inLesson(store().records).filter(record=>record.captureKind==="short-audio");
  const examples=voiceRecords.filter(record=>record.spokenExample);
  const selected=lesson().selected.filter(index=>s.names[index]);
  const samplePerson=selected.length?selected[examples.length%selected.length]:state.person;
  const series=examples.filter(record=>record.person===samplePerson).length;
  const options=[
    "本组有 5 次可判断机会，3 次做到，其中 2 次独立、1 次提示后做到。",
    "主动帮同伴调整接球手型，陪他再练了一次。",
    "这一组没看全，次数不确定。"
  ];
  const supplied=phone.querySelector("[data-spoken-transcript]")?.value.trim();
  const example=isBasketballExampleTask()?options[series%options.length]:currentTaskIndicator()?.id==="c2-2"?
    "判定走步后，向两队做出了裁判手势。":"这一段只看清了部分表现，留待补充观察。";
  const note=supplied||studentNumber(samplePerson)+"号，"+example;
  const subject=spokenSubject(note);
  if(subject.person!==null){
    changeStudent(subject.person);
    lesson().person=subject.person;
  }
  const candidate={...recordContext(subject.person),...analyzeSpokenObservation(note),...subject,note};
  const record=demo.add(state.cohort,"records",{...candidate,...classifyObservation(candidate),
    originalNote:note,source:"短录音 · 示例转写",captureKind:"short-audio",durationMs,spokenExample:!supplied});
  phone.querySelector(".scroll").scrollTop=0;
  showAndRender(hasObservationStudent(record)?"已归入 "+observationSubject(record):"原话已保存 · "+spokenIssue(record));
}
function successCriterion(){return s===samples.primary?"20 秒内有一次连续跳过 5 次":"5 次可判断机会中至少做到 3 次";}

const attemptChoices=[["independent","独立做到"],["prompted","提示后做到"],["missed","尚未做到"]];
function attemptSummary(){
  const counts=attemptChoices.map(([key])=>state.attempts.filter(item=>item===key).length);
  return '<div class="row"><b>本轮 '+state.attempts.length+' 次机会</b>'+pill("做到 "+(counts[0]+counts[1])+" 次","green")+'</div>'+
    '<p class="note gap">独立 '+counts[0]+' 次 · 提示后 '+counts[1]+' 次 · 尚未做到 '+counts[2]+' 次</p>'+
    (state.attempts.length?'<div class="badges gap" aria-label="逐次结果">'+state.attempts.map((item,i)=>pill((i+1)+" · "+attemptChoices.find(([key])=>key===item)?.[1],item==="missed"?"red":item==="prompted"?"blue":"green")).join("")+'</div>':"");
}
view("record",()=>{
  const existing=entry("records");
  if(existing?.captureKind==="short-audio")return card(stack(
    area("修订文字",existing.note,"observation"),
    '<p class="note">'+(existing.spokenStudentStatus?"保存后更新学生编号、行为归类和次数。":"保存后更新行为归类和次数。")+'首次文字保留。</p>'));
  return card(stack(field("记录类型",["计划观察","典型事件"],"recordKind",existing?.mode==="typical"?"典型事件":"计划观察"),
    '<div data-record-method>'+chips(["一组汇总","逐次点选"],state.recordMethod,"recordMethod","segments")+'</div>',
    '<div class="stack" data-group-record>'+field("观察结果",outcomes.map(x=>x[1]),"status",outcomeLabel(existing?.outcome)||undefined)+
      '<div class="stack" data-count-fields>'+duo(input("可判断机会",existing?.opportunities??"","opportunity","number"),input("做到次数",existing?.successes??"","success","number"))+
      field("提示程度",["未评","提醒后完成","独立完成"],"support",existing?.support)+'</div></div>',
    '<div class="stack" data-attempt-record><div class="three">'+attemptChoices.map(([key,text],i)=>act(text,"addAttempt",key,["success-soft","tint","red"][i])).join("")+'</div>'+
      '<div class="card" aria-live="polite" data-attempt-summary>'+attemptSummary()+'</div>'+
      act("撤销上一次","undoAttempt","","small")+'</div>',
    area("实际表现",existing?.note||"","observation")))+
    (existing?card('<div class="row"><b>原始记录</b>'+pill(existing.source,"blue")+'</div><p class="note gap">首次文字和后续修订可在记录详情查看。</p>'):"");
  },{sub:()=>{
    const existing=entry("records");
    return (existing?esc(observationSubject(existing)):labelPerson())+" · "+esc(existing?.taskTitle||lessonTask());
  },bottom:()=>act("保存记录","saveRecord","","green")});

view("match",()=>{
  if(editId()){
    const x=entry("roles");
    return x?card(stack('<div class="row"><b>'+esc(observationSubject(x))+'</b>'+pill(esc(x.role),"blue")+'</div>',
      '<p class="note">'+esc(x.lessonTitle+" · "+dateLabel(x.createdAt))+'</p>',
      '<p class="quote">'+esc(x.note||x.opportunity)+'</p>',
      '<p class="note" data-evidence-indicator>'+esc(observationLabels(x))+'</p>')):callout("这条比赛记录不在当前班级。");
  }
  return hero("体育竞赛 · "+s.grade,s.fixture,s.cls+" · "+esc(lessonTitle()))+
  card(stack(field("学生",[person()],"matchPerson"),
    field("轮换角色",["队员","裁判","记录与服务","观赛"],"role",state.role||"队员"),
    field("本轮机会",["已上场或履职","已安排，尚未轮到","本轮未安排"],"occasion"),
    area("现场表现",state.role==="裁判"?"按轮换安排负责一次出界判定。":"在本轮完成指定接应，结束后向同伴说明自己的选择。","roleNote")))+
  listItem("赛后复盘","记录学生怎样理解他的选择","interview",{icon:"mic",color:"blue"});},
  {sub:()=>editId()?"比赛记录":s.unit,bottom:()=>editId()?"":btn("回课堂","live","pale")+act("保存比赛记录","saveRole","","green")});

const cameraScene=(reviewed=false)=>'<div class="camera '+(reviewed?'reviewed':'')+'" aria-label="手机取景示意">' +
  '<div class="camera-top"><span>'+icon("frame",12)+'  '+(reviewed?'片段 01':'取景示意')+'</span><span>'+(reviewed?'00:20':'后置镜头')+'</span></div>'+
  '<div class="frame"><div class="demo-person">'+icon("person",81,"figure")+'<span>'+(reviewed?'全身可见':'请让学生全身入框')+'</span></div></div>'+
  '<div class="camera-bottom"><span>'+person()+'</span><span>'+s.sport+' · 尝试 1</span></div></div>';
const mockPlayer=(kind="片段")=>'<div class="mock-player"><button type="button" class="icon-btn" '+action("play",kind)+' aria-label="播放'+kind+'">'+icon("play",15)+'</button><input type="range" min="0" max="20" value="5" aria-label="'+kind+'进度"><span>00:20</span></div>';

view("camera",()=>cameraScene()+card('<div class="row"><b>'+esc(lessonTask())+'</b>'+pill("尝试 1","blue")+'</div><p class="note gap">'+s.condition+'</p>')+
  card('<div class="stack">'+check("学生身份已确认",true)+check("机位稳定，全身可见",true)+check("任务条件与前次一致",true)+'</div>')+
  callout("开始前确认场地安全。拍摄页使用取景示例。"),
  {sub:()=>labelPerson()+" · "+s.unit,bottom:()=>btn("返回观察","live","pale")+act("模拟拍摄","captureClip","","blue","camera")});

view("clip",()=>{
  const x=entry("clips");
  const confirmed=x?.status==="confirmed";
  return cameraScene(true)+mockPlayer()+
    card('<div class="row"><div><div class="type">手机候选结果 · 模拟</div><div class="detail-title">'+s.cameraKind+' '+esc(x?.candidate||s.result)+'</div><p class="note">'+s.extra+'</p></div>'+pill(confirmed?"已核对":"待核对",confirmed?"green":"red")+'</div>')+
    card(stack(input("确认结果",x?.result??x?.candidate??s.result,"clipResult"),
      field("画面判定",["可判断","画面不足需补拍","任务条件不符"],"clipQuality",x?.quality)));
},{sub:()=>labelPerson()+" · "+(entry("clips")?.taskTitle||lessonTask()),bottom:()=>otherDestinationButton("重新拍摄","camera","pale")+act(entry("clips")?.status==="confirmed"?"保存修改":"确认结果","confirmClip","","green")});

view("interviews",()=>hero("课堂资料",esc(lessonTitle()),s.cls+" · 本课",btn("新访谈","interview","blue","mic"))+
  h2("最近访谈")+stack(...store().interviews.slice().reverse().map(x=>listItem(s.names[x.person]+" · "+esc(x.lessonTitle),esc(dateLabel(x.createdAt))+" · 访谈", "interview/"+x.id,{icon:"mic",color:"blue",badge:pill("已保存","green")})),
  card('<b>练习后的回顾</b><p class="note gap">'+s.names[2]+' · 11月17日 · 历史示例</p>'))+
  listItem("学生反思","查看学生提交的片段和文字","reflection",{icon:"file",color:"blue"}),
  {sub:()=>s.cls});

const interviewQuestion=()=>isBasketballExampleTask()?"你传完球后，看到哪块空位可以去接应？":"刚才这轮，你是怎么做的？";
const interviewExample=()=>isBasketballExampleTask()?s.reflect:"我先看了这次的要求，再试了一遍。下次我想试得更稳一点。";
view("interview",()=>{
  const x=entry("interviews");
  const lineText=x?.note||state.interviewText||(state.interviewStarted?interviewExample():"");
  const question=x?.interviewSegments?.[0]?.text||interviewQuestion();
  const line=(name,body,time,style="")=>'<article class="'+style+'"><div class="card"><div class="row"><div class="row-start"><span class="round interview-avatar">'+name.slice(0,1)+'</span><b>'+name+'</b></div><span class="fine">'+time+'</span><button type="button" class="ghost" '+action("play",time+" 访谈片段")+' aria-label="'+name+'逐句回听">'+icon("play",15)+'</button></div><p class="quote">'+esc(body)+'</p></div></article>';
  return '<div class="row"><span class="type" style="color:'+(x?"var(--green-dark)":state.interviewOn?"var(--red)":"var(--muted)")+'">● '+(x?"已保存":state.interviewOn?"录音中 · 示例":state.interviewStarted?"已暂停":"尚未开始")+' <b style="font-size:19px;color:var(--ink);margin-left:6px">'+(x||state.interviewStarted?"00:24":"00:00")+'</b></span>'+pill("访谈演示","blue")+'</div>'+
    chips(["访谈","原话","原音"],state.interviewTab,"interviewTab","segments")+
    (state.interviewTab==="访谈"?(lineText?'<div class="timeline">'+line("周老师",question,"00:04")+line(person(),lineText,"00:12","blue-dot")+'</div>':
      card('<div class="type">可以这样问</div><p class="quote">'+esc(question)+'</p>')):
      state.interviewTab==="原话"?card(stack(area("学生原话",lineText,"interviewQuote"),act("保存原话","saveInterviewText","","pale"))):
        (lineText?card('<div class="row"><b>访谈原音示意</b>'+pill("00:24","blue")+'</div><div class="gap">'+mockPlayer("原音示例")+'</div>'):
          callout("开始访谈后可查看录音示意。")))+
    (lineText?card('<div class="type">可选追问</div><p class="quote">下次你准备先试哪一步？</p>'):"")+
    (x?listItem("个人成长档案",labelPerson()+" · 学生自述","student",{icon:"book",color:"blue"}):"");
},{sub:()=>labelPerson()+" · "+(entry("interviews")?.taskTitle||lessonTask()),bottom:()=>entry("interviews")?"":
  act(state.interviewOn?"暂停访谈":state.interviewStarted?"继续访谈":"开始访谈","interviewToggle","","blue",state.interviewOn?"pause":"mic")+
  (state.interviewStarted||state.interviewText?act("结束访谈","finishInterview","","red","stop"):"")});

const reviewRows=()=>[
  ...householdStore.rows().filter(()=>state.cohort==="junior").map(row=>{
    const item=householdProjection(row);
    return {id:teacherReceipt(row),type:row.author==="parent"?"家庭":"学生",title:esc(s.names[row.person]+" · "+item.title),
      text:esc([item.source,item.metrics,item.text].filter(Boolean).join(" · ")),icon:row.kind==="workout"?"ruler":"file",
      target:teacherHousePath(row),recordId:row.id};
  }),
  ...store().records.slice().reverse().map(x=>({id:x.id,type:"课堂",title:esc(observationSubject(x))+" · "+esc(x.lessonTitle),text:esc(x.note||recordSummary(x)),icon:"mic",target:"evidence/"+x.id,recordId:x.id,lessonId:x.lessonId,unassigned:!hasObservationStudent(x)})),
  ...store().clips.slice().reverse().map(x=>({id:x.id,type:"动作",title:s.names[x.person]+" · 动作短片",text:esc(x.taskTitle)+" · "+esc(x.result??x.candidate),icon:"camera",target:"clip/"+x.id,recordId:x.id,lessonId:x.lessonId})),
  {id:"evidence",type:"课堂",title:"课堂语音记录",text:s.names[2]+" · 已有样例",icon:"mic",target:"evidence",lessonId:state.cohort+"-sample"},
  {id:"family",type:"家庭",title:"家长周回顾",text:s.names[2]+" · 11月9日—15日 · 有新补充",icon:"cal",target:"family"},
  {id:"reflection",type:"学生",title:"学生反思",text:s.names[2]+" · "+s.lesson,icon:"message",target:"reflection"}
].sort((a,b)=>Number(reviewed(a.id))-Number(reviewed(b.id)));
const reviewed=id=>id==="evidence"||demo.isReviewed(state.cohort,id);
const needsReview=row=>row.unassigned||!reviewed(row.id);
function homeReviewLink(){
  const items=reviewRows().filter(needsReview);
  if(!items.length)return "";
  const types=new Set(items.map(row=>row.type));
  let label=items.length+" 份记录待看";
  if(items.every(row=>row.type==="家庭"||row.type==="学生")){
    const source=types.size===2?"家长和学生":types.has("家庭")?"家长":"学生";
    label=items.length+" 份"+source+"记录待看";
  }else if(types.size===1&&types.has("动作"))label=items.length+" 条动作记录待核对";
  else if(items.every(row=>row.unassigned))label=items.length+" 条课堂记录待归属";
  return '<a class="schedule-inbox" href="#review/pending">'+esc(label)+icon("right",16)+'</a>';
}
const approve=id=>demo.review(state.cohort,id);
view("review",()=>{
  const pending=editId()==="pending";
  const rows=reviewRows().filter(row=>pending?needsReview(row):state.reviewFilter==="全部"||row.type===state.reviewFilter);
  return (pending?"":chips(["全部","课堂","动作","家庭","学生"],state.reviewFilter,"reviewFilter")+h2("本班材料"))+
    (rows.length?stack(...rows.map(r=>{
    const done=reviewed(r.id);
    return listItem(r.title,r.text,r.target,{icon:r.icon,color:done?"green":"red",
      badge:pill(r.unassigned?"未归属":done?(r.type==="课堂"?"已整理":"已核对"):"待核对",
        done&&!r.unassigned?"green":"red"),recordId:r.recordId});
  })):pending?'<p class="note">都看完了。</p>':"")+(pending?"":callout("课堂观察已随记录整理。可在这里回看原话及其他材料。"));
},{title:()=>editId()==="pending"?"待看记录":"待核对",sub:()=>s.cls,tabs:()=>editId()==="pending"?null:"review"});

view("evidence",()=>{
  const x=entry("records");
  const example=archiveSamples().find(item=>item.id===editId());
  if(editId()&&!x&&!example)return callout("这条记录不在当前班级。");
  const desc=x?x.note||recordSummary(x):example?.note||fixtureQuote();
  const record=x||example||{note:desc,focusIndicatorId:defaultTask().indicatorId};
  const focus=indicatorName(teacherIndicator(observationFocusId(record)));
  return card('<div class="row"><span class="type">教师观察 · '+esc(x||example?dateLabel(record.createdAt):"11月17日 10:26")+'</span>'+
    pill(x?(hasObservationStudent(x)?"已整理":"未归属"):"已有样例",x?(hasObservationStudent(x)?"green":"red"):"")+'</div><p class="quote">'+esc(desc)+'</p>'+
    (x?'<p class="note">'+esc(recordSummary(x))+'</p><div class="gap">'+
      btn(x.captureKind==="short-audio"?"修订文字":"编辑观察","record/"+x.id,"red small","edit")+'</div>':
      example?"":act("回听原音","play","原音","tint small","play")))+
    card(stack('<div><b>行为归类</b><p class="note" data-evidence-indicator>'+esc(observationLabels(record))+'</p></div>',
      '<div><b>本课任务</b><p class="note">'+esc(record.taskTitle||s.task)+(focus?' · 重点观察 '+esc(focus):"")+'</p></div>',
      x?.indicator?'<div><b>历史标注</b><p class="note">'+esc(x.indicator)+'</p></div>':"",
      x?.conclusion?'<div><b>历史结论</b><p class="note">'+esc(x.conclusion)+'</p></div>':""))+
    act(state.showHistory?"收起首次文字":"首次文字与修订记录","history","","tint small")+
    (state.showHistory?card('<span class="type">首次文字</span><p class="quote">'+esc(x?.originalNote??desc)+'</p>'+
      (x?.revisions||[]).map(r=>'<div class="divider"></div><span class="fine">'+esc(dateLabel(r.at))+' · 修改前</span><p class="note">'+esc(r.note)+'</p>').join("") ):"");
  },{sub:()=>{
    const x=entry("records")||archiveSamples().find(item=>item.id===editId());
    return (x?esc(observationSubject(x)):labelPerson())+" · "+esc(x?.lessonTitle||lessonTitle());
  }});

function teacherHouseholdRow(author){
  return state.cohort==="junior"?householdStore.rows().find(row=>row.id===editId()&&row.author===author):null;
}
function teacherHouseholdBody(author){
  const row=teacherHouseholdRow(author);
  if(!row)return callout(householdStore.loaded()?"这条资料不在当前档案里。":"正在读取资料…");
  const item=householdProjection(row),target=householdItems().find(x=>x.id===item.ref);
  return '<section class="house-detail-head"><p class="house-kicker">'+esc(houseDateLabel(row.date)+" · "+item.source)+'</p><h2>'+esc(item.title)+'</h2></section>'+
    householdEntryBody(row)+(target?'<div class="house-fact"><h3>关联活动</h3><p>'+esc(target.title+" · "+target.text)+'</p></div>':"");
}
function teacherHouseholdFoot(author){
  const row=teacherHouseholdRow(author);
  return row&&!reviewed(teacherReceipt(row))?act("标为已看","approve",teacherReceipt(row),"blue"):"";
}
view("family",()=>editId()?teacherHouseholdBody("parent"):hero("家庭活动 · 11月9日—15日",person()+"的周回顾","本周已记录 2 次 · 还有 2 天未确认",
  trio(box("已记录活动日","2"),box("明确无活动","3"),box("情况未知","2")),"blueish")+
  card('<div class="row"><b>'+s.family1+'</b>'+pill("同一次活动","blue")+'</div><div class="divider"></div><p><b>学生自述</b> · 约20分钟，包含休息。</p><p class="gap"><b>家长所见</b> · 确认看到约15分钟。</p><p class="note gap">11月12日 · 两个来源对应同一次练习</p>')+
  listItem(s.family2,"11月15日 · 家长陪同 · 约25分钟","family",{icon:"cal",action:"toast",value:"打开的是同一份家庭周回顾"})+
  card('<b>家长补充</b><p class="note gap">希望老师推荐一个在小场地也能做的练习。</p>')+
  callout("时长口径不同，档案保留各自来源。","red"),
  {title:()=>editId()?"家庭记录":"家长周回顾",sub:()=>labelPerson(),bottom:()=>editId()?teacherHouseholdFoot("parent"):btn("查看个人档案","student","pale")+act("核对并关联","approve","family","green")});

view("reflection",()=>editId()?teacherHouseholdBody("student"):hero("学生提交 · 11月17日",person()+"的练习反思",s.lesson+" · 关联本课任务")+
  card('<b>这次怎样调整</b><p class="quote">'+s.reflect+'</p><p class="note">来源 · 学生自述</p>')+
  listItem("关联尝试","查看动作片段及本次结果","clip",{icon:"camera",color:"blue"})+
  card('<b>下一次想试</b><p class="quote">'+s.goal+'。</p>'),
  {title:()=>editId()?"学生记录":"学生反思",sub:()=>labelPerson(),bottom:()=>editId()?teacherHouseholdFoot("student"):act("确认反思","approve","reflection","pale")+btn("给学生反馈","feedback","blue")});

function currentLessonInputs(){
  return {records:inLesson(store().records),interviews:inLesson(store().interviews),roles:inLesson(store().roles)};
}
function lessonAnalysisRows({records,interviews,roles}){
  return s.names.map((name,index)=>{
    const observed=records.filter(record=>record.person===index);
    const interviewed=interviews.filter(interview=>interview.person===index);
    const inMatch=roles.filter(record=>record.person===index);
    if(!observed.length&&!interviewed.length&&!inMatch.length)return "";
    return card('<div class="row"><b>'+esc(studentNameAndNumber(index))+'</b>'+pill((observed.length+inMatch.length)+" 条观察 · "+interviewed.length+" 段访谈","blue")+'</div>'+
      '<div class="gap">'+stack(
        ...observed.map(x=>listItem("教师观察 · "+esc(observationLabels(x)),
          esc([recordSummary(x),x.note].filter(Boolean).join(" · ")),"evidence/"+x.id,
          {icon:"file",color:"green",recordId:x.id})),
        ...inMatch.map(x=>listItem(esc(x.role+" · "+observationLabels(x)),esc(x.note||x.opportunity),"match/"+x.id,{icon:"flag",recordId:x.id})),
        ...interviewed.map(x=>listItem("学生自述",esc(x.note),"interview/"+x.id,{icon:"message",color:"blue"})))+'</div>');
  }).join("");
}
view("analysis",()=>{
  const inputs=currentLessonInputs();
  const counted=inputs.records.filter(record=>hasObservationStudent(record)&&hasObservationCounts(record)).length;
  const unassigned=inputs.records.filter(record=>!hasObservationStudent(record));
  const ended=lesson()?.status==="done";
  return hero(ended?"课堂已结束":"随记录更新",esc(lessonTitle()),s.cls+" · "+esc(lessonTask()),
    trio(box("课堂观察",(inputs.records.length+inputs.roles.length)+" 条"),box("含明确次数",counted+" 条"),box("访谈",inputs.interviews.length+" 段")))+
    h2("学生观察结果")+
    (inputs.records.length||inputs.interviews.length||inputs.roles.length?lessonAnalysisRows(inputs):callout("保存课堂观察或访谈后，结果就会出现在这里。"))+
    (unassigned.length?h2("未归属")+stack(...unassigned.map(x=>listItem(esc(spokenIssue(x)),esc(x.note),"evidence/"+x.id,
      {icon:"mic",color:"blue",recordId:x.id}))):"")+
    listItem("班级档案","查看观察覆盖和归档记录","archive",{icon:"chart",color:"blue"})+
    '<p class="note">自动归纳 · 本地演示</p>';
},{sub:()=>s.cls,bottom:()=>btn("预览报告","report","blue")});

view("feedback",()=>{
  const latest=byPerson(store().records).filter(x=>x.status==="confirmed").at(-1);
  return card(stack(
    field("学生",[person()],"feedbackPerson"),field("关联任务",[lessonTask(),s.task].filter((value,i,array)=>array.indexOf(value)===i),"feedbackTask",draftFeedback()?.taskTitle),
    area("已观察到",draftFeedback()?.evidence||latest?.note||(state.person===2?s.reflect:""),"feedbackEvidence"),
    area("下一次建议",draftFeedback()?.text||latestFeedback()?.text||(state.person===2?s.tip:""),"feedbackText"),
    field("可见范围",["学生及已绑定家长","仅教师留存"],"visibility",draftFeedback()?.visibility)))+
  (draftFeedback()?callout("已保存草稿。发布后出现在个人成长档案。","green"):"")+
  (latest||state.person===2?listItem("查看依据","打开课堂原始观察和教师复核",latest?"evidence/"+latest.id:"evidence",{icon:"file",color:"blue"}):"");
},{sub:()=>labelPerson()+" · "+s.unit,bottom:()=>act("保存草稿","saveFeedback","draft","pale")+act("发布反馈","saveFeedback","publish","blue")});

view("assessments",()=>hero("专项记录",s.cls,"已有 TGMD、体测和手机动作任务")+
  h2("测评入口")+stack(
    listItem("历年 TGMD 记录","查看既往测评报告","tgmdReport",{icon:"ruler",color:"blue"}),
    listItem("体测登记","按项目记录时间、距离和缺测原因","fitness",{icon:"mic",color:"red"}),
    listItem("手机动作任务",s.task+" · 拍摄与结果核对","camera",{icon:"camera",color:"blue"}))+
  h2("最近测评")+listItem("11月5日 · 立定跳远","查看个人体测记录","student",{icon:"chart"}),
  {sub:"现有测评入口",tabs:"assessments"});

view("tgmd",()=>{
  const movements=["自然摆臂，手臂与对侧腿协调","双脚短时间同时离地","前脚掌或脚跟先着地","摆动腿屈膝，脚跟靠近臀部"];
  return '<div class="row"><div class="row-start"><span class="round">'+person().slice(-1)+'</span><div><b>'+person()+'</b><p class="note">学号 '+idNum()+' · 测评样表</p></div></div>'+pill("练习不计分")+'</div>'+
    h2("移动技能")+card('<div class="row"><b>1. 跑步</b><span class="note">每项 2 次</span></div>'+
      movements.map((m,i)=>'<div class="checkrow" style="display:block"><p><b>'+(i+1)+'. '+m+'</b></p><div class="two gap">'+[0,1].map(j=>{
        const key=i+"-"+j;
        const val=Object.hasOwn(store().scores,state.person+":"+key)?store().scores[state.person+":"+key]:[[1,1],[0,1],[1,1],[null,1]][i][j];
        return '<div><div class="fine">第 '+(j+1)+' 次</div><div class="two" style="margin-top:4px">'+[0,1].map(v=>act(v,"score",key+"="+v,v===val?(v===1?"green":"red"):v===1?"success-soft":"red")).join("")+'</div></div>';
      }).join("")+'</div></div>').join(""))+
    callout("0 表示本次未做到，空白表示尚未评。");
},{sub:()=>s.cls+" · 专项测评",bottom:()=>otherDestinationButton("返回测评","assessments","pale")+btn("查看报告","tgmdReport","blue")});

view("tgmdReport",()=>{
  const individual=state.assessmentTab==="个人报告"||s===samples.junior;
  return chips(["班级汇总","个人报告"],state.assessmentTab,"assessmentTab","segments")+
    hero("既往 TGMD 测评",individual?person():s.cls,individual?"专项测评 · 历史记录":"名册 "+s.size+" 人 · 已评 "+(s.size-4)+" 人")+
    trio(box(individual?"移动技能":"已完成",individual?"34":s.size-4),box(individual?"球类技能":"待补评",individual?"38":"3"),box(individual?"原始总分":"请假",""+(individual?"72":"1")))+
    card('<div class="row"><b>'+(individual?"查看分项":"班级分项")+'</b>'+pill("本次测评")+'</div><div class="divider"></div>'+
     '<p class="note">移动技能</p><div class="gap">'+progress(72)+'</div><p class="note gap">球类技能</p><div class="gap">'+progress(76)+'</div>')+
    listItem(individual?"打开个人档案":"打开班级档案","查看专项测评与课堂成长记录",individual?"student":"archive",{icon:"book",color:"blue"});
},{sub:"固定测评项目 · 本次报告",bottom:()=>otherDestinationButton(s===samples.primary?"返回评分":"返回测评",s===samples.primary?"tgmd":"assessments","pale")+btn("报告预览","report","blue")});

view("fitness",()=>hero("体测登记 · 11月17日",person(),s.cls+" · "+labelPerson())+
  card(stack(field("项目",["立定跳远","50 米跑","折返跑"],"fitnessKind"),
    input("测量值","156","fitnessValue","number"),field("单位",["厘米","秒"],"fitnessUnit"),
    field("记录状态",["已测","缺测","免测"],"fitnessStatus")))+
  duo(act("语音录入演示","fitnessVoice","","red","mic"),btn("查看历史","student","tint","chart"))+
  card('<b>已有记录</b><div class="divider"></div>'+byPerson(store().fitness).slice().reverse().map(x=>'<div class="row"><p>'+esc(dateLabel(x.createdAt))+' · '+esc(x.project)+'</p><b>'+esc(x.value==null?x.resultStatus:x.value+" "+x.unit)+'</b></div>').join("")+
    (state.person===2?'<div class="row"><p>11月5日 · 立定跳远</p><b>152 cm</b></div>':"")),
  {sub:"按项目登记测量数值",bottom:()=>otherDestinationButton("返回测评","assessments","pale")+act("保存本次测量","fitnessSave","","green")});

const studentChart=()=>card('<div class="row"><b>'+s.task+'</b>'+pill(s===samples.primary?"有效次数":"做到 / 机会")+'</div>'+
  '<p class="note gap">'+s.condition+'</p><div class="bars-chart" role="img" aria-label="11月6日、13日、17日依次为 '+s.values.join("、")+'">'+s.values.map(v=>'<div><b>'+v+(s===samples.primary?"":" / 5")+'</b><i style="height:'+(v/(s===samples.primary?30:5)*82)+'%"></i></div>').join("")+'</div>'+
  '<div class="axis"><span>11月6日</span><span>11月13日</span><span>11月17日</span></div>');
const archiveSources={unclassified:"未归类",clips:"动作短片",roles:"比赛与角色",fitness:"体测记录",
  interviews:"学生自述",feedback:"教师反馈",family:"家庭周回顾",practice:"任务记录",
  houseExercise:"自主锻炼",houseSelf:"学生自评",houseParent:"家长评价"};
function archiveRow(record,title,copy,route,groups){
  return {record,title,copy,route,groups:groups.length?groups:["unclassified"]};
}
function observationArchiveRow(record,showStudent=false){
  const text=record.note||record.opportunity||record.lessonTitle;
  const title=showStudent?studentNameAndNumber(record.person):record.role?"比赛 · "+record.role:"课堂观察";
  const groups=observationIndicators(record).map(indicator=>indicator.id);
  if(record.role&&!groups.length)groups.push("roles");
  return archiveRow(record,title,text,(record.role?"match/":"evidence/")+record.id,groups);
}
function archiveRecordLine({record,title,copy,route}){
  const date=Number.isNaN(Date.parse(record.createdAt))?"日期未记录":record.dayOnly?
    new Date(record.createdAt).toLocaleDateString("zh-CN",{month:"numeric",day:"numeric"}):dateLabel(record.createdAt);
  const meta=[record.sample?"示例":"",date].filter(Boolean).join(" · ");
  const result=record.mode&&!record.sample?recordSummary(record):"";
  const inner='<div class="archive-line-head"><strong>'+esc(title)+'</strong><small>'+esc(meta)+'</small></div>'+
    '<p>'+esc(copy)+'</p>'+(result?'<small class="archive-result">'+esc(result)+'</small>':"");
  const attrs=' class="archive-record" data-record-id="'+esc(record.id)+'"';
  return !route||route===navigation.parent()?'<div'+attrs+'>'+inner+'</div>':
    '<a'+attrs+' href="#'+esc(route)+'">'+inner+'</a>';
}
function foldedArchive(rows,scope,focusId){
  const grouped=new Map();
  for(const row of [...rows].sort(archiveNewestFirst)){
    for(const key of new Set(row.groups)){
      if(!grouped.has(key))grouped.set(key,[]);
      grouped.get(key).push(row);
    }
  }
  const order=[...new Set([focusId,...teacherIndicators.map(item=>item.id),...Object.keys(archiveSources).filter(key=>key!=="unclassified"),"unclassified"])];
  return '<div class="archive-groups">'+order.filter(key=>grouped.has(key)).map(key=>{
    const items=grouped.get(key),indicator=teacherIndicator(key);
    const name=indicator?.label||archiveSources[key];
    let caption=indicator?[indicator.domain,indicator.id].join(" · "):"";
    if(key===focusId)caption+=" · 本课重点";
    return '<details class="archive-group" name="'+esc(scope)+'" data-archive-group="'+esc(key)+'" data-details-key="'+esc(scope+"-"+key)+'">'+
      '<summary><span class="archive-group-name"><strong>'+esc(name)+'</strong>'+(caption?'<small>'+esc(caption)+'</small>':"")+'</span>'+
      '<span class="archive-count">'+items.length+' 条</span>'+icon("right",16,"archive-chevron")+'</summary>'+
      '<div class="archive-entries">'+items.map(archiveRecordLine).join("")+'</div></details>';
  }).join("")+'</div>';
}
const archiveNewestFirst=(a,b)=>(Date.parse(b.record.createdAt)||0)-(Date.parse(a.record.createdAt)||0);
function archiveHeading(title,rows){
  const examples=rows.filter(row=>row.record.sample).length;
  const stored=rows.length-examples;
  const counts=[stored?stored+" 条记录":"",examples?examples+" 条示例":""].filter(Boolean).join(" · ");
  return '<div class="archive-heading"><h2>'+esc(title)+'</h2><small>'+esc(counts)+'</small></div>';
}
const archiveRecordTitle=row=>[row.title,row.groups.filter(key=>teacherIndicator(key)).map(key=>indicatorName(teacherIndicator(key))).join("、")].filter(Boolean).join(" · ");
const reportRecordCopy=row=>[row.copy,row.record.mode?recordSummary(row.record):""].filter(Boolean).join(" · ");
function studentTimeline(){
  const confirmed=items=>byPerson(items).filter(x=>x.status==="confirmed");
  return [
    ...(state.cohort==="junior"?byPerson(householdStore.rows()):[]).map(row=>{
      const item=householdProjection(row);
      const group={workout:"houseExercise",reflection:"interviews",week:"family",rating:row.author==="parent"?"houseParent":"houseSelf"}[row.kind];
      return archiveRow(row,item.title,[houseDateLabel(row.date),item.source,item.metrics,item.text].filter(Boolean).join(" · "),teacherHousePath(row),[group]);
    }),
    ...confirmed(store().records).map(x=>observationArchiveRow(x)),
    ...confirmed(store().clips).map(x=>archiveRow(x,"手机动作 · "+x.taskTitle,x.quality==="可判断"?"本次结果："+x.result+" · "+x.quality:x.quality,"clip/"+x.id,["clips"])),
    ...confirmed(store().roles).map(x=>observationArchiveRow(x)),
    ...confirmed(store().fitness).map(x=>archiveRow(x,"体测 · "+x.project,x.resultStatus==="已测"?x.value+" "+x.unit:x.resultStatus,null,["fitness"])),
    ...confirmed(store().interviews).map(x=>archiveRow(x,"课堂访谈 · 学生自述",x.note,"interview/"+x.id,["interviews"])),
    ...published().map(x=>archiveRow(x,"教师反馈",x.text,null,["feedback"]))
  ].sort(archiveNewestFirst);
}
function studentExamples(){
  const observations=byPerson(archiveSamples()).map(x=>observationArchiveRow(x));
  if(state.person!==2)return observations;
  return observations.concat([
    ["17","再次尝试",s===samples.primary?"20 秒内有效过绳 26 次。":"5 次机会中 4 次做到，教师已核对。","clip","clips"],
    ["17","学生反思",s.reflect,"reflection","interviews"],
    ["15","家庭周回顾","本周已记录 2 次活动，含家长补充。","family","family"],
    ["13","课堂反馈",s.tip,null,"feedback"],
    ["06","初次尝试","首次留下同一任务记录。","task","practice"],
    ["05","体测 · 立定跳远","记录值 152 厘米。","fitness","fitness"]
  ].map(([day,title,copy,route,key])=>archiveRow({id:"sample-"+key,sample:true,dayOnly:true,createdAt:"2026-11-"+day+"T10:00:00+08:00"},title,copy,route,[key])));
}
view("student",()=>{
  const events=[...studentTimeline(),...studentExamples()];
  const feedback=btn("给学生反馈","feedback","red wide","edit");
  const studentActions=navigation.parent()==="roster"?feedback:duo(feedback,btn("切换学生","roster","pale","users"));
  return '<section class="student-sheet"><div class="student-identity"><div><p>'+s.cls+'</p><h2>'+esc(person())+'</h2></div>'+
    '<div class="student-number"><span>学号</span><strong>'+String(idNum()).padStart(2,"0")+'</strong></div></div><p class="student-unit">'+s.unit+'</p>'+
    studentActions+'</section>'+
    (state.person===2?h2("任务表现")+studentChart():"")+
    archiveHeading("成长记录",events)+(events.length?foldedArchive(events,"student-"+state.cohort+"-"+state.person):
      callout("该学生暂无已归档的记录，可从本课采集。"));
},
   {sub:"",bottom:()=>act("个人报告","reportType","个人报告","blue","file")});

const coverageTable=c=>'<div class="distribution">'+
  [["至少一次做到",c.done,"green"],["已观察，未做到",c.notDone,"blue"],["未轮到",c.notReached,"pending"],["材料不足",c.badFrame,"pending"],["请假",c.absent,""],...(c.unobserved?[["有机会但未观察",c.unobserved,"pending"]]:[])]
     .map(([a,b,tone])=>'<div class="distribution-row"><span>'+a+'</span><i class="distribution-track" aria-hidden="true"><i class="'+tone+'" style="width:'+(100*b/s.size)+'%"></i></i><span class="distribution-num"><b>'+b+'</b> 人</span></div>').join("")+"</div>";
view("archive",()=>{
  const single=state.archiveFocus==="本单元";
  const c=coverage();
  const confirmed=[...store().records,...store().roles].filter(x=>x.status==="confirmed"&&hasObservationStudent(x));
  const unit=lesson()?.unit||s.unit;
  const records=single?confirmed.filter(x=>x.unit===unit||(!x.unit&&(x.lessonId===classId()||(x.lessonId===state.cohort+"-sample"&&unit===s.unit)))):confirmed;
  const examples=!single||unit===s.unit?archiveSamples():[];
  const rows=[...records,...examples].map(x=>observationArchiveRow(x,true));
  return chips(["本单元","本学期"],state.archiveFocus,"archiveFocus","segments")+
    hero(single?esc(lesson()?.unit||s.unit):"2026—2027 学年第一学期",s.cls,single?esc(lessonTitle()+" · "+lessonTask()):"查看本学期已归档的课堂记录",
      single?trio(box("班级人数",s.size),box("可判断记录",c.valid,c.valid?"recorded":""),box("待补机会或材料",s.size-c.valid,s.size>c.valid?"pending":"")):trio(box("班级人数",s.size),box("已归档记录",records.length,records.length?"recorded":""),box("涉及学生",new Set(records.map(x=>x.person)).size)))+
    archiveHeading("课堂记录",rows)+(rows.length?foldedArchive(rows,"class-"+state.cohort+"-"+state.archiveFocus+(single?"-"+unit:""),single?currentTaskIndicator()?.id:null):callout("还没有已归档的课堂记录。"))+
    (single?card('<div class="row"><h2 class="detail-title">本次表现</h2>'+indicatorTag(currentTaskIndicator())+'</div>'+
      '<p class="note gap">按本课重点，取每名学生最近一条计划观察。</p>'+coverageTable(c),"performance-sheet"):"")+
    (single?listItem("班级名册","按姓名或编号查看学生记录。","roster",{icon:"users",color:"blue"}):"")+
    duo(tile("班级对照","compare","blue","chart"),tile("报告预览","report","blue","file"));
},{sub:"",tabs:"archive"});

view("compare",()=>{
  const longitudinal=state.compareMode==="纵向";
  const prior=state.cohort==="primary"?18:16, latest=state.cohort==="primary"?22:20, paired=state.cohort==="primary"?28:30;
  const rows=longitudinal?[[s.short+" · 初次",prior,paired,paired],[s.short+" · 最近",latest,paired,paired]]:
    [[s.short,s.check[1],s.check[0],s.size],[s.other,s.otherData[1],s.otherData[0],s.otherData[2]]];
  return chips(["横向","纵向"],state.compareMode,"compareMode","segments")+
    hero(longitudinal?"示例对照 · 同一批学生":"示例对照 · 同年级同任务",s.task,s.condition+"。本次做到："+successCriterion()+"。")+
    stack(...rows.map(([label,done,covered,total])=>card(
      '<div class="row"><b>'+label+'</b>'+pill(done+" / "+covered,"green")+'</div><div class="gap">'+progress(done/covered*100)+'</div>'+
      '<p class="note gap">本次做到 '+done+' 人 · 可判断 '+covered+' / '+total+' 人</p>'))) +
    callout(longitudinal?"对照范围：两次都有同条件记录的 "+paired+" 人。":"横向对照只含本次有可判断记录的学生。")+
    (navigation.parent()==="archive"?"":listItem("查看班级档案","打开观察覆盖、待补机会与课堂记录","archive",{icon:"chart",color:"blue"}));
},{sub:()=>s.grade+" · 同任务条件",bottom:()=>act("预览班级报告","reportType","班级报告","blue")});

view("report",()=>{
  const individual=state.reportType==="个人报告";
  const sourcePage=individual?"student":"archive";
  const c=coverage();
  const events=individual?studentTimeline():[];
  const summary=individual?(events.length?reportRecordCopy(events[0]):state.person===2?s.tip:"目前暂无已归档记录"):
    "在可判断的 "+c.valid+" 人中，"+c.done+" 人本次做到。另有 "+(s.size-c.valid)+" 人待补机会或材料。";
  return chips(["班级报告","个人报告"],state.reportType,"reportTypeHere","segments")+
    card('<div class="row"><img src="'+LOGO+'" alt="KDL" width="52">'+pill("预览","blue")+'</div><h2 class="detail-title gap">'+state.reportType+'</h2><p class="note gap">'+(individual?person()+" · "+labelPerson():s.cls)+" · "+s.unit+'</p>'+
      '<div class="divider"></div><div class="row"><b>'+(individual?"最近归档":"可判断记录覆盖")+'</b><b>'+(individual?events.length+" 条":c.valid+"/"+s.size+" 人")+'</b></div><p class="note gap">'+esc(lessonTitle()+" · "+lessonTask())+'</p>'+
      '<div class="divider"></div><b>'+(individual?"最近记录":"本次观察结论")+'</b><p class="quote">'+esc(summary)+'</p><p class="note">周老师 · 演示报告</p>')+
    (individual&&events.length?card('<b>个人记录</b><div class="divider"></div>'+events.map(row=>'<p class="gap"><b>'+esc(archiveRecordTitle(row))+' · </b>'+esc(reportRecordCopy(row))+'</p>').join("")):"")+
    (navigation.parent()===sourcePage?"":listItem("核对原始依据","查看任务结果与覆盖明细",sourcePage,{icon:"file",color:"blue"}));
},{sub:"预览后可导出",bottom:()=>act("打印此页","print","","pale","file")+act("下载示例数据","export","","blue","download")});

view("settings",()=>card('<div class="row-start"><span class="round">周</span><div><b>周老师</b><p class="note">体育教师 · 示例账号</p></div></div>')+
  h2("工作范围")+card('<b>'+s.cls+'</b><p class="note">篮球 · 传球与接应</p>')+
  h2("演示数据")+card('<p>可以清空当前浏览器中的教师端练习数据。</p><div class="gap">'+act("重置演示数据","resetDemo","","red small")+'</div>')+
  h2("预览")+listItem("重新进入","返回教师登录界面","login",{icon:"right"}),
  {sub:"账号和当前班级"});

view("menu",()=>groups.map(g=>h2(g)+stack(...sections[g].filter(k=>!["menu","settings",navigation.parent()].includes(k)).map(k=>listItem(routes[k][0],"",k)))).join(""),
  {sub:"教师端界面目录"});

view("identity",()=>hero("跨学年学生主档",person(),s.cls+" · 当前学号 "+idNum())+
  h2("已关联")+stack(listItem("KDL 课堂观察",s.short+" · 课堂原始记录","materials",{icon:"book",color:"green",badge:pill("已关联","green")}),
    listItem("本学期体测记录","姓名与学生编号已由教师核对","fitness",{icon:"ruler",color:"blue",badge:pill("已关联","green")}))+
  h2("待确认")+card('<div class="row"><b>往年测评名册</b>'+pill(store().links.includes(state.person)?"已关联":"待核对",store().links.includes(state.person)?"green":"red")+'</div><p class="note gap">姓名相同，曾用编号不同。核对原名册后可关联历史。</p><div class="gap">'+check("确认与当前学生为同一人",store().links.includes(state.person))+'</div>'),
  {sub:"关联既有课堂和测评记录",bottom:()=>otherDestinationButton("返回名册","roster","pale")+act("确认关联","linkIdentity","","green")});

view("materials",()=>hero("本课资料",s.lesson,s.cls+" · "+s.unit)+
  h2("来源记录")+stack(
   listItem("课堂原话与原音","教师观察 · "+labelPerson(),"evidence",{icon:"mic",color:"red"}),
   listItem("动作短片","尝试 1 · "+s.task,"clip",{icon:"camera",color:"blue"}),
   listItem("课堂访谈","逐句回听、原话与修订","interviews",{icon:"message",color:"blue"}),
   listItem("学生提交","本课任务关联的学生反思","reflection",{icon:"book",color:"blue"}))+
  listItem("课后分析","查看证据、覆盖及下节课安排","analysis",{icon:"chart",color:"blue"}),
  {sub:()=>s.cls,bottom:()=>btn("返回课堂","live","pale")+btn("待核对","review","blue")});

const routeLink=(target,cls,label,ico)=>'<a href="#'+target+'" class="'+cls+'" aria-label="'+label+'"'+(ico==="back"?' data-nav-back':"")+'>'+icon(ico,17)+'</a>';
const tabSet=[["home","工作台","grid"],["classes","班级","users"],["assessments","测评","ruler"],["archive","档案","chart"]];
function tabbar(active){
  return '<nav class="tabs" aria-label="教师端主导航">'+tabSet.map(([route,title,ico])=>
    '<a href="#'+route+'" data-nav-tab="'+route+'" class="'+(active===route?"active":"")+'"'+(active===route?' aria-current="page"':"")+'>'+icon(ico,17)+title+'</a>').join("")+"</nav>";
}
const routeExists=path=>Object.hasOwn(routes,path.split("/")[0]);
const routeAddress=()=>routeExists(location.hash.slice(1))?location.hash.slice(1):"home";
const sectionFor=page=>groups.find(group=>sections[group].includes(page))||"工作台";
function getRoute(){
  return routeAddress().split("/")[0];
}
function viewSnapshot(){
  return {
    scroll:phone.querySelector(".scroll")?.scrollTop||0,
    person:state.person,
    fields:Object.fromEntries([...phone.querySelectorAll("[data-field]:not([type=password])")].map(el=>[el.dataset.field,el.value])),
    details:[...phone.querySelectorAll("details[data-details-key][open]")].map(el=>el.dataset.detailsKey),
    ...(current==="archive"?{archiveFocus:state.archiveFocus}:{}),
    ...(current==="record"?{recordMethod:state.recordMethod,attempts:[...state.attempts]}:{})
  };
}
const navigation=createTeacherNavigation({
  readRoute:routeAddress,isRoute:routeExists,fallback:address=>{
    const route=address.split("/")[0];
    if(route==="record"&&address.includes("/"))return "evidence/"+address.split("/")[1];
    return routes[route][2];
  },capture:viewSnapshot,display:({from,to,kind,snapshot})=>{
    if(to==="archive"&&["本单元","本学期"].includes(snapshot?.archiveFocus))state.archiveFocus=snapshot.archiveFocus;
    if(snapshot&&Number.isInteger(snapshot.person))state.person=snapshot.person;
    else if(to==="live"&&Number.isInteger(lesson()?.person)&&samples[state.cohort].names[lesson().person])state.person=lesson().person;
    if(to.split("/")[0]==="record"){
      const existing=entry("records");
      state.recordMethod=snapshot?.recordMethod||(existing?.recordMethod==="逐次点选"?"逐次点选":"一组汇总");
      state.attempts=[...(snapshot?.attempts||existing?.attempts||[])];
    }
    if(to.split("/")[0]!=="interview"){state.interviewOn=false;state.interviewStarted=false;state.interviewText="";}
    if(to.split("/")[0]!=="live")state.recording=false;
    render(false,snapshot);
    playTeacherTransition(phone,{from,to,kind});
  }
});
function render(keepScroll=false,snapshot=null){
  s=samples[state.cohort];
  const position=snapshot?.scroll??(keepScroll?phone.querySelector(".scroll")?.scrollTop||0:0);
  const details=snapshot?.details??(keepScroll?[...phone.querySelectorAll("details[data-details-key][open]")].map(el=>el.dataset.detailsKey):[]);
  current=getRoute();
  if(["evidence","record","clip","interview"].includes(current)&&editId()){
    const x=demo.record(state.cohort,editId());
    if(x)changeStudent(x.person);
  }
  if((current==="family"||current==="reflection")&&editId()){
    const item=teacherHouseholdRow(current==="family"?"parent":"student");if(item)changeStudent(item.person);
  }else if(current==="family"||current==="reflection"||(current==="evidence"&&!editId()))changeStudent(2);
  saveContext();
  const [title]=routes[current];
  const group=sectionFor(current);
  const route=pageViews[current]();
  const catalog=document.querySelector("#catalog-nav");
  const expanded=group===catalog.dataset.group?[...catalog.querySelectorAll("details[open]")].map(el=>el.dataset.group):[group];
  catalog.innerHTML=groups.map(g=>'<details class="catalog-group" data-group="'+g+'"'+(expanded.includes(g)?' open':'')+'><summary>'+g+'</summary>'+
     sections[g].filter(k=>k!=="menu").map(k=>'<a href="#'+k+'"'+(k===current?' aria-current="page"':"")+'><span>'+routes[k][0]+'</span><span aria-hidden="true">›</span></a>').join("")+'</details>').join("");
  catalog.dataset.group=group;
  document.querySelector("#stage-title").textContent=title;
  document.querySelector("#stage-path").textContent=group+" / 七年级篮球";
  document.querySelector(".workspace").classList.toggle("schedule-home",current==="home");
  const backRoute=tabSet.some(([key])=>key===current)||current==="login"?null:navigation.parent();
  const sub=route.sub??"体育行为成长";
  phone.innerHTML='<section class="screen" data-page="'+current+'" aria-label="'+title+'">'+
    (current==="home"?"":'<div class="utility">'+(current==="menu"?'<span>界面目录</span>':'<a href="#menu">'+icon("grid",12)+' 界面目录</a>')+
    (current==="settings"?'<span>周老师 · 教师设置</span>':backRoute==="settings"?'<span>周老师 · 七年级</span>':'<a href="#settings">周老师 · 七年级 '+icon("right",10)+'</a>')+'</div>')+
    '<header class="topbar">'+(backRoute?routeLink(backRoute,"icon-btn back","返回"+routes[backRoute.split("/")[0]][0],"back"):"")+
    (route.logo?'<img class="logo" src="'+LOGO+'" alt="KDL">':"")+
    '<div class="heading"><h1>'+(route.title||title)+'</h1>'+(sub?'<p>'+sub+'</p>':'')+'</div>'+
    (route.headerAction||"")+(route.tool?routeLink(route.tool,"icon-btn",routes[route.tool][0],route.toolIcon):"")+'</header>'+
    (route.above||"")+
    '<div class="scroll" tabindex="0" aria-label="'+title+'内容">'+
    (!demo.persistent()?callout("当前浏览器无法保存演示数据，本次操作可继续。","red"):"")+route.body+'</div>'+
    (route.customFoot|| (route.bottom?'<div class="foot">'+route.bottom+'</div>':route.tabs?tabbar(route.tabs):""))+'</section>';
  if(snapshot?.fields)for(const field of phone.querySelectorAll("[data-field]")){
    if(Object.hasOwn(snapshot.fields,field.dataset.field))field.value=snapshot.fields[field.dataset.field];
  }
  for(const detail of phone.querySelectorAll("details[data-details-key]"))detail.open=details.includes(detail.dataset.detailsKey);
  const playDiagram=phone.querySelector(".play-diagram canvas");
  if(playDiagram)drawPassingPlay(playDiagram);
  mountStudentDeck(phone);
  mountHouseFile(phone);
  mountHoldVoice(phone,{onComplete:saveShortObservation,onShort:()=>showToast("稍微按久一点再松开")});
  if(current==="roster")filterRoster(state.roster);
  if(current==="record")updateRecordMode();
  if(current==="setup")updateSetupPrompt();
  phone.querySelector(".scroll").scrollTop=position;
}

function showToast(message){
  clearTimeout(toastTimer);
  phone.querySelector(".sample-toast")?.remove();
  const node=document.createElement("div");
  node.className="sample-toast";
  node.setAttribute("role","status");
  node.textContent=message;
  phone.append(node);
  toastTimer=setTimeout(()=>node.remove(),2300);
}
function go(name,options){
  navigation.navigate(name,options);
}
function val(name,fallback=""){return phone.querySelector('[data-field="'+name+'"]')?.value?.trim()??fallback;}
function updateSetupPrompt(){
  const label=phone.querySelector("[data-setup-task-label]");
  const goal=phone.querySelector("[data-setup-goal-label]");
  const draft={...preparationTask(),title:val("setupTask"),goal:val("setupGoal"),criterion:val("setupCriterion")};
  if(label)label.textContent=draft.title||"课堂观察";
  if(goal)goal.textContent=draft.goal;
  const diagram=phone.querySelector("[data-setup-diagram]");
  if(!diagram)return;
  diagram.hidden=!isPassingTask(draft,val("unit"));
  if(!diagram.hidden&&!diagram.firstElementChild){
    diagram.innerHTML=passingDiagram();
    drawPassingPlay(diagram.querySelector("canvas"));
  }
}
function filterRoster(term){
  const rows=[...phone.querySelectorAll("[data-roster-row]")];
  let count=0;
  for(const row of rows){
    const show=row.dataset.rosterRow.includes(term);
    row.hidden=!show;
    if(show)count++;
  }
  const empty=phone.querySelector("#roster-empty");
  if(empty)empty.hidden=count!==0;
}
function showAndRender(message){
  render(true);
  showToast(message);
}
function saveContext(){
  try{sessionStorage.setItem("kdl-sports-demo-selection-v1",JSON.stringify({cohort:state.cohort,person:state.person,selected:state.selected}));}catch{}
}
function restoreContext(){
  try{
    const saved=JSON.parse(sessionStorage.getItem("kdl-sports-demo-selection-v1")||"null");
    if(saved?.cohort==="junior"&&Number.isInteger(saved.person)&&samples.junior.names[saved.person]){
      Object.assign(state,{person:saved.person,selected:saved.selected?.filter(i=>Number.isInteger(i)&&samples.junior.names[i])||[saved.person]});
    }
  }catch{}
}
function updateRecordMode(){
  const modes=phone.querySelector("[data-record-method]");
  if(!modes)return;
  const typical=val("recordKind")==="典型事件";
  const sequential=state.recordMethod==="逐次点选";
  modes.hidden=typical;
  phone.querySelector("[data-group-record]").hidden=typical||sequential;
  phone.querySelector("[data-attempt-record]").hidden=typical||!sequential;
  phone.querySelector("[data-count-fields]").hidden=!outcomes.slice(0,2).some(x=>x[1]===val("status"));
  for(const button of modes.querySelectorAll("button")){
    const active=button.dataset.value===state.recordMethod;
    button.setAttribute("aria-pressed",active);
    button.classList.toggle("active",active);
  }
  phone.querySelector("[data-attempt-summary]").innerHTML=attemptSummary();
  phone.querySelector('[data-action="undoAttempt"]').disabled=state.attempts.length===0;
}
function isClosed(){
  if(lesson()?.status!=="done")return false;
  showToast("本课已结束，可以安排新课继续采集。");return true;
}
function exportSample(){
  const c=coverage();
  const rows=state.reportType==="个人报告"?
    [["学生","课次","任务","记录类型","内容","时间"],
      ...studentTimeline().map(row=>[person(),row.record.lessonTitle||"",row.record.taskTitle||"",archiveRecordTitle(row),reportRecordCopy(row),dateLabel(row.record.createdAt)])]:
    [["班级","课次","任务","人数","可判断","本次做到","尚未做到","未轮到","材料不足","请假","有机会但未观察"],
      [s.cls,lessonTitle(),lessonTask(),c.total,c.valid,c.done,c.notDone,c.notReached,c.badFrame,c.absent,c.unobserved],
      [],["学生","课次","任务","观察结果","做到次数","可判断机会","原话","行为指标","任务重点"],
      ...inLesson([...store().records,...store().roles]).filter(x=>x.status==="confirmed").map(x=>[s.names[x.person],x.lessonTitle,x.taskTitle,x.role||outcomeLabel(x.outcome)||"典型事件",x.successes??"",x.opportunities??"",x.note||x.opportunity,observationLabels(x),indicatorName(teacherIndicator(observationFocusId(x)))])];
  const csv="\ufeff"+rows.map(row=>row.map(value=>{
    const text=String(value??"");
    return '"'+(/^[\s]*[=+\-@]/.test(text)?"'":"")+text.replace(/"/g,'""')+'"';
  }).join(",")).join("\r\n");
  const a=document.createElement("a");
  a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);
  a.download="KDL-"+state.reportType+"-示例.csv";
  a.style.display="none";
  document.body.append(a);
  a.click();
  a.remove();
  showToast("已生成示例数据");
}
document.addEventListener("click",event=>{
  if(householdRole)return;
  const trigger=event.target.closest("[data-action]");
  if(!trigger){
    const link=event.target.closest("a[href^='#']");
    if(!link||event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const to=link.getAttribute("href").slice(1);
    if(!routeExists(to))return;
    event.preventDefault();
    if(link.hasAttribute("data-nav-back")){navigation.back();return;}
    go(to,{kind:link.hasAttribute("data-nav-tab")?"stagger":"left"});
    return;
  }
  const {action:name,value:v}=trigger.dataset;
  const tabs=["reviewFilter","interviewTab","taskKind","archiveFocus","assessmentTab","compareMode"];
  if(tabs.includes(name)){state[name]=v;render(true);return;}
  switch(name){
    case "go":go(v);break;
    case "student":changeStudent(Number(v));go("student");break;
    case "person":{
      const index=Number(v);
      changeStudent(index);
      if(current==="pick")state.selected=state.selected.includes(index)?state.selected.filter(i=>i!==index):[...state.selected,index];
      render(true);break;
    }
    case "beginLesson":
      if(!state.selected.length){showToast("请至少选择一名学生");break;}
      if(!state.selected.includes(state.person))changeStudent(state.selected.at(-1));
      if(activateLesson())go("live",{kind:"expand"});break;
    case "saveLesson":{
      const title=val("lessonTitle"),start=val("start"),end=val("end");
      if(!title||!start||!end||start>=end){showToast("请填写课次名称并核对开始、结束时间");break;}
      const unit=val("unit",s.unit);
      const taskTitle=val("setupTask"),goal=val("setupGoal"),criterion=val("setupCriterion");
      if(!taskTitle||!goal||!criterion){showToast("请填写本课任务、观察动作和判定标准");break;}
      const task={title:taskTitle,goal,criterion,indicatorId:taskIndicator(preparationTask())?.id};
      if(lesson()?.status==="active"){
        if(title!==lessonTitle()||unit!==lesson().unit||start!==lesson().start||end!==lesson().end||taskTitle!==lessonTask()||
           goal!==(lesson().task?.goal||store().task?.goal||s.goal)||criterion!==(lesson().task?.criterion||store().task?.criterion||s.criterion)){
          showToast("本课已开始。原任务用于保证前后记录口径一致。");break;
        }
        go("pick");break;
      }
      const planned=lesson()?.status==="planned"?lesson():null;
      store().lesson={id:planned?.id||newId(),title,unit,start,end,scheduledAt:planned?.scheduledAt||new Date().toISOString(),status:"planned",selected:[...state.selected],taskTitle,task};
      demo.save();go("pick");break;
    }
    case "finishLesson":
      if(lesson()?.status==="done"){go("analysis");break;}
      if(!activateLesson())break;
      lesson().status="done";lesson().endedAt=new Date().toISOString();demo.save();
      go("analysis");break;
    case "recordMethod":
      state.recordMethod=v;updateRecordMode();break;
    case "addAttempt":
      if(attemptChoices.some(([key])=>key===v)){state.attempts.push(v);updateRecordMode();}break;
    case "undoAttempt":
      state.attempts.pop();updateRecordMode();break;
    case "play":showToast(v+"播放示意");break;
    case "history":state.showHistory=!state.showHistory;render(true);break;
    case "toast":showToast(v);break;
    case "interviewToggle":
      if(!state.interviewStarted&&isClosed())break;
      if(!activateLesson())break;
      state.interviewStarted=true;state.interviewOn=!state.interviewOn;render(true);break;
    case "saveInterviewText":{
      const note=val("interviewQuote");
      if(!note){showToast("请先填写访谈原话");break;}
      const x=entry("interviews");
      if(x){x.note=note;demo.save();}else state.interviewText=note;
      showAndRender("已保存访谈原话");break;
    }
    case "finishInterview":{
      if(entry("interviews"))break;
      if(!state.interviewStarted&&!state.interviewText){showToast("先开始访谈");break;}
      if(!activateLesson())break;
      const answer=val("interviewQuote")||state.interviewText||interviewExample();
      demo.add(state.cohort,"interviews",{...recordContext(),note:answer,originalNote:answer,status:"confirmed",source:"访谈演示 · 学生自述",
        interviewSegments:[{role:"teacher",offsetMs:4000,text:interviewQuestion()},{role:"student",person:state.person,offsetMs:12000,text:answer}]});
      state.interviewText="";state.interviewOn=false;state.interviewStarted=false;
      navigation.back({clear:true,otherwise:"interviews"});break;
    }
    case "saveTask":{
      const title=val("taskTitle"),goal=val("taskGoal"),criterion=val("criterion");
      if(!title||!goal||!criterion){showToast("请填写任务名称、目标与判定标准");break;}
      const task={title,goal,criterion,indicatorId:taskIndicator(taskDraft())?.id,collection:val("collection"),comparison:val("comparison")};
      store().task=task;
      if(v==="setup"&&lesson()?.status==="planned"){
        lesson().task=task;
        lesson().taskTitle=title;
      }
      demo.save();
      if(v==="setup")go(v);else showAndRender("已保存任务");break;
    }
    case "saveRecord":{
      const existing=entry("records");
      if(editId()&&!existing){showToast("这条记录不在当前班级");break;}
      if(!existing&&isClosed())break;
      const note=val("observation");
      if(existing?.captureKind==="short-audio"){
        if(!note){showToast("请填写修订后的文字");break;}
        if(existing.note!==note){
          existing.originalNote??=existing.note;
          existing.revisions??=[];
          existing.revisions.push({note:existing.note,at:new Date().toISOString()});
          const subject=existing.spokenStudentStatus?spokenSubject(note):{};
          const revised={...existing,note,...analyzeSpokenObservation(note),...subject};
          Object.assign(existing,revised,classifyObservation(revised));
          delete existing.analysisCandidate;
          demo.save();
        }
        navigation.back({clear:true,otherwise:"evidence/"+existing.id});break;
      }
      const mode=val("recordKind")==="典型事件"?"typical":"planned";
      const sequential=mode==="planned"&&state.recordMethod==="逐次点选";
      const successful=state.attempts.filter(item=>item!=="missed").length;
      let outcome=mode==="typical"?null:sequential?(successful?"done":"notDone"):outcomes.find(x=>x[1]===val("status"))?.[0];
      const counted=outcome==="done"||outcome==="notDone";
      const rawOpp=val("opportunity"),rawSuccess=val("success");
      const opportunities=counted?(sequential?state.attempts.length:Number(rawOpp)):null;
      const successes=counted?(sequential?successful:Number(rawSuccess)):null;
      if(mode==="typical"&&!note){showToast("请填写实际表现");break;}
      if(sequential&&!opportunities){showToast("请至少记录一次可判断的机会");break;}
      if(counted&&!sequential&&(!rawOpp||!rawSuccess||!Number.isSafeInteger(opportunities)||!Number.isSafeInteger(successes)||opportunities<1||successes<0||successes>opportunities)){
        showToast("请核对机会与做到次数");break;
      }
      if(counted)outcome=successes>0?"done":"notDone";
      const support=sequential?"独立 "+state.attempts.filter(x=>x==="independent").length+" 次 · 提示后 "+state.attempts.filter(x=>x==="prompted").length+" 次":val("support");
      const fields={note,mode,outcome,opportunities,successes,support,status:"confirmed",recordMethod:sequential?"逐次点选":"一组汇总",attempts:sequential?[...state.attempts]:[]};
      if(existing){
        existing.revisions??=[];
        if(existing.note!==note)existing.revisions.push({note:existing.note,at:new Date().toISOString()});
        delete existing.analysisCandidate;
        Object.assign(existing,fields,classifyObservation({...existing,...fields}));
        demo.save();navigation.back({clear:true,otherwise:"evidence/"+existing.id});
      }else{
        activateLesson();
        const candidate={...recordContext(),...fields};
        demo.add(state.cohort,"records",{...candidate,...classifyObservation(candidate),originalNote:note,source:"教师现场记录"});
        navigation.back({clear:true,otherwise:"live"});
      }
      break;
    }
    case "saveRole":{
      if(isClosed())break;
      state.role=val("role");const note=val("roleNote");
      activateLesson();
      const record={...recordContext(),role:state.role,opportunity:val("occasion"),note,status:"confirmed"};
      demo.add(state.cohort,"roles",{...record,...classifyObservation(record)});
      go("live");break;
    }
    case "captureClip":{
      if(isClosed())break;
      const [identity,framing,conditions]=phone.querySelectorAll(".checkrow input");
      if(!identity?.checked||!framing?.checked){showToast("请先确认学生与取景");break;}
      activateLesson();
      const clip=demo.add(state.cohort,"clips",{...recordContext(),candidate:s.result,sameConditions:!!conditions?.checked,status:"pending",source:"模拟动作短片"});
      go("clip/"+clip.id);break;
    }
    case "confirmClip":{
      const x=entry("clips");
      if(editId()&&!x){showToast("这条记录不在当前班级");break;}
      const quality=val("clipQuality");
      const result=quality==="可判断"?val("clipResult"):null;
      if(quality==="可判断"&&!result){showToast("请先录入确认结果");break;}
      if(!x&&isClosed())break;
      const item=x||demo.add(state.cohort,"clips",{...recordContext(),candidate:s.result,source:"模拟动作短片"});
      Object.assign(item,{quality,result,status:"confirmed"});
      approve(item.id);
      if(!x)history.replaceState(null,"","#clip/"+item.id);
      showAndRender(quality==="可判断"?"动作记录已关联档案":"已记录补充原因");break;
    }
    case "approve":
      approve(v);
      if(navigation.parent()?.split("/")[0]==="review")navigation.back({clear:true,otherwise:"review"});
      else go("review");
      break;
    case "linkIdentity":
      if(!phone.querySelector(".checkrow input:checked")){showToast("请先核对并勾选同一学生");break;}
      if(!store().links.includes(state.person))store().links.push(state.person);
      demo.save();showAndRender("已关联历史样例");break;
    case "saveFeedback":{
      if(!val("feedbackText")){showToast("请填写下一次建议");break;}
      const context=recordContext(),taskTitle=val("feedbackTask");
      if(taskTitle===s.task&&taskTitle!==context.taskTitle){
        const task=defaultTask();
        Object.assign(context,{taskGoal:task.goal,taskCriterion:task.criterion,focusIndicatorId:task.indicatorId,indicatorId:task.indicatorId});
      }
      store().feedback=store().feedback.filter(x=>x.person!==state.person||x.status!=="draft");
      demo.add(state.cohort,"feedback",{...context,taskTitle,text:val("feedbackText"),evidence:val("feedbackEvidence"),visibility:val("visibility"),status:v==="publish"?"published":"draft"});
      if(v==="publish")go("student");else showAndRender("草稿已保存");break;
    }
    case "score":{
      const [key,num]=v.split("=");
      const defaultScore=[[1,1],[0,1],[1,1],[null,1]][Number(key[0])][Number(key[2])];
      const personKey=state.person+":"+key;
      const score=Object.hasOwn(store().scores,personKey)?store().scores[personKey]:defaultScore;
      store().scores[personKey]=score===Number(num)?null:Number(num);demo.save();render(true);break;
    }
    case "fitnessVoice":
      if(phone.querySelector('[data-field="fitnessValue"]'))phone.querySelector('[data-field="fitnessValue"]').value=val("fitnessKind")==="立定跳远"?"156":"10.26";
      showToast("已填入示例识别值");break;
    case "fitnessSave":
      if(val("fitnessStatus")==="已测"&&(!val("fitnessValue")||Number(val("fitnessValue"))<=0)){showToast("请填写大于 0 的测量值");break;}
      demo.add(state.cohort,"fitness",{...recordContext(),project:val("fitnessKind"),value:val("fitnessStatus")==="已测"?val("fitnessValue"):null,unit:val("fitnessUnit"),resultStatus:val("fitnessStatus"),status:"confirmed"});
      showAndRender("已保存本次测量");break;
    case "reportType":state.reportType=v;go("report");break;
    case "reportTypeHere":state.reportType=v;render(true);break;
    case "print":window.print();break;
    case "export":exportSample();break;
    case "resetDemo":
      showTeacherDialog(phone,{title:"重置演示数据",body:"清除本浏览器的七年级篮球教师端演示记录？",confirmLabel:"重置",cancelLabel:"取消",confirm:()=>{
        demo.resetCohort("junior");Object.assign(state,{person:2,selected:[2],interviewText:"",role:"",pendingSpeech:false,roster:""});go("home");
      }});break;
  }
});
document.addEventListener("input",event=>{
  if(householdRole)return;
  if(event.target.matches('[data-field="setupTask"],[data-field="setupGoal"],[data-field="setupCriterion"]'))updateSetupPrompt();
  if(event.target.matches("[data-search]")){
    state.roster=event.target.value.trim();filterRoster(state.roster);
  }
});
document.addEventListener("change",event=>{
  if(householdRole)return;
  if(event.target.matches('[data-field="unit"]'))updateSetupPrompt();
  if(event.target.matches('[data-field="recordKind"],[data-field="status"]'))updateRecordMode();
  if(event.target.matches('[data-field="fitnessKind"]')){
    const unit=phone.querySelector('[data-field="fitnessUnit"]');
    if(unit)unit.value=event.target.value==="立定跳远"?"厘米":"秒";
  }
});
const previewParams=new URLSearchParams(location.search);
if(previewParams.has("screen"))document.body.classList.add("preview-only");
if(householdRole){
  s=samples.junior;
  mountHouseholdPortal(householdRole);
}else{
restoreContext();
const oldPendingObservations=store().records.filter(record=>record.status==="pending");
for(const record of oldPendingObservations){
  if(record.captureKind==="short-audio"&&record.mode==="typical"&&!reviewed(record.id)){
    Object.assign(record,analyzeSpokenObservation(record.note));
  }else{
    record.status="confirmed";
  }
  delete record.analysisCandidate;
}
if(oldPendingObservations.length)demo.save();
if(previewParams.get("compare")==="paired")state.compareMode="纵向";
if(previewParams.get("assessment")==="person")state.assessmentTab="个人报告";
if(previewParams.get("report")==="person")state.reportType="个人报告";
if(previewParams.get("tab")==="原话"||previewParams.get("tab")==="原音")state.interviewTab=previewParams.get("tab");
if(previewParams.get("recording")==="interview")state.interviewOn=true;
if(previewParams.get("recording")==="observe")state.recording=true;
navigation.start();
const refreshFamilyViews=()=>{if(["home","review","family","reflection","student","report"].includes(current))render(true);};
householdStore.onChange(refreshFamilyViews);
householdStore.reload().then(()=>{if((current==="family"||current==="reflection")&&editId())render(true);}).catch(()=>{});
}
