import { element } from './components.js';
import { createM017ExportPage } from './m017-export-page.js';
import { createOperationId } from './operation-id.js';

export function createM018ExportPage({ confirmations, openedAt = Date.now(), ...options }) {
  let value = { phase: 'recovering' }, busy = false, destroyed = false, operationId, expected, sequence = 0, refreshPending = false;
  const card = element('section', { className: 'export-step m018-confirmation', testId: 'confirmation-card', 'aria-label': '双文件确认与本机保留' });
  const status = element('p', { className: 'export-step__status', role: 'status', 'aria-live': 'polite', testId: 'confirmation-status' });
  const detail = element('p', { className: 'm016-step-detail', testId: 'confirmation-detail' });
  const action = button('确认两份文件可打开', 'confirm-files', confirm);
  const query = button('核对原确认操作', 'query-confirmation', () => recover(true));
  const latest = button('载入最新确认状态', 'latest-confirmation', () => recover(true));
  const error = element('p', { role: 'alert', testId: 'confirmation-error' });
  card.append(element('h3', { className: 'export-step__label', text: '③ 确认与本机保留' }), status, detail, action, query, latest, error);
  const reminder = element('p', { className: 'm018-reminder', role: 'status', testId: 'retention-reminder' });
  const base = createM017ExportPage({ ...options, onChange: state => { options.onChange?.(state); if (busy) refreshPending = true; else void recover(); } });
  base.element.classList.add('m018-export');
  const boundary = base.element.querySelector('[data-testid="export-boundary"]');
  boundary.textContent = '原记录和原音仍保留在当前浏览器。不会自动删除，清理尚未开放。';
  boundary.before(card); base.element.prepend(reminder);
  function button(text, testId, fn) { const b = element('button', { type: 'button', className: 'export-button export-button--secondary', text, testId }); b.addEventListener('click', fn); return b; }
  function render() {
    card.dataset.state = value.phase; card.setAttribute('aria-busy', String(busy || value.phase === 'saving'));
    const p = value.phase;
    status.textContent = ({ recovering: '正在恢复确认状态…', blocked: '🔒 尚不满足双文件确认条件', ready: '请先检查两个下载文件', saving: '正在保存确认…', failed: '确认未保存，请重试', unknown: '确认结果未知，请核对', conflict: '另一页面已更新确认', confirmed: '✓ 已保存你的文件确认' })[p];
    detail.textContent = p === 'confirmed' ? `首次确认：${new Date(value.confirmedAt).toLocaleString()}。本机提醒时间：${new Date(value.cleanupReminderAt).toLocaleString()}。${value.reminderStatus === 'due' ? '已到7天保留提醒时间。' : '尚未到提醒时间。'}`
      : p === 'blocked' ? `需要同批完整的账本ZIP和原音ZIP均已交付并通过冻结校验（${value.blockedCode ?? '等待双文件'}）。未确认不计时。`
      : '请先自行打开两个ZIP，检查账本与原音。网页不能自动验证电脑里的文件。确认后满7天，下次打开课堂时提醒。';
    action.hidden = !['ready','blocked','failed'].includes(p); action.disabled = busy || p === 'blocked';
    query.hidden = p !== 'unknown'; query.disabled = busy;
    latest.hidden = p !== 'conflict'; latest.disabled = busy;
    error.textContent = ['failed','unknown'].includes(p) ? `本机保存反馈：${value.failureCode ?? '请核对'}。核对只读取状态，不会代为确认。` : '';
    reminder.hidden = !(p === 'confirmed' && value.reminderStatus === 'due');
    reminder.textContent = '本机原音保留提醒：距你确认两份文件可打开已满7天。原音仍保留，未自动删除。';
  }
  async function recover(userRequested = false) {
    if (destroyed || busy) return;
    const own = ++sequence; busy = true; render();
    try { const next = await confirmations.inspect(options.session.id, { openedAt, userRequested }); if (!destroyed && own === sequence) { value = next; if (next.phase === 'ready') expected = next; } }
    catch (e) { value = { ...value, phase: 'unknown', failureCode: e.code ?? e.message }; }
    finally { busy = false; if (!destroyed) { render(); if (refreshPending) { refreshPending = false; void recover(); } } }
  }
  async function confirm() {
    if (destroyed || busy || !['ready','failed'].includes(value.phase)) return;
    operationId ??= createOperationId(); busy = true; value = { ...value, phase: 'saving' }; render();
    try { const next = await confirmations.confirm(options.session.id, operationId, expected); value = next.conflict ? { ...next, phase: 'conflict' } : next; }
    catch (e) { value = { ...value, phase: /STORAGE|DATABASE|CONCURRENT/.test(e.code ?? '') ? 'unknown' : 'failed', failureCode: e.code ?? e.message }; }
    finally { busy = false; if (!destroyed) render(); }
  }
  render(); void recover();
  return { ...base, async recover() { await base.recover(); await recover(); }, destroy() { destroyed = true; sequence++; base.destroy(); } };
}
