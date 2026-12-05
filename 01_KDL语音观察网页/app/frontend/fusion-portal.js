import { element, createBrand } from './components.js';
import { action } from './m021-dialog.js';
import { createFusionDialog, enableFusionPress, installPressMotion } from './fusion-motion.js';
import { createFusionWorkspace } from './fusion-workspace.js';


/** Shared accepted workbench for both Demo and persistent local classrooms. */
export function createFusionPortal({account, accountLabel='教师账号', candidateRoster:initialCandidates, classes,
 createController, persist=()=>{}, openController, demo=true, scenes=[], requested=null,
 noticeText='交互演示 · 虚构数据 · 不录音、不上传 · 刷新复位', onSettings}) {
let scene=scenes.some(([key])=>key===requested)?requested:'normal',workspace=null,portalPress=null,portalDialog=null;
let candidateRoster=[...initialCandidates],current=classes[0],working=false,entering=false;
const app=document.querySelector('#app'),notice=element('div',{className:'fusion-demo-notice',text:noticeText}),host=element('div',{className:'fusion-screen-host'});app.replaceChildren(notice,host);
const save=()=>persist({candidates:candidateRoster,classes:classes.map(({controller,summary,...c})=>c)});
async function work(button,fn){if(working)return;working=true;if(button)button.disabled=true;try{await fn();}catch(error){notice.textContent=error?.message||'操作未完成，请重新检查。';notice.setAttribute('role','alert');}finally{working=false;if(button?.isConnected)button.disabled=false;}}
function modal(title,build,trigger){
 portalDialog?.destroy();
 portalDialog=createFusionDialog({shell:host,trigger,title,build,closeTestId:'portal-close',focusInput:true,onClose:()=>{portalDialog=null;}});
 return portalDialog;
}
function field(label,id,value=''){
 const wrap=element('label',{className:'portal-field',text:label}),input=element('input',{id,testId:id,maxlength:'80',required:''});input.value=value;wrap.append(input);return {wrap,input};
}
function newClass(trigger){modal('创建新课堂',d=>{
 const form=element('form',{className:'fusion-dialog-body'}),title=field('课堂名称','class-name','足球 · 小场比赛');form.append(title.wrap,element('p',{className:'fusion-caption',text:'观察员自动使用当前登录账号：'+account}));
 const submit=element('button',{className:'m021-button m021-primary',type:'submit',testId:'create-class',text:'创建课堂'});form.append(submit);
 form.addEventListener('submit',e=>{e.preventDefault();if(!title.input.value.trim()){title.input.setCustomValidity('请填写课堂名称');title.input.reportValidity();return;}void work(submit,async()=>{const next={id:demo?classes.length+1:crypto.randomUUID(),title:title.input.value.trim(),selected:[],controller:null};classes.unshift(next);try{await save();current=next;}catch(e){classes.shift();throw e;}d.close(()=>showWorkbench('new-class'));});});title.input.addEventListener('input',()=>title.input.setCustomValidity(''));d.append(form);
},trigger);}
function candidates(trigger){modal('管理候选对象',d=>{
 const form=element('form',{className:'fusion-dialog-body'}),label=element('label',{className:'portal-field',text:'对象名称或队服编号'}),input=element('textarea',{testId:'candidate-names',rows:'4',maxlength:'1000',required:'',placeholder:'例如：蓝07、红03、绿12\n多个对象可换行或用顿号分隔'});label.append(input);
 const existing=element('div',{className:'portal-candidates',testId:'shared-candidates'});for(const name of candidateRoster)existing.append(element('span',{className:'fusion-tag',text:name}));
 const error=element('p',{role:'alert',className:'fusion-error-text'}),submit=element('button',{type:'submit',className:'m021-button m021-primary',testId:'save-candidates',text:'添加到共享名单'});form.append(element('p',{className:'fusion-caption',text:'所有课堂共用这份候选名单。添加一次，之后开课直接选择。'}),existing,label,error,submit);
 form.addEventListener('submit',e=>{e.preventDefault();const names=[...new Set(input.value.split(/[\n,，、;；]+/).map(x=>x.trim()).filter(Boolean))];if(!names.length||names.some(x=>x.length>20)){error.textContent='请填写对象名称，每个名称不超过20字。';d.layout();return;}if(new Set([...candidateRoster,...names]).size>40){error.textContent='共享名单最多添加40个候选对象。';d.layout();return;}void work(submit,async()=>{const previous=candidateRoster;candidateRoster=[...new Set([...candidateRoster,...names])];try{await save();}catch(e){candidateRoster=previous;throw e;}d.close(()=>showWorkbench('add-candidates'));});});d.append(form);
},trigger);}
function startClass(button){
 if(current.controller||current.summary||!current.selected.length)return;
 const start=async()=>{current.fictionalConfirmed=true;current.observer=account;await save();current.controller=await createController(current);await save();};
 if(demo){void work(button,async()=>{await start();await showObservation();});return;}
 modal('开始本次观察',d=>{
  const body=element('div',{className:'fusion-dialog-body'}),label=element('label',{className:'portal-field'}),check=element('input',{type:'checkbox',testId:'fictional-confirm'});
  label.append(check,element('span',{text:' 本课只使用虚构测试内容'}));
  body.append(element('p',{text:'录音和账本保存在当前浏览器。当前测试未开启自动转写和模型分析，录音后可手动补入原文。'}),label);
  const joinLabel=element('label',{className:'portal-field',text:'加入共享课堂（可选）'}),joinInput=element('input',{testId:'join-class-id',placeholder:'填写教师提供的课堂编号'});joinLabel.append(joinInput);body.append(joinLabel);
  const yes=action('确认并开始','confirm-start',()=>{if(check.checked)d.submit(async()=>{current.joinClassId=joinInput.value.trim();await start();return true;},()=>showObservation());},true);yes.disabled=true;check.addEventListener('change',()=>yes.disabled=!check.checked);body.append(yes);d.append(body);
 },button);
}
function showWorkbench(focusId){
 portalDialog?.destroy();portalDialog=null;portalPress?.destroy();portalPress=null;workspace?.destroy();workspace=null;host.replaceChildren();
 const root=element('main',{className:'portal m021-workspace',testId:'workbench'}),top=element('header',{className:'portal-top'}),brand=createBrand({compact:true});brand.querySelector('h2').textContent='智能工作台';
 top.append(brand,element('span',{className:'portal-account',text:account+' · '+accountLabel}));
 const shell=element('div',{className:'portal-shell'}),aside=element('aside',{className:'portal-sidebar','aria-label':'课堂导航'}),actions=element('div',{className:'portal-global-actions',testId:'workbench-actions'});actions.append(action('＋ 创建新课堂','new-class',newClass,true),action('管理候选对象','add-candidates',candidates));aside.append(actions,element('h2',{text:'我的课堂'}));
 const nav=element('nav',{'aria-label':'课堂列表'});
 for(const c of classes){const button=action('',`class-${c.id}`,()=>{current=c;showWorkbench(`class-${c.id}`);});button.classList.add('portal-class-link');button.setAttribute('aria-current',c===current?'page':'false');const s=c.controller?.snapshot()??c.summary;button.append(element('strong',{text:c.title}),element('span',{text:!s?'待开始':s.ended?'已结束':'进行中'}));nav.append(button);}
 aside.append(nav,element('p',{className:'portal-sidebar-note',text:'用原话留下证据\n模型提出候选，老师作最终复核。'}));
 const main=element('section',{className:'portal-main'});if(!current){main.append(element('h1',{text:'准备开始新的课堂'}),element('p',{className:'portal-lead',text:'创建课堂，添加候选对象，再开始观察。'}));shell.append(aside,main);root.append(top,shell);host.append(root);portalPress=installPressMotion(root);return;}const snapshot=current.controller?.snapshot()??current.summary;main.append(element('p',{className:'fusion-eyebrow',text:'我的课堂 / '+(!snapshot?'准备课堂':snapshot.ended?'课后回看':'继续观察')}),element('h1',{text:current.title}),element('p',{className:'portal-lead',text:!snapshot?'勾选本次观察对象，选好后直接开始课堂。':snapshot.ended?'本次观察已结束，记录和分析保留在同一课堂。':'回到现场继续记录，每条观察与分析放在同一张卡片。'}));
 const candidateCard=element('section',{className:'portal-panel'}),head=element('div',{className:'portal-panel-head'});head.append(element('h2',{text:'本次观察对象'}));candidateCard.append(head);
 const begin=action('开始新的课堂','start-class',startClass,true),selectionHint=element('p',{className:'fusion-caption portal-start-hint','aria-live':'polite'});
 const updateSelection=()=>{begin.disabled=!current.selected.length;selectionHint.textContent=current.selected.length?'已选 '+current.selected.length+' 人，可以开始观察。':'请先勾选至少一位观察对象。';};
 if(!snapshot){
   const choices=element('fieldset',{className:'portal-choices portal-inline-choices',testId:'inline-candidates'});choices.append(element('legend',{text:'从共享名单选择，可多选'}));
   candidateRoster.forEach((name,i)=>{const label=element('label'),input=element('input',{type:'checkbox',value:name,testId:'choose-'+i});input.checked=current.selected.includes(name);input.addEventListener('change',async()=>{
     const selectedClass=current,previous=[...selectedClass.selected];selectedClass.selected=Array.from(choices.querySelectorAll('input:checked'),e=>e.value);
     choices.disabled=true;choices.setAttribute('aria-busy','true');begin.disabled=true;selectionHint.textContent='正在保存本次选择…';
     try{await save();updateSelection();}catch(e){selectedClass.selected=previous;for(const option of choices.querySelectorAll('input'))option.checked=previous.includes(option.value);updateSelection();notice.textContent=e.message;}
     finally{choices.disabled=false;choices.setAttribute('aria-busy','false');}
   });label.append(input,element('span',{text:name}));choices.append(label);});candidateCard.append(choices);
   if(!candidateRoster.length)candidateCard.append(element('p',{className:'fusion-caption',text:'共享名单还没有对象，请先在工作台“管理候选对象”中添加。'}));
   updateSelection();
 }else{
   const tags=element('div',{className:'portal-candidates'});for(const name of current.selected)tags.append(element('span',{className:'fusion-tag',text:name}));candidateCard.append(tags,element('p',{className:'fusion-caption',text:'仅显示本次选择；共享名单可用于其他课堂。'}));
 }
 main.append(candidateCard);
 if(snapshot){const records=snapshot.records.filter(r=>!r.revoked),stats=element('div',{className:'portal-stats'});for(const [n,t]of [[records.length,'观察记录'],[records.filter(r=>r.status==='ready').length,'分析完成'],[records.filter(r=>r.judgments.length&&r.judgments.every(j=>j.accepted)).length,'教师已确认']]){const box=element('div');box.append(element('strong',{text:String(n)}),element('span',{text:t}));stats.append(box);}main.append(stats,action(snapshot.ended?'查看本课记录与分析':'继续观察','enter-class',showObservation,true));}
 else main.append(selectionHint,begin);
 const archive=element('details',{className:'portal-legacy'});archive.append(element('summary',{text:'已有课堂账本'}),element('p',{className:'fusion-caption',text:demo?'原工作台的账本导入、课后报告与复核功能保留。本Demo展示新的现场观察入口，尚未接入真实导入服务。':'旧入口保存的原始记录继续保留在本浏览器；新课堂使用当前工作台。'}));if(!demo)archive.append(element('a',{href:'./local-transcription.html',text:'查看旧入口已有账本'}));main.append(archive);
 shell.append(aside,main);root.append(top,shell);host.append(root);window.scrollTo(0,0);
 for(const button of root.querySelectorAll('.portal-class-link,[data-testid="start-class"],[data-testid="enter-class"]'))enableFusionPress(button);
 portalPress=installPressMotion(root);
 if(focusId)root.querySelector(`[data-testid="${focusId}"]`)?.focus({preventScroll:true});
}
async function showObservation(){
 if(entering)return;const opening=current;entering=true;
 try{if(!opening.controller)opening.controller=await openController(opening);}catch(e){notice.textContent=e.message;return;}finally{entering=false;}
 if(current!==opening)return;
 portalDialog?.destroy();portalDialog=null;portalPress?.destroy();portalPress=null;workspace?.destroy();
 workspace=createFusionWorkspace({controller:current.controller,demo,onSettings:demo?settings:((b,closed)=>onSettings?.(current.controller,b,host,closed)),onBack:()=>showWorkbench('enter-class'),onEnd:()=>showWorkbench('enter-class')});host.replaceChildren(workspace.element);window.scrollTo(0,0);
}
function settings(trigger){if(!workspace.canReset())return;modal('演示设置',d=>{
 const body=element('div',{className:'fusion-dialog-body'}),label=element('label',{for:'scene',text:'选择虚构场景'}),select=element('select',{id:'scene',testId:'scene-select'});for(const[key,text]of scenes)select.append(element('option',{value:key,text}));select.value=scene;body.append(label,select,element('p',{className:'fusion-caption',text:'重置本课虚构记录，用于体验异常与边界状态。'}),action('开始体验','apply-scene',()=>{scene=select.value;current.controller.reset(scene);d.close(showObservation);},true));d.append(body);
},trigger);}
if(requested)void showObservation();else showWorkbench();
return {suspend(){workspace?.recorder?.interrupt();for(const c of classes)c.controller?.observation?.capture.interrupt();},destroy(){portalDialog?.destroy();portalPress?.destroy();workspace?.destroy();classes.forEach(c=>c.controller?.destroy());},refresh:showWorkbench};
}
