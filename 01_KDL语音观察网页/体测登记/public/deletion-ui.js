const labels={session:'课堂',person:'学生',project:'项目',score:'成绩',capture:'录音'};
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
export function createDeletionManager({getData,onChange}){
 const dialog=document.getElementById('manage-dialog'),select=document.getElementById('manage-kind'),list=document.getElementById('manage-list'),hint=document.getElementById('manage-hint');let pending=false;
 function entries(data){
  const person=id=>data.people.find(p=>p.id===id),project=id=>data.projects[id],lesson=id=>data.sessions.find(s=>s.id===id);
  const detail=r=>(lesson(r.lessonId||r.sessionId)?.title||'未分课堂')+' · '+new Date(r.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
  return [...data.sessions.map(s=>({kind:'session',id:s.id,name:s.title,info:s.date,item:s})),...data.people.map(p=>({kind:'person',id:p.id,name:p.number+' · '+p.name,info:p.school||'总名单',item:p})),...Object.entries(data.projects).map(([id,p])=>({kind:'project',id,name:p.name,info:p.kind==='distance'?'距离':'时间',item:p})),...data.events.filter(e=>e.type==='score').map(e=>({kind:'score',id:e.id,name:(person(e.studentId)?.name||'学生')+' · '+(project(e.project)?.name||'项目')+' · '+(e.status==='normal'?e.value+' '+(project(e.project)?.unit||''):e.status==='absent'?'缺测':'免测'),info:detail(e),item:e})),...data.captures.map(c=>({kind:'capture',id:c.id,name:(person(c.studentId)?.name||'学生')+' · '+(project(c.project)?.name||'项目'),info:detail(c)+' · '+(c.rawText||'待识别'),item:c}))];
 }
 function render(){
  if(!dialog.open)return;const data=getData(),kind=select.value,trash=kind==='trash',top=list.scrollTop,isDeleted=e=>!!data.deleted[e.kind]?.[e.id];
  const parentDeleted=e=>['score','capture'].includes(e.kind)&&(data.deleted.person?.[e.item.studentId]||data.deleted.project?.[e.item.project]||data.deleted.session?.[e.item.lessonId||e.item.sessionId]||(e.kind==='score'&&data.deleted.capture?.[e.item.captureId]));
  const rows=entries(data).filter(e=>trash?isDeleted(e):e.kind===kind&&!isDeleted(e)&&!parentDeleted(e)&&(!['score','capture'].includes(kind)||(e.item.lessonId||e.item.sessionId||'')===data.sessionId));
  hint.textContent=trash?'恢复后继续使用原编号和原课堂记录。':kind==='session'?'删除课堂后，其成绩、签到和原音保留在回收站。':kind==='person'?'删除学生会从总名单和各课堂隐藏，可恢复。':kind==='project'?'删除项目会在所有课堂隐藏，可恢复；至少保留一个项目。':'删除后可恢复；原始记录和录音继续保留。';
  list.replaceChildren();select.disabled=pending;for(const e of rows){const row=node('div',undefined,'manage-row'),text=node('div');text.append(node('strong',e.name),node('small',(trash?labels[e.kind]+' · ':'')+e.info));const button=node('button',trash?'恢复':'删除',trash?'restore':'danger');button.type='button';button.dataset.kind=e.kind;button.dataset.id=e.id;button.disabled=pending||!!data.busy;
   button.onclick=async()=>{if(pending)return;const effect=trash?'恢复后会同步给其他设备。':e.kind==='session'?'该课堂从列表隐藏，成绩、签到和录音保留，可恢复。':e.kind==='person'?'将从总名单和所有课堂隐藏，原编号与记录保留，可恢复。':e.kind==='project'?'将从所有课堂隐藏，历史成绩保留，可恢复。':e.kind==='capture'?'将隐藏这条录音及对应的语音成绩，其他未删除成绩继续显示，可恢复。':'其他未删除成绩（如有）继续显示，原始成绩和录音保留，可恢复。';if(!confirm((trash?'恢复':'删除')+labels[e.kind]+'“'+e.name+'”？\n'+effect))return;pending=true;render();try{await onChange(e.kind,e.id,!trash);}finally{pending=false;render();}};row.append(text,button);list.append(row);}
  if(!rows.length)list.append(node('p',trash?'回收站为空。':'暂无可删除记录。','empty'));list.scrollTop=top;
 }
 document.getElementById('manage-data').onclick=()=>{if(getData().busy)return;select.value='session';dialog.showModal();render();};select.onchange=()=>{list.scrollTop=0;render();};return {render};
}
