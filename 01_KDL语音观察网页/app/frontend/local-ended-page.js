import { element, createBrand } from './components.js';

/** Same ended-page visual components; only confirmed local session facts are shown. */
export function createLocalEndedPage({ session, onNewClass, statusText = '已保存在此浏览器中，刷新或关闭后重开仍可查看。' }) {
  const root = element('section', { className: 'export-shell', testId: 'export-page', 'aria-label': '已结束课堂', 'data-session-id': session.id });
  const ended = element('div', { className: 'export-ended' });
  const context = element('p', { className: 'export-context', text: `${session.observer} · ${session.target} · 本次观察` });
  const hero = element('div', { className: 'export-ended__hero' });
  const heading = element('h2', { text: '观察已结束', tabindex: '-1', testId: 'ended-title' });
  const status = element('p', { className: 'export-ended__status', role: 'status', text: statusText });
  const count = element('p', { className: 'export-ended__summary', text: `${session.recordCount} 条记录已入账 · 有效 ${session.activeRecordCount} 条 · 待处理 ${session.pendingCount} 条` });
  const download = element('button', { type: 'button', className: 'export-button', text: '导出暂未开放', disabled: '', testId: 'export-unavailable' });
  const next = element('button', { type: 'button', className: 'export-button export-button--secondary export-new-class', text: '开始新课堂', testId: 'new-class' });
  next.addEventListener('click', onNewClass);
  hero.append(heading, count, status, download, next);
  ended.append(createBrand({ compact: true }), context, hero); root.append(ended);
  return { element: root, focus: () => heading.focus({ preventScroll: true }) };
}
