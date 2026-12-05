import { element, createBrand } from './components.js';
import { motionTokens } from './interaction-tokens.js';

const delivered = 'handed-off';
const knownScenarios = new Set(['ledger-ready', 'ledger-busy', 'ledger-error', 'audio-ready', 'audio-busy', 'audio-error', 'delivered', 'confirmed', 'cleanup-due']);
let instanceSequence = 0;

/** Fictional UI state only. No file, storage, download, or service is created. */
export function createExportDemoState(scenario = 'ledger-ready') {
  if (!knownScenarios.has(scenario)) throw new RangeError(`Unknown export scenario: ${scenario}`);
  const state = {
    ledger: 'ready', audio: 'locked', confirmed: false, cleanupDue: false,
    panelOpen: true, cleanupOpen: false, deleteConfirmationOpen: false,
    audioDeleted: false, sessionDeleted: false,
  };
  if (scenario === 'ledger-busy') state.ledger = 'busy';
  if (scenario === 'ledger-error') state.ledger = 'error';
  if (['audio-ready', 'audio-busy', 'audio-error', 'delivered', 'confirmed', 'cleanup-due'].includes(scenario)) {
    state.ledger = delivered;
    state.audio = 'ready';
  }
  if (scenario === 'audio-busy') state.audio = 'busy';
  if (scenario === 'audio-error') state.audio = 'error';
  if (['delivered', 'confirmed', 'cleanup-due'].includes(scenario)) state.audio = delivered;
  if (['confirmed', 'cleanup-due'].includes(scenario)) state.confirmed = true;
  if (scenario === 'cleanup-due') state.cleanupDue = true;
  return state;
}

/** Keep delivery, the user's confirmation, and cleanup as separate facts. */
export function reduceExportDemoState(state, event) {
  const next = { ...state };
  if (state.sessionDeleted) return next;
  switch (event) {
    case 'ledger-start':
      if (['ready', 'error'].includes(state.ledger)) next.ledger = 'busy';
      break;
    case 'ledger-success':
      if (state.ledger === 'busy') { next.ledger = delivered; next.audio = 'ready'; }
      break;
    case 'ledger-error':
      if (state.ledger === 'busy') next.ledger = 'error';
      break;
    case 'audio-start':
      if (state.ledger === delivered && !state.audioDeleted && ['ready', 'error'].includes(state.audio)) next.audio = 'busy';
      break;
    case 'audio-success':
      if (state.audio === 'busy' && state.ledger === delivered) next.audio = delivered;
      break;
    case 'audio-error':
      if (state.audio === 'busy') next.audio = 'error';
      break;
    case 'confirm':
      if (state.ledger === delivered && state.audio === delivered) next.confirmed = true;
      break;
    case 'close-panel':
      next.panelOpen = false; next.cleanupOpen = false; next.deleteConfirmationOpen = false;
      break;
    case 'open-panel': next.panelOpen = true; break;
    case 'open-cleanup':
      if (state.confirmed) next.cleanupOpen = true;
      break;
    case 'close-cleanup':
      next.cleanupOpen = false; next.deleteConfirmationOpen = false;
      break;
    case 'request-delete-all':
      if (state.confirmed && state.cleanupOpen) next.deleteConfirmationOpen = true;
      break;
    case 'cancel-delete-all': next.deleteConfirmationOpen = false; break;
    case 'delete-audio':
      if (state.confirmed && state.cleanupOpen) { next.audioDeleted = true; next.cleanupDue = false; next.cleanupOpen = false; }
      break;
    case 'confirm-delete-all':
      if (state.confirmed && state.cleanupOpen && state.deleteConfirmationOpen) {
        next.sessionDeleted = true; next.panelOpen = false; next.cleanupOpen = false;
        next.deleteConfirmationOpen = false; next.cleanupDue = false;
      }
      break;
    default: break;
  }
  return next;
}

