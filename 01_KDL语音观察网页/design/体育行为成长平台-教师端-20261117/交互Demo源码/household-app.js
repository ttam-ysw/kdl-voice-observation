const householdRole=["parent","student"].find(role=>new URLSearchParams(location.search).get("role")===role);
function mountHouseholdPortal(role){
  const parent=role==="parent",roleName=parent?"家长端":"学生端",member=s.names[householdStore.person];
  document.body.classList.add("household-portal");
  document.title="体育行为成长 · "+roleName;
  const bar=parent?[["home","近况","grid"],["workouts","锻炼","ruler"],["week","周回顾","cal"],["archive","档案","book"]]:
    [["home","今天","grid"],["workouts","锻炼","ruler"],["journal","反思自评","edit"],["archive","档案","book"]];
  const titles={home:parent?member+"的近况":"我的体育课",workouts:parent?"孩子的锻炼":"我的锻炼",school:"课堂表现",
    journal:"反思与自评",week:"家庭周回顾",archive:"成长档案",workout:parent?"补记一次活动":"记一次锻炼",
    reflect:"写反思",rate:parent?"补充我的评价":"做自评",weekly:"写周回顾",edit:"修改记录",detail:"记录详情"};
  const bases=parent?["home","school","workouts","workout","rate","archive","week","weekly","edit","detail"]:
    ["home","school","workouts","workout","reflect","rate","archive","journal","edit","detail"];
  const formPages=["workout","reflect","rate","weekly","edit"];
  let selectedWeek=weekStart(houseDay()),ready=false,storageError="",formState=null,saving=false,initialSnapshot=null;
  function path(){const value=location.hash.slice(1);return valid(value)?value:"home";}
  function valid(value){return bases.includes(value.split("/")[0]);}
  function base(){return path().split("/")[0];}
  function argument(){try{return decodeURIComponent(path().split("/")[1]||"");}catch{return "";}}
  function link(route,label,css="house-line",tail=true){
    return '<a class="'+css+'" href="#'+esc(route)+'">'+esc(label)+(tail?icon("right",16):"")+'</a>';
  }
  function tabs(current){
    return '<nav class="tabs" aria-label="'+roleName+'主导航">'+bar.map(([route,label,symbol])=>
      '<a href="#'+route+'" data-house-tab'+(current===route?' class="active" aria-current="page"':'')+'>'+icon(symbol,17)+esc(label)+'</a>').join("")+'</nav>';
  }
  const empty=message=>'<p class="house-empty">'+esc(message)+'</p>';
  function list(rows){
    return '<div class="house-list">'+rows.map(row=>'<a class="house-row" href="#'+esc(houseDetailPath(row.id))+'">'+
      '<div><small>'+esc([houseDateLabel(row.date),row.source,row.sample?"示例":""].filter(Boolean).join(" · "))+'</small>'+
      '<strong>'+esc(row.title)+'</strong>'+(row.text||row.metrics?'<p>'+esc(row.text||row.metrics)+'</p>':"")+
      (row.kind==="workout"&&!row.sample&&row.text?'<small>'+esc(row.metrics)+'</small>':"")+'</div>'+icon("right",15)+'</a>').join("")+'</div>';
  }
  function summary(rows){
    const measured=rows.filter(row=>row.family?.values.minutes!=null);
    const minutes=measured.reduce((sum,row)=>sum+row.family.values.minutes,0);
    if(!rows.length)return "还没有锻炼记录";
    if(measured.length===rows.length)return "已记 "+rows.length+" 次，共 "+minutes+" 分钟";
    return "已记 "+rows.length+" 次"+(measured.length?"，其中 "+measured.length+" 次有计时，共 "+minutes+" 分钟":"，时长未记");
  }
  function home(items){
    const school=items.find(row=>row.kind==="school"),tip=items.find(row=>row.kind==="feedback");
    const last=items.find(row=>row.kind==="workout");
    if(parent)return '<section class="house-lead"><p class="house-kicker">最近的体育课'+(school?" · "+esc(houseDateLabel(school.date)):"")+'</p>'+
      '<h2>'+esc(school?.unit||school?.title||"课堂表现")+'</h2>'+
      (school?'<p class="house-lead-copy">'+esc(school.text)+'</p><small>'+esc(school.source)+(school.sample?" · 示例":"")+'</small>':empty("老师留下记录后，这里就能看到。"))+
      link("school","看孩子的课堂表现","lesson-entry")+'</section>'+
      link("rate","补充我的评价")+(last?'<section class="house-excerpt"><h2>上次锻炼</h2>'+list([last])+'</section>':"");
    return '<section class="house-lead"><p class="house-kicker">老师给我的建议'+(tip?.sample?" · 示例":"")+'</p>'+
      '<h2>'+esc(tip?.title||"今天的练习")+'</h2><p class="house-lead-copy">'+esc(tip?.text||"练过以后，把项目和这次的感受记下来。")+'</p>'+
      link("workout","记一次锻炼","lesson-entry")+'</section>'+link("school","看我的课堂表现")+
      (last?'<section class="house-excerpt"><h2>上次锻炼</h2>'+list([last])+'</section>':"");
  }
  function archive(items){
    const categories=[...householdDomains,"其他记录"];
    return '<div class="house-count">'+items.length+' 条成长记录</div><div class="archive-groups">'+categories.map((domain,i)=>{
      const rows=items.filter(row=>row.domains.length?row.domains.includes(domain):domain==="其他记录");
      if(domain==="其他记录"&&!rows.length)return "";
      const content=rows.length?list(rows):empty("暂时没有"+domain+"记录。");
      return '<details class="archive-group" name="house-archive" data-house-group="'+i+'"><summary>'+
        '<span class="archive-group-name"><strong>'+domain+'</strong></span><span class="archive-count">'+rows.length+' 条</span>'+
        icon("right",16,"archive-chevron")+'</summary><div class="archive-entries">'+content+'</div></details>';
    }).join("")+'</div>';
  }
  function weekPage(items){
    const rows=items.filter(row=>row.kind==="workout"&&weekStart(row.date)===selectedWeek);
    const record=items.find(row=>row.kind==="week"&&row.date===selectedWeek);
    return '<label class="field">选择回顾周内的一天<input type="date" data-house-week value="'+selectedWeek+'" max="'+houseDay()+'"></label>'+
      '<section class="house-lead house-week"><p class="house-kicker">本周已记锻炼</p><h2>'+esc(weekLabel(selectedWeek))+'</h2>'+
      '<p class="house-lead-copy">'+esc(summary(rows))+'</p>'+
      link(record?houseDetailPath(record.id):"weekly/"+selectedWeek,record?"查看这周的回顾":"写这周的回顾","lesson-entry")+'</section>'+
      (rows.length?list(rows):'<p class="note">孩子和家长都可以补记这一周的活动。</p>');
  }
  function detail(row,items){
    if(!row)return empty("这条记录不在当前孩子的档案里。");
    const own=row.family?.author===role;
    const isActivity=row.kind==="school"||row.kind==="workout";
    const target=items.find(item=>item.id===row.ref);
    const linked=isActivity?items.filter(item=>item.ref===row.id):[];
    let body='<section class="house-detail-head"><p class="house-kicker">'+esc([houseDateLabel(row.date),row.source,row.sample?"示例":""].filter(Boolean).join(" · "))+'</p>'+
      '<h2>'+esc(row.title)+'</h2></section>';
    if(row.family)body+=householdEntryBody(row.family);
    else if(row.accounts)body+='<div class="house-facts">'+row.accounts.map(account=>'<div class="house-fact"><h3>'+esc(account.source)+'</h3><p>'+esc(account.text)+'</p></div>').join("")+'</div>';
    else body+='<div class="house-facts">'+(row.detail?'<div class="house-fact"><h3>老师看到的</h3><p>'+esc(row.detail)+'</p></div>':"")+
      '<div class="house-fact"><h3>'+esc(row.source)+'</h3><p>'+esc(row.text)+'</p></div>'+
      (row.metrics?'<p class="note">'+esc(row.metrics)+'</p>':"")+
      (row.tags?.length?'<p class="note">'+esc(row.tags.join(" · "))+'</p>':"")+'</div>';
    if(row.family?.kind==="week"){
      const weekActivities=items.filter(item=>item.kind==="workout"&&weekStart(item.date)===row.date);
      body+='<p class="house-count">'+esc(summary(weekActivities))+'</p>';
      if(weekActivities.length&&row.family.values.completeness===houseCompleteness[2])body+='<p class="note">这周后来补记了锻炼，可以修改原回顾。</p>';
      if(weekActivities.length)body+=list(weekActivities);
    }
    if(target&&nav.parent()!==houseDetailPath(target.id))body+=link(houseDetailPath(target.id),"关联活动 · "+target.title);
    if(isActivity){
      body+=link((parent?"rate/":"reflect/")+encodeURIComponent(row.id),parent?"补充这次表现":"写这次的反思");
    }
    if(linked.length)body+='<h2 class="section">这次活动的补充</h2>'+list(linked);
    if(own)body+=link("edit/"+encodeURIComponent(row.id),"修改我的记录","house-edit");
    return body;
  }
  function formView(page,arg,items){
    const existing=page==="edit"?householdStore.rows().find(row=>row.id===arg&&row.author===role):null;
    if(page==="edit"&&!existing)return {body:empty("只能修改自己留下的记录。")};
    const kind=existing?.kind||({workout:"workout",reflect:"reflection",rate:"rating",weekly:"week"})[page];
    const week=existing?.date||(kind==="week"&&validHouseDay(arg)?weekStart(arg):selectedWeek);
    if(kind==="week"&&week>houseDay())return {body:empty("这一周还没开始。")};
    const previous=kind==="week"?householdStore.rows().find(row=>row.kind==="week"&&row.date===week):null;
    const editing=existing||previous;
    if(!formState||formState.route!==path()){
      formState={route:path(),id:editing?.id||(kind==="week"?"house-week-"+householdStore.childId+"-"+week:"house-"+newId()),
        expected:editing?.revision||0,author:role,kind,date:week};
    }
    return {body:houseFormBody(kind,role,items,{existing:editing,ref:page==="reflect"||page==="rate"?arg:"",week:kind==="week"?week:null}),
      file:!!editing?.attachment,footer:'<button type="submit" form="house-form" class="btn blue">'+(editing?"保存修改":kind==="workout"?"保存锻炼记录":kind==="week"?"保存本周回顾":kind==="rating"?"保存评价":"保存反思")+'</button>'};
  }
  function content(page,items){
    if(formPages.includes(page))return formView(page,argument(),items);
    if(page==="home")return {body:home(items)};
    if(page==="detail")return {body:detail(items.find(row=>row.id===argument()),items)};
    if(page==="archive")return {body:archive(items)};
    if(page==="week")return {body:weekPage(items)};
    if(page==="school"){
      const rows=items.filter(row=>row.kind==="school"||row.kind==="feedback");
      return {body:rows.length?list(rows):empty("暂时还没有本人的课堂记录。")};
    }
    if(page==="workouts"){
      const rows=items.filter(row=>row.kind==="workout");
      return {body:'<p class="house-count">'+esc(summary(rows))+'</p>'+link("workout",parent?"补记一次活动":"记一次锻炼","lesson-entry")+
        (rows.length?list(rows):"")};
    }
    const journal=items.filter(row=>row.kind==="reflection"||row.kind==="rating"&&row.family?.author==="student");
    return {body:'<div class="house-journal-actions">'+link("reflect","写反思","btn blue",false)+link("rate","做自评","btn pale",false)+'</div>'+
      (journal.length?list(journal):empty("写下第一条反思或自评，就能在这里回看。"))};
  }
  function snapshot(){
    const form=phone.querySelector("#house-form");
    return {scroll:phone.querySelector(".scroll")?.scrollTop||0,week:selectedWeek,
      groups:[...phone.querySelectorAll("details[open]")].map(x=>x.dataset.houseGroup??x.dataset.dimension),
      draft:form&&formState?{route:formState.route,id:formState.id,expected:formState.expected}:null,
      fileName:form?.elements.namedItem("file")?.files?.[0]?.name||"",
      fields:form?Object.fromEntries([...form.elements].filter(el=>el.name&&el.type!=="file").map(el=>[el.name,el.value])):null};
  }
  function render(saved){
    const page=base(),top=bar.some(([key])=>key===page),items=householdItems();
    const view=ready?content(page,items):{body:empty(storageError||"正在读取成长记录…")};
    const title=titles[page];
    const parentPath=nav.parent();
    phone.innerHTML='<section class="screen house-screen" data-page="house-'+page+'" aria-label="'+esc(title)+'"><header class="topbar">'+
      (top?"":'<a class="icon-btn back" data-house-back href="#'+esc(parentPath||"home")+'" aria-label="返回上一级">'+icon("back",19)+'</a>')+
      '<div class="heading"><h1>'+esc(title)+'</h1><p>'+esc((page==="home"&&parent?"":member+" · ")+s.cls+" · "+s.num+"号 · "+roleName)+'</p></div>'+
      (page==="home"?'<img class="logo" src="'+LOGO+'" alt="KDL">':"")+'</header>'+
      '<div class="scroll" tabindex="0" role="region" aria-label="'+esc(title)+'内容">'+view.body+'</div>'+
      (view.footer?'<div class="foot">'+view.footer+'</div>':top?tabs(page):"")+'</section>';
    const form=phone.querySelector("#house-form");if(form&&view.file)form.dataset.existingFile="true";
    if(saved){
      if(form&&saved.fields)for(const el of form.elements)if(el.name&&el.type!=="file"&&Object.hasOwn(saved.fields,el.name))el.value=saved.fields[el.name];
      if(form&&saved.draft?.route===formState?.route)Object.assign(formState,{id:saved.draft.id,expected:saved.draft.expected});
      if(form&&saved.fileName){const hint=form.querySelector(".house-upload+.note");if(hint)hint.textContent="请重新选择刚才的附件「"+saved.fileName+"」。";}
      for(const el of phone.querySelectorAll("details"))el.open=saved.groups?.includes(el.dataset.houseGroup??el.dataset.dimension)||false;
      phone.querySelector(".scroll").scrollTop=saved.scroll;
    }
    syncHouseResult(form);mountHouseFile(phone);
  }
  const nav=createTeacherNavigation({key:"kdl-growth-"+role+"-navigation-v1",readRoute:path,isRoute:valid,
    fallback:address=>({edit:"archive",detail:"archive",weekly:"week",workout:"workouts",rate:parent?"home":"journal",reflect:"journal",school:"home"})[address.split("/")[0]]||"home",
    capture:snapshot,display:({from,to,kind,snapshot:saved})=>{
      if(saved?.week)selectedWeek=saved.week;
      formState=null;if(!ready)initialSnapshot=saved;render(saved);playTeacherTransition(phone,{from,to,kind});
    }});
  phone.addEventListener("click",event=>{
    const a=event.target.closest('a[href^="#"]');if(!a||event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();if(saving)return;
    if(a.hasAttribute("data-house-back"))nav.back();
    else nav.navigate(a.hash.slice(1),{kind:a.hasAttribute("data-house-tab")?"stagger":"left"});
  });
  phone.addEventListener("change",event=>{
    if(event.target.name==="resultType")syncHouseResult(event.target.form);
    else if(event.target.hasAttribute("data-house-week")){
      const value=event.target.value;
      if(validHouseDay(value)&&value<=houseDay())selectedWeek=weekStart(value);
      render();
    }
  });
  phone.addEventListener("submit",async event=>{
    const form=event.target;if(form.id!=="house-form")return;
    event.preventDefault();if(saving||!formState)return;
    const currentForm=formState,button=phone.querySelector('button[form="house-form"]'),error=form.querySelector(".house-error");
    saving=true;button.disabled=true;error.hidden=true;
    try{
      const payload=readHouseForm(form,{...currentForm,items:householdItems()});
      await householdStore.write({...currentForm,...payload});
      if(form.isConnected){
        const target=houseDetailPath(currentForm.id);
        if(nav.parent()===target)nav.back({clear:true,otherwise:target});
        else nav.navigate(target,{replace:true});
      }
    }catch(e){
      if(form.isConnected){error.textContent=e.name==="QuotaExceededError"?"本机空间不足，请换一份较小的附件再保存。":e.message||"这次没有存好，请重试。";
        error.hidden=false;error.scrollIntoView({block:"nearest"});}
    }finally{saving=false;if(button.isConnected)button.disabled=false;}
  });
  function updateLists(){if(ready&&!formPages.includes(base()))render(snapshot());}
  householdStore.onChange(updateLists);
  function updateSchool(){if(demo.refresh())updateLists();}
  window.addEventListener("storage",event=>{if(event.key==="kdl-sports-growth-teacher-demo-v1"||event.key===null)updateSchool();});
  window.addEventListener("focus",updateSchool);
  nav.start();
  householdStore.reload().then(()=>{ready=true;render(initialSnapshot);initialSnapshot=null;}).catch(()=>{
    storageError="当前浏览器无法打开本机档案，请在可用的浏览器中重试。";render();
  });
}
