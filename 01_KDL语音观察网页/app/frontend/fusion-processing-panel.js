import { element } from './components.js';
import { action } from './m021-dialog.js';
import { createFusionDialog, enableFusionPress } from './fusion-motion.js';
import { openFusionRecordDetail } from './fusion-record-detail.js';
import { processingStages } from '../fusion/processing-progress.mjs';
import { recordNumber } from '../fusion/record-grammar.mjs';

const finished = new Set(['reviewed', 'no_candidates']);
const stageLabels = Object.fromEntries(processingStages.map(s => [s.id, s.label]));

// Keep the progress list as the return destination when opening a record.
export function openFusionProcessing({ controller, trigger, shell, onClose = () => {}, onViewRecords }) {
  let active, unsubscribe, disposed = false, filter = 'pending', scrollTop = 0;
  function show() {
    if (disposed) return;
    let navigating = false, lastContents = '', render, progressBody;
    active = createFusionDialog({ shell, trigger, title: '课堂处理进度', bounded: true,
      testId: 'processing-dialog', closeTestId: 'processing-close',
      onClose() { unsubscribe?.(); unsubscribe = null; if (!navigating) { disposed = true; onClose(); } },
      build(dialog) {
        const body = element('div', { className: 'fusion-review-body fusion-processing-body' });
        progressBody = body;
        const summary = element('p', { testId: 'processing-summary' });
        const connection = element('p', { className: 'fusion-caption', testId: 'processing-connection' });
        const counts = element('div', { className: 'fusion-processing-counts' });
        const tabs = element('nav', { className: 'fusion-processing-tabs', 'aria-label': '处理状态筛选' });
        for (const [id, label] of [['pending', '待处理'], ['done', '已处理'], ['all', '全部']]) {
          const button = action(label, 'processing-filter-' + id, () => { filter = id; scrollTop = 0; render(controller.snapshot()); });
          button.dataset.progressFilter = id;
          tabs.append(button);
        }
        const list = element('div', { className: 'fusion-processing-list', testId: 'processing-list' });
        const note = element('p', { className: 'fusion-caption', text: '按拆分后的记录统计；处理完成不代表证据充分或学生达标。' });
        body.append(summary, connection, counts, tabs, list, note);
        dialog.append(body);
        render = state => {
          const p = state.progress;
          if (!p) { summary.textContent = '课堂状态正在加载'; return; }
          const stamp = p.lastSyncedAt ? new Date(p.lastSyncedAt).toLocaleTimeString('zh-CN', {hour12:false}) : '';
          connection.textContent = p.syncState === 'current' ? `最近同步 ${stamp}`
            : p.syncState === 'unavailable' ? `同步暂不可用${stamp ? ' · 最近同步 ' + stamp : ''}，以下为已有状态`
            : '正在同步课堂状态';
          const signature = JSON.stringify([filter, p.sourceCount, p.derivedCount, p.total, p.analyzed, p.counts, p.rows]);
          if (signature === lastContents) return;
          lastContents = signature;
          const focusId = document.activeElement?.dataset.progressRecord;
          summary.textContent = `${p.sourceCount} 条原始记录 · 当前 ${p.total} 条处理项 · 已分析 ${p.analyzed} 条`;
          counts.replaceChildren(...processingStages.filter(s => p.counts[s.id]).map(s => element('span', {
            text: `${s.label} ${p.counts[s.id]}`, 'data-progress-count': s.id,
          })));
          for (const button of tabs.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.progressFilter === filter));
          const rows = p.rows.filter(r => filter === 'all' || finished.has(r.stage) === (filter === 'done'));
          list.replaceChildren();
          for (const row of rows) {
            const button = action('', 'processing-record-' + row.id, () => {
              if (row.canOpen && !controller.snapshot().records.some(r => r.id === row.id)) {
                render(controller.snapshot()); return;
              }
              scrollTop = body.scrollTop; navigating = true;
              dialog.close(() => {
                if (disposed) return;
                if (!row.canOpen) { disposed = true; onClose(); onViewRecords?.(); return; }
                active = openFusionRecordDetail({ controller, id: row.id, trigger, shell, backToOrigin: true, onClose: () => show() });
              });
            });
            button.dataset.progressRecord = row.id;
            button.className = 'fusion-processing-record';
            button.setAttribute('aria-label', `${recordNumber(row.sequence)} · ${stageLabels[row.stage]} · 打开记录`);
            button.append(element('strong', { text: `${recordNumber(row.sequence)} · ${stageLabels[row.stage]}` }),
              element('span', { text: row.text || row.reason }),
              element('small', { text: row.canOpen ? `${row.subjectNames.join('、') || '对象待确认'} · 打开记录` : '打开课堂记录处理' }));
            if (row.canOpen && ['blocked','needs_subject','awaiting_sync'].includes(row.stage)) button.append(element('small', {text:row.reason}));
            enableFusionPress(button); list.append(button);
          }
          if (!rows.length) list.append(element('p', { className: 'fusion-caption', text: p.total === 0
            ? '本课还没有记录。' : filter === 'pending' ? '当前没有待处理项。' : filter === 'done' ? '暂时没有已处理项。' : '暂无记录。' }));
          if (focusId) [...list.querySelectorAll('button')].find(b => b.dataset.progressRecord === focusId)?.focus({preventScroll:true});
          dialog.layout();
        };
        render(controller.snapshot());
      },
    });
    active.node.classList.add('fusion-bounded-review', 'fusion-processing-dialog');
    unsubscribe = controller.subscribe(render);
    requestAnimationFrame(() => { if (!disposed && progressBody.isConnected) progressBody.scrollTop = scrollTop; });
  }
  show();
  return { close: () => active?.close(), destroy() { disposed = true; unsubscribe?.(); active?.destroy(); } };
}
