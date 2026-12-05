import { element } from './components.js';
import { action } from './m021-dialog.js';
import { grammarKinds, recordNumber } from '../fusion/record-grammar.mjs';

export function recordChecksPanel({ record, subjects, controller, dialog, onSaved }) {
  const panel = element('details', { className: 'fusion-source-tools', testId: 'record-checks' });
  panel.open = false;
  panel.append(element('summary', { text: '记录检查与拆分' }));
  const fields = {};
  const saved = record.split && !record.split.stale ? record.split : record.grammar;
  for (const [key,label] of [['missingSubject','缺少观察对象'],['suspectedAsrError','疑似语音识别错误'],['multipleSubjects','包含多个观察对象']]) {
    const wrap = element('label', { className: 'fusion-check-field' });
    const input = element('input', { type: 'checkbox', testId: 'check-'+key });
    input.checked = !!saved?.checks?.[key]; input.disabled = record.canReview === false;
    fields[key] = input; wrap.append(input, document.createTextNode(label)); panel.append(wrap);
  }
  panel.append(element('p', { className: 'fusion-caption', text: record.split && !record.split.stale && record.split.automatic === false && !record.split.units.length ? '已保留原记录；当前原文不会再次自动拆分。' : record.grammar?.note || '请结合原文核对。' }),
    element('p', { className: 'fusion-caption', text: '检查只作提示，不自动纠错。疑似识别错误请在下方“原文与记录”修订。' }));
  if (record.split?.stale) panel.append(element('p', { role: 'status', text: '原文已更新，旧拆分已失效，请重新核对。' }));
  const kind = element('select', { 'aria-label': '语法结构', testId: 'split-kind' });
  for (const [value,text] of Object.entries(grammarKinds)) kind.append(element('option', { value,text }));
  kind.value = saved?.kind || 'independent_clauses'; kind.disabled = record.canReview === false; panel.append(kind);
  const list = element('div', { className: 'fusion-split-units' }), inputs = [];
  function add(unit = {}) {
    if (inputs.length >= 10) return;
    const row = element('section', { className: 'fusion-split-unit' });
    const label = element('strong');
    const select = element('select', { 'aria-label': '拆分记录对象' });
    select.append(element('option', { value: '', text: '选择对象' }));
    for (const s of subjects) select.append(element('option', { value:s.id,text:s.name }));
    select.value = unit.subjectId || '';
    const text = element('textarea', { rows: '3', maxlength:'1000', 'aria-label':'拆分记录内容' }); text.value=unit.text || '';
    select.disabled = text.disabled = record.canReview === false;
    const value = {select,text,row,label}; inputs.push(value);
    row.append(label, select, text);
    if (record.canReview !== false) row.append(action('移除', 'remove-split-unit', () => { inputs.splice(inputs.indexOf(value),1); row.remove(); number(); dialog.layout(); }));
    list.append(row); number();
  }
  function number() { inputs.forEach((r,i) => r.label.textContent = recordNumber(record.sequence)+'-'+(i+1)); }
  for (const unit of saved?.units || []) add(unit);
  panel.append(list);
  if (record.canReview !== false) {
    panel.append(action('添加拆分条目','add-split-unit',()=>{add();dialog.layout();}),
      action('保存检查与拆分','save-split',()=>dialog.submit(async()=>{
        if (inputs.length === 1) return {error:'拆分至少需要两条；不拆分时请移除所有条目。'};
        if (inputs.some(r=>!r.select.value || !r.text.value.trim())) return {error:'请为每条拆分记录填写对象和内容。'};
        if (inputs.length && new Set(inputs.map(r=>r.select.value)).size < 2) return {error:'这里用于多个观察对象的拆分，请核对各条对象。'};
        return controller.split(record.id, record.version, { expectedEventId:record.eventId,
          expectedVersion:record.split?.version || 0, kind:kind.value,
          units:inputs.map(r=>({subjectId:r.select.value,text:r.text.value.trim()})),
          checks:Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,input.checked])) });
      },onSaved)));
    if (record.children?.length) panel.append(action('取消拆分，保留原记录','cancel-split',()=>dialog.submit(()=>controller.split(record.id,record.version,{
      expectedEventId:record.eventId,expectedVersion:record.split?.version || 0,kind:kind.value,units:[],
      checks:Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,input.checked]))}),onSaved)));
  }
  panel.append(element('p', {className:'fusion-caption',text:'明确的多个主体会自动拆分并匹配；不合适可取消或调整。原始录音和首次转写保留，导出时原记录不重复计数。'}));
  return panel;
}
