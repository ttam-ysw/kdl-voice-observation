import { element } from './components.js';
import { createObservationModel } from './observation-model.js';
import { motionTokens } from './interaction-tokens.js';
import { logoUrl } from './brand-asset.js';
import { createHistoryPopoverMotion } from './history-popover-motion.js';
import { installCompactDismiss } from './compact-dialog.js';
import { createRecordViewport } from './record-viewport.js';
import { createCaptureView } from './capture-view.js';

const timeText = value => new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
const durationText = ms => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const CAPTURE_LABELS = { recording: '模拟录音中', saving: '模拟原音保存中', pending: '模拟原音已保存，文字待识别', ready: '识别已完成，等待前序记录归档', error: '模拟识别失败', interrupted: '模拟录音异常中断', short: '模拟录音不足 0.8 秒', 'missing-audio': '模拟未取得可播放原音', 'storage-error': '模拟保存失败 / 空间不足', rerecord: '等待重新录音' };

function button(text, className, onClick, attributes = {}) {
  const node = element('button', { type: 'button', className: `obs-button ${className || ''}`, text, 'data-press': 'normal', ...attributes });
  node.addEventListener('click', onClick);
  return node;
}
function arrow(mirror = false) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 28 28'); svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('obs-history-icon');
  if (mirror) svg.classList.add('obs-history-icon--restore');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', 'M11 5 3 13l8 8M4 13h12c12 0 12 14-1 14');
  path.setAttribute('transform', 'translate(1 -2) scale(.9)');
  path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '3'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
  svg.append(path); return svg;
}

function playbackIcon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('obs-play-icon', `obs-play-icon--${kind}`);
  if (kind === 'play') {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M8 5.25v13.5L18.75 12 8 5.25Z'); path.setAttribute('fill', 'currentColor'); svg.append(path);
  } else {
    for (const x of [6.5, 13.5]) {
      const rect = document.createElementNS(svg.namespaceURI, 'rect');
      rect.setAttribute('x', String(x)); rect.setAttribute('y', '5.25'); rect.setAttribute('width', '4'); rect.setAttribute('height', '13.5'); rect.setAttribute('rx', '1.6'); rect.setAttribute('fill', 'currentColor'); svg.append(rect);
    }
  }
  return svg;
}

function playbackButton(record, onClick) {
  const node = button('', 'obs-play-button', onClick, {
    'aria-label': `模拟播放第 ${record.id} 条原音`, 'aria-pressed': 'false', 'data-play-id': record.id,
    'data-motion': 'none', 'data-playing': 'false', testId: `play-${record.id}`,
  });
  const pulse = element('span', { className: 'obs-play-pulse', 'aria-hidden': 'true' });
  const glyph = element('span', { className: 'obs-play-glyph', 'aria-hidden': 'true' });
  glyph.append(playbackIcon('play'), playbackIcon('pause'));
  node.append(pulse, glyph);
  return node;
}

