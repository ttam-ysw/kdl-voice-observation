import { element } from './components.js';
import { action } from './m021-dialog.js';
import { createFusionDialog } from './fusion-motion.js';
import { openFusionRecordDetail } from './fusion-record-detail.js';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { coverageLabels } from '../fusion/evidence-coverage.mjs';
import { opportunityFor, opportunityLabels } from '../fusion/observation-guidance.mjs';
import { recordNumber } from '../fusion/record-grammar.mjs';

const p = text => element('p', { text, className: 'fusion-caption' });
function select(id, label, options, value, change) {
  const wrap = element('label', { className: 'coverage-field', text: label });
  const node = element('select', { testId: id });
  for (const [key, text] of options) node.append(element('option', { value: key, text }));
  node.value = value; if (change) node.addEventListener('change', () => change(node.value));
  wrap.append(node); return { wrap, node };
}
function reasonField(id, label, value = '') {
  const wrap = element('label', { className: 'coverage-field', text: label });
  const node = element('textarea', { rows: '2', maxlength: '500', testId: id });
  node.value = value; wrap.append(node); return { wrap, node };
}

export function openFusionCoverage({ controller, trigger, shell, onClose = () => {}, onObserve }) {
  let active, unsubscribe, disposed = false, cellKey = null, filter = 'all';
  let subjectId = controller.snapshot().subjects[0]?.id || '', scroll = 0;
  function show() {
    if (disposed) return;
    let navigating = false, signature = '', rendered, editing = false, saving = false, render, body;
    active = createFusionDialog({ shell, trigger, title: '观察回顾', bounded: true,
      testId: 'coverage-dialog', closeTestId: 'coverage-close',
      onClose() { unsubscribe?.(); unsubscribe = null; if (!navigating) { disposed = true; onClose(); } },
      build(dialog) {
        const back = action('返回', 'coverage-back', () => { cellKey = null; editing = false; signature = ''; scroll = 0; render(controller.snapshot()); });
        back.classList.add('coverage-back'); dialog.head.prepend(back);
        const error = element('p', { className: 'coverage-error', role: 'alert', testId: 'coverage-error', hidden: '' });
        body = element('div', { className: 'fusion-review-body fusion-coverage-body' });
        dialog.append(error, body);
        body.addEventListener('input', () => { editing = true; });
        async function save(command, after) {
          if (saving) return;
          saving = true; error.hidden = true; body.inert = true;
          try {
            await controller.updateGuidance({ ...command, expectedRevision: rendered.guidanceState.revision });
            editing = false; signature = ''; if (after) after();
          } catch (e) { error.textContent = e.message; error.hidden = false; }
          finally { saving = false; body.inert = false;
            // Preserve typed reasons on a conflict; a retry must use the new
            // settings revision, while evidence-basis validation stays strict.
            rendered = { ...rendered, guidanceState: controller.snapshot().guidanceState };
            if (!editing) render(controller.snapshot()); dialog.layout(); }
        }
        function navigate(next) { editing = false; cellKey = next; signature = ''; scroll = 0; body.scrollTop = 0; render(controller.snapshot()); }
        function openRecord(id) {
          if (!controller.snapshot().records.some(r => r.id === id)) { signature = ''; render(controller.snapshot()); return; }
          scroll = body.scrollTop; navigating = true;
          dialog.close(() => { if (!disposed) active = openFusionRecordDetail({ controller, id, trigger, shell,
            backToOrigin: true, onClose: show }); });
        }
        function cellView(state, cell, writable) {
          const indicator = guidanceCatalog.indicators.find(i => i.id === cell.code);
          body.append(element('h3', { text: `${cell.subjectName} · ${cell.code} ${cell.name}` }),
            element('strong', { text: cell.label, className: 'coverage-state', 'data-coverage-state': cell.state }),
            p(`相关原始记录 ${cell.relatedCount} 条 · 仅情境 ${cell.contextCount} 条`),
            p(`待确认可评价判断 ${cell.candidateCount} 项 · 已确认可评价判断 ${cell.confirmedCount} 项`));
          if (!cell.supported) body.append(p('本课规则尚未检查此指标，不能据此认定没有相关观察。'));
          if (cell.uncertain) body.append(p('部分记录或同步状态尚待确认，覆盖可能继续更新。'));
          if (cell.staleSufficiency) body.append(element('p', { className: 'coverage-warning', text: '原充分依据已变化，充分标记已失效。请重新核对当前证据。', testId: 'coverage-stale' }));
          const records = element('div', { className: 'coverage-sources' });
          for (const item of cell.evidence) {
            const label = item.confirmed ? '可评价 · 已确认' : item.use === 'context_only' ? '仅保留情境关联'
              : item.accepted ? '已确认关联 · 暂不能评价' : '候选关联 · 待复核';
            const row = action('', 'coverage-source-' + item.id, () => openRecord(item.recordId));
            row.classList.add('coverage-row'); row.append(element('strong', { text: `${recordNumber(item.sequence)} · ${label}` }),
              element('span', { text: item.quote }), element('small', { text: '查看原文与复核 →' })); records.append(row);
          }
          body.append(records);
          if (!cell.evidence.length) body.append(p('当前没有可显示的相关来源。'));
          const opportunity = opportunityFor(state.guidanceState, cell.subjectId, cell.code);
          const opportunitySection = element('details', { className: 'coverage-disclosure' });
          opportunitySection.append(element('summary', { text: `观察机会 · ${opportunityLabels[opportunity.status]}` }),
            p(indicator.reminderNote));
          if (cell.restrictedBasis.length) opportunitySection.append(p('已有记录提示外因可能限制评价。请核对目前条件；未重新确认机会前，不催促补录。'));
          const status = select('opportunity-status', '此对象在当前阶段的机会', Object.entries(opportunityLabels), opportunity.status);
          const why = reasonField('opportunity-reason', '适用条件与机会依据 / 暂不观察的原因', opportunity.reason);
          const apply = action('保存机会状态', 'save-opportunity', () => save({ type: 'opportunity', subjectId: cell.subjectId,
            code: cell.code, status: status.node.value, reason: why.node.value, checkedRestrictions: cell.restrictedBasis }));
          apply.disabled = !writable || !state.guidanceState.phase || state.ended;
          opportunitySection.append(p('“当前有机会”表示已核对该指标适用于本课，并且此对象现在有相应事件或活动可观察。'), status.wrap, why.wrap, apply);
          if (!state.guidanceState.phase) opportunitySection.append(p('请在录音页选择当前活动。'));
          body.append(opportunitySection);
          const suff = element('details', { className: 'coverage-disclosure' });
          suff.append(element('summary', { text: '本课证据充分判定' }), p('范围：本课堂、此对象、此指标。条数不会自动决定充分，也不代表学生达标。'));
          if (cell.sufficiency) suff.append(p(`此前确认理由：${cell.sufficiency.reason}`));
          const reason = reasonField('sufficiency-reason', '为何当前证据已足够支持本课判断');
          const confirm = action('确认本课证据充分', 'confirm-sufficient', () => save({ type: 'sufficient', subjectId: cell.subjectId,
            code: cell.code, basis: cell.basis, reason: reason.node.value }));
          confirm.disabled = !writable || !cell.canConfirm;
          suff.append(reason.wrap, confirm);
          if (!cell.canConfirm) suff.append(p('先在来源记录中确认可评价判断，并同步最新状态。情境关联不作为充分依据。'));
          if (cell.sufficiency) { const cancel = action('取消充分标记', 'clear-sufficient', () => save({ type: 'clearSufficient', subjectId: cell.subjectId, code: cell.code })); cancel.disabled = !writable; suff.append(cancel); }
          body.append(suff);
        }
        function overview(state, writable) {
          const chosen = select('coverage-subject', '观察对象', state.subjects.map(s => [s.id, s.name]), subjectId,
            value => { subjectId = value; navigate(null); });
          const selected = state.coverage.cells.filter(c => c.subjectId === subjectId);
          const filters = [['all', '全部指标'], ['focus', '本课关注'], ['pending', '待确认 / 待复核'],
            ...Object.entries(coverageLabels)];
          const choice = select('coverage-filter', '查看范围', filters, filter, value => { filter = value; navigate(null); });
          const fields = element('div', { className: 'coverage-selectors' }); fields.append(chosen.wrap, choice.wrap); body.append(fields);
          const counts = element('div', { className: 'coverage-counts' });
          for (const [code, label] of Object.entries(coverageLabels)) counts.append(element('span', { text:
            `${label} ${selected.filter(c => c.state === code && !(code === 'NO_RELATED_RECORD' && c.uncertain)).length}` }));
          body.append(counts, p('每项可追溯原文。相关记录、可评价证据和充分判定分别计算。'));
          const cells = selected.filter(c => filter === 'all' || filter === 'focus' && state.guidanceState.focus.includes(c.code)
            || filter === 'pending' && (c.uncertain || c.needsReview) || c.state === filter && !(filter === 'NO_RELATED_RECORD' && c.uncertain));
          for (const cell of cells) {
            const row = action('', 'coverage-cell-' + cell.code, () => navigate(cell.key)); row.classList.add('coverage-row');
            row.dataset.coverageState = cell.state;
            row.append(element('strong', { text: `${cell.code} · ${cell.name}` }), element('span', { text: cell.label }),
              element('small', { text: `相关 ${cell.relatedCount} 条 · 可评价 ${cell.confirmedCount} 项${cell.needsReview ? ' · 待复核' : ''}${cell.staleSufficiency ? ' · 充分已失效' : ''}` })); body.append(row);
          }
          if (!cells.length) body.append(p('此范围暂无指标。'));
          recallSettings(state, writable);
        }
        function recallSettings(state, writable) {
          const settings = state.guidanceState;
          const focus = element('details', { className: 'coverage-disclosure' }); focus.append(element('summary', { text: `本课关注 · ${settings.focus.length ? settings.focus.length + '项' : '全部指标'}` }));
          const options = element('div', { className: 'coverage-focus-options' });
          for (const indicator of guidanceCatalog.indicators) {
            const label = element('label'), input = element('input', { type: 'checkbox', value: indicator.id, testId: 'guidance-focus-' + indicator.id }); input.checked = settings.focus.includes(indicator.id);
            label.append(input, document.createTextNode(`${indicator.id} ${indicator.name}`)); options.append(label);
          }
          const focusSave = action('保存关注项', 'guidance-focus-save', () => save({ type: 'focus', codes: [...options.querySelectorAll('input:checked')].map(n => n.value) })); focusSave.disabled = !writable;
          focus.append(p('未选择时查看全部；关注项只影响提醒和筛选，已有证据一直保留。'), options, focusSave); body.append(focus);
          const history = element('details', { className: 'coverage-disclosure' }); history.append(element('summary', { text: '阶段历史' }));
          for (const h of settings.history.filter(h => ['phase', 'pause'].includes(h.type)).slice().reverse()) history.append(p(
            `${new Date(h.at).toLocaleTimeString('zh-CN', {hour12:false})} · 第${h.round}轮 · ${guidanceCatalog.phases.find(p => p.id === h.phase)?.name || '未选阶段'}${h.type === 'pause' ? h.detail.paused ? ' · 暂停提醒' : ' · 恢复提醒' : ''}`));
          body.append(history);
        }
        render = state => {
          if (!body.isConnected && disposed || saving || editing) return;
          const nextSignature = JSON.stringify([cellKey, subjectId, filter, state.coverage, state.guidance, state.guidanceState.revision, state.guidanceError, state.ended, state.role]);
          if (nextSignature === signature) return;
          signature = nextSignature; rendered = state;
          const oldScroll = body.scrollTop, focusId = document.activeElement?.dataset.testid;
          body.replaceChildren(); back.hidden = !cellKey;
          const writable = state.role === 'teacher' && state.guidanceAvailable;
          if (!state.guidanceAvailable) body.append(p(state.guidanceError || '本机设置暂不可用，可以查看已有证据并继续原有记录。'));
          if (!state.coverage.syncCurrent) body.append(p('同步尚未完成，以下为当前已保存状态。'));
          const cell = state.coverage.cells.find(c => c.key === cellKey);
          if (cell) cellView(state, cell, writable);
          else overview(state, writable);
          body.append(p('阶段、机会和充分标记保存在当前设备的本课中。'));
          body.scrollTop = oldScroll;
          if (focusId) [...body.querySelectorAll('[data-testid]')].find(n => n.dataset.testid === focusId)?.focus({preventScroll:true});
          dialog.layout();
        };
        render(controller.snapshot());
      },
    });
    active.node.classList.add('fusion-bounded-review', 'fusion-coverage-dialog');
    unsubscribe = controller.subscribe(render);
    requestAnimationFrame(() => { if (!disposed && body.isConnected) body.scrollTop = scroll; });
  }
  show();
  return { close: () => active?.close(), destroy() { disposed = true; unsubscribe?.(); active?.destroy(); } };
}