export function createExportPage({ context = {}, summary = {}, onChange = () => {}, onPressClear = () => {}, onNewClass } = {}) {
  const instanceId = `export-${++instanceSequence}`;
  let state = createExportDemoState();
  let destroyed = false;
  let motionRun = 0;
  let operationTimer = null;
  let initialTimer = null;
  let animations = [];
  const statusTransitions = new Set();
  let activeDialog = null;
  let returnFocus = null;
  const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const root = element('section', { className: 'export-shell', testId: 'export-page', 'aria-label': '已结束课堂' });
  root.style.setProperty('--export-status-morph', `${motionTokens.exportStatusMorph}ms`);
  const ended = element('div', { className: 'export-ended' });
  const brand = createBrand({ compact: true });
  brand.querySelector('.kdl-brand__title').id = `${instanceId}-brand-title`;
  brand.dataset.pageEnter = '';
  const contextLine = element('p', { className: 'export-context', 'data-page-enter': '' });
  contextLine.append(
    element('span', { text: context.observer ?? 'demo' }),
    document.createTextNode(' · '),
    element('span', { text: context.target ?? '蓝3' }),
    document.createTextNode(' · 本次观察'),
  );
  const endedHero = element('div', { className: 'export-ended__hero', 'data-page-enter': '' });
  const endedHeading = element('h2', { text: '观察已结束', tabindex: '-1', testId: 'ended-title' });
  const total = Number.isFinite(summary.total) ? Math.max(0, Math.floor(summary.total)) : 2;
  const active = Number.isFinite(summary.active) ? Math.max(0, Math.min(total, Math.floor(summary.active))) : total;
  const countLine = element('p', { className: 'export-ended__summary', text: `${total} 条记录已入账 · 有效 ${active} 条 · 待处理 0 条` });
  const endedStatus = element('p', { className: 'export-ended__status', role: 'status', 'aria-live': 'polite' });
  const continueButton = button('继续导出', 'export-continue', () => openPanel());
  continueButton.classList.add('export-button--continue');
  endedHero.append(endedHeading, countLine, endedStatus, continueButton);
  const newClassButton = onNewClass ? button('开始新课堂', 'new-class', onNewClass, 'export-button export-button--secondary export-new-class') : null;
  if (newClassButton) endedHero.append(newClassButton);
  ended.append(brand, contextLine, endedHero);

  const panel = element('section', {
    className: 'export-panel', role: 'dialog', 'aria-labelledby': `${instanceId}-title`,
    'aria-describedby': `${instanceId}-description`, 'aria-modal': 'false', testId: 'export-panel',
  });
  const handle = element('div', { className: 'export-panel__handle', 'aria-hidden': 'true' });
  const panelHeader = element('div', { className: 'export-panel__header', 'data-export-enter': '' });
  const title = element('h2', { id: `${instanceId}-title`, text: '导出本次观察', tabindex: '-1' });
  const closeButton = button('关闭', 'export-close', closePanel, 'export-capsule');
  panelHeader.append(title, closeButton);
  const description = element('p', { className: 'export-panel__description', id: `${instanceId}-description`, text: '账本与原音分两步导出' });

  const ledger = makeStep('ledger', '① 账本', 'TXT + JSON · 一个 ZIP 包');
  const audio = makeStep('audio', '② 音频', '原始音频 + 音频索引 · 一个 ZIP 包');
  const footer = element('div', { className: 'export-panel__footer', 'data-export-enter': '' });
  const help = element('p', { className: 'export-panel__help', testId: 'export-help', role: 'status', 'aria-live': 'polite' });
  const boundary = element('p', { className: 'export-panel__help', text: '下载交付后，仍需你打开两份文件检查。' });
  const confirmButton = button('确认两份文件可打开', 'export-confirm', () => {
    dispatch('confirm');
    animateStatus(confirmation);
    cleanupButton.focus({ preventScroll: true });
  });
  const confirmation = element('p', { className: 'export-confirmation', testId: 'export-confirmation', role: 'status', 'aria-live': 'polite' });
  const cleanupButton = button('管理本机记录', 'export-cleanup', () => openCleanup(), 'export-button export-button--secondary');
  const demoNote = element('p', { className: 'export-demo-note', text: '交互演示：交付、确认与清理均为模拟，不生成文件。' });
  footer.append(help, boundary, confirmButton, confirmation, cleanupButton, demoNote);
  panel.append(handle, panelHeader, description, ledger.card, audio.card, footer);
  const cleanupLayer = element('div', { className: 'export-cleanup-layer', testId: 'export-cleanup-layer' });
  cleanupLayer.hidden = true;
  root.append(ended, panel, cleanupLayer);

  function button(text, testId, onClick, className = 'export-button') {
    const node = element('button', { text, testId, className, type: 'button' });
    node.addEventListener('click', onClick);
    return node;
  }

  function makeStep(kind, label, contents) {
    const card = element('section', { className: 'export-step', testId: `export-${kind}-card`, 'data-export-enter': '' });
    const labelNode = element('h3', { className: 'export-step__label', text: label });
    const contentsNode = element('p', { className: 'export-step__contents', text: contents });
    const action = button('', `export-${kind}`, () => startOperation(kind));
    const slot = element('div', { className: 'export-step__action-slot' });
    const status = element('p', { className: 'export-step__status', role: 'status', 'aria-live': 'polite', testId: `export-${kind}-status` });
    const error = element('p', { className: 'export-step__error', role: 'alert', testId: `export-${kind}-error` });
    slot.append(action, status);
    card.append(labelNode, contentsNode, slot, error);
    return { card, action, status, error, slot };
  }

  function dispatch(event) {
    if (destroyed) return;
    state = reduceExportDemoState(state, event);
    render();
    onChange({ ...state });
  }

  function startOperation(kind) {
    if (destroyed || !state.panelOpen) return;
    const previous = state[kind];
    if (!['ready', 'error'].includes(previous) || (kind === 'audio' && state.ledger !== delivered)) return;
    const step = kind === 'ledger' ? ledger : audio;
    const oldText = step.action.textContent;
    const pressCopy = panel.querySelector('.press-copy');
    const fromScale = pressCopy ? new DOMMatrixReadOnly(getComputedStyle(pressCopy).transform).a : 1;
    onPressClear();
    dispatch(`${kind}-start`);
    if (state[kind] !== 'busy' || previous === 'busy') return;
    transitionStep(step, oldText, fromScale);
    // A deliberate preview delay, never a real download or percentage estimate.
    clearTimeout(operationTimer);
    operationTimer = setTimeout(() => {
      operationTimer = null;
      if (destroyed) return;
      const preparingText = step.status.textContent;
      dispatch(`${kind}-success`);
      if (state.panelOpen) transitionStep(step, preparingText);
      if (kind === 'ledger') animateUnlock(audio.card);
      else animateUnlock(confirmButton);
      if (state.panelOpen && !state.cleanupOpen) {
        (kind === 'ledger' ? audio.action : confirmButton).focus({ preventScroll: true });
      }
    }, motionTokens.exportPreparingPreview);
  }

  function transitionStep(step, oldText, fromScale = 1) {
    if (motionPreference?.matches || !step.slot.animate) return;
    const label = element('span', { className: 'export-step__previous-label', text: oldText, 'aria-hidden': 'true' });
    step.slot.append(label); statusTransitions.add(label);
    const outgoing = play(label, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
    outgoing?.finished.then(() => { label.remove(); statusTransitions.delete(label); }, () => {});
    play(step.status, [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'scale(1)' }], {
      delay: 200, duration: motionTokens.exportStatusMorph - 200, easing: motionTokens.land, fill: 'backwards',
    });
    play(step.slot, [
      { transform: `scale(${fromScale})`, easing: motionTokens.releaseEase },
      { transform: 'scale(.995)', offset: .55, easing: motionTokens.releaseEase },
      { transform: 'scale(1)' },
    ], { duration: motionTokens.exportStatusMorph, easing: 'linear' });
  }

  function renderStep(step, kind) {
    const phase = state[kind];
    const titleText = kind === 'ledger' ? '账本' : '原音';
    step.card.dataset.state = phase;
    step.slot.dataset.state = phase;
    step.card.setAttribute('aria-busy', String(phase === 'busy'));
    step.action.hidden = phase === delivered || phase === 'busy';
    step.action.disabled = !['ready', 'error'].includes(phase) || (kind === 'audio' && state.audioDeleted);
    step.action.textContent = phase === 'busy' ? `正在准备${titleText}…` : phase === 'error' ? `重试导出${titleText} ZIP` : `导出${titleText} ZIP`;
    step.status.hidden = phase !== delivered && phase !== 'busy';
    step.status.dataset.state = phase;
    step.status.textContent = phase === delivered ? `✓ ${titleText}已交给下载（模拟）` : phase === 'busy' ? `正在准备${titleText}…` : '';
    step.error.hidden = phase !== 'error';
    step.error.textContent = phase === 'error'
      ? kind === 'ledger' ? '账本暂未交付，请重试；原音仍保持锁定。' : '原音暂未交付，请重试这一步；账本已交付状态保留。'
      : '';
  }

  function render() {
    root.dataset.state = state.sessionDeleted ? 'deleted' : state.confirmed ? 'confirmed' : state.audio === delivered ? 'delivered' : state.ledger === delivered ? 'audio' : 'ledger';
    root.dataset.panelOpen = String(state.panelOpen);
    panel.hidden = !state.panelOpen || state.sessionDeleted;
    ended.inert = state.panelOpen && !state.sessionDeleted;
    continueButton.hidden = state.panelOpen || state.sessionDeleted;
    if (newClassButton) newClassButton.hidden = state.panelOpen;
    panel.inert = state.cleanupOpen;
    endedHeading.textContent = state.sessionDeleted ? '本节课演示已清空' : '观察已结束';
    countLine.hidden = state.sessionDeleted;
    contextLine.hidden = state.sessionDeleted;
    endedStatus.textContent = state.sessionDeleted
      ? '仅清空本次虚构演示，没有删除任何真实文件。'
      : state.audioDeleted ? '原音已导出后由用户删除 · 文字、时间与修订记录保留（模拟）'
      : state.confirmed ? '已确认两份文件可打开（模拟）'
      : '本次观察已封存，可以继续完成导出。';
    renderStep(ledger, 'ledger');
    renderStep(audio, 'audio');
    confirmButton.disabled = state.ledger !== delivered || state.audio !== delivered || state.confirmed;
    confirmButton.textContent = state.confirmed ? '✓ 已确认两份文件可打开' : '确认两份文件可打开';
    confirmButton.dataset.confirmed = String(state.confirmed);
    help.textContent = state.audioDeleted ? '本机原音已删除，不能再次从本机导出原音。'
      : state.confirmed ? '导出与确认已完成。'
      : state.audio === delivered ? '两份已交付，请打开检查后再确认。'
      : state.ledger === delivered ? '第一步已交付，现在导出原音包。'
      : '请先导出账本，再导出原音包。';
    confirmation.dataset.tone = state.cleanupDue ? 'warning' : 'normal';
    confirmation.textContent = state.audioDeleted ? '原音已导出后由用户删除，文字及证据关联仍保留。'
      : state.cleanupDue ? '确认已满 7 天，可以清理本机记录；网页不会自动删除。'
      : state.confirmed ? '从这次确认起，7 天后提醒清理，不会自动删除。'
      : state.ledger !== delivered ? '两步尚未完成，暂不能确认'
      : state.audio !== delivered ? '原音尚未交付，暂不能确认'
      : '请自行检查两份文件，再点击上方确认。';
    cleanupButton.hidden = !state.confirmed;
    if (!state.cleanupOpen) {
      cleanupLayer.hidden = true;
      cleanupLayer.replaceChildren();
      activeDialog = state.panelOpen ? panel : null;
    }
  }

  function cancelAnimations() {
    motionRun += 1;
    for (const animation of animations) animation.cancel();
    animations = [];
    statusTransitions.forEach(node => node.remove()); statusTransitions.clear();
    panel.inert = state.cleanupOpen;
  }

  function play(node, frames, options) {
    if (motionPreference?.matches || typeof node.animate !== 'function') return null;
    const animation = node.animate(frames, { duration: 320, easing: motionTokens.glide, ...options });
    animations.push(animation);
    const forget = () => { animations = animations.filter(item => item !== animation); };
    animation.finished.then(forget, forget);
    return animation;
  }

  function animateStatus(node) {
    play(node, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 240 });
  }

  function animateUnlock(node) {
    play(node, [{ transform: 'scale(.98)' }, { transform: 'scale(1.01)', offset: .6 }, { transform: 'scale(1)' }], { duration: 260 });
  }

  function entrance() {
    cancelAnimations();
    const run = motionRun;
    activeDialog = panel;
    const shift = play(panel, [{ transform: 'translateY(24px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: motionTokens.sheetEnter });
    const groups = [...panel.querySelectorAll('[data-export-enter]')];
    let last = shift;
    groups.forEach((group, index) => {
      last = play(group, [
        { transform: 'scale(.92)', opacity: 0 },
        { transform: 'scale(1.025)', opacity: 1, offset: .68 },
        { transform: 'scale(1)', opacity: 1 },
      ], { duration: 360, delay: index * motionTokens.sheetStagger, easing: motionTokens.land, fill: 'backwards' }) ?? last;
    });
    panel.inert = Boolean(last);
    const done = () => {
      if (destroyed || run !== motionRun || !state.panelOpen) return;
      panel.inert = false;
      title.focus({ preventScroll: true });
    };
    if (last) last.finished.then(done, done);
    else done();
  }

  function openPanel() {
    if (destroyed || state.sessionDeleted || state.panelOpen) return;
    // “继续导出” vanishes as the sheet opens, so its transient press layer must vanish too.
    onPressClear();
    returnFocus = continueButton;
    dispatch('open-panel');
    entrance();
  }

  function closePanel() {
    if (destroyed || !state.panelOpen || state.cleanupOpen) return;
    cancelAnimations();
    const run = motionRun;
    panel.inert = true;
    const animation = play(panel, [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(24px)', opacity: 0 }], { duration: 200 });
    const done = () => {
      if (destroyed || run !== motionRun) return;
      dispatch('close-panel');
      continueButton.focus({ preventScroll: true });
    };
    if (animation) animation.finished.then(done, done);
    else done();
  }

  function openCleanup() {
    returnFocus = cleanupButton;
    dispatch('open-cleanup');
    if (!state.cleanupOpen) return;
    renderCleanup();
  }

  function closeCleanup() {
    if (!state.cleanupOpen || destroyed) return;
    cancelAnimations();
    const run = motionRun;
    const sheet = cleanupLayer.querySelector('[role="dialog"]');
    if (sheet) sheet.inert = true;
    const animation = sheet && play(sheet, [
      { transform: 'translateY(0)', opacity: 1 },
      { transform: 'translateY(24px)', opacity: 0 },
    ], { duration: 200 });
    const done = () => {
      if (destroyed || run !== motionRun) return;
      dispatch('close-cleanup');
      returnFocus?.focus({ preventScroll: true });
    };
    if (animation) animation.finished.then(done, done);
    else done();
  }

  function renderCleanup() {
    cleanupLayer.replaceChildren();
    cleanupLayer.hidden = false;
    const sheet = element('section', {
      className: 'export-cleanup-sheet', role: 'dialog', 'aria-modal': 'false',
      'aria-labelledby': `${instanceId}-cleanup-title`, testId: 'export-cleanup-dialog',
    });
    const heading = element('h2', {
      id: `${instanceId}-cleanup-title`, text: state.deleteConfirmationOpen ? '确认删除本节课全部数据？' : '管理本机记录', tabindex: '-1',
    });
    const body = element('p', { className: 'export-cleanup-sheet__body', text: state.deleteConfirmationOpen
      ? '正式功能中，这会删除本节课在本机的原音、账本与操作历史，且不可恢复。本次只演示二次确认。'
      : '两份文件已确认可打开。你可以仅清理本机原音，也可以删除本节课全部本地数据。7 天只作提醒，不会自动删除。' });
    sheet.append(heading, body);
    if (state.deleteConfirmationOpen) {
      sheet.append(
        button('返回，保留记录', 'export-cancel-delete', () => { dispatch('cancel-delete-all'); renderCleanup(); }, 'export-button export-button--secondary'),
        button('确认删除本节课全部数据（模拟）', 'export-confirm-delete', () => {
          dispatch('confirm-delete-all');
          cancelAnimations();
          endedHeading.focus({ preventScroll: true });
        }, 'export-button export-button--danger'),
      );
    } else {
      const audioCleanup = button('仅删除本机原音（模拟）', 'export-delete-audio', () => {
        dispatch('delete-audio');
        cleanupButton.focus({ preventScroll: true });
      }, 'export-button export-button--secondary');
      audioCleanup.disabled = state.audioDeleted;
      if (state.audioDeleted) audioCleanup.textContent = '本机原音已删除（模拟）';
      sheet.append(
        audioCleanup,
        element('p', { className: 'export-cleanup-sheet__note', text: '仅删除原音会保留文字、时间、修订历史及音频关联，并标记“原音已导出后由用户删除”。' }),
        button('删除本节课全部本地数据', 'export-delete-all', () => { dispatch('request-delete-all'); renderCleanup(); }, 'export-button export-button--danger'),
        button('暂不清理', 'export-cancel-cleanup', closeCleanup, 'export-button export-button--secondary'),
      );
    }
    cleanupLayer.append(sheet);
    activeDialog = sheet;
    animateStatus(cleanupLayer);
    play(sheet, [{ transform: 'translateY(24px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: motionTokens.sheetEnter });
    heading.focus({ preventScroll: true });
  }

  function onKeyDown(event) {
    if (!activeDialog || destroyed) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (state.deleteConfirmationOpen) { dispatch('cancel-delete-all'); renderCleanup(); }
      else if (state.cleanupOpen) closeCleanup();
      else closePanel();
      return;
    }
    if (event.key !== 'Tab' || !activeDialog.contains(event.target)) return;
    const focusables = [...activeDialog.querySelectorAll('button:not(:disabled), [tabindex="0"]')]
      .filter(node => !node.hidden && !node.closest('[hidden]'));
    if (!focusables.length) { event.preventDefault(); return; }
    const first = focusables[0];
    const last = focusables.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement?.tabIndex === -1)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }

  function settle() {
    cancelAnimations();
    if (state.cleanupOpen) {
      activeDialog = cleanupLayer.querySelector('[role="dialog"]');
      if (activeDialog) activeDialog.inert = false;
    }
    else activeDialog = state.panelOpen ? panel : null;
    // Cancelling a closing animation may have released focus from its inert sheet.
    if (activeDialog && document.activeElement === document.body) {
      activeDialog.querySelector('[tabindex="-1"]')?.focus({ preventScroll: true });
    }
  }

  function onVisibility() { if (document.hidden) settle(); }
  root.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', settle);
  document.addEventListener('visibilitychange', onVisibility);
  motionPreference?.addEventListener?.('change', settle);
  render();
  initialTimer = setTimeout(() => { if (!destroyed) entrance(); }, 0);

  return {
    element: root,
    setScenario(name) {
      if (destroyed) return;
      const next = createExportDemoState(name);
      clearTimeout(initialTimer);
      clearTimeout(operationTimer);
      cancelAnimations();
      state = next;
      render();
      onChange({ ...state });
      entrance();
    },
    getState: () => ({ ...state }),
    destroy() {
      destroyed = true;
      clearTimeout(initialTimer);
      clearTimeout(operationTimer);
      cancelAnimations();
      root.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', settle);
      document.removeEventListener('visibilitychange', onVisibility);
      motionPreference?.removeEventListener?.('change', settle);
    },
  };
}
