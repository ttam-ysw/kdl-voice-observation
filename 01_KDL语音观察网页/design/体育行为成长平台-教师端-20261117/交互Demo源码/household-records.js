const householdDomains=["体育学习","体育锻炼","体育竞赛"];
const householdIndicators=[...teacherIndicators,
  {id:"b1-3",domain:"体育锻炼",group:"锻炼行为水平",label:"锻炼强度"},
  {id:"b3-2",domain:"体育锻炼",group:"锻炼参与方式",label:"家庭亲子锻炼"},
  {id:"b3-4",domain:"体育锻炼",group:"锻炼参与方式",label:"社区公共锻炼"},
  {id:"b4-2",domain:"体育锻炼",group:"锻炼任务执行",label:"体育家庭作业完成"}
].sort((a,b)=>a.id.localeCompare(b.id));
const householdKindNames={workout:"锻炼记录",reflection:"学生反思",rating:"分维度评价",week:"家庭周回顾"};
const householdSource=row=>({workout:row.author==="parent"?"家长补记":"学生记录",reflection:"学生反思",
  rating:row.author==="parent"?"家长评价":"学生自评",week:"家长周回顾"})[row.kind];
const houseDayFormat=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"});
function houseDay(value=new Date()){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?"":houseDayFormat.format(date);
}
function validHouseDay(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+"T12:00:00Z");
  return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function weekStart(value){
  const date=new Date(value+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
  return date.toISOString().slice(0,10);
}
function houseDateLabel(day){
  if(!validHouseDay(day))return "日期未记录";
  const [year,month,date]=day.split("-").map(Number);
  return (year===Number(houseDay().slice(0,4))?"":year+"年")+month+"月"+date+"日";
}
function weekLabel(start){
  const end=new Date(start+"T12:00:00Z");
  end.setUTCDate(end.getUTCDate()+6);
  return houseDateLabel(start)+"—"+houseDateLabel(end.toISOString().slice(0,10));
}
const householdLatest=(a,b)=>b.date.localeCompare(a.date)||(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0);
function houseResultLabel(result){
  if(!result)return "";
  if(result.type==="tries")return "尝试 "+result.tries+" 次，命中 "+result.value+" 次";
  if(result.type==="metres")return result.value+" 米";
  return result.type==="count"?"完成 "+result.value+" 次":"";
}
function householdProjection(row){
  const v=row.values,source=householdSource(row);
  let title=source,text="",domains=[],metrics="";
  if(row.kind==="workout"){
    title=v.sport;text=v.note;domains=["体育锻炼"];
    metrics=[v.minutes!=null?v.minutes+" 分钟":"时长未记",houseResultLabel(v.result),v.effort,v.company].filter(Boolean).join(" · ");
  }else if(row.kind==="reflection"){
    title="练习后的反思";text=v.note;
  }else if(row.kind==="rating"){
    domains=v.dimensions.map(item=>item.domain);title=source+" · "+domains.join("、");
    text=v.dimensions.map(item=>item.text).join("；");
  }else if(row.kind==="week"){
    title=weekLabel(row.date)+"回顾";text=v.note||v.completeness;domains=["体育锻炼"];
  }
  return {id:row.id,kind:row.kind,source,title,text,domains,metrics,date:row.date,createdAt:row.createdAt,
    sample:false,ref:v.ref||"",family:row};
}
function householdSchoolRows(){
  const owner=householdStore.person,data=demo.cohort("junior");
  const mine=items=>items.filter(row=>row.person===owner&&row.status==="confirmed");
  function observed(row,match=Boolean(row.role)){
    const tags=observationIndicators(row);
    const domains=new Set(tags.map(tag=>tag.domain));
    if(match)domains.add("体育竞赛");
    const title=match?["比赛",row.role].filter(Boolean).join(" · "):row.lessonTitle||row.taskTitle||"课堂观察";
    const metrics=match&&row.note?row.opportunity:"";
    return {id:"school-"+row.id,kind:"school",title,unit:row.unit||(row.sample?s.unit:""),text:row.note||row.opportunity||"",
      source:match?"教师比赛记录":"教师课堂观察",metrics:metrics||(row.sample?"":recordSummary(row)),
      domains:[...domains],tags:tags.map(tag=>tag.label),
      date:row.createdAt?houseDay(row.createdAt):"",createdAt:row.createdAt,sample:!!row.sample};
  }
  const feedback=data.feedback.filter(row=>row.person===owner&&row.status==="published"&&row.visibility==="学生及已绑定家长")
    .map(row=>{
      const domain=teacherIndicator(observationFocusId(row))?.domain||(row.taskTitle===s.task?"体育学习":null);
      return {id:"feedback-"+row.id,kind:"feedback",title:row.taskTitle||"老师的反馈",text:row.text,source:"教师反馈",
        detail:row.evidence||"",domains:domain?[domain]:[],date:row.createdAt?houseDay(row.createdAt):"",createdAt:row.createdAt};
    });
  const classroom=[...mine(data.records),...archiveSamples().filter(row=>row.person===owner)].map(row=>observed(row));
  return classroom.concat(mine(data.roles).map(row=>observed(row,true)),feedback,[{id:"example-feedback",kind:"feedback",title:s.task,text:s.tip,source:"教师反馈",
      domains:["体育学习"],date:"2026-11-13",createdAt:"2026-11-13T10:48:00+08:00",sample:true}]).sort(householdLatest);
}
function householdItems(){
  const example={id:"example-exercise",kind:"workout",title:"社区球场投篮",text:"周末和家人到社区球场练投篮，前后约 25 分钟。",
    metrics:"实际锻炼时长未单独记录",source:"家长补记",domains:["体育锻炼"],
    date:"2026-11-15",createdAt:"2026-11-15T16:00:00+08:00",sample:true};
  const passing={id:"example-passing",kind:"workout",title:s.family1,text:"同伴传接球练习，学生和家长各记下了自己看到的部分。",
    source:"学生记录、家长补充",domains:["体育锻炼"],date:"2026-11-12",createdAt:"2026-11-12T17:00:00+08:00",sample:true,
    accounts:[{source:"学生自述",text:"约 20 分钟，包含休息。"},{source:"家长所见",text:"我看到的练习约 15 分钟。"}]};
  const reflection={id:"example-reflection",kind:"reflection",title:"传球后的选择",text:s.reflect,source:"学生反思",
    domains:["体育学习"],ref:"school-sample-observed",date:"2026-11-17",createdAt:"2026-11-17T11:00:00+08:00",sample:true};
  const rows=[...householdSchoolRows(),example,passing,reflection,...householdStore.rows().map(householdProjection)];
  const activities=new Map(rows.filter(row=>row.kind==="school"||row.kind==="workout").map(row=>[row.id,row]));
  for(const row of rows){
    if(row.kind==="reflection"&&row.ref)row.domains=activities.get(row.ref)?.domains||row.domains;
  }
  return rows.sort(householdLatest);
}
const houseDetailPath=id=>"detail/"+encodeURIComponent(id);
const teacherHousePath=row=>(row.author==="parent"?"family/":"reflection/")+encodeURIComponent(row.id);
const teacherReceipt=row=>row.id+"@"+row.revision;
function householdFileMarkup(row){
  if(!row?.attachment)return "";
  const file=row.attachment;
  return '<section class="house-file" data-house-file="'+esc(row.id)+'"><h3>锻炼附件</h3><p>'+esc(file.name)+
    ' <small>· '+Math.max(1,Math.ceil(file.size/1024))+' KB</small></p><div data-file-content>正在读取附件…</div></section>';
}
let activeHouseFile=null;
async function mountHouseFile(root){
  const el=root.querySelector("[data-house-file]"),id=el?.dataset.houseFile;
  const row=id&&householdStore.rows().find(item=>item.id===id);
  const key=row&&teacherReceipt(row);
  if(activeHouseFile&&activeHouseFile.key!==key){URL.revokeObjectURL(activeHouseFile.url);activeHouseFile=null;}
  if(!el)return;
  const content=el.querySelector("[data-file-content]");
  try{
    if(!row)throw Error();
    if(!activeHouseFile){
      const blob=await householdStore.fileFor(id);
      if(!el.isConnected)return;
      if(!blob)throw Error();
      activeHouseFile={key,url:URL.createObjectURL(blob)};
    }
    const file=row.attachment,url=esc(activeHouseFile.url);
    content.innerHTML=(["image/jpeg","image/png","image/webp"].includes(file.type)?'<img src="'+url+'" alt="锻炼记录照片">':"")+
      '<a class="link" download="'+esc(file.name)+'" href="'+url+'">下载原件</a>';
  }catch{if(el.isConnected)content.textContent="附件暂时无法读取。";}
}
function householdEntryBody(row){
  const v=row.values,parts=[];
  function line(label,value){
    if(value)parts.push('<div class="house-fact"><h3>'+esc(label)+'</h3><p>'+esc(value)+'</p></div>');
  }
  if(row.kind==="workout"){
    line("实际锻炼",v.minutes!=null?v.minutes+" 分钟":"时长未记");line("和谁一起",v.company);
    line("用力感受",v.effort);line("锻炼经过",v.note);line("练习结果",houseResultLabel(v.result));
  }else if(row.kind==="reflection"){
    line("这次我注意到",v.note);line("下一次我想试",v.next);
  }else if(row.kind==="rating"){
    if(row.author==="parent")line("我的依据",v.basis);
    for(const item of v.dimensions){
      const indicator=householdIndicators.find(x=>x.id===item.indicator&&x.domain===item.domain);
      line(item.domain+(indicator?" · "+indicator.label:""),item.text);
    }
  }else if(row.kind==="week"){
    line("回顾范围",weekLabel(row.date));line("回顾情况",v.completeness);line("家长补充",v.note);
  }
  return '<div class="house-facts">'+parts.join("")+'</div>'+householdFileMarkup(row);
}
