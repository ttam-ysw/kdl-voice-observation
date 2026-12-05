import { element } from './components.js';
import { createM018ExportPage } from './m018-export-page.js';
import { createOperationId } from './operation-id.js';

export function createM019ExportPage({ cleanup, confirmations, ...options }) {
  let value={phase:'recovering'},busy=false,destroyed=false,operationId=null,plan=null,base,cleaned=false,pending=false;
  const card=element('section',{className:'export-step m019-cleanup',testId:'cleanup-card','aria-label':'管理本节课本机原音'});
  const status=element('p',{className:'export-step__status',testId:'cleanup-status',role:'status','aria-live':'polite'});
  const detail=element('p',{className:'m016-step-detail',testId:'cleanup-detail'});
  const action=button('清理本节课本机原音','cleanup-preview',preview);
  const query=button('核对清理结果','cleanup-query',()=>recover(true));
  const latest=button('载入最新清理状态','cleanup-latest',()=>recover(true));
  const error=element('p',{role:'alert',testId:'cleanup-error'});
  const confirmArea=element('section',{testId:'cleanup-confirmation',className:'m019-confirm',role:'region','aria-label':'再次确认原音清理'});
  const warning=element('p',{tabindex:'-1',testId:'cleanup-warning'});
  const cancel=button('取消','cleanup-cancel',()=>{value={...value,phase:'ready'};plan=null;render();action.focus();});
  const confirm=button('确认清理本机原音','cleanup-confirm',remove);
  confirmArea.append(warning,cancel,confirm);
  card.append(element('h3',{className:'export-step__label',text:'④ 管理本机原音'}),status,detail,action,confirmArea,query,latest,error);
  const wrapped=Object.fromEntries(['inspect','confirm'].map(method=>[method,async(...args)=>{const r=await confirmations[method](...args);if(r.phase==='confirmed'){if(busy)pending=true;else if(['locked','recovering'].includes(value.phase))void recover();}return cleaned?{...r,reminderStatus:'not_applicable'}:r;}]));
  base=createM018ExportPage({...options,confirmations:wrapped,onChange:s=>{options.onChange?.(s);render();}});
  base.element.classList.add('m019-export');base.element.querySelector('[data-testid="export-boundary"]').before(card);
  function button(text,testId,fn){const b=element('button',{type:'button',className:'export-button export-button--secondary',text,testId});b.addEventListener('click',fn);return b;}
  function render(){
    const p=value.phase;cleaned=cleaned||p==='deleted'||value.status==='deleted_after_export';card.dataset.state=p;card.setAttribute('aria-busy',String(busy||p==='deleting'));
    status.textContent=({recovering:'正在检查清理状态…',locked:'🔒 请先完成双文件人工确认',ready:'本机原音可手动清理',confirming:'请再次确认清理范围',deleting:'正在清理本机原音…',failed:'清理未完成',unknown:'清理结果未知，请核对',conflict:'另一页面已更新清理状态',deleted:'✓ 本机原音已导出后删除'})[p];
    detail.textContent=p==='deleted'?`清理时间：${new Date(value.deletedAt).toLocaleString()}。已清理 ${value.objects.length} 个本机副本，共 ${value.totalBytes.toLocaleString()} 字节。账本、索引、元数据与历史仍保留。`
      :`课堂：${options.session.observer} · ${options.session.target}（${options.session.id}）。仅清理本浏览器的原音及原音ZIP副本；保留账本和索引，不处理电脑下载目录。`;
    action.hidden=!['locked','ready','failed'].includes(p);action.disabled=busy||p==='locked';
    confirmArea.hidden=p!=='confirming';confirm.disabled=busy;cancel.disabled=busy;
    if(plan)warning.textContent=`将清理本节课 ${plan.objects.length} 个本机原音/临时录音/原音ZIP副本，共 ${plan.totalBytes.toLocaleString()} 字节。请确认已自行保存完整导出文件。本浏览器内无法撤销。`;
    query.hidden=p!=='unknown';query.disabled=busy;latest.hidden=p!=='conflict';latest.disabled=busy;
    error.textContent=['failed','unknown','locked'].includes(p)?`状态：${value.failureCode??value.blockedCode??'等待双文件确认'}。${p==='unknown'?'核对只读取结果，不会再次删除。':''}`:'';
    if(base){const root=base.element;root.querySelector('[data-testid="export-boundary"]').textContent=cleaned?'本机原音及原音ZIP副本已清理；账本、索引、元数据与历史仍保留。':'原音仍保留。清理需要你再次明确确认，不会自动删除。';
      if(cleaned){root.querySelector('[data-testid="retention-reminder"]').hidden=true;root.querySelector('[data-testid="export-audio-status"]').textContent='原音本机副本已清理';root.querySelector('[data-testid="export-audio-detail"]').textContent='无法从本浏览器重新下载原音ZIP，请使用你此前保存的文件。';for(const id of ['export-audio','query-audio-operation','load-latest-audio']){const b=root.querySelector(`[data-testid="${id}"]`);b.hidden=true;b.disabled=true;}root.querySelector('[data-testid="export-audio-error"]').hidden=true;}}
  }
  function fail(e){value={...value,phase:/STORAGE|DATABASE|CONCURRENT/.test(e.code??'')?'unknown':e.code==='CLEANUP_PLAN_CHANGED'?'conflict':'failed',failureCode:e.code??e.message};}
  async function recover(userRequested=false){if(busy||destroyed)return;busy=true;render();try{value=await cleanup.inspect(options.session.id,{userRequested});}catch(e){fail(e);}finally{busy=false;if(!destroyed){render();if(pending){pending=false;void recover();}}}}
  async function preview(){if(busy||destroyed||!['ready','failed'].includes(value.phase))return;busy=true;render();try{const r=await cleanup.preview(options.session.id);if(r.phase==='ready'){plan=r;value={...r,phase:'confirming'};}else value=r;}catch(e){fail(e);}finally{busy=false;if(!destroyed){render();if(value.phase==='confirming')cancel.focus();}}}
  async function remove(){if(busy||destroyed||value.phase!=='confirming'||!plan)return;operationId??=createOperationId();busy=true;value={...value,phase:'deleting'};render();try{const r=await cleanup.remove(options.session.id,operationId,plan.planHash,'user_confirmed_audio_cleanup');value=r.conflict?{...r,phase:'conflict'}:r;}catch(e){fail(e);}finally{busy=false;if(!destroyed){render();if(cleaned)void base.recover().then(render);}}}
  render();void recover();
  return {element:base.element,focus:base.focus,async recover(){await base.recover();await recover();},destroy(){destroyed=true;base.destroy();}};
}
