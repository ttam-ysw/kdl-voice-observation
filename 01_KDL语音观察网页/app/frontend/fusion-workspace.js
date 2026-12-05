import { element, createBrand } from './components.js';
import { action, glyph } from './m021-dialog.js';
import { createM021Workspace } from './m021-workspace.js';
import { createFusionDialog, createFusionCardFeedback, enableFusionPress, installPressMotion } from './fusion-motion.js';
import { createDirectionSlider } from './fusion-direction.js';
import { openFusionRecordDetail } from './fusion-record-detail.js';
import { createObservationCue } from './fusion-observation-cue.js';
import { createInterviewPanel } from './interview-panel.js';

/** Shared presentation: all records and effects are injected by controller. */
export function createFusionWorkspace({controller, demo=false, selectedCards=null, onSettings, onBack, onEnd, onMessages, onRecordDetail, createObservationWorkspace=createM021Workspace,
  backLabel='工作台', finishLabel='结束观察', onFinish, interviewContext=null}) {
  const root=element('main',{className:'fusion-workspace m021-workspace',testId:'fusion-workspace'});
  const top=element('header',{className:'fusion-header'}),brand=createBrand({compact:true});
  brand.querySelector('h2').textContent='智能观察';
  const back=action(backLabel,'back-workbench',()=>{if(!busy())onBack?.();});
  if (onMessages) { back.textContent='‹'; back.setAttribute('aria-label',backLabel); back.classList.add('online-back'); }
  const finish=action(finishLabel,'finish-observation',b=>onFinish ? onFinish(b) : endClass(b));finish.classList.add('fusion-finish');
  const settings=action('','demo-settings',b=>{if(!onSettings)return;setLock('settings',true);recovery.open=false;onSettings(b,()=>setLock('settings',false),(body,d)=>{body.append(recovery);recovery.ontoggle=()=>d.layout();});});settings.append(glyph('more'));settings.classList.add('fusion-icon');settings.setAttribute('aria-label',demo?'演示设置':'课堂与导出');
  top.append(...(onMessages?[back,brand]:[brand,back]),finish,settings);
  let messageButton;
  if (onMessages) {
    const messages=messageButton=element('button',{type:'button',className:'online-button online-message-toggle',testId:'observation-messages','aria-label':'消息'});
    messages.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></svg>';
    messages.addEventListener('click',()=>{if(!busy())void onMessages(messages);}); top.append(messages);
  }
  const context=element('section',{className:'fusion-class'});
  const eyebrow=element('p',{className:'fusion-eyebrow',text:'课堂进行中 · 第 1 场'}),title=element('h1',{text:'足球 · 小场比赛'});
  const meta=element('p',{className:'fusion-meta',text:'观察员 A  /  观察对象 蓝07'});context.append(eyebrow,title,meta);
  if(!demo&&controller.updateGuidance)eyebrow.hidden=true;
  if(selectedCards){
    root.classList.add('fusion-compact-observation');meta.remove();eyebrow.remove();
    const players=element('div',{className:'observation-players',role:'list','aria-label':'本课观察对象'});
    players.style.setProperty('--player-count',String(selectedCards.length));
    players.style.setProperty('--player-columns',String(Math.min(5,selectedCards.length)));
    if(selectedCards.length>3)players.classList.add('is-dense');
    for(const s of selectedCards){
      const slot=element('div',{className:'observation-player',role:'listitem','aria-label':s.name,title:s.name});slot.dataset.player=s.id;
      const face=element('div',{className:'observation-player-face tone-'+s.tone,'aria-hidden':'true'});
      face.append(element('small',{text:s.corner}),element('strong',{text:s.number}));slot.append(face);players.append(slot);
    }
    context.append(players);
  }
  const layout=element('div',{className:'fusion-layout'}),content=element('section',{className:'fusion-content'}),aside=element('aside',{className:'fusion-aside','aria-label':'操作引导'});
  const guidance=element('div',{className:'fusion-guidance',testId:'guidance'}),guideNo=element('span',{className:'fusion-step-number',text:'01'}),guideWords=element('div'),guideTitle=element('h2'),guideText=element('p');guideWords.append(guideTitle,guideText);guidance.append(guideNo,guideWords);
  const listHead=element('div',{className:'fusion-list-head'}),listTitle=element('h2'),count=element('span',{testId:'record-count'});listHead.append(listTitle,count);
  const list=element('div',{className:'fusion-record-list',testId:'fusion-records'});
  const recovery=element('details',{className:'fusion-recovery'}),recoverySummary=element('summary'),recoveryList=element('div'),recoveryFeedback=element('p',{role:'status',className:'fusion-caption'});recovery.append(recoverySummary,recoveryList,recoveryFeedback);
  content.append(guidance,listHead,list);if(!selectedCards)content.append(recovery);
  const asideLabel=element('p',{className:'fusion-eyebrow',text:'观察 → 理解 → 确认'}),asideTitle=element('h2',{text:'把现场留下，\n让依据清楚。'}),asideText=element('p',{className:'fusion-aside-copy',text:'记录真实发生的事。分析会跟上，你可以继续观察。'});
  const steps=element('ol',{className:'fusion-steps'});
  for(const [head,body] of [['记录一条','谁，在什么情境下，做了什么。'],['查看关联','一条记录，可以关联多个指标。'],['确认依据','事实与评价分开，保留你的判断。']]){const li=element('li');li.append(element('strong',{text:head}),element('p',{text:body}));steps.append(li);}
  aside.append(asideLabel,asideTitle,asideText,steps,element('p',{className:'fusion-footnote',text:'Know It. Do It. Love It.'}));layout.append(content,aside);
  const dockHint=element('p',{className:'fusion-dock-hint',text:demo?'按住约 1 秒试一条 · 模拟录音，不启用麦克风':'按住说话，松开完成一条'});
  const live=element('p',{className:'visually-hidden',role:'status','aria-live':'polite'});
  let state=controller.snapshot(),view='observe',recordPhase='ready',dialog=null,viewScroll={observe:0,analysis:0},destroyed=false;
  const announce=t=>{live.textContent=t;};
  // Nuxt supplies a portal into its existing Vue application. Legacy entries
  // retain their original renderer and own only their own record content.
  const original=createObservationWorkspace({controller:controller.observation,paint:true,
    analysisController:controller,host:root,onRecordDetail:openRecord,onStateChanged:decorate});
  original.element.classList.add('fusion-original');original.element.setAttribute('data-fixed','');if(!selectedCards)original.element.append(dockHint);content.append(original.element);
  const captureRecorder=original.recorder;
  const locks={external:false,settings:false,dialog:false,interview:false,cue:false};
  let externalPreparationLock=false;
  function applyLocks(){
    const observation=controller.observation.snapshot(),common=!!state.ended||locks.settings||locks.dialog||locks.interview||locks.cue;
    captureRecorder.setLocked(common||locks.external||!!observation.recordingBlocked,
      {preparationLocked:common||externalPreparationLock||!!observation.preparationBlocked});
  }
  function setLock(source,value){locks[source]=value;applyLocks();}
  const recorder={...captureRecorder,setLocked(value,options){locks.external=value;externalPreparationLock=options?.preparationLocked??value;applyLocks();}};
  const interview=!demo&&interviewContext?createInterviewPanel({shell:root,context:interviewContext,
    lock:value=>setLock('interview',value),
    onOpenChange:()=>decorate()}):null;
  const cardFeedback=original.handlesRecordContent?{show(){},destroy(){}}:createFusionCardFeedback(original.element);
  const press=installPressMotion(top);enableFusionPress(back);
  const cue=!demo&&controller.updateGuidance?createObservationCue({controller,openDialog:modal,
    lock:value=>setLock('cue',value)}):null;
  root.append(top,context,...(cue?[cue.element]:[]),...(interview?[interview.element]:[]),layout,live);
  function busy(){return !!interview?.isOpen()||['starting','recording','saving'].includes(recorder.getState().phase);}
  function decorate(){
    applyLocks();
    recordPhase=recorder.getState().phase;back.disabled=finish.disabled=settings.disabled=busy();
    if(messageButton)messageButton.disabled=busy();
    interview?.setPhase(interviewContext.getPhase?.()??state.guidanceState?.phase);
    interview?.setLocked(['starting','recording','saving'].includes(recordPhase));
    cue?.render(state,busy());
    if(original.handlesRecordContent)return;
    for(const card of original.element.querySelectorAll('.m021-card[data-record-id]')){
      if(card.classList.contains('m021-card-revealing')||card.dataset.pendingId)continue;
      const r=state.records.find(r=>r.id===card.dataset.recordId) ?? state.sourceRecords?.find(r=>r.id===card.dataset.recordId);if(!r)continue;
      const more=card.querySelector('[data-testid="details-'+r.id+'"]');
      if(more)more.setAttribute('aria-label','查看第 '+r.sequence+' 条观察与分析详情');
      let summary=card.querySelector('.fusion-inline-analysis');
      if(!summary){summary=element('div',{className:'fusion-inline-analysis',testId:'analysis-'+r.id});card.append(summary);}
      const editor=card.querySelector('[data-testid^="edit-"]');if(editor)editor.hidden=r.canEdit===false;const signature=JSON.stringify([r.status,r.statusText,r.revoked,r.judgments]);
      if(summary.dataset.signature===signature)continue;
      summary.dataset.signature=signature;summary.replaceChildren();
      const tags=element('div',{className:'fusion-tags'});
      for(const j of (r.children?.length ? [] : r.judgments))tags.append(element('span',{className:'fusion-tag'+(j.use==='context_only'?' is-context':''),text:j.title+' · '+(j.use==='context_only'?'暂不能评价':directionLabel[j.direction])}));
      summary.append(tags,element('p',{className:'fusion-caption',text:status(r)}));
    }
  }
  const animationObserver=original.handlesRecordContent?null:new MutationObserver(decorate);
  animationObserver?.observe(original.element,{subtree:true,childList:true,attributes:true,attributeFilter:['class','data-phase','data-record-id']});
  // Route only the original three-dot entry to the combined detail. Animation source stays untouched.
  if(!original.handlesRecordContent)original.element.addEventListener('click',e=>{const button=e.target.closest('[data-testid^="details-"]');if(!button)return;e.preventDefault();e.stopImmediatePropagation();openRecord(button.dataset.testid.slice(8),button);},true);
  const directionLabel={support:'正向',reverse:'反向',neutral:'中性',not_evaluable:'无法评价'};
  function navigate(){render();}
  function modal(trigger,heading,build){
    dialog?.destroy();cardFeedback.destroy();setLock('dialog',true);
    dialog=createFusionDialog({shell:root,trigger,title:heading,build,onClose:()=>{
      dialog=null;if(destroyed)return;setLock('dialog',false);
      const replacement=trigger.dataset.testid?root.querySelector(`[data-testid="${trigger.dataset.testid}"]`):null;
      (replacement||trigger).focus?.({preventScroll:true});
    }});
    return dialog;
  }
  function openRecord(id,trigger){
    if(!demo&&onRecordDetail){
      dialog?.destroy();setLock('dialog',true);
      dialog=onRecordDetail(controller,id,trigger,root,()=>{},()=>{dialog=null;if(!destroyed)setLock('dialog',false);});
      return;
    }
    if(!demo){
      dialog?.destroy();setLock('dialog',true);
      dialog=openFusionRecordDetail({controller,id,trigger,shell:root,
        onClose(){dialog=null;if(!destroyed)setLock('dialog',false);},
        onSaved(){cardFeedback.show(id);announce('已保存。');}});
      return;
    }
    const r=state.records.find(x=>x.id===id);if(!r)return;
    modal(trigger,`第 ${r.sequence} 条 · ${r.subject||'对象待确认'}`,d=>{
      const revoke=action('','revoke-record',()=>d.submit(()=>controller.revoke(r.id,r.version),()=>announce('已撤销，可在已撤销记录中恢复。')));
      revoke.append(glyph('trash'));revoke.setAttribute('aria-label',`撤销第 ${r.sequence} 条记录，可恢复`);revoke.setAttribute('title','撤销这条记录');
      revoke.classList.add('m021-revoke-current');revoke.hidden=r.canEdit===false;d.head.classList.add('m021-record-detail-head');d.head.prepend(revoke);
      const body=element('div',{className:'fusion-dialog-body'}),quote=element('blockquote',{text:r.editedText??r.rawText}),source=element('p',{className:'fusion-caption',text:`${r.at} · ${demo?'虚构示例 · ':''}${r.editedText?'修订文字，首次原文保留':'观察原文'}`});body.append(source,quote);
      const choices={};
      if(r.status==='ready')for(const j of r.judgments){
        choices[j.id]=j.direction;
        const block=element('section',{className:'fusion-judgment',testId:`judgment-${j.id}`}),head=element('div',{className:'fusion-judgment-head'});head.append(element('span',{className:'fusion-code',text:j.code||j.id}),element('h3',{text:j.title}));
        const result=element('p',{className:'fusion-result',text:j.use==='context_only'?'已涉及 · 暂不能评价':`${directionLabel[j.direction]} · ${j.accepted?'教师已确认':'待教师确认'}`});
        const why=element('p',{className:'fusion-reason',text:j.reason});block.append(head,result,why);
        if(j.use!=='context_only'&&r.canReview!==false)block.append(createDirectionSlider({id:`direction-${j.id}`,value:j.direction,title:j.title,onChange:(value,text)=>{choices[j.id]=value;result.textContent=`${text} · 待教师确认`;}}));
        body.append(block);
      }
      else body.append(element('div',{className:'fusion-empty-note',text:!demo?status(r):r.status==='failed'?'这条记录的分析未完成。原文仍在，可以重试。':['saving','transcribing','analyzing'].includes(r.status)?'正在模拟处理，请稍后关闭详情查看结果。你可以继续记录下一条。':r.status==='needs_subject'?'“他”还不能对应到确定对象。保留原文，待教师确认归属后再评价。':'修订已保留。演示不会对任意新文字生成假结论，请在真实接入后重新分析。'}));
      const more=element('details',{className:'fusion-source-tools'});more.append(element('summary',{text:'原文与记录操作'}),element('p',{className:'fusion-source',text:r.remote?`同课成员当前原文：${r.rawText}（首次原文和原音保存在对方设备）`:`首次原文：${r.rawText}`}));
      const label=element('label',{for:'edit-record-text',text:'修订文字'}),editor=element('textarea',{id:'edit-record-text',rows:'3',maxlength:'1000'});editor.value=r.editedText??r.rawText;
      const save=action('保存修订','save-edit',()=>{if(!editor.value.trim()){editor.setCustomValidity('请填写观察内容');editor.reportValidity();return;}d.submit(()=>controller.edit(r.id,editor.value,r.version),()=>{cardFeedback.show(r.id);announce('修订已保留，需要重新核对分析。');});});editor.addEventListener('input',()=>editor.setCustomValidity(''));
      if(r.canEdit!==false)more.append(label,editor,save);if(r.history.length)more.append(element('p',{className:'fusion-caption',text:r.history.join('；')}));body.append(more);d.append(body);
      const foot=element('footer',{className:'fusion-dialog-foot'});
      if(r.status==='ready'&&r.judgments.length&&r.canReview!==false){const allContext=r.judgments.every(j=>j.use==='context_only');const confirm=action(allContext?'保留情境关联':`确认本条 ${r.judgments.length} 项判断`,'confirm-record',()=>d.submit(()=>controller.review(r.id,r.revision,choices),()=>{cardFeedback.show(r.id);announce(allContext?'已保留情境关联，未计作评价证据。':demo?'已保存教师确认（模拟）。':'教师确认已保存。');}),true);foot.append(element('p',{text:allContext?'保留已涉及的事实，不评价坚持表现。':'确认仅针对本条，不表示整项指标证据充分。'}),confirm);}
      else if(r.status==='failed')foot.append(action('重试分析','retry-detail',()=>d.submit(()=>controller.retry(r.id)),true));
      else foot.append(action('返回继续观察','return-record',()=>{d.close();navigate('observe');},true));d.append(foot);
    });
  }
  function status(r){if(r.revoked)return '已撤销';if(!demo)return r.statusText||'原文已保存 · 等待同步';if(r.status==='saving')return '正在模拟保存';if(r.status==='transcribing')return '正在模拟转写';if(r.status==='analyzing')return '分析中 · 可继续记录';if(r.status==='failed')return '分析未完成';if(r.status==='needs_subject')return '对象待确认';if(r.status==='needs_review')return '已修订 · 待重新核对';if(r.judgments.every(j=>j.use==='context_only'))return r.judgments.every(j=>j.accepted)?'情境关联已确认':'已涉及 · 暂不能评价';return r.judgments.every(j=>j.accepted)?'教师已确认':'候选关联 · 待确认';}
  function endClass(trigger){
    if(busy()||state.ended)return;
    modal(trigger,'结束本次观察',d=>{
      const body=element('div',{className:'fusion-dialog-body'});body.append(element('p',{text:'结束后回到工作台。本课记录与分析仍可查看，不能继续录入。'}));
      const pending=state.records.some(r=>['saving','transcribing'].includes(r.status))||!!state.endReason;
      if(pending)body.append(element('p',{text:state.endReason||'有记录正在转写，请等待成卡后再结束。',role:'status'}));
      const foot=element('footer',{className:'fusion-dialog-foot'}),yes=action('确认结束观察','confirm-finish',()=>d.submit(()=>controller.end(),()=>onEnd?.()),true);yes.disabled=pending;
      foot.append(yes,action('继续观察','cancel-finish',()=>d.close()));d.append(body,foot);
    });
  }
  function render(){if(destroyed)return;
    const visible=state.records.filter(r=>!r.revoked),revoked=state.records.filter(r=>r.revoked),pending=visible.filter(r=>['saving','analyzing','transcribing'].includes(r.status)).length;
    root.dataset.view='observe';root.classList.toggle('is-ended',!!state.ended);original.element.hidden=false;list.hidden=true;
    title.textContent=state.classTitle;meta.textContent=state.observer+' / 观察对象 '+state.subject;
    eyebrow.textContent=state.ended?'课堂已结束':'课堂进行中';finish.hidden=!!state.ended;
    listTitle.textContent='观察与分析';count.textContent=visible.length+' 条记录'+(pending?' · '+pending+' 条处理中':'');
    guideTitle.textContent=state.ended?'本次观察已结束':visible.length?'继续观察，分析就在这张卡片里':'从一条真实发生的事开始';
    guideText.textContent=state.ended?'点卡片右上角三个点，继续核对分析。':'说清谁做了什么；卡片右上角三个点可查看、确认分析。';
    steps.querySelector('li')?.classList.add('is-current');
    recovery.hidden=!revoked.length;recoverySummary.textContent='已撤销 '+revoked.length+' 条';recoveryList.replaceChildren();
    for(const r of revoked){const b=action('恢复第 '+r.sequence+' 条 · '+(r.subject||'对象待确认'),'restore-'+r.id,async button=>{button.disabled=true;recoveryFeedback.textContent='';const menu=recovery.closest('[data-testid="fusion-dialog"]');try{const result=await controller.restore(r.id);if(result?.error)throw Error(result.error);cardFeedback.show(r.id);announce('已恢复第 '+r.sequence+' 条记录。');if(!button.isConnected)(recovery.hidden?menu?.querySelector('[data-testid="detail-close"]'):recoverySummary)?.focus({preventScroll:true});}catch(e){recoveryFeedback.textContent=e.message||'恢复未完成，请重试。';announce(recoveryFeedback.textContent);}finally{if(button.isConnected)button.disabled=r.canEdit===false;}});b.disabled=r.canEdit===false;recoveryList.append(b);}
    decorate();
  }
  const unsubscribe=controller.subscribe(next=>{state=next;render();});
  if(demo)recorder.setPrepared();
  else if(controller.observation.snapshot().microphonePrepared&&controller.observation.capture.adoptPrepared?.())recorder.setPrepared();
  // Initial cards are created before observer subscription.
  original.element.append(document.createComment('analysis-decoration-ready'));
  let interacted=false;const touch=()=>{interacted=true;};root.addEventListener('pointerdown',touch,{once:true});root.addEventListener('keydown',touch,{once:true});
  const initialScroll=setTimeout(()=>{const records=original.element.querySelector('.obs-records');if(!destroyed&&!interacted&&records)records.scrollTop=0;},320);
  return {element:root,recorder,navigate,refreshInterview:()=>decorate(),canReset:()=>!dialog&&!interview?.isOpen()&&!['starting','recording','saving'].includes(recordPhase),destroy(){destroyed=true;void interview?.destroy();recovery.ontoggle=null;clearTimeout(initialScroll);cue?.destroy();dialog?.destroy();cardFeedback.destroy();press.destroy();animationObserver?.disconnect();unsubscribe();original.destroy();}};
}