/** Shared observation component for fixture and local-persistence controllers. */
export function createObservationPage({ context, onEnd = () => {}, onChange = () => {}, sessionView = null, onNewClass = () => {}, onRetry = () => {}, onDemoRecording = null, captureController = null, captureViewFactory = createCaptureView, recordRevisionMode = 'legacy' } = {}) {
  let captureView = null;
  const m015 = recordRevisionMode === 'm015';
  const model = createObservationModel(context);
  const liveRecords = () => captureController?.snapshot?.().records ?? model.snapshot().records;
  const findRecord = id => liveRecords().find(item => item.id === id);
  const timers = new Set();
  const drafts = new Map();
  const playback = new Map();
  const recoveryMotions = new Map();
  const cardSignatures = new WeakMap();
  let destroyed = false;
  let recordTicker = null;
  let recordKey = null;
  let pointerId = null;
  let heldKey = null;
  let dialog = null;
  let dialogReturnFocus = null;
  let dialogMotion = null;
  let dialogTrigger = null;
  let closingDialog = null;
  let dialogDismiss = null;
  let dialogDraftKey = null;
  let editorViewportHeight = 0;
  let dialogLayoutFrame = 0;
  let historyPopover = null;
  let historyPopoverReturnFocus = null;
  let historyPopoverTrigger = null;
  let historyPopoverClosing = null;
  let historyMotion = null;
  let historyDismissPointer = null;
  let playbackTicker = null;
  const shell = element('section', { className: `observation-shell${m015 ? ' m015-observation' : ''}`, testId: 'observation-page', 'aria-labelledby': 'observation-title', 'data-page': 'observation' });
  shell.style.setProperty('--obs-card-enter', `${motionTokens.enterPop}ms`);
  shell.style.setProperty('--obs-sheet-enter', `${motionTokens.sheetEnter}ms`);
  shell.style.setProperty('--obs-sheet-stagger', '50ms');
  shell.style.setProperty('--obs-player-switch', `${motionTokens.playerIconSwitch}ms`);
  shell.style.setProperty('--obs-press-peak', motionTokens.pressPeak);
  shell.style.setProperty('--obs-land', motionTokens.land);
  const header = element('header', { className: 'obs-header', 'data-page-enter': '0' });
  const brand = element('div', { className: 'obs-brand' });
  brand.append(element('img', { className: 'obs-logo', src: logoUrl, alt: 'KDL 团队', width: 56, draggable: 'false' }));
  const title = element('h1', { id: 'observation-title', className: 'obs-title', text: '智能观察', tabindex: '-1' });
  brand.append(title);
  const history = element('div', { className: 'obs-history-capsule', role: 'group', 'aria-label': '记录撤销与恢复' });
  const undo = button('', 'obs-icon-button', () => showHistory(false, undo), { 'aria-label': '撤销记录', title: '撤销记录', testId: 'undo-record', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'obs-history-popover', 'data-motion': 'none' });
  const redo = button('', 'obs-icon-button', () => showHistory(true, redo), { 'aria-label': '恢复记录', title: '恢复记录', testId: 'restore-record', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'obs-history-popover', 'data-motion': 'none' });
  undo.append(arrow()); redo.append(arrow(true)); history.append(undo, redo);
  const end = button('结束', 'obs-end-button', requestEnd, { 'aria-label': '结束本次观察', testId: 'end-observation' });
  header.append(brand, history, end);
  const summaryGroup = element('div', { className: 'obs-summary', 'data-page-enter': '1' });
  const contextLabel = element('p', { className: 'obs-context', testId: 'observation-context' });
  const summary = element('p', { className: 'obs-count', testId: 'observation-summary' });
  summaryGroup.append(contextLabel, summary);
  const list = element('div', { className: 'obs-records', testId: 'observation-records', 'data-page-enter': '2', 'aria-label': '观察记录' });
  const recorder = element('div', { className: 'obs-recorder', 'data-page-enter': '3', 'data-page-enter-after-flight': '' });
  const recordingStage = element('div', { className: 'obs-record-stage' });
  const glow = element('div', { className: 'obs-recorder-glow', 'aria-hidden': 'true' });
  const recordingLabel = element('p', { className: 'obs-recording-label', 'aria-live': 'off' });
  const recordButton = button('', 'obs-record-button', event => event.preventDefault(), { 'data-press': 'soft', 'aria-label': '按住说一条观察（模拟录音）', testId: 'record-button', 'aria-describedby': 'obs-recorder-help' });
  const recordVisual = element('span', { className: 'obs-record-visual' });
  const recordText = element('span', { className: 'obs-record-text', text: '按住说话' });
  const wave = element('span', { className: 'obs-wave', 'aria-hidden': 'true' });
  for (let index = 0; index < 47; index++) {
    const bar = element('i');
    bar.style.setProperty('--wave-height', `${6 + Math.sin(index * 1.7) ** 2 * 14 + Math.sin(index / 46 * Math.PI) * 9}px`);
    bar.style.setProperty('--wave-delay', `${index * -31}ms`);
    wave.append(bar);
  }
  recordVisual.append(recordText, wave); recordButton.append(recordVisual);
  const recorderHelp = element('p', { id: 'obs-recorder-help', className: 'obs-recorder-help', text: '模拟录音 · 不采集声音' });
  recordingStage.append(glow, recordButton);
  recorder.append(recordingLabel, recordingStage, recorderHelp);
  const foot = element('footer', { className: 'obs-footer', 'data-page-enter': '4', 'data-page-enter-after-flight': '' });
  foot.append(button('设置', 'obs-settings', showSettings, { 'aria-label': '观察设置', testId: 'observation-settings' }));
  const announcement = element('p', { className: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  shell.append(header, summaryGroup, list, recorder, foot, announcement);
  const recordViewport = createRecordViewport(list);

  function later(callback, delay) {
    const timer = setTimeout(() => { timers.delete(timer); if (!destroyed) callback(); }, delay);
    timers.add(timer); return timer;
  }
  function clearTimers() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    clearInterval(recordTicker); recordTicker = null;
    clearInterval(playbackTicker); playbackTicker = null;
    pointerId = null; heldKey = null; recordKey = null;
  }
  function announce(text) { announcement.textContent = text; }
  function afterChange(message, options) { render(options); if (message) announce(message); onChange(model.snapshot()); }
  function animateNew(node) {
    node.classList.add('obs-new-card');
  }
  function clearRecoveryMotions() { for (const finish of [...recoveryMotions.values()]) finish(); }
  function animateRecovery(card, previous) {
    const content = card.querySelector('.obs-pending-content,.obs-record-content');
    const targetHeight = card.getBoundingClientRect().height;
    const targetColor = getComputedStyle(card).backgroundColor;
    const before = previous.node.cloneNode(true);
    before.classList.remove('obs-new-card', 'press-hidden');
    before.classList.add('obs-recovery-before');
    before.setAttribute('aria-hidden', 'true'); before.inert = true;
    before.querySelectorAll('.obs-pending-actions,.press-copy').forEach(node => node.remove());
    for (const node of [before, ...before.querySelectorAll('*')]) {
      node.classList.remove('press-hidden');
      for (const attribute of [...node.attributes]) if (attribute.name === 'id' || attribute.name.startsWith('data-')) node.removeAttribute(attribute.name);
    }
    card.append(before); card.dataset.recovery = 'running';
    card.style.overflow = 'hidden';
    const duration = motionTokens.recoveryCardDuration, peakAt = motionTokens.recoveryCardPeakAt;
    const reservedHeight = Math.max(previous.rect.height, targetHeight);
    const shape = card.animate([
      { transform: 'scale(1)', height: `${previous.rect.height}px`, marginBottom: `${reservedHeight - previous.rect.height}px`, backgroundColor: previous.color, offset: 0, easing: 'cubic-bezier(.25,.65,.35,1)' },
      { transform: `scale(${motionTokens.recoveryCardPeak})`, height: `${previous.rect.height}px`, marginBottom: `${reservedHeight - previous.rect.height}px`, backgroundColor: previous.color, offset: peakAt, easing: 'cubic-bezier(.3,0,.3,1)' },
      { transform: 'scale(1)', height: `${targetHeight}px`, marginBottom: `${reservedHeight - targetHeight}px`, backgroundColor: targetColor, offset: 1 },
    ], { duration, fill: 'both' });
    const oldText = before.animate([{ opacity: 1 }, { opacity: 0 }], { delay: duration * peakAt, duration: 180, fill: 'both', easing: 'ease-out' });
    const newText = content.animate([{ opacity: 0 }, { opacity: 1 }], { delay: duration * peakAt + 70, duration: 280, fill: 'both', easing: 'ease-out' });
    const animations = [shape, oldText, newText];
    const finish = () => {
      recoveryMotions.delete(card);
      animations.forEach(animation => animation.cancel());
      before.remove(); card.style.overflow = ''; delete card.dataset.recovery;
    };
    recoveryMotions.set(card, finish);
    animations.forEach(animation => animation.finished.catch(() => {}));
    shape.finished.then(finish, () => {});
  }
  function render({ revealLatest = false } = {}) {
    if (captureView) { captureView.render(); return; }
    if (sessionView) { renderSession(); return; }
    recordViewport.fit();
    const scrollPosition = list.scrollTop;
    const state = model.snapshot();
    const previousCards = new Map([...list.children].map(node => [node.dataset.motionKey, {
      node, rect: node.getBoundingClientRect(), status: node.dataset.captureStatus, color: getComputedStyle(node).backgroundColor,
    }]));
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    shell.dataset.state = state.ended ? 'ended' : state.activeCapture?.status || 'idle';
    contextLabel.textContent = `${state.context.observer} · ${state.context.target} · ${state.ended ? '本次观察已结束' : '本次观察'}`;
    const revoked = state.records.filter(item => item.revoked).length;
    const outstanding = state.pendingCaptures.length + Number(Boolean(state.activeCapture));
    summary.textContent = m015
      ? `有效 ${state.records.length - revoked} 条 · 待处理 ${outstanding} 条 · ${revoked ? `已撤销 ${revoked} 条` : '暂无已撤销记录'}`
      : `${state.records.length - revoked} 条已入账 · ${outstanding} 条待处理 · ${revoked ? `${revoked} 条可恢复` : '暂无可恢复记录'}`;
    undo.disabled = state.ended || !state.records.some(item => !item.revoked);
    redo.disabled = state.ended || !revoked;
    end.disabled = state.ended;
    const visibleRecords = m015 ? state.records : state.records.filter(item => !item.revoked);
    const nextCards = [];
    if (!visibleRecords.length && !outstanding) {
      const empty = element('div', { className: 'obs-empty', testId: 'observation-empty' });
      empty.append(element('h2', { text: '等待第一条观察' }), element('p', { text: '按住下方按钮，说完后松开。' }));
      nextCards.push(empty);
    }
    function retain(item, make, extra = null) {
      const signature = JSON.stringify([item, extra]);
      const previous = previousCards.get(String(item.captureOrder));
      if (previous && cardSignatures.get(previous.node) === signature) return previous.node;
      const node = make(); cardSignatures.set(node, signature); return node;
    }
    for (const record of visibleRecords) nextCards.push(retain(record, () => recordCard(record, state.ended), state.ended));
    const captures = [...state.pendingCaptures, ...(state.activeCapture ? [state.activeCapture] : [])].sort((a, b) => a.captureOrder - b.captureOrder);
    for (const capture of captures) nextCards.push(retain(capture, () => captureCard(capture)));
    const following = revealLatest || nextCards.some(node => node.dataset.recordId && previousCards.get(node.dataset.motionKey)?.status);
    // Leave unchanged cards connected: another capture must not restart their entry animation.
    const retained = new Set(nextCards);
    for (const node of [...list.children]) if (!retained.has(node)) { recoveryMotions.get(node)?.(); node.remove(); }
    nextCards.forEach((node, index) => { if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null); });
    list.scrollTop = scrollPosition;
    for (const node of list.children) {
      const key = node.dataset.motionKey;
      if (!key || reduceMotion) continue;
      const previous = previousCards.get(key);
      if (node === previous?.node) continue;
      if (!previous || (revealLatest && node === list.lastElementChild)) animateNew(node);
      else if (shell.isConnected && node.animate) {
        const retry = ['error', 'storage-error', 'short', 'interrupted', 'missing-audio'].includes(previous.status) && ['pending', 'saving', 'rerecord'].includes(node.dataset.captureStatus);
        const finalized = previous.status && node.dataset.recordId;
        if (retry || finalized) animateRecovery(node, previous);
        else if (!following) {
          const dy = previous.rect.top - node.getBoundingClientRect().top;
          if (Math.abs(dy) > 1) node.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: motionTokens.enterPop, easing: motionTokens.land });
        }
      }
    }
    if (following || list.dataset.following) recordViewport.reveal();
    const active = state.activeCapture;
    const recording = active?.status === 'recording';
    recorder.dataset.recording = String(recording);
    recordButton.disabled = state.ended || Boolean(active && !['recording', 'rerecord'].includes(active.status));
    recordText.textContent = state.ended ? '本次观察已结束' : active?.status === 'saving' ? '原音保存中…' : active?.status === 'rerecord' ? '按住重新录音' : active && !recording ? '请先处理当前片段' : '按住说话';
    recordingLabel.hidden = !recording;
    if (recording) recordingLabel.textContent = `模拟录音 · ${durationText(Date.now() - active.startedAt)}`;
    recorderHelp.textContent = recording ? '' : state.ended ? '已封存模拟记录' : active?.status === 'saving' ? '模拟保存成功后可继续录下一条' : '模拟录音 · 不采集声音';
    recordButton.setAttribute('aria-pressed', String(recording));
    // Background recognition can rebuild the record list while an editor is open.
    const reanchor = (motion, trigger) => {
      if (!motion || !trigger || trigger.isConnected) return trigger;
      const updated = shell.querySelector(`[data-testid="${trigger.dataset.testid}"]`);
      if (updated) motion.reanchor(updated, updated.closest('.obs-action-capsule') || updated);
      return updated || trigger;
    };
    dialogTrigger = reanchor(dialogMotion, dialogTrigger);
    if (closingDialog) closingDialog.trigger = reanchor(closingDialog.motion, closingDialog.trigger);
    updatePlayback();
  }
  function canEnterRecordingDemo() {
    return typeof onDemoRecording === 'function' && sessionView?.session.status === 'observing' && !sessionView.busy && !sessionView.retry
      && !sessionView.session.recordCount && !sessionView.session.pendingCount && !sessionView.session.issueCount;
  }
  function renderSession() {
    const { session, busy, message, tone, retry } = sessionView;
    const ended = session.status === 'ended';
    const blocked = session.recordCount > 0 || session.pendingCount > 0 || session.issueCount > 0;
    const demo = typeof onDemoRecording === 'function', canTryRecording = canEnterRecordingDemo();
    shell.dataset.state = ended ? 'ended' : busy ? 'saving' : 'idle';
    shell.dataset.sessionId = session.id;
    shell.setAttribute('aria-busy', String(Boolean(busy)));
    contextLabel.textContent = `${session.observer} · ${session.target} · ${ended ? '本次观察已结束' : '本次观察'}`;
    summary.textContent = `${session.recordCount} 条记录 · ${session.pendingCount} 条待处理${session.issueCount ? ` · ${session.issueCount} 项需检查` : ''}`;
    undo.disabled = redo.disabled = true;
    end.disabled = ended || busy || blocked || retry === 'recover';
    end.textContent = busy ? '保存中…' : '结束';
    end.setAttribute('aria-busy', String(Boolean(busy)));
    const content = element('div', { className: 'obs-empty session-state', testId: 'observation-empty' });
    content.append(element('h2', { text: ended ? '本场观察已结束' : blocked ? '已恢复这场观察' : '等待第一条观察' }));
    content.append(element('p', { text: ended ? '本场内容已封存。可以开始下一场观察。' : blocked ? '已有记录或待处理事项已保留，相关处理功能开放后再继续。' : demo ? '观察背景已锁定，按住下方按钮体验。' : '观察背景已锁定，录音功能将在后续开放。' }));
    if (message) content.append(element('p', { className: 'session-feedback', 'data-tone': tone || 'info', text: message, role: 'status', testId: 'session-feedback' }));
    if (retry && !busy) content.append(button('重新检查', 'obs-secondary-button', onRetry, { testId: 'session-retry' }));
    if (ended) content.append(button('开始新课堂', 'obs-primary-button', onNewClass, { testId: 'new-class' }));
    list.replaceChildren(content);
    recordButton.disabled = !canTryRecording;
    recordButton.setAttribute('aria-label', ended ? '本次观察已结束' : demo ? canTryRecording ? '按住说一条观察（模拟录音）' : '请先完成当前课堂状态检查' : '录音功能将在后续开放');
    recordButton.setAttribute('aria-pressed', 'false');
    recordText.textContent = ended ? '本次观察已结束' : demo ? busy ? '请稍候…' : blocked || retry ? '请先处理当前事项' : '按住说话' : '录音暂未开放';
    recorderHelp.textContent = ended ? '本场内容已封存' : demo ? '模拟录音 · 不采集声音' : '录音功能将在后续开放';
    recordingLabel.hidden = true;
    foot.hidden = true;
  }
  function recordCard(record, ended) {
    const card = element('article', { className: `obs-record-card${m015 && record.revoked ? ' obs-record-card--revoked' : ''}`, 'data-record-id': record.id, 'data-motion-key': record.captureOrder, 'data-revoked': String(Boolean(record.revoked)), testId: `record-${record.id}` });
    const content = element('div', { className: 'obs-record-content' }); card.append(content);
    const meta = element('div', { className: 'obs-card-meta' });
    meta.append(element('strong', { text: `第 ${record.id} 条` }), element('time', { text: timeText(record.capturedAt), datetime: new Date(record.capturedAt).toISOString() }), element('span', { className: 'obs-source-tag', text: record.textSource === 'manual' ? '手动输入' : '语音转写' }));
    const text = element('p', { className: 'obs-record-text-content', text: record.editedText ?? record.rawText });
    content.append(meta, text);
    if (record.editedText !== null) content.append(element('p', { className: 'obs-revision-note', text: m015 ? '已修订 · 首次原文完整保留' : '已修订 · 原文完整保留' }));
    if (m015 && record.revoked) content.append(element('p', { className: 'obs-revoked-note', text: '已撤销 · 原文和原音仍保留', role: 'status' }));
    if (record.reviewReasons.length) content.append(element('p', { className: 'obs-review-note', text: record.demoAudioAvailable ? '已达 25 秒上限 · 需技术复核' : '原音证据缺失 · 已确认手动输入' }));
    if (record.demoAudioAvailable) {
      const player = element('div', { className: 'obs-player' });
      const play = playbackButton(record, () => togglePlayback(record.id));
      const track = element('div', { className: 'obs-play-track', role: 'progressbar', 'aria-label': `第 ${record.id} 条模拟播放进度`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'data-progress-id': record.id });
      track.append(element('span', { className: 'obs-play-fill' }));
      player.append(play, track, element('span', { className: 'obs-duration', text: durationText(record.durationMs) }));
      content.append(player);
    }
    const actions = element('div', { className: 'obs-card-actions' });
    const capsule = element('div', { className: 'obs-action-capsule', role: 'group', 'aria-label': `第 ${record.id} 条文字操作` });
    capsule.append(button(m015 ? '原文与历史' : '原文修订', 'obs-subtle-button', event => showDetails(record.id, event.currentTarget), { 'aria-label': `查看第 ${record.id} 条原文与历史`, testId: `details-${record.id}`, 'data-motion': 'none' }));
    if (!ended && !record.revoked) capsule.append(button('修改文字', 'obs-subtle-button', event => showEdit(record.id, event.currentTarget), { 'aria-label': `修改第 ${record.id} 条文字`, testId: `edit-${record.id}`, 'data-motion': 'none' }));
    if (m015 && !ended && record.revoked) capsule.append(button('恢复记录', 'obs-subtle-button', event => showRevisionConfirmation(record.id, true, event.currentTarget), { 'aria-label': `恢复第 ${record.id} 条记录`, testId: `restore-card-${record.id}`, 'data-motion': 'none' }));
    actions.append(capsule); content.append(actions); return card;
  }
  function captureCard(capture) {
    const card = element('article', { className: `obs-pending-card ${['error', 'storage-error'].includes(capture.status) ? 'obs-pending-card--error' : ''}`, 'data-capture-key': capture.key, 'data-capture-status': capture.status, 'data-motion-key': capture.captureOrder, testId: 'pending-capture', tabindex: '-1' });
    const content = element('div', { className: 'obs-pending-content' });
    card.append(content);
    content.append(element('strong', { className: 'obs-pending-meta', text: `处理中 · ${timeText(capture.capturedAt)}` }), element('p', { className: 'obs-pending-title', text: CAPTURE_LABELS[capture.status] || '等待处理' }));
    if (capture.status === 'pending') content.append(element('p', { text: '可继续录下一条；此卡尚未正式入账。' }));
    if (capture.status === 'ready') content.append(element('p', { text: '前面的片段处理完成后，按采集顺序入账。' }));
    const actions = element('div', { className: 'obs-pending-actions' });
    if (['short', 'interrupted', 'missing-audio'].includes(capture.status)) {
      actions.append(button('重新录音', 'obs-secondary-button', () => { if (!model.rerecord(capture.key)) return; afterChange('请按住下方按钮重新录音'); recordButton.focus({ preventScroll: true }); }, { testId: 'rerecord-capture' }), button('手动输入', 'obs-primary-button', event => showManual(capture.key, event.currentTarget), { testId: 'manual-capture', 'data-motion': 'none' }));
    }
    if (['error', 'storage-error'].includes(capture.status)) {
      content.append(element('p', { text: capture.status === 'error' ? '模拟原音保留，可重试识别。' : '暂停新增录音，请重试保存；不会自动清空记录。' }));
      actions.append(button(capture.status === 'error' ? '重新识别' : '重试保存', 'obs-primary-button', () => {
        const next = model.retry(capture.key); if (!next) return; afterChange('开始模拟重试');
        [...list.children].find(node => node.dataset.captureKey === capture.key)?.focus({ preventScroll: true });
        if (next === 'saving') scheduleSave(capture.key); else if (next === 'pending') scheduleRecognition(capture.key);
      }, { testId: 'retry-capture' }));
    }
    if (actions.childElementCount) content.append(actions);
    return card;
  }
  function scheduleRecognition(key) {
    later(() => { if (model.recognize(key)) afterChange('模拟转写完成，已按采集顺序更新账本'); }, 1800);
  }
  function scheduleSave(key) {
    later(() => { if (model.saved(key)) { afterChange('模拟原音已保存，可继续录下一条', { revealLatest: true }); scheduleRecognition(key); } }, 650);
  }
  function beginRecording() {
    if (recordButton.disabled || dialog?.open) return;
    if (sessionView) {
      if (!canEnterRecordingDemo()) return;
      // Only the mock host opts in. Detach its session controller before fixture
      // recording starts, so generated cards never enter a persistence adapter.
      sessionView = null;
      delete shell.dataset.sessionId;
      foot.hidden = false;
      onDemoRecording();
    }
    recordKey = model.resumeRecording();
    if (!recordKey) return;
    afterChange('模拟录音开始');
    clearInterval(recordTicker);
    recordTicker = setInterval(() => {
      const active = model.snapshot().activeCapture;
      if (active?.status !== 'recording') return;
      const elapsed = Date.now() - active.startedAt;
      recordingLabel.textContent = `模拟录音 · ${durationText(elapsed)}`;
      if (elapsed >= 25000) stopRecording('max-duration');
    }, 100);
  }
  function stopRecording(reason = 'release') {
    if (captureController) return;
    clearInterval(recordTicker); recordTicker = null;
    const key = model.stop(reason);
    if (!key) return;
    pointerId = null; heldKey = null; recordKey = null;
    afterChange(reason === 'interrupted' ? '模拟录音已中断，请选择处理方式' : '模拟录音已结束', { revealLatest: true });
    if (model.snapshot().activeCapture?.status === 'saving') scheduleSave(key);
  }
  recordButton.addEventListener('pointerdown', event => {
    if (captureController) return;
    if (event.button !== 0 || pointerId !== null || recordButton.disabled) return;
    event.preventDefault(); pointerId = event.pointerId;
    recordButton.setPointerCapture?.(event.pointerId); beginRecording();
  });
  recordButton.addEventListener('pointerup', event => { if (event.pointerId === pointerId) stopRecording(); });
  recordButton.addEventListener('pointercancel', () => stopRecording('interrupted'));
  recordButton.addEventListener('lostpointercapture', () => { if (pointerId !== null) stopRecording('interrupted'); });
  recordButton.addEventListener('keydown', event => {
    if (captureController) return;
    if (![' ', 'Enter'].includes(event.key) || event.repeat || heldKey !== null) return;
    event.preventDefault(); heldKey = event.key; beginRecording();
  });
  recordButton.addEventListener('keyup', event => { if (event.key === heldKey) { event.preventDefault(); stopRecording(); } });
  recordButton.addEventListener('blur', () => { if (heldKey !== null) stopRecording('interrupted'); });
  function onHidden() {
    if (!document.hidden) return;
    clearRecoveryMotions();
    if (!dialog?.querySelector('textarea')) closeDialog(true);
    stopRecording('interrupted');
    closeHistoryPopover(true, false);
    clearClosingHistoryPopover();
  }
  function onWindowBlur() {
    clearRecoveryMotions();
    // Soft-keyboard dismissal may blur the window. It is not an editor dismissal.
    if (dialog?.classList.contains('obs-anchored-dialog') && !dialog.querySelector('textarea')) closeDialog(true);
    stopRecording('interrupted');
    closeHistoryPopover(true, false);
    clearClosingHistoryPopover();
  }
  function onHistoryPopoverPointerDown(event) {
    historyDismissPointer = null;
    if (!historyPopover || historyPopover.contains(event.target) || history.contains(event.target)) return;
    historyDismissPointer = event.pointerId;
    event.preventDefault();
    event.stopPropagation();
    closeHistoryPopover();
  }
  function onHistoryPopoverClick(event) {
    if (historyDismissPointer === null || (event.pointerId !== undefined && event.pointerId !== historyDismissPointer)) return;
    historyDismissPointer = null;
    event.preventDefault(); event.stopPropagation();
  }
  function onHistoryPopoverKeyDown(event) {
    if (!historyPopover) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); closeHistoryPopover();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && historyPopover.contains(event.target)) {
      event.preventDefault();
      const choices = [...historyPopover.querySelectorAll('.obs-history-option')];
      const index = choices.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : Math.max(0, Math.min(choices.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      choices[next]?.focus({ preventScroll: true });
      choices[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  function onViewportChange() {
    recordViewport.fit();
    clearRecoveryMotions();
    clearClosingDialog();
    if (dialogMotion && dialogTrigger) dialogMotion.settle(positionAnchoredDialog(dialog, dialogTrigger));
    if (dialog?.querySelector('textarea')) {
      const visibleHeight = window.visualViewport?.height || innerHeight;
      editorViewportHeight = Math.max(editorViewportHeight, visibleHeight);
      dialog.dataset.keyboard = visibleHeight < editorViewportHeight - 100 ? 'open' : 'closed';
      cancelAnimationFrame(dialogLayoutFrame);
      // The fixed canvas is resized in another frame; anchor again to its settled geometry.
      dialogLayoutFrame = requestAnimationFrame(() => requestAnimationFrame(() => {
        if (dialogMotion && dialogTrigger) dialogMotion.settle(positionAnchoredDialog(dialog, dialogTrigger));
      }));
    }
    clearClosingHistoryPopover();
    if (historyPopover && historyPopoverTrigger) historyMotion?.settle(positionHistoryPopover(historyPopover));
  }
  function onRecordListScroll() {
    if (dialogMotion && dialogTrigger) dialogMotion.settle(positionAnchoredDialog(dialog, dialogTrigger));
    closingDialog?.motion?.followTrigger?.();
  }
  list.addEventListener('scroll', onRecordListScroll, { passive: true });
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('pointerdown', onHistoryPopoverPointerDown, true);
  document.addEventListener('click', onHistoryPopoverClick, true);
  document.addEventListener('keydown', onHistoryPopoverKeyDown, true);
  window.addEventListener('resize', onViewportChange);
  window.visualViewport?.addEventListener('resize', onViewportChange);
  window.visualViewport?.addEventListener('scroll', onViewportChange);
  const historyMotionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  historyMotionPreference.addEventListener('change', onViewportChange);

  function clearClosingDialog() {
    if (!closingDialog) return;
    closingDialog.motion?.destroy(); closingDialog.node.close(); closingDialog.node.remove(); closingDialog = null;
  }
  function positionAnchoredDialog(node, trigger) {
    const box = trigger.getBoundingClientRect(), viewport = window.visualViewport;
    const leftEdge = (viewport?.offsetLeft || 0) + 12, topEdge = (viewport?.offsetTop || 0) + 12;
    const rightEdge = leftEdge + (viewport?.width || innerWidth) - 24, bottomEdge = topEdge + (viewport?.height || innerHeight) - 24;
    const down = (box.top + box.bottom) / 2 < (topEdge + bottomEdge) / 2;
    const available = Math.max(80, down ? bottomEdge - box.bottom - 10 : box.top - 10 - topEdge);
    const body = node.firstElementChild;
    const compact = node.classList.contains('obs-compact-dialog');
    const canvas = Math.min(shell.getBoundingClientRect().width || 390, rightEdge - leftEdge + 24);
    const largeText = parseFloat(getComputedStyle(body).fontSize) > 20;
    const manual = body.classList.contains('obs-manual-editor');
    const issue = body.classList.contains('m015-issue-panel');
    const revision = body.classList.contains('m015-edit-panel') && !issue;
    const historyDetails = body.classList.contains('m015-history-panel');
    const wide = revision || historyDetails || issue;
    const width = compact ? Math.min(largeText || manual || wide ? 360 : 320, canvas * (largeText ? .92 : manual ? .78 : wide ? .84 : .58), rightEdge - leftEdge) : Math.min(360, rightEdge - leftEdge);
    body.style.width = `${width - 2}px`; body.style.maxHeight = `${available - 2}px`;
    if (compact) body.style.height = issue ? 'auto' : `${Math.min(wide ? Math.max(360, width / .78) : width / .92 - 2, available - 2)}px`;
    const height = body.offsetHeight + 2;
    node.dataset.direction = down ? 'down' : 'up';
    const target = { x: Math.max(leftEdge, Math.min(box.right - width, rightEdge - width)), y: down ? box.bottom + 10 : box.top - height - 10, width, height };
    target.y = Math.max(topEdge, Math.min(bottomEdge - height, target.y));
    return target;
  }
  function closeDialog(immediate = false, restoreFocus = true) {
    if (immediate === true) clearClosingDialog();
    if (!dialog) return;
    // Closing never commits. Only the explicit check button calls the model's save.
    if (dialogDraftKey) drafts.delete(dialogDraftKey);
    dialogDraftKey = null;
    cancelAnimationFrame(dialogLayoutFrame);
    const closing = dialog;
    dialogDismiss?.destroy(); dialogDismiss = null;
    const motion = dialogMotion;
    const trigger = dialogTrigger;
    dialogMotion = null; dialogTrigger = null;
    const returnFocus = dialogReturnFocus;
    dialog = null;
    const finish = () => {
      if (closingDialog?.node === closing) closingDialog = null;
      motion?.destroy();
      closing.close(); closing.remove();
      if (restoreFocus && !dialog && !destroyed) {
        const updated = returnFocus?.dataset.testid && shell.querySelector(`[data-testid="${returnFocus.dataset.testid}"]`);
        if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
        else if (updated) updated.focus({ preventScroll: true });
        else if (shell.isConnected) title.focus({ preventScroll: true });
      }
    };
    if (immediate === true || destroyed || !closing.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
    else {
      closing.inert = true;
      closingDialog = { node: closing, motion, trigger };
      if (motion) { motion.close(finish); return; }
      const animation = closing.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(24px)', opacity: 0 }], { duration: motionTokens.fast, easing: motionTokens.glide, fill: 'forwards' });
      animation.finished.then(finish, finish);
    }
  }
  function clearClosingHistoryPopover() {
    if (!historyPopoverClosing) return;
    historyPopoverClosing.motion?.destroy();
    historyPopoverClosing.node.remove();
    historyPopoverClosing = null;
  }
  function setHistoryTriggerState(trigger = null) {
    undo.setAttribute('aria-expanded', String(trigger === undo));
    redo.setAttribute('aria-expanded', String(trigger === redo));
  }
  function positionHistoryPopover(popover) {
    const shellBox = shell.getBoundingClientRect();
    const triggerBox = history.getBoundingClientRect();
    const padding = 16;
    const width = Math.max(1, Math.min(280, shellBox.width - padding * 2));
    const idealLeft = triggerBox.right - shellBox.left - width;
    const left = Math.max(padding, Math.min(shellBox.width - width - padding, idealLeft));
    const top = triggerBox.bottom - shellBox.top + 10;
    const body = popover.querySelector('.obs-history-popover__body');
    const available = Math.max(80, window.innerHeight - Math.max(0, shellBox.top + top) - 16);
    body.style.width = `${width - 2}px`;
    body.style.maxHeight = `${available - 2}px`;
    popover.style.width = `${width}px`;
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
    return { x: left, y: top, width, height: body.offsetHeight + 2 };
  }
  function closeHistoryPopover(immediate = false, returnFocus = true) {
    if (!historyPopover) return;
    const closing = historyPopover;
    const focusTarget = historyPopoverReturnFocus;
    const closingMotion = historyMotion;
    historyMotion = null;
    historyPopover = null;
    historyPopoverReturnFocus = null;
    historyPopoverTrigger = null;
    setHistoryTriggerState();
    const finish = () => {
      if (historyPopoverClosing?.node === closing) historyPopoverClosing = null;
      closing.remove();
      if (returnFocus && !historyPopover && !destroyed) {
        if (focusTarget?.isConnected && !focusTarget.disabled) focusTarget.focus({ preventScroll: true });
        else if (shell.isConnected) title.focus({ preventScroll: true });
      }
    };
    if (immediate || destroyed || !closing.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      closingMotion?.destroy();
      finish();
      return;
    }
    closing.inert = true;
    closing.setAttribute('aria-hidden', 'true');
    closing.removeAttribute('id'); closing.removeAttribute('data-testid');
    closing.classList.remove('obs-history-popover');
    closing.classList.add('obs-history-morph-closing');
    closing.querySelectorAll('[id],[data-testid]').forEach(node => { node.removeAttribute('id'); node.removeAttribute('data-testid'); });
    const entry = { node: closing, motion: closingMotion };
    historyPopoverClosing = entry;
    closingMotion.close(() => { if (historyPopoverClosing === entry) finish(); });
  }
  function openDialog(heading, description = '', trigger = null, compact = false) {
    closeHistoryPopover(true, false);
    clearClosingHistoryPopover();
    closeDialog(true);
    dialogReturnFocus = trigger || document.activeElement;
    dialog = element('dialog', { className: 'obs-dialog', 'aria-labelledby': 'obs-dialog-title', testId: 'observation-dialog' });
    const panel = element('div', { className: 'obs-dialog-content' });
    const headingRow = element('div', { className: 'obs-dialog-heading' });
    headingRow.append(element('h2', { text: heading, id: 'obs-dialog-title' }));
    if (compact) { dialog.classList.add('obs-compact-dialog'); if (!m015) headingRow.classList.add('visually-hidden'); dialog.setAttribute('tabindex', '-1'); dialog.setAttribute('aria-modal', 'true'); }
    else headingRow.append(button('关闭', 'obs-subtle-button', closeDialog, { 'aria-label': '关闭弹层' }));
    panel.append(headingRow);
    if (description) panel.append(element('p', { className: 'obs-dialog-description', text: description }));
    dialog.append(panel); (compact ? document.body : shell).append(dialog);
    if (trigger) dialog.classList.add('obs-anchored-dialog');
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (dialog?.dataset.keyboard === 'open' && dialog.querySelector('textarea')) { dialog.querySelector('textarea').blur(); return; }
      closeDialog();
    });
    if (!compact) dialog.addEventListener('click', event => { if (event.target === dialog) closeDialog(); });
    if (compact) {
      dialog.show();
      dialogDismiss = installCompactDismiss({ dialog, panel, onDismiss: ({ restoreFocus }) => closeDialog(false, restoreFocus) });
    } else dialog.showModal();
    if (trigger) {
      dialogTrigger = trigger;
      const current = dialog;
      queueMicrotask(() => {
        if (dialog !== current) return;
        const target = positionAnchoredDialog(current, trigger);
        dialogMotion = createHistoryPopoverMotion({ surface: current, body: panel, capsule: trigger.closest('.obs-action-capsule') || trigger, trigger, shell, target, viewport: true, direction: current.dataset.direction,
          onOpened: () => { if (dialog === current) (panel.querySelector('textarea') || panel.querySelector('button') || (panel.tabIndex === 0 ? panel : current)).focus({ preventScroll: true }); } });
      });
    }
    return panel;
  }
  function showDetails(id, trigger) {
    const record = findRecord(id); if (!record) return;
    const panel = openDialog(`第 ${id} 条${m015 ? '原文与历史' : '原文修订'}`, `采集时间 ${timeText(record.capturedAt)}`, trigger, true);
    if (m015) panel.classList.add('m015-history-panel');
    panel.tabIndex = 0;
    panel.append(element('h3', { text: record.textSource === 'manual' ? '手动输入原文' : '首次原始转写' }), element('p', { className: 'obs-original-text', text: record.rawText }));
    if (!record.demoAudioAvailable) panel.append(element('p', { className: 'obs-review-note', text: '原音证据缺失：已由用户确认手动输入，没有音频文件。' }));
    if (m015) {
      panel.append(element('h3', { text: '当前有效文字' }), element('p', { className: 'obs-current-text', text: record.editedText ?? record.rawText }));
      if (record.editedText === null) panel.append(element('p', { className: 'obs-revision-note', text: '与首次原文相同' }));
      panel.append(element('p', { className: record.revoked ? 'obs-revoked-note' : 'obs-current-state', text: `当前状态：${record.revoked ? '已撤销，原文和原音仍保留' : '有效'}` }));
    }
    panel.append(element('h3', { text: '修订与状态轨迹' }));
    if (!record.revisionHistory.length) panel.append(element('p', { text: m015 ? '尚无修改、撤销或恢复记录。' : '暂无修订。' }));
    for (const revision of record.revisionHistory) panel.append(element('p', { className: 'obs-history-entry', text: `${timeText(revision.at)} · ${revision.type === 'edit' ? `修改文字：${revision.before} → ${revision.after}` : revision.type === 'revoke' ? '撤销记录' : '恢复记录'}` }));
  }
  function showWriteIssue(panel, record, kind, proposedText = '') {
    panel.querySelectorAll('button,textarea').forEach(node => { node.disabled = true; });
    for (const child of [...panel.children]) if (!child.classList.contains('obs-dialog-heading')) child.hidden = true;
    panel.classList.add('m015-issue-panel');
    const issue = element('section', { className: 'm015-write-issue', role: 'alert', testId: 'm015-write-issue' });
    issue.append(element('h3', { text: kind === 'result-unknown' ? '保存结果待确认' : '记录已在另一页面更新' }));
    const explanation = element('p', { text: kind === 'result-unknown' ? '本次操作可能已经提交。先查询原操作，不能再次写入一条历史。' : '本次操作未保存。请载入最新记录，再决定是否重新操作。' });
    issue.append(explanation);
    if (proposedText) issue.append(element('p', { className: 'obs-history-entry', text: `本页尚未保存的文字：${proposedText}` }));
    const actions = element('div', { className: 'm015-issue-actions' });
    let retryReady = false;
    const resolve = button(kind === 'result-unknown' ? '查询原操作' : '载入最新记录', 'obs-primary-button', async () => {
      resolve.disabled = true; close.disabled = true;
      let result;
      if (!captureController) {
        model.resolveDemoIssue(record.id, proposedText); result = { status: 'saved' };
      } else if (kind !== 'result-unknown') result = await captureController.loadLatestRecord(record.recordId);
      else if (retryReady) result = await captureController.retryRecordOperation(record.recordId);
      else result = await captureController.queryRecordOperation(record.recordId);
      if (result?.status === 'retry-ready') {
        retryReady = true; explanation.textContent = '已确认原操作尚未写入。现在可以使用同一操作标识重试，不会生成第二条历史。';
        resolve.textContent = '重试原操作'; resolve.disabled = false; close.disabled = false; resolve.focus({ preventScroll: true }); return;
      }
      if (result?.status === 'result-unknown' || result?.status === 'failed' || result?.status === 'unavailable') {
        explanation.textContent = result.status === 'result-unknown' ? '原操作结果仍无法确认，请稍后再次查询。' : '本机记录暂时无法读取；已有内容未被改动。';
        resolve.disabled = false; close.disabled = false; resolve.focus({ preventScroll: true }); return;
      }
      closeDialog(true);
      if (captureView) captureView.render(); else afterChange('');
      announce(kind === 'result-unknown' ? (captureController ? '已核对原操作结果，没有重复写入' : '已查询原操作；模拟修改只写入一次') : '已载入另一页面的最新记录；本次操作未覆盖它');
    }, { testId: kind === 'result-unknown' ? 'query-original-operation' : 'load-latest-record' });
    const close = button('关闭', 'obs-secondary-button', () => closeDialog(), { testId: 'close-write-issue' });
    actions.append(close, resolve); issue.append(actions); panel.append(issue);
    if (dialogMotion && dialogTrigger) queueMicrotask(() => dialogMotion?.settle(positionAnchoredDialog(dialog, dialogTrigger)));
    resolve.focus({ preventScroll: true });
  }
  function textEditor(panel, draftKey, initialText, labelText, onSave, compact = false) {
    dialogDraftKey = draftKey;
    editorViewportHeight = window.visualViewport?.height || innerHeight;
    const recordKey = dialogTrigger?.closest('[data-motion-key]')?.dataset.motionKey;
    const label = element('label', { className: 'obs-editor-label', for: 'obs-text-editor', text: labelText });
    if (compact) { if (!m015) label.classList.add('visually-hidden'); panel.classList.add('obs-compact-editor'); }
    const textarea = element('textarea', { className: 'obs-text-editor', id: 'obs-text-editor', rows: '5', testId: 'observation-text-editor' });
    textarea.value = drafts.get(draftKey) ?? initialText;
    textarea.addEventListener('input', () => { drafts.set(draftKey, textarea.value); save.disabled = !textarea.value.trim(); });
    const save = button(compact ? '' : '确认保存', compact ? 'obs-save-check' : 'obs-primary-button', async () => {
      save.disabled = true; textarea.disabled = true; save.setAttribute('aria-busy', 'true');
      const result = await onSave(textarea.value);
      save.removeAttribute('aria-busy');
      if (result === 'same') {
        drafts.delete(draftKey); textarea.blur(); closeDialog(); afterChange('文字没有变化，未追加修订历史');
      } else if (result === 'conflict' || result === 'result-unknown') {
        const recordId = Number(draftKey.replace('edit-', ''));
        const record = findRecord(recordId);
        if (record) showWriteIssue(panel, record, result, textarea.value);
      } else if (result) {
        drafts.delete(draftKey); textarea.blur(); closeDialog();
        if (captureView) { captureView.render(); announce('文字已保存，首次原文完整保留'); }
        else afterChange('模拟文字已保存，首次原文完整保留');
        if (recordKey !== undefined) recordViewport.focusRecord(recordKey);
      }
      else {
        textarea.disabled = false; save.disabled = !textarea.value.trim();
        if (dialogMotion && dialogTrigger) dialogMotion.settle(positionAnchoredDialog(dialog, dialogTrigger));
      }
    }, { testId: 'save-record-text', 'aria-label': '确认保存' });
    if (compact) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', 'M4 12l5 5L20 6'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2.5'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round'); svg.append(path); save.append(svg);
    }
    save.disabled = !textarea.value.trim();
    if (compact) {
      const toolbar = element('div', { className: 'obs-editor-toolbar' });
      const cancel = button('', 'obs-editor-exit', () => closeDialog(), { 'aria-label': '退出修改', testId: 'exit-record-text', 'data-motion': 'none' });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', 'M6 6l12 12M18 6 6 18'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2'); path.setAttribute('stroke-linecap', 'round'); svg.append(path); cancel.append(svg);
      save.dataset.motion = 'none'; toolbar.append(cancel, save); panel.append(label, toolbar, textarea);
    } else panel.append(label, textarea, save);
    if (!dialog.classList.contains('obs-anchored-dialog')) later(() => textarea.focus(), 0);
    return { textarea, save };
  }
  function showEdit(id, trigger) {
    const record = findRecord(id); if (!record || record.revoked) return;
    const expectedRevisionCount = record.revisionHistory.length;
    const panel = openDialog(`修改第 ${id} 条文字`, '', trigger, true);
    if (m015) {
      panel.classList.add('m015-edit-panel');
      panel.append(element('p', { className: 'obs-editor-label', text: '首次原文（只读）' }), element('p', { className: 'obs-original-text', text: record.rawText }));
    }
    textEditor(panel, `edit-${id}`, record.editedText ?? record.rawText, m015 ? '当前文字' : '修改文字', text => {
      const value = String(text).trim();
      if (m015 && value === (record.editedText ?? record.rawText)) return 'same';
      if (captureController?.editRecord) return captureController.editRecord({ recordId: record.recordId, expectedRevisionCount, text: value }).then(result => result.status);
      if (m015 && record.demoWriteIssue === 'conflict-edit') return 'conflict';
      if (m015 && record.demoWriteIssue === 'result-unknown') return 'result-unknown';
      return model.edit(id, text);
    }, true);
  }
  function showManual(key, trigger) {
    const state = model.snapshot();
    const capture = [...state.pendingCaptures, state.activeCapture].find(item => item?.key === key); if (!capture) return;
    const panel = openDialog('手动输入原文', '', trigger, true);
    panel.classList.add('obs-manual-editor');
    let acknowledge = null;
    if (!capture.demoAudioAvailable) {
      const label = element('label', { className: 'obs-acknowledge' });
      acknowledge = element('input', { type: 'checkbox', testId: 'missing-audio-confirm' });
      label.append(acknowledge, element('span', { text: '确认无原音，仍将手动文字入账并保留缺失标记。' }));
      panel.append(label);
    }
    const warning = element('p', { className: 'obs-review-note', role: 'alert' }); warning.hidden = true;
    textEditor(panel, `manual-${key}`, '', '手动输入原文', text => {
      if (acknowledge && !acknowledge.checked) { warning.hidden = false; warning.textContent = '请先确认原音证据缺失。'; acknowledge.focus({ preventScroll: true }); return false; }
      return model.manual(key, text, Boolean(acknowledge?.checked));
    }, true);
    if (acknowledge) panel.append(acknowledge.closest('label'));
    panel.append(warning);
  }
  function showRevisionConfirmation(id, restoring, trigger) {
    const record = findRecord(id);
    if (!record || record.revoked !== restoring) return;
    const action = restoring ? '恢复' : '撤销';
    const panel = openDialog(`${action}第 ${id} 条记录？`, restoring ? '恢复后记录重新计入有效记录；文字、原音、编号和历史都不会改变。' : '只标记为已撤销；首次原文、原音、编号和历史都会保留。', trigger);
    panel.append(element('p', { className: 'obs-history-entry m015-confirm-preview', text: record.editedText ?? record.rawText }));
    const actions = element('div', { className: 'm015-confirm-actions' });
    actions.append(button('取消', 'obs-secondary-button', () => closeDialog(), { testId: `cancel-${restoring ? 'restore' : 'revoke'}-${id}` }));
    actions.append(button(restoring ? '恢复记录' : '确认撤销', restoring ? 'obs-primary-button' : 'obs-danger-button', async event => {
      const current = findRecord(id);
      if (!current) return;
      if (m015 && current.demoWriteIssue === `conflict-${restoring ? 'restore' : 'revoke'}`) {
        showWriteIssue(panel, current, 'conflict');
        return;
      }
      const submitButton = event.currentTarget;
      submitButton.disabled = true;
      if (captureController?.revokeRecord) {
        const fn = restoring ? captureController.restoreRecord : captureController.revokeRecord;
        const result = await fn({ recordId: current.recordId, expectedRevisionCount: record.revisionHistory.length });
        if (result.status === 'conflict' || result.status === 'result-unknown') { showWriteIssue(panel, current, result.status); return; }
        if (result.status !== 'saved') { submitButton.disabled = false; return; }
      } else if (!model.revoke(id, !restoring)) return;
      closeDialog();
      if (captureView) { captureView.render(); announce(restoring ? `第 ${id} 条已恢复为有效记录` : `第 ${id} 条已撤销，原文和原音仍保留`); }
      else afterChange(restoring ? `第 ${id} 条已恢复为有效记录` : `第 ${id} 条已撤销，原文和原音仍保留`);
      recordViewport.focusRecord(String(record.captureOrder));
    }, { testId: `submit-${restoring ? 'restore' : 'revoke'}-${id}` }));
    panel.append(actions);
  }
  function showHistory(restoring, trigger) {
    if (historyPopover && historyPopoverTrigger === trigger) { closeHistoryPopover(); return; }
    const candidates = liveRecords().filter(item => item.revoked === restoring).sort((a, b) => b.id - a.id);
    if (!candidates.length || trigger.disabled) return;
    closeHistoryPopover(true, false);
    clearClosingHistoryPopover();
    closeDialog(true);
    historyPopoverReturnFocus = trigger;
    historyPopoverTrigger = trigger;
    const action = restoring ? '恢复' : '撤销';
    const popover = element('section', {
      id: 'obs-history-popover', className: 'obs-history-surface obs-history-popover', role: 'dialog', 'aria-modal': 'false',
      'aria-labelledby': 'obs-history-popover-title', tabindex: '-1', testId: 'history-popover',
    });
    const body = element('div', { className: 'obs-history-popover__body' });
    body.append(element('p', { id: 'obs-history-popover-title', className: 'obs-history-popover__title', text: `${action}哪一条？` }));
    const options = element('div', { className: 'obs-history-options', role: 'group', 'aria-label': `${action}记录选择，最新记录在前` });
    for (const record of candidates) {
      const text = record.editedText ?? record.rawText;
      const choice = button('', 'obs-history-option', () => {
        if (m015) {
          closeHistoryPopover(true, false);
          showRevisionConfirmation(record.id, restoring, trigger);
        } else {
          closeHistoryPopover();
          model.revoke(record.id, !restoring);
          afterChange(restoring ? '模拟记录已恢复' : '模拟记录已撤销，原文保留');
          if (trigger.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
          else if (shell.isConnected) title.focus({ preventScroll: true });
        }
      }, {
        'aria-label': `${action}第 ${record.id} 条：${text}`, 'data-motion': 'none',
        testId: `confirm-${restoring ? 'restore' : 'undo'}-${record.id}`,
      });
      choice.append(element('strong', { className: 'obs-history-option__number', text: `第 ${record.id} 条` }), element('span', { className: 'obs-history-option__text', text }));
      options.append(choice);
    }
    body.append(options);
    if (candidates.length > 5) body.append(element('p', { className: 'obs-history-popover__hint', text: `共 ${candidates.length} 条 · 上下滑动查看更多` }));
    popover.append(body);
    shell.append(popover);
    historyPopover = popover;
    const target = positionHistoryPopover(popover);
    setHistoryTriggerState(trigger);
    historyMotion = createHistoryPopoverMotion({ surface: popover, body, capsule: history, trigger, shell, target });
    options.querySelector('button')?.focus({ preventScroll: true });
  }
  function requestEnd() {
    if (captureView) { if (captureView.requestEnd()) onEnd(); return; }
    if (sessionView) { if (!end.disabled) onEnd(); return; }
    if (!model.canEnd()) {
      const state = model.snapshot();
      const panel = openDialog('还有未完成事项', '处理完以下片段后，才能结束本次观察。');
      for (const capture of [...state.pendingCaptures, ...(state.activeCapture ? [state.activeCapture] : [])].sort((a, b) => a.captureOrder - b.captureOrder)) panel.append(element('p', { className: 'obs-history-entry', text: `${timeText(capture.capturedAt)} · ${CAPTURE_LABELS[capture.status]}` }));
      panel.append(button('继续处理', 'obs-primary-button', closeDialog, { testId: 'continue-resolving' }));
      return;
    }
    if (model.end()) { clearTimers(); afterChange('本次模拟观察已结束'); onEnd(model.snapshot()); }
  }
  function showSettings() {
    const panel = openDialog('观察设置', '当前为前端 Demo，清空仅影响本次页面中的虚构记录。');
    panel.append(button('清空本次观察', 'obs-danger-button', () => {
      const confirmation = openDialog('确认清空本次观察？', '将移除当前模拟记录和未处理片段，无法在本次 Demo 中恢复。不会删除电脑文件。');
      confirmation.append(button('取消', 'obs-secondary-button', closeDialog), button('确认清空模拟记录', 'obs-danger-button', () => { clearTimers(); drafts.clear(); playback.clear(); model.reset(); closeDialog(); afterChange('已清空本次模拟记录'); }, { testId: 'confirm-clear-observation' }));
    }, { testId: 'clear-observation' }));
  }
  function togglePlayback(id) {
    const record = model.snapshot().records.find(item => item.id === id); if (!record?.demoAudioAvailable) return;
    let current = playback.get(id) || { progress: 0, playing: false, lastAt: Date.now() };
    const wasPlaying = current.playing;
    for (const item of playback.values()) item.playing = false;
    if (current.progress >= 1) current.progress = 0;
    current.playing = !wasPlaying; current.lastAt = Date.now(); playback.set(id, current);
    clearInterval(playbackTicker);
    if (current.playing) playbackTicker = setInterval(updatePlayback, 80);
    updatePlayback(); announce(current.playing ? `模拟播放第 ${id} 条，不产生声音` : '模拟播放已暂停');
  }
  function updatePlayback() {
    const state = model.snapshot();
    let anyPlaying = false;
    for (const [id, current] of playback) {
      const record = state.records.find(item => item.id === id);
      if (!record || (!m015 && record.revoked)) { current.playing = false; continue; }
      if (current.playing) {
        current.progress = Math.min(1, current.progress + (Date.now() - current.lastAt) / Math.max(record.durationMs, 800));
        current.lastAt = Date.now(); if (current.progress >= 1) current.playing = false;
      }
      anyPlaying ||= current.playing;
      const track = list.querySelector(`[data-progress-id="${id}"]`);
      if (track) { track.setAttribute('aria-valuenow', String(Math.round(current.progress * 100))); track.firstElementChild.style.transform = `scaleX(${current.progress})`; }
      const play = list.querySelector(`[data-play-id="${id}"]`);
      if (play) updatePlaybackButton(play, id, current.playing);
    }
    if (!anyPlaying) { clearInterval(playbackTicker); playbackTicker = null; }
  }
  function updatePlaybackButton(play, id, playing) {
    const previous = play.dataset.playing;
    const next = String(playing);
    play.dataset.playing = next;
    play.setAttribute('aria-pressed', next);
    play.setAttribute('aria-label', `${playing ? '暂停' : '模拟播放'}第 ${id} 条原音`);
    if (previous === undefined || previous === next) return;
    const token = String(Number(play.dataset.switchToken || 0) + 1);
    play.dataset.switchToken = token;
    play.classList.remove('obs-play-button--switching');
    void play.offsetWidth;
    play.classList.add('obs-play-button--switching');
    later(() => {
      if (play.dataset.switchToken === token) play.classList.remove('obs-play-button--switching');
    }, motionTokens.playerIconSwitch);
  }
  function setScenario(name) {
    recordViewport.cancel();
    clearTimers(); closeHistoryPopover(true, false); clearClosingHistoryPopover(); closeDialog(true); playback.clear(); drafts.clear();
    if (!model.setScenario(name)) return false;
    clearRecoveryMotions(); list.replaceChildren();
    afterChange(`已切换到${CAPTURE_LABELS[name] || (['filled', 'many-records'].includes(name) ? '虚构记录' : '空白')}演示场景`);
    const active = model.snapshot().activeCapture;
    if (name === 'recording') {
      recordKey = active.key;
      recordTicker = setInterval(() => { const item = model.snapshot().activeCapture; if (item?.status === 'recording') { recordingLabel.textContent = `模拟录音 · ${durationText(Date.now() - item.startedAt)}`; if (Date.now() - item.startedAt >= 25000) stopRecording('max-duration'); } }, 100);
    }
    if (name === 'saving') scheduleSave(active.key);
    if (name === 'pending') scheduleRecognition(model.snapshot().pendingCaptures[0].key);
    return true;
  }
  if (captureController) captureView = captureViewFactory({ controller: captureController, context, shell, list, summary, contextLabel, undo, redo, end, recorder, recordButton, recordText, recordingLabel, recorderHelp, foot, recordViewport, animateNew, playbackButton, updatePlaybackButton, announce,
    recordRevisionMode, openRecordDetails: showDetails, openRecordEdit: showEdit, openRecordRevision: showRevisionConfirmation,
    beforeBeginCapture() { if (dialog?.querySelector('textarea')) { announce('请先保存或退出文字修改'); return false; } if (dialog) closeDialog(true); return true; } });
  render();
  return { element: shell, setScenario, getState: model.snapshot,
    setSessionView(next) { sessionView = next; render(); },
    destroy() {
    captureView?.destroy();
    destroyed = true; recordViewport.destroy(); clearRecoveryMotions(); clearTimers(); closeHistoryPopover(true, false); clearClosingHistoryPopover(); closeDialog(true);
    document.removeEventListener('visibilitychange', onHidden); window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('pointerdown', onHistoryPopoverPointerDown, true);
    document.removeEventListener('click', onHistoryPopoverClick, true);
    historyMotionPreference.removeEventListener('change', onViewportChange);
    document.removeEventListener('keydown', onHistoryPopoverKeyDown, true);
    window.removeEventListener('resize', onViewportChange);
    window.visualViewport?.removeEventListener('resize', onViewportChange);
    window.visualViewport?.removeEventListener('scroll', onViewportChange);
    shell.remove();
  } };
}
