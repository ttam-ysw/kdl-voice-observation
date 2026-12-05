import { element, createBrand } from './components.js';
import { createOperationId } from './operation-id.js';

const actionable = new Set(['ready', 'failed', 'frozen', 'handed-off', 'recovered']);
const unknownCodes = new Set(['DATABASE_CONNECTION_CLOSED', 'STORAGE_READ_FAILED', 'STORAGE_WRITE_FAILED',
  'STORAGE_TRANSACTION_ABORTED', 'CONCURRENT_UPDATE_RETRY_REQUIRED']);

function handToBrowser(bytes, fileName) {
  const blob = new Blob([bytes], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = fileName; anchor.hidden = true;
  document.body.append(anchor);
  try { anchor.click(); }
  // The download event can precede Chrome opening the Blob stream. Revoking on
  // the next task is therefore too early on a cold browser restart.
  finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}

/** Real M016 ledger export surface. The service reads metadata and frozen export bytes, never original audio bytes. */
export function createM016ExportPage({ session, ledgerExports, onNewClass = () => {}, makeOperationId = createOperationId,
  deliver = handToBrowser, onChange = () => {} } = {}) {
  let phase = 'recovering', operationId = null, fileName = null, failureCode = null;
  let panelOpen = false, busy = true, destroyed = false, recovered = false;
  const root = element('section', { className: 'export-shell m016-export', testId: 'export-page', 'aria-label': '已结束课堂', 'data-session-id': session.id });
  const ended = element('div', { className: 'export-ended' });
  const context = element('p', { className: 'export-context', text: `${session.observer} · ${session.target} · 本次观察` });
  const hero = element('div', { className: 'export-ended__hero' });
  const heading = element('h2', { text: '观察已结束', tabindex: '-1', testId: 'ended-title' });
  const count = element('p', { className: 'export-ended__summary', text: `${session.recordCount} 条记录已入账 · 有效 ${session.activeRecordCount} 条 · 已撤销 ${session.recordCount - session.activeRecordCount} 条 · 待处理 ${session.pendingCount} 条` });
  const endedStatus = element('p', { className: 'export-ended__status', role: 'status', 'aria-live': 'polite', testId: 'ended-export-status' });
  const continueButton = button('正在恢复导出状态…', 'export-continue', openPanel, 'export-button export-button--continue');
  const newClassButton = button('开始新课堂', 'new-class', onNewClass, 'export-button export-button--secondary export-new-class');
  hero.append(heading, count, endedStatus, continueButton, newClassButton);
  ended.append(createBrand({ compact: true }), context, hero);

  const panel = element('section', {
    className: 'export-panel', role: 'dialog', 'aria-labelledby': 'm016-real-export-title',
    'aria-describedby': 'm016-real-export-description', 'aria-modal': 'false', testId: 'export-panel',
  });
  const handle = element('div', { className: 'export-panel__handle', 'aria-hidden': 'true' });
  const header = element('div', { className: 'export-panel__header' });
  const title = element('h2', { id: 'm016-real-export-title', text: '导出本次观察', tabindex: '-1' });
  const close = button('关闭', 'export-close', closePanel, 'export-capsule');
  header.append(title, close);
  const description = element('p', { className: 'export-panel__description', id: 'm016-real-export-description', text: '本轮先导出账本ZIP；原音阶段后续开放' });

  const ledger = element('section', { className: 'export-step m016-ledger', testId: 'export-ledger-card' });
  const ledgerLabel = element('h3', { className: 'export-step__label', text: '① 账本' });
  const ledgerContents = element('p', { className: 'export-step__contents', text: 'TXT + JSON · 一个 ZIP 包' });
  const actionSlot = element('div', { className: 'export-step__action-slot' });
  const action = button('', 'export-ledger', runAction);
  const status = element('p', { className: 'export-step__status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', testId: 'export-ledger-status' });
  const detail = element('p', { className: 'm016-step-detail', role: 'status', 'aria-live': 'polite', testId: 'export-ledger-detail' });
  const error = element('p', { className: 'export-step__error', role: 'alert', testId: 'export-ledger-error' });
  const secondary = element('div', { className: 'm016-step-actions' });
  const query = button('核对原操作', 'query-export-operation', queryOriginal, 'export-button export-button--secondary');
  const latest = button('载入最新状态', 'load-latest-export', recover, 'export-button export-button--secondary');
  secondary.append(query, latest); actionSlot.append(action, status);
  ledger.append(ledgerLabel, ledgerContents, actionSlot, detail, error, secondary);

  const audio = element('section', { className: 'export-step m016-audio-lock', testId: 'export-audio-card', 'aria-label': '第二阶段原音ZIP，本轮未开放' });
  const audioLabel = element('h3', { className: 'export-step__label', text: '② 原音' });
  const audioContents = element('p', { className: 'export-step__contents', text: '原始音频 + 音频索引 · 后续小目标开放' });
  const audioState = element('p', { className: 'm016-lock-state', text: '🔒 本轮未开放', testId: 'export-audio-locked' });
  const audioNote = element('p', { className: 'm016-step-detail', testId: 'export-audio-note' });
  audio.append(audioLabel, audioContents, audioState, audioNote);

  const footer = element('div', { className: 'export-panel__footer' });
  const boundary = element('p', { className: 'export-panel__help m016-boundary', text: '本轮只交付账本ZIP；原音仍保存在当前浏览器，尚未导出，也不会自动删除。', testId: 'export-boundary' });
  footer.append(boundary); panel.append(handle, header, description, ledger, audio, footer); root.append(ended, panel);

  function button(text, testId, handler, className = 'export-button') {
    const node = element('button', { type: 'button', className, text, testId });
    node.addEventListener('click', handler); return node;
  }

  function apply(next, { asRecovered = false } = {}) {
    if (destroyed) return;
    phase = asRecovered && next.phase === 'handed-off' ? 'recovered' : next.phase;
    operationId = next.operationId ?? operationId; fileName = next.fileName ?? fileName;
    failureCode = next.failureCode ?? null; recovered = asRecovered || recovered;
    busy = false; render(); onChange(state());
  }

  function state() { return { phase, operationId, fileName, failureCode, panelOpen, busy, recovered }; }

  async function recover() {
    if (destroyed) return;
    busy = true; phase = 'recovering'; render();
    try { apply(await ledgerExports.inspect(session.id, { recovered: true }), { asRecovered: true }); }
    catch (cause) { failureCode = cause.code ?? cause.message; phase = unknownCodes.has(failureCode) ? 'unknown' : 'failed'; busy = false; render(); onChange(state()); }
  }

  async function queryOriginal() {
    if (!operationId || busy || destroyed) return;
    busy = true; phase = 'preparing'; render();
    try {
      const result = await ledgerExports.prepare(session.id, operationId);
      if (result.conflict) { apply({ ...result, phase: 'conflict' }); return; }
      apply(result);
    } catch (cause) {
      failureCode = cause.code ?? cause.message; phase = unknownCodes.has(failureCode) ? 'unknown' : 'failed'; busy = false; render(); onChange(state());
    }
  }

  async function runAction() {
    if (!actionable.has(phase) || busy || destroyed) return;
    const requested = operationId ?? makeOperationId();
    operationId = requested;
    busy = true; phase = 'preparing'; failureCode = null; render();
    let prepared;
    try {
      prepared = await ledgerExports.prepare(session.id, requested);
      if (prepared.conflict) { apply({ ...prepared, phase: 'conflict' }); return; }
      operationId = prepared.operationId; fileName = prepared.fileName;
      deliver(prepared.archiveBytes, prepared.fileName);
    } catch (cause) {
      failureCode = cause.code ?? cause.message;
      if (prepared?.operationId) {
        try { apply(await ledgerExports.markFailure(session.id, prepared.operationId, 'DOWNLOAD_TRIGGER_FAILED')); }
        catch { phase = 'unknown'; busy = false; render(); onChange(state()); }
      } else { phase = unknownCodes.has(failureCode) ? 'unknown' : 'failed'; busy = false; render(); onChange(state()); }
      return;
    }
    try {
      const result = await ledgerExports.markHandedOff(session.id, operationId);
      if (result.conflict) apply({ ...result, phase: 'conflict' });
      else { apply(result); action.focus({ preventScroll: true }); }
    } catch (cause) {
      failureCode = cause.code ?? cause.message; phase = 'unknown'; busy = false; render(); onChange(state());
    }
  }

  function openPanel() {
    if (busy || phase === 'blocked' || panelOpen || destroyed) return;
    panelOpen = true; render(); title.focus({ preventScroll: true }); onChange(state());
  }
  function closePanel() {
    if (!panelOpen || destroyed) return;
    panelOpen = false; render(); continueButton.focus({ preventScroll: true }); onChange(state());
  }

  function render() {
    const blocked = phase === 'blocked';
    root.dataset.panelOpen = String(panelOpen && !blocked); root.dataset.state = phase;
    panel.hidden = !panelOpen || blocked; ended.inert = panelOpen && !blocked;
    continueButton.hidden = panelOpen || blocked; newClassButton.hidden = panelOpen;
    continueButton.disabled = busy || blocked;
    continueButton.textContent = busy ? '正在恢复导出状态…' : '继续导出';
    endedStatus.textContent = blocked ? '当前课堂不满足结束硬门槛，不能冻结账本。'
      : busy ? '正在核对当前浏览器中的账本导出状态。'
      : phase === 'recovered' ? '已恢复上次账本导出状态。'
      : phase === 'handed-off' ? '账本已交给浏览器下载；原音仍保存在本机。'
      : '本次观察已封存，可以继续导出账本。';

    ledger.dataset.state = phase; actionSlot.dataset.state = phase;
    ledger.setAttribute('aria-busy', String(busy || phase === 'preparing' || phase === 'recovering'));
    const showAction = actionable.has(phase) && !busy;
    action.hidden = !showAction; action.disabled = !showAction;
    action.textContent = phase === 'ready' ? '导出账本 ZIP' : phase === 'failed' ? '重试导出账本 ZIP'
      : phase === 'frozen' ? '继续下载同一账本 ZIP' : '重新下载同一文件';
    status.hidden = showAction;
    status.textContent = phase === 'recovering' ? '正在恢复导出状态…' : phase === 'preparing' ? '正在准备账本…'
      : phase === 'unknown' ? '上次操作结果待核对' : phase === 'conflict' ? '导出状态已在另一页面更新' : '';
    detail.textContent = phase === 'ready' ? '将冻结本次记录，并生成包含账本.txt和账本.json的一个ZIP包。'
      : phase === 'recovering' ? '恢复完成前不会建立新批次或触发下载。'
      : phase === 'preparing' ? '正在冻结本次账本，请勿重复操作。'
      : phase === 'failed' ? '账本暂未交给浏览器下载；原记录和原音没有改变。'
      : phase === 'unknown' ? '请核对原操作；系统只会恢复同一导出批次。'
      : phase === 'frozen' ? `冻结文件已恢复：${fileName}`
      : phase === 'conflict' ? '本页未覆盖另一页面的状态，请显式载入最新状态。'
      : `${phase === 'recovered' ? '已恢复上次账本导出状态 · ' : ''}${fileName ?? ''}`;
    error.hidden = phase !== 'failed';
    error.textContent = phase === 'failed' ? `账本导出失败（${failureCode ?? '本机下载未完成'}）。可重试同一批次；本机证据保持不变。` : '';
    query.hidden = phase !== 'unknown'; latest.hidden = phase !== 'conflict';
    audioNote.textContent = ['handed-off', 'recovered'].includes(phase)
      ? '账本已交付；原音ZIP将在下一小目标开放。当前浏览器中的原音保持不变。'
      : '完成账本阶段也不会在本轮解锁原音、双文件确认或清理。';
  }

  render(); void recover();
  return { element: root, state, recover, focus: () => (panelOpen ? title : heading).focus({ preventScroll: true }),
    destroy() { destroyed = true; } };
}
