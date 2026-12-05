import { element, createBrand } from './components.js';
import { motionTokens } from './interaction-tokens.js';

const known = new Set(['ready', 'preparing', 'failed', 'unknown', 'frozen', 'handed-off', 'recovered', 'conflict', 'blocked']);
const filename = 'KDL-20260909-143000-DEMO-export-001-账本.zip';

/** Fictional UI state only: no storage, files, download, microphone, service or network. */
export function createM016ExportDemo({ scenario = 'ready', onChange = () => {} } = {}) {
  if (!known.has(scenario)) throw new RangeError(`Unknown M016 scenario: ${scenario}`);
  let phase = scenario;
  let panelOpen = true;
  let timer = null;
  let destroyed = false;

  const root = element('section', { className: 'export-shell m016-export', testId: 'export-page', 'aria-label': '已结束课堂' });
  root.style.setProperty('--export-status-morph', `${motionTokens.exportStatusMorph}ms`);
  const ended = element('div', { className: 'export-ended' });
  const context = element('p', { className: 'export-context', text: '虚构观察者 · 虚构蓝3 · 本次观察' });
  const hero = element('div', { className: 'export-ended__hero' });
  const heading = element('h2', { text: phase === 'blocked' ? '本次观察尚未结束' : '观察已结束', tabindex: '-1', testId: 'ended-title' });
  const count = element('p', { className: 'export-ended__summary', text: phase === 'blocked' ? '2 条记录已入账 · 有效 2 条 · 待处理 1 条' : '3 条记录已入账 · 有效 2 条 · 已撤销 1 条 · 待处理 0 条' });
  const endedStatus = element('p', { className: 'export-ended__status', role: 'status', 'aria-live': 'polite' });
  const continueButton = button('继续导出', 'export-continue', openPanel, 'export-button export-button--continue');
  hero.append(heading, count, endedStatus, continueButton);
  ended.append(createBrand({ compact: true }), context, hero);

  const panel = element('section', {
    className: 'export-panel', role: 'dialog', 'aria-labelledby': 'm016-export-title',
    'aria-describedby': 'm016-export-description', 'aria-modal': 'false', testId: 'export-panel',
  });
  const handle = element('div', { className: 'export-panel__handle', 'aria-hidden': 'true' });
  const header = element('div', { className: 'export-panel__header' });
  const title = element('h2', { id: 'm016-export-title', text: '导出本次观察', tabindex: '-1' });
  const close = button('关闭', 'export-close', closePanel, 'export-capsule');
  header.append(title, close);
  const description = element('p', { className: 'export-panel__description', id: 'm016-export-description', text: '本轮先导出账本ZIP；原音阶段后续开放' });

  const ledger = element('section', { className: 'export-step m016-ledger', testId: 'export-ledger-card' });
  const ledgerLabel = element('h3', { className: 'export-step__label', text: '① 账本' });
  const ledgerContents = element('p', { className: 'export-step__contents', text: 'TXT + JSON · 一个 ZIP 包' });
  const actionSlot = element('div', { className: 'export-step__action-slot' });
  const action = button('', 'export-ledger', runAction);
  const status = element('p', { className: 'export-step__status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', testId: 'export-ledger-status' });
  const detail = element('p', { className: 'm016-step-detail', role: 'status', 'aria-live': 'polite', testId: 'export-ledger-detail' });
  const error = element('p', { className: 'export-step__error', role: 'alert', testId: 'export-ledger-error' });
  const secondary = element('div', { className: 'm016-step-actions' });
  const query = button('核对原操作', 'query-export-operation', () => setPhase('frozen'), 'export-button export-button--secondary');
  const latest = button('载入最新状态', 'load-latest-export', () => setPhase('recovered'), 'export-button export-button--secondary');
  secondary.append(query, latest);
  actionSlot.append(action, status);
  ledger.append(ledgerLabel, ledgerContents, actionSlot, detail, error, secondary);

  const audio = element('section', { className: 'export-step m016-audio-lock', testId: 'export-audio-card', 'aria-label': '第二阶段原音ZIP，本轮未开放' });
  const audioLabel = element('h3', { className: 'export-step__label', text: '② 原音' });
  const audioContents = element('p', { className: 'export-step__contents', text: '原始音频 + 音频索引 · 后续小目标开放' });
  const audioState = element('p', { className: 'm016-lock-state', text: '🔒 本轮未开放', testId: 'export-audio-locked' });
  const audioNote = element('p', { className: 'm016-step-detail', testId: 'export-audio-note' });
  audio.append(audioLabel, audioContents, audioState, audioNote);

  const footer = element('div', { className: 'export-panel__footer' });
  const boundary = element('p', { className: 'export-panel__help m016-boundary', text: '本轮只交付账本ZIP；原音仍保存在当前浏览器，尚未导出，也不会自动删除。', testId: 'export-boundary' });
  const demo = element('p', { className: 'export-demo-note', text: '纯前端Demo：全部是虚构数据，不生成文件、不读写浏览器存储、不访问麦克风、后端或外网。', testId: 'demo-boundary' });
  footer.append(boundary, demo);
  panel.append(handle, header, description, ledger, audio, footer);
  root.append(ended, panel);

  function button(text, testId, handler, className = 'export-button') {
    const node = element('button', { type: 'button', className, text, testId });
    node.addEventListener('click', handler); return node;
  }

  function setPhase(next) {
    if (destroyed || !known.has(next)) return;
    clearTimeout(timer); timer = null; phase = next; render(); onChange({ phase, panelOpen });
  }

  function runAction() {
    if (!['ready', 'failed', 'frozen', 'handed-off', 'recovered'].includes(phase)) return;
    if (['frozen', 'handed-off', 'recovered'].includes(phase)) {
      setPhase('handed-off'); return;
    }
    setPhase('preparing');
    timer = setTimeout(() => { timer = null; setPhase('handed-off'); action.focus({ preventScroll: true }); }, 900);
  }

  function openPanel() { if (phase === 'blocked') return; panelOpen = true; render(); title.focus({ preventScroll: true }); onChange({ phase, panelOpen }); }
  function closePanel() { panelOpen = false; render(); continueButton.focus({ preventScroll: true }); onChange({ phase, panelOpen }); }

  function render() {
    const blocked = phase === 'blocked';
    root.dataset.panelOpen = String(panelOpen && !blocked);
    root.dataset.state = phase;
    panel.hidden = !panelOpen || blocked;
    ended.inert = panelOpen && !blocked;
    continueButton.hidden = panelOpen || blocked;
    continueButton.disabled = blocked;
    endedStatus.textContent = blocked ? '还有待处理内容，完成后才能冻结账本。' : panelOpen ? '' : '本次观察已封存，可以继续导出账本。';

    ledger.dataset.state = phase;
    actionSlot.dataset.state = phase;
    ledger.setAttribute('aria-busy', String(phase === 'preparing'));
    const showAction = ['ready', 'failed', 'frozen', 'handed-off', 'recovered'].includes(phase);
    action.hidden = !showAction;
    action.disabled = phase === 'preparing' || phase === 'unknown' || phase === 'conflict';
    action.textContent = phase === 'ready' ? '导出账本 ZIP'
      : phase === 'failed' ? '重试导出账本 ZIP'
      : phase === 'frozen' ? '继续下载同一账本 ZIP'
      : '重新下载同一文件';
    status.hidden = showAction;
    status.dataset.state = phase;
    status.textContent = phase === 'preparing' ? '正在准备账本…'
      : phase === 'unknown' ? '上次操作结果待核对'
      : phase === 'conflict' ? '导出状态已在另一页面更新' : '';

    detail.textContent = phase === 'ready' ? '将冻结本次记录，并生成包含账本.txt和账本.json的一个ZIP包。'
      : phase === 'preparing' ? '正在冻结本次账本，请勿重复操作。'
      : phase === 'failed' ? '本次模拟准备失败；原记录和原音没有改变。'
      : phase === 'unknown' ? '正在恢复同一导出批次，不会建立第二批。'
      : phase === 'frozen' ? `冻结文件已恢复：${filename}`
      : phase === 'conflict' ? '本页未覆盖另一页面的状态，请显式载入最新状态。'
      : `${phase === 'recovered' ? '已恢复上次账本导出状态 · ' : ''}${filename}`;
    error.hidden = phase !== 'failed';
    error.textContent = phase === 'failed' ? '账本暂未交给浏览器下载，请重试；本机证据保持不变。' : '';
    query.hidden = phase !== 'unknown';
    latest.hidden = phase !== 'conflict';
    audioNote.textContent = ['handed-off', 'recovered'].includes(phase)
      ? '账本已交付；原音ZIP将在下一小目标开放。当前浏览器中的原音保持不变。'
      : '完成账本阶段也不会在本轮解锁原音、双文件确认或清理。';
  }

  render();
  return {
    element: root,
    state: () => ({ phase, panelOpen }),
    setScenario: setPhase,
    focus: () => (panelOpen && phase !== 'blocked' ? title : heading).focus({ preventScroll: true }),
    destroy() { destroyed = true; clearTimeout(timer); },
  };
}
