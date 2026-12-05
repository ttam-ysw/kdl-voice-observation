const houseRatings={
  student:["动作或配合，我做到了什么？","这次练得怎么样？","上场、执裁或观赛时，我做得怎么样？"],
  parent:["孩子学会或尝试了什么？","锻炼时，有哪件事让你印象深？","孩子在比赛或观赛时有什么表现？"]
};
const houseEfforts=["轻松","有点累","很累"];
const housePartners=["自己","和同伴","和家人","集体活动"];
const houseBasis=["我亲眼看到","孩子告诉我","我看了老师的课堂记录"];
const houseCompleteness=["回顾完整","只记得一部分","确认本周没有锻炼"];
const houseResultTypes={count:"完成次数",metres:"距离（米）",tries:"命中与尝试"};
function houseOption(value,label,selected){
  return '<option value="'+esc(value)+'"'+(value===selected?" selected":"")+'>'+esc(label)+'</option>';
}
function houseSelect(name,label,options,value,placeholder="请选择"){
  return '<label class="field">'+esc(label)+'<select name="'+name+'">'+houseOption("",placeholder,value)+
    options.map(option=>houseOption(option,option,value)).join("")+'</select></label>';
}
function houseArea(name,label,value="",placeholder=""){
  return '<label class="field">'+esc(label)+'<textarea name="'+name+'" rows="3" maxlength="1800" placeholder="'+esc(placeholder)+'">'+esc(value)+'</textarea></label>';
}
function houseResultFields(result={}){
  const number=(name,label,value,step)=>'<label class="field">'+label+'<input type="number" name="'+name+'" min="0" step="'+step+'" value="'+esc(value??"")+'"></label>';
  return '<details class="house-dimension" data-house-group="workout-result"'+(result.type?" open":"")+'><summary><strong>练习结果（选填）</strong>'+icon("right",15)+'</summary><div class="stack">'+
    '<label class="field">记录方式<select name="resultType">'+houseOption("","选择记录方式",result.type)+
    Object.entries(houseResultTypes).map(([value,label])=>houseOption(value,label,result.type)).join("")+'</select></label>'+
    '<div data-result-for="count" hidden>'+number("count","完成了几次",result.type==="count"?result.value:null,"1")+'</div>'+
    '<div data-result-for="metres" hidden>'+number("metres","距离（米）",result.type==="metres"?result.value:null,"any")+'</div>'+
    '<div class="two" data-result-for="tries" hidden>'+number("hits","命中次数",result.type==="tries"?result.value:null,"1")+
    number("tries","尝试次数",result.tries,"1")+'</div></div></details>';
}
function syncHouseResult(form){
  if(!form)return;
  for(const el of form.querySelectorAll("[data-result-for]"))el.hidden=el.dataset.resultFor!==form.elements.resultType?.value;
}
function readHouseResult(field){
  const type=field("resultType");
  if(!type)return null;
  if(!Object.hasOwn(houseResultTypes,type))throw Error("请选择练习结果的记录方式。");
  const numeric=(name,integer)=>{
    const raw=field(name),value=Number(raw);
    if(!raw||!Number.isFinite(value)||value<0||(integer&&!Number.isSafeInteger(value)))throw Error("请把所选练习结果填写完整，次数用非负整数。");
    return value;
  };
  const value=numeric(type==="tries"?"hits":type,type!=="metres");
  if(type!=="tries")return {type,value};
  const tries=numeric("tries",true);
  if(tries<1||value>tries)throw Error("至少尝试一次，命中次数应小于或等于尝试次数。");
  return {type,value,tries};
}
const houseDateField=(day,label="记录日期")=>'<label class="field">'+label+'<input type="date" name="date" value="'+esc(day)+'" max="'+houseDay()+'" required></label>';
function houseReference(items,selected){
  const targets=items.filter(row=>row.kind==="school"||row.kind==="workout");
  return '<label class="field">关联哪次活动<select name="ref">'+houseOption("","这次单独记",selected)+targets.map(row=>
    houseOption(row.id,houseDateLabel(row.date)+" · "+row.title+(row.sample?"（示例）":""),selected)).join("")+'</select></label>';
}
function houseDimensionFields(role,values,preferred){
  return '<div class="house-dimensions"><p class="note">选择这次有话可说的方面。</p>'+householdDomains.map((domain,index)=>{
    const filled=values.find(item=>item.domain===domain);
    const candidates=householdIndicators.filter(item=>item.domain===domain);
    const groups=[...new Set(candidates.map(item=>item.group))];
    return '<details class="house-dimension" data-dimension="'+domain+'"'+(filled||domain===preferred?' open':'')+'><summary>'+
      '<strong>'+domain+'</strong>'+icon("right",15)+'</summary><div class="stack">'+
      '<label class="field">具体表现<select name="indicator-'+index+'">'+houseOption("","整体表现",filled?.indicator)+
      groups.map(group=>'<optgroup label="'+esc(group)+'">'+candidates.filter(item=>item.group===group).map(item=>
        houseOption(item.id,item.label,filled?.indicator)).join("")+'</optgroup>').join("")+'</select></label>'+
      houseArea("dimension-"+index,houseRatings[role][index],filled?.text||"","写下一件具体的事")+'</div></details>';
  }).join("")+'</div>';
}
function houseFormBody(kind,role,items,{existing,ref="",week}){
  const v=existing?.values||{},day=existing?.date||week||houseDay(),target=v.ref||ref;
  let fields="";
  if(kind==="workout"){
    fields='<label class="field">练了什么<input name="sport" maxlength="50" required list="house-sports" placeholder="例如 篮球投篮" value="'+esc(v.sport||"")+'"></label>'+
      '<datalist id="house-sports">'+["篮球投篮","跳绳","跑步","力量练习","羽毛球"].map(x=>houseOption(x,x)).join("")+'</datalist>'+
      '<div class="two">'+houseDateField(day,"锻炼日期")+'<label class="field">实际锻炼（分钟）<input name="minutes" type="number" min="1" max="1440" step="1" inputmode="numeric" placeholder="未计时可留空" value="'+esc(v.minutes??"")+'"></label></div>'+
      houseArea("note","这次怎么练的",v.note,"例如 篮下投了两组，第二组换了左手")+
      houseResultFields(v.result||{})+
      '<div class="two">'+houseSelect("company","和谁一起",housePartners,v.company,"可不填")+houseSelect("effort",role==="parent"?"孩子说的用力感受":"用力感受",houseEfforts,v.effort,"可不填")+'</div>'+
      '<label class="field house-upload">附上锻炼记录<input name="file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf"></label>'+
      '<p class="note">'+(existing?.attachment?'已存 '+esc(existing.attachment.name)+'。可选新文件替换。':'可选一张照片、运动截图或一份 PDF，最大 12 MB。')+'</p>';
  }else if(kind==="reflection"){
    fields=houseReference(items,target)+houseArea("note","这次我注意到",v.note,"哪一球处理得好，或哪一步有点难？")+
      houseArea("next","下一次我想试",v.next,"可以留空")+houseDateField(day);
  }else if(kind==="rating"){
    fields=houseReference(items,target)+(role==="parent"?houseSelect("basis","我的依据",houseBasis,v.basis,"选择来源"):"")+
      houseDimensionFields(role,v.dimensions||[],items.find(row=>row.id===target)?.domains[0]||"体育学习")+houseDateField(day);
  }else if(kind==="week"){
    fields='<p class="house-week-range">'+esc(weekLabel(day))+'</p>'+houseSelect("completeness","这一周记得有多完整",houseCompleteness,v.completeness)+
      houseArea("note","这一周在家看到什么",v.note,"可以写孩子的变化，或下周需要什么帮助");
  }
  return '<form id="house-form" class="house-form stack" novalidate>'+fields+
    '<p class="house-error" role="alert" hidden></p></form>';
}
function readHouseForm(form,{kind,author,date:week,items}){
  const field=name=>String(form.elements.namedItem(name)?.value||"").trim();
  const date=kind==="week"?week:field("date");
  if(!validHouseDay(date)||date>houseDay())throw Error("请选择今天或更早的日期。");
  const ref=field("ref");
  if(ref&&!items.some(row=>(row.kind==="workout"||row.kind==="school")&&row.id===ref))throw Error("关联的活动已不在当前档案中。");
  let values,file=null;
  if(kind==="workout"){
    const sport=field("sport"),raw=field("minutes"),minutes=raw?Number(raw):null,note=field("note");
    file=form.elements.namedItem("file").files[0]||null;
    if(!sport)throw Error("请填写锻炼项目。");
    if(raw&&(minutes<1||minutes>1440||!Number.isInteger(minutes)))throw Error("实际锻炼时长请填 1 至 1440 的整数分钟。");
    const result=readHouseResult(field);
    if(!minutes&&!note&&!result&&!file&&!form.dataset.existingFile)throw Error("请记下时长、经过或练习结果，也可以附上锻炼记录。");
    values={sport,minutes,note,result,company:field("company"),effort:field("effort")};
  }else if(kind==="reflection"){
    const note=field("note");if(!note)throw Error("请写下这次练习中你注意到的事。");
    values={ref,note,next:field("next")};
  }else if(kind==="rating"){
    const dimensions=[];
    for(const [i,domain] of householdDomains.entries()){
      const text=field("dimension-"+i),indicator=field("indicator-"+i);
      if(indicator&&!text)throw Error("请给“"+domain+"”写一句表现，或取消所选指标。");
      if(text)dimensions.push({domain,text,indicator});
    }
    if(!dimensions.length)throw Error("至少选一个维度，写下你对这次表现的评价。");
    const basis=field("basis");
    if(author==="parent"&&!houseBasis.includes(basis))throw Error("请选择这次评价的依据。");
    values={ref,dimensions,basis};
  }else{
    const completeness=field("completeness");
    if(!houseCompleteness.includes(completeness))throw Error("请选择本周回顾的完整情况。");
    if(completeness===houseCompleteness[2]&&items.some(row=>row.kind==="workout"&&weekStart(row.date)===week))throw Error("这一周已有锻炼记录，请核对回顾情况。");
    values={completeness,note:field("note")};
  }
  return {date,values,file};
}
