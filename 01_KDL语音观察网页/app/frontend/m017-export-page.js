import { element } from './components.js';
import { createM016ExportPage } from './m016-export-page.js';
import { createOperationId } from './operation-id.js';

const actionable = new Set(['ready', 'failed', 'frozen', 'handed-off']);
const uncertain = new Set(['DATABASE_CONNECTION_CLOSED', 'STORAGE_READ_FAILED', 'STORAGE_WRITE_FAILED', 'STORAGE_REQUEST_FAILED', 'STORAGE_TRANSACTION_ABORTED', 'CONCURRENT_UPDATE_RETRY_REQUIRED']);
function download(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.hidden = true; document.body.append(a);
  try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
}

/** One shared second-stage surface; service and delivery are injected for the memory-only Demo. */
export function createM017ExportPage({ session, ledgerExports, audioExports, deliver = download, onNewClass, onChange = () => {} } = {}) {
  let value = { phase: 'recovering' }, busy = true, destroyed = false, ticket = 0, recovered = false;
  let base, ledgerPhase;
  const card = element('section', { className: 'export-step m017-audio', testId: 'export-audio-card', 'aria-label': '第二阶段原音ZIP' });
  const heading = element('h3', { className: 'export-step__label', text: '② 原音' });
  const contents = element('p', { className: 'export-step__contents', text: '原始音频 + 音频索引 · 一个 ZIP 包' });
  const action = button('', 'export-audio', () => run(true));
  const status = element('p', { className: 'export-step__status', role: 'status', 'aria-live': 'polite', testId: 'export-audio-status' });
  const detail = element('p', { className: 'm016-step-detail', role: 'status', 'aria-live': 'polite', testId: 'export-audio-detail' });
  const error = element('p', { className: 'export-step__error', role: 'alert', testId: 'export-audio-error' });
  const query = button('核对原操作', 'query-audio-operation', () => run(false));
  const latest = button('载入最新状态', 'load-latest-audio', recover);
  card.append(heading, contents, action, status, detail, error, query, latest);
  base = createM016ExportPage({ session, ledgerExports, deliver, onNewClass, onChange: next => { const changed = ledgerPhase !== next.phase; ledgerPhase = next.phase; if (changed && !busy) void recover(); } });
  base.element.classList.add('m017-export');
  base.element.querySelector('[data-testid="export-audio-card"]').replaceWith(card);
  base.element.querySelector('.export-panel__description').textContent = '先下载账本，再下载同一批次的原音ZIP';
  base.element.querySelector('[data-testid="export-boundary"]').textContent = '两份文件确认、7天提醒与清理尚未开放。原记录和原音保留在当前浏览器，不会自动删除。';
  function button(text, testId, handler) { const b = element('button', { type: 'button', className: 'export-button export-button--secondary', text, testId }); b.addEventListener('click', handler); return b; }
  function apply(next) { value = { ...next }; busy = false; render(); onChange(state()); }
  function fail(cause, unknown = false) { value = { ...value, phase: cause.code === 'AUDIO_DELETED_AFTER_EXPORT' ? 'deleted' : unknown || uncertain.has(cause.code) ? 'unknown' : 'failed', failureCode: cause.code ?? cause.message }; busy = false; render(); }
  function state() { return { ...value, busy, recovered }; }
  async function recover() {
    if (destroyed || busy && value.phase !== 'recovering') return;
    const own = ++ticket; busy = true; render();
    try { const next = await audioExports.inspect(session.id); if (!destroyed && own === ticket) { recovered = Boolean(next.operationId); apply(next); } }
    catch (cause) { if (!destroyed && own === ticket) fail(cause); }
  }
  async function run(shouldDeliver) {
    if (destroyed || busy || !(actionable.has(value.phase) || !shouldDeliver && value.phase === 'unknown')) return;
    const operationId = value.operationId ?? createOperationId();
    value = { ...value, phase: 'preparing', operationId }; busy = true; render();
    let prepared;
    try {
      prepared = await audioExports.prepare(session.id, operationId);
      if (destroyed) return;
      if (prepared.conflict) return apply({ ...prepared, phase: 'conflict' });
      value = prepared;
      if (!shouldDeliver) return apply(prepared);
      try { await deliver(prepared.archiveBytes, prepared.fileName); }
      catch (cause) { try { apply(await audioExports.markFailure(session.id, operationId)); } catch (failure) { fail(failure, true); } return; }
      try {
        const result = await audioExports.markHandedOff(session.id, operationId);
        if (!destroyed) { apply(result.conflict ? { ...result, phase: 'conflict' } : result); action.focus({ preventScroll: true }); }
      } catch (cause) { fail(cause, true); }
    } catch (cause) { if (!destroyed) fail(cause); }
  }
  function render() {
    const phase = value.phase, complete = value.packageComplete !== false;
    card.dataset.state = phase; card.dataset.complete = String(complete); card.setAttribute('aria-busy', String(busy || phase === 'preparing'));
    const enabled = !busy && actionable.has(phase);
    action.hidden = !enabled; action.disabled = !enabled;
    action.textContent = phase === 'ready' ? '导出原音 ZIP' : phase === 'failed' ? '重试导出原音 ZIP' : phase === 'frozen' ? '继续下载同一原音 ZIP' : '重新下载同一原音文件';
    status.hidden = false;
    status.textContent = phase === 'deleted' ? '原音本机副本已清理' : phase === 'preparing' ? '正在准备原音…' : busy ? '正在恢复原音导出状态…'
      : phase === 'blocked' ? '🔒 请先完成账本下载'
      : phase === 'unknown' ? '正在核对上次操作' : phase === 'conflict' ? '导出状态已在另一页面更新'
      : phase === 'handed-off' ? (complete ? '✓ 原音已交给浏览器下载' : '原音包已交付，但有缺失')
      : phase === 'frozen' ? '原音文件已冻结，等待交付' : phase === 'failed' ? '原音导出失败' : '原音阶段可开始';
    detail.textContent = (recovered ? '已恢复上次原音导出状态 · ' : '') + (value.fileName ?? '')
      + (value.packageComplete === false ? ` · 缺失 ${value.missingCount} 项应配原音，文件不完整。` : '')
      + (phase === 'conflict' ? ' 本页未覆盖另一页面，请载入最新状态。' : phase === 'unknown' ? ' 请核对原操作，只恢复同一批次。' : phase === 'ready' ? '将保留原始格式与字节，不转码。' : '');
    error.hidden = phase !== 'failed'; error.textContent = phase === 'failed' ? `原音导出失败（${value.failureCode ?? '本机下载未完成'}）；原记录和原音未改变。` : '';
    if (phase === 'deleted') detail.textContent = '无法从本浏览器重新下载原音ZIP，请使用此前保存的文件。账本和音频索引仍保留。';
    query.hidden = phase !== 'unknown' || busy; query.disabled = query.hidden;
    latest.hidden = phase !== 'conflict' || busy; latest.disabled = latest.hidden;
  }
  render(); void recover();
  return { element: base.element, state, focus: base.focus, async recover() { await base.recover(); await recover(); }, destroy() { destroyed = true; ticket++; base.destroy(); } };
}
