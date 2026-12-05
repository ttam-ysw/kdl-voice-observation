import { element } from './components.js';
import { createCaptureView, captureLabels } from './capture-view.js';
import { createTranscriptionDialog } from './transcription-dialog.js';

// Presentation consumes a controller contract, independent of Mock or real effects.
const labels = { queued: '原音已保存 · 等待识别', recognizing: '正在识别 · 可继续录音', saving: '正在保存文字…', waiting: '文字已收到 · 等待前序处理', archived: '已入账', failed: '识别失败 · 请处理', unknown: '识别结果待确认 · 原音已保存', expired: '原请求已过期 · 结果未知', querying: '正在查询原请求…', offline: '等待连接 · 原音已保存', disabled: '原音已保存 · 转写暂不可用', 'old-session': '原音已保存 · 尚未授权转写', 'save-text-unknown': '文字保存结果待确认' };
const editable = ['failed', 'unknown', 'expired', 'offline', 'disabled', 'old-session', 'abnormal'];
export function createTranscriptionView(options) {
  const { controller, shell, list, summary, recorderHelp, recordButton, recordViewport, undo, redo,
    recordRevisionMode = 'legacy', openRecordDetails, openRecordEdit, openRecordRevision } = options;
  const m015 = recordRevisionMode === 'm015';
  const base = createCaptureView(options), extras = new Map();
  let dialog = null, destroyed = false, lastNotice = '';
  shell.classList.add('transcription-observation');
  function open(c, trigger, kind) {
    if (dialog) dialog.destroy();
    const a = c.attempts.at(-1), job = c.transcription;
    if (kind === 'details') {
      dialog = createTranscriptionDialog({ shell, trigger, title: job.source === 'manual' ? '手动输入原文' : '首次原始转写', description: job.rawText || '', confirmLabel: '关闭原文', onConfirm: () => true, onClose: () => { dialog = null; } }); return;
    }
    const manual = kind === 'manual';
    dialog = createTranscriptionDialog({ shell, trigger, title: manual ? '手动输入首次原文' : '确认重新识别',
      description: manual ? '确认后作为首次原文入账，保留原有录音尝试。' : '上一请求可能已计费，重新识别可能再次计费。取消会保留当前待确认状态。',
      text: manual ? '' : null, missingAudio: manual && (!a.hasAudio || !a.playable), confirmLabel: manual ? '确认手动原文' : '确认重新识别',
      onConfirm: (text, confirmed) => manual ? controller.submitManual(c.id, text, confirmed) : controller.retryRecognition(c.id, true), onClose: () => { dialog = null; } });
  }
  const button = (label, id, fn) => { const b = element('button', { type: 'button', className: 'obs-button obs-secondary-button', text: label, testId: id }); b.addEventListener('click', () => fn(b)); return b; };
  function make(c, root) {
    const text = element('p', { className: 'obs-record-text-content transcription-text', testId: `transcription-text-${c.captureOrder}` });
    const source = element('p', { className: 'obs-source-tag transcription-source' });
    const note = element('p', { className: 'capture-attempt-note transcription-note' });
    const actions = element('div', { className: 'capture-actions transcription-actions' });
    const current = () => controller.snapshot().captures.find(item => item.id === c.id);
    const currentRecord = () => controller.snapshot().records?.find(item => item.captureOrder === c.captureOrder);
    const retry = button('重试识别', `asr-retry-${c.captureOrder}`, b => { const item = current(); if (item?.transcription.state === 'failed') controller.retryRecognition(c.id); else if (item) open(item, b, 'retry'); });
    const query = button('查询结果', `asr-query-${c.captureOrder}`, () => controller.queryResult(c.id));
    const redo = button('重新录音', `asr-rerecord-${c.captureOrder}`, () => { if (controller.selectRerecord(c.id)) recordButton.focus({ preventScroll: true }); });
    const manual = button('手动输入', `asr-manual-${c.captureOrder}`, b => { const item = current(); if (item) open(item, b, 'manual'); });
    const details = button(m015 ? '原文与历史' : '查看原文', `asr-details-${c.captureOrder}`, b => { const item = current(), record = currentRecord(); if (m015 && record) openRecordDetails(record.id, b); else if (item) open(item, b, 'details'); });
    const edit = button('修改文字', `record-edit-${c.captureOrder}`, b => { const record = currentRecord(); if (record) openRecordEdit(record.id, b); });
    const restore = button('恢复记录', `record-restore-${c.captureOrder}`, b => { const record = currentRecord(); if (record) openRecordRevision(record.id, true, b); });
    const revision = element('p', { className: 'obs-revision-note m015-real-revision-note' });
    const revoked = element('p', { className: 'obs-revoked-note m015-real-revoked-note', role: 'status' });
    actions.append(query, retry, redo, manual, details, edit, restore);
    const history = element('details', { className: 'capture-history transcription-history' });
    const entries = element('ol'); history.append(element('summary', { text: '查看处理历史' }), entries);
    const body = root.querySelector('.obs-pending-content'); body.insertBefore(text, body.children[1]); body.append(source, revision, revoked, note, actions, history);
    return { text, source, revision, revoked, note, actions, retry, query, redo, manual, details, edit, restore, history, entries, previous: null, animation: null };
  }
  function decorate(state = controller.snapshot(), options = {}) {
    if (destroyed || options.clock) return;
    const scroll = list.scrollTop, locked = state.ended || state.sessionBusy || state.recovering || state.storageFault || state.occupancy !== 'free' || state.commitBusy || state.captures.some(c => ['recording', 'saving', 'verifying'].includes(c.attempts.at(-1).status));
    const revokedCount = state.records?.filter(record => record.revoked).length ?? 0;
    summary.textContent = m015 ? `有效 ${state.recordCount - revokedCount} 条 · 待处理 ${state.pendingCount} 条 · ${revokedCount ? `已撤销 ${revokedCount} 条` : '暂无已撤销记录'}` : `记录 ${state.recordCount} · 待处理 ${state.pendingCount}`;
    summary.dataset.pendingCount = state.pendingCount;
    if (m015) {
      undo.disabled = state.ended || Boolean(state.recordRevision?.busy) || !state.records?.some(record => !record.revoked);
      redo.disabled = state.ended || Boolean(state.recordRevision?.busy) || !state.records?.some(record => record.revoked);
    }
    if (state.readiness === 'ready' && !state.selectedId) recorderHelp.textContent = '原音保存后自动转写，识别期间可继续录音';
    if (state.commitBusy) recordButton.disabled = true;
    for (const c of state.captures) {
      const root = list.querySelector(`[data-capture-id="${c.id}"]`); if (!root) continue;
      let v = extras.get(c.id); if (!v) { v = make(c, root); extras.set(c.id, v); }
      const job = c.transcription, a = c.attempts.at(-1), done = job.state === 'archived';
      const record = state.records?.find(item => item.captureOrder === c.captureOrder);
      const oldColor = getComputedStyle(root).backgroundColor;
      root.dataset.transcriptionState = job.state; root.classList.toggle('transcription-archived', done);
      root.classList.toggle('obs-record-card', m015 && done);
      root.classList.toggle('obs-record-card--revoked', m015 && Boolean(record?.revoked));
      root.dataset.revoked = String(Boolean(record?.revoked));
      if (record) root.dataset.recordId = record.recordId;
      root.classList.toggle('obs-pending-card--error', job.state === 'failed' || ['save-error', 'unconfirmed'].includes(a.status));
      const heading = root.querySelector('.obs-pending-meta');
      heading.textContent = `${done ? `第 ${job.sequence} 条` : `音频片段 ${c.captureOrder}`} · ${new Date(c.capturedAt).toLocaleTimeString('zh-CN', { hour12: false })}`;
      const currentRow = root.querySelector(`[data-attempt-id="${a.id}"]`);
      const status = currentRow?.querySelector('[data-attempt-status]');
      if (status) status.textContent = job.state !== 'abnormal' ? labels[job.state] || '等待处理' : captureLabels[a.status];
      currentRow?.querySelector('[data-testid^="audio-rerecord-"]')?.setAttribute('hidden', '');
      const oldNote = currentRow?.querySelector('.capture-attempt-note'); if (oldNote && !['save-error', 'max-duration'].includes(a.status)) oldNote.hidden = true;
      v.text.textContent = ['archived', 'waiting'].includes(job.state) ? (record?.editedText ?? job.rawText) : ''; v.text.hidden = !v.text.textContent;
      v.source.textContent = done || job.state === 'waiting' ? (job.source === 'manual' ? `手动输入${job.unplayable ? ' · 原音不可播放' : job.missingAudio ? ' · 无原音' : ''}` : '语音转写') : ''; v.source.hidden = !v.source.textContent;
      v.revision.textContent = record?.editedText !== null && record?.editedText !== undefined ? '已修订 · 首次原文完整保留' : '';
      v.revision.hidden = !v.revision.textContent;
      v.revoked.textContent = record?.revoked ? '已撤销 · 原文和原音仍保留' : '';
      v.revoked.hidden = !v.revoked.textContent;
      v.note.textContent = job.error || (job.state === 'expired' ? '原请求可能已经计费。重新识别需要再次确认。' : job.state === 'old-session' ? '恢复旧课堂不会自动上传原音。' : job.state === 'disabled' ? '请在本机服务配置完成后再处理。' : job.state === 'save-text-unknown' ? '先核对已保存文字，不重新提交音频。' : job.missingAudio ? '此条永久标记为无可播放原音。' : ''); v.note.hidden = !v.note.textContent;
      const abnormal = job.state === 'abnormal' && ['short', 'interrupted', 'max-duration', 'unavailable', 'unplayable'].includes(a.status);
      v.retry.hidden = !['failed', 'unknown', 'expired'].includes(job.state); v.retry.textContent = job.state === 'failed' ? '重试识别' : '重新识别…';
      v.query.hidden = !['unknown', 'save-text-unknown'].includes(job.state); v.query.textContent = job.state === 'save-text-unknown' ? '核对文字保存' : '查询结果';
      v.redo.hidden = v.manual.hidden = !(abnormal || editable.filter(s => s !== 'abnormal').includes(job.state));
      v.details.hidden = !done;
      v.edit.hidden = !m015 || !done || Boolean(record?.revoked) || state.ended;
      v.restore.hidden = !m015 || !done || !record?.revoked || state.ended;
      for (const b of [v.retry, v.query, v.redo, v.manual, v.details]) b.disabled = locked;
      if (m015) {
        const recordLocked = state.sessionBusy || state.recovering || state.storageFault || Boolean(state.recordRevision?.busy);
        v.details.disabled = recordLocked;
        v.edit.disabled = recordLocked;
        v.restore.disabled = recordLocked;
      }
      v.actions.hidden = [...v.actions.children].every(b => b.hidden);
      v.history.hidden = !job.history.length;
      const signature = job.history.join('\n');
      if (v.entries.dataset.signature !== signature) { v.entries.dataset.signature = signature; v.entries.replaceChildren(...job.history.map(text => element('li', { text }))); }
      if (v.previous && v.previous !== job.state && !state.recovering && !state.restored && ['queued', 'archived'].includes(job.state) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        v.animation?.cancel(); const newColor = getComputedStyle(root).backgroundColor;
        v.animation = root.animate([{ transform: 'scale(1)', backgroundColor: oldColor }, { transform: 'scale(1.045)', backgroundColor: oldColor, offset: .34 }, { transform: 'scale(1)', backgroundColor: newColor }], { duration: 620, easing: 'cubic-bezier(.33,0,.67,1)' });
      }
      v.previous = job.state;
    }
    recordViewport.fit(); list.scrollTop = scroll;
    if (state.message && state.message !== lastNotice) { lastNotice = state.message; options.announce?.(state.message); }
  }
  const unsubscribe = controller.subscribe(decorate);
  return {
    render() { base.render(); decorate(); },
    requestEnd() { if (dialog) { options.announce('请先完成或关闭当前输入'); return false; } const allowed = base.requestEnd(); if (!allowed) { const first = [...list.children].find(n => n.dataset.transcriptionState && n.dataset.transcriptionState !== 'archived'); first?.scrollIntoView({ block: 'nearest' }); first?.focus({ preventScroll: true }); } return allowed; },
    destroy() { destroyed = true; dialog?.destroy(); unsubscribe(); base.destroy(); for (const v of extras.values()) v.animation?.cancel(); },
  };
}
