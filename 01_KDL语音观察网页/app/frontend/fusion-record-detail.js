import { recordChecksPanel } from './fusion-record-checks.js';
import { recordNumber } from '../fusion/record-grammar.mjs';
import { element } from './components.js';
import { action, glyph } from './m021-dialog.js';
import { createFusionDialog, enableFusionPress } from './fusion-motion.js';
import { createDirectionSlider } from './fusion-card-direction.js';

function appendModelAnswers(container, answers) {
  for (const row of answers || []) {
    const text = `${row.label}${row.different ? ' · 有差异' : ''}：${row.answers.map(a => `${a.provider}：${a.text}`).join('；')}`;
    container.append(element('p', { className: 'fusion-caption', text }));
  }
}

// One modal owns the complete parent/child review journey. Navigation replaces
// its contents without closing the surface or restoring focus to the page.
export function openFusionRecordDetail(options) {
  let dialog, api, viewport, active, currentId, disposed=false, transition=[];
  const positions=new Map();
  const preference=matchMedia('(prefers-reduced-motion: reduce)');
  function settle(){
    for(const animation of transition)animation.cancel();transition=[];
    for(const page of viewport?.children||[])if(page!==active?.page)page.remove();
    if(active){active.page.inert=false;active.page.removeAttribute('aria-hidden');}
  }
  function cleanup(){settle();active?.dispose();window.removeEventListener('resize',settle);preference.removeEventListener('change',settle);}
  function show(id,direction=1){
    if(disposed)return;
    const state=options.controller.snapshot(),record=state.records.find(r=>r.id===id)??state.sourceRecords?.find(r=>r.id===id);
    if(!record)return;
    settle();
    const previous=active;
    if(previous){api.clearPress();positions.set(currentId,previous.page.querySelector('.fusion-review-body').scrollTop);previous.dispose();previous.page.inert=true;previous.page.setAttribute('aria-hidden','true');
      for(const control of previous.page.querySelectorAll('button,a,input,select,textarea,[role="button"]'))control.style.visibility='hidden';}
    currentId=id;
    api.head.querySelector('h2').textContent=recordNumber(record.sequence)+(record.isDerived?' · 拆分记录':'');
    api.head.querySelector('[data-testid="revoke-record"]')?.remove();
    api.clearError();
    const page=element('div',{className:'fusion-record-page','data-record-id':id});
    const dispose=renderRecordDetail({...options,id,state,record}, {...api,append:(...nodes)=>page.append(...nodes)},show);
    active={page,dispose};viewport.append(page);
    page.querySelector('.fusion-review-body').scrollTop=positions.get(id)||0;
    for(const button of page.querySelectorAll('button:not([role="slider"])'))enableFusionPress(button);
    if(!previous)return;
    api.head.querySelector('h2').focus({preventScroll:true});
    if(preference.matches){previous.page.remove();return;}
    page.inert=true;
    const timing={duration:220,easing:'cubic-bezier(.22,.7,.3,1)',fill:'both'};
    const outgoing=previous.page.animate([{transform:'translateX(0)'},{transform:'translateX('+(-direction*100)+'%)'}],timing);
    const incoming=page.animate([{transform:'translateX('+(direction*100)+'%)'},{transform:'translateX(0)'}],timing);
    transition=[outgoing,incoming];
    Promise.all(transition.map(a=>a.finished)).then(()=>{if(!disposed&&active?.page===page)settle();}).catch(()=>{});
  }
  dialog=createFusionDialog({shell:options.shell,trigger:options.trigger,title:'记录复核',bounded:true,
    onClose(){if(disposed)return;disposed=true;cleanup();options.onClose?.();},
    build(d){api=d;viewport=element('div',{className:'fusion-record-pages'});d.append(viewport);show(options.id);}
  });
  dialog.node.classList.add('fusion-bounded-review');
  window.addEventListener('resize',settle);preference.addEventListener('change',settle);
  return {node:dialog.node,close:()=>dialog.close(),destroy(){if(disposed)return;disposed=true;cleanup();dialog.destroy();}};
}

function renderRecordDetail({controller,id,state,record,onSaved=()=>{},backToOrigin=false},d,navigate) {
  const sliders=[];
      if (record.canEdit !== false) {
        const remove = action('', 'revoke-record', () => d.submit(() => controller.revoke(id, record.version), onSaved));
        remove.append(glyph('trash')); remove.setAttribute('aria-label', '撤销本条观察');
        remove.classList.add('m021-revoke-current'); d.head.prepend(remove);
      }
      const body = element('div', { className: 'fusion-dialog-body fusion-review-body' });
      if (backToOrigin && !record.isDerived) body.append(action('← 返回上一级','review-back',()=>d.close()));
      if (record.scopeNote) body.append(element('p', { className: 'fusion-caption', testId: 'analysis-scope', text: record.scopeNote }));
      if(record.grammar && controller.split) body.append(recordChecksPanel({record,subjects:state.subjects || [],controller,dialog:d,onSaved}));
      if(record.isDerived) body.append(element('p',{className:'fusion-caption',text:`来源：${recordNumber(record.parentSequence)} · 原始录音与首次转写保留在原记录中。`}),
        action('查看原始记录','open-parent-record',()=>navigate(record.parentId, -1)));
      if(record.children?.length) {
        for(const child of record.children) {
          const section=element('section',{className:'fusion-split-unit'});
          section.append(element('strong',{text:recordNumber(child.sequence)}),element('p',{text:child.rawText}),
            action('复核这条记录','review-child-'+child.id,()=>navigate(child.id)));
          body.append(section);
        }
      }
      const judgments = record.children?.length ? [] : record.judgments;
      const choices = {};
      for (const j of judgments) {
        const section = element('section', { className: 'fusion-judgment', testId: `judgment-${j.id}` });
        const field = element('label', { className: 'fusion-subject-field', text: '对象' });
        const select = element('select', { testId: `subject-${j.id}`, 'aria-label': `${j.title} · 对象` });
        select.append(element('option', { value: '', text: '待确认对象' }));
        for (const subject of state.subjects || []) select.append(element('option', { value: subject.id, text: subject.name }));
        select.value = j.subjectId || ''; select.disabled = record.canReview === false;
        choices[j.id] = { direction: j.direction, subjectId: select.value || null };
        select.addEventListener('change', () => { choices[j.id].subjectId = select.value || null; });
        field.append(select);
        section.append(field, element('h3', { text: `${j.code} · ${j.title}` }),
          element('p', { className: 'fusion-caption', text: j.reason || '模型候选判断，请结合原文确认。' }));
        if (j.differenceText && !j.reason?.includes(j.differenceText)) section.append(element('p', {
          className: 'fusion-caption', testId: `model-differences-${j.id}`, text: `模型差异：${j.differenceText}。`,
        }));
        if (j.modelAnswers?.length) {
          const comparison = element('details', { className: 'fusion-source-tools', testId: `model-answers-${j.id}` });
          comparison.append(element('summary', { text: '查看各题的模型回答' }));
          appendModelAnswers(comparison, j.modelAnswers); section.append(comparison);
        }
        const slider = createDirectionSlider({ id: `direction-${j.id}`, value: j.direction, title: j.title,
          onChange(value) { choices[j.id].direction = value; } });
        slider.inert = record.canReview === false; sliders.push(slider); section.append(slider);
        if (j.providers?.length) section.append(element('p', { className: 'fusion-caption', text: j.providers.join(' · ') + (j.accepted ? ' · 教师已确认' : ' · 待教师复核') }));
        body.append(section);
      }
      if (!judgments.length) body.append(element('p', { role: 'status', testId: 'analysis-status', text: record.statusText || '原文已保存，等待分析结果。' }));
      if (!record.children?.length && record.modelDiagnostics?.length) {
        const diagnostics = element('details', { className: 'fusion-source-tools', testId: 'model-diagnostics' });
        const count = record.modelDiagnostics.length, differences = record.modelDiagnostics.filter(j => j.hasDifferences).length;
        diagnostics.append(element('summary', { text: `另有 ${count} 项模型回答未列为相关指标${differences ? `，其中 ${differences} 项存在差异` : ''}` }),
          element('p', { className: 'fusion-caption', text: '以下回答供核对，无须逐项确认。模型回答有差异不等于观察已涉及该指标；涉及分数尚无校准阈值。' }));
        for (const j of record.modelDiagnostics) {
          const item = element('details', { className: 'fusion-source-tools', testId: `diagnostic-${j.id}` });
          item.append(element('summary', { text: `${j.code} · ${j.title}${j.hasDifferences ? ' · 有差异' : ''}` }),
            element('p', { className: 'fusion-caption', text: j.reason }));
          appendModelAnswers(item, j.answers);
          if (j.accepted) item.append(element('p', { className: 'fusion-caption', text: `此前教师确认已保留${j.teacherDirection ? `：${j.teacherDirection}` : ''}。` }));
          diagnostics.append(item);
        }
        body.append(diagnostics);
      }
      const original = element('details', { className: 'fusion-source-tools' });
      original.append(element('summary', { text: '原文与记录' }),
        element('p', { text: record.isDerived ? `拆分内容：${record.rawText}` : `首次原文：${record.rawText || '尚未转写'}` }));
      if (record.editedText) original.append(element('p', { text: `当前修订：${record.editedText}` }));
      if (record.history.length) original.append(element('p', { text: record.history.join('；') }));
      if (record.canEdit !== false && record.rawText) {
        const editor = element('textarea', { id: 'edit-record-text', rows: '3', maxlength: '1000', 'aria-label': '修订文字' });
        editor.value = record.editedText ?? record.rawText;
        original.append(editor, action('保存修订', 'save-edit', () => d.submit(() => {
          if (!editor.value.trim()) return { error: '请输入观察内容。' };
          return controller.edit(id, editor.value, record.version);
        }, onSaved)));
      }
      body.append(original); d.append(body);
      const footer = element('footer', { className: 'fusion-dialog-foot' });
      if (judgments.length && record.canReview !== false) footer.append(action('确认判断', 'confirm-record', () => d.submit(async () => {
        if (Object.values(choices).some(c => !c.subjectId)) return { error: '请分别确认每项指标对应的对象。' };
        return controller.review(id, record.revision, choices);
      }, onSaved), true));
      else footer.append(action('返回观察', 'return-record', () => d.close(), true));
      d.append(footer);
  return ()=>sliders.forEach(s=>s.dispose?.());
}
