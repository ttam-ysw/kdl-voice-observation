import { element, createBrand } from './components.js';
import { logoUrl } from './brand-asset.js';
import { action, glyph, createM021Dialog } from './m021-dialog.js';
import { createM021Recorder } from './m021-recorder.js';
import { revealEditedCard } from './m021-edit-reveal.js';
import { createM021PaintCard } from './m021-paint-card.js';
import { createM021RecordExit } from './m021-record-exit.js';

const clock = value => new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
const duration = ms => `00:${String(Math.floor(ms / 1000)).padStart(2, '0')}`;
const setText = (node, text) => {
  if (node.textContent === text) return;
  if (node.childNodes.length === 1 && node.firstChild.nodeType === Node.TEXT_NODE) node.firstChild.data = text;
  else node.replaceChildren(document.createTextNode(text));
};
/** Product presentation. All data and effects are injected; no fixture or backend imports. */
export function createM021Workspace({ controller, onNewClass, paint = false }) {
  const shell = element('section', { className: 'm021-workspace', testId: 'm021-workspace' });
  const observation = element('section', { className: 'observation-shell m021-observation', testId: 'observation-page' });
  const header = element('header', { className: 'obs-header', 'data-page-enter': '0' });
  const brand = element('div', { className: 'obs-brand' });
  brand.append(element('img', { className: 'obs-logo', src: logoUrl, alt: 'KDL', width: '56' }), element('h1', { className: 'obs-title', text: '智能观察', tabindex: '-1' }));
  const history = element('div', { className: 'obs-history-capsule' });
  const redo = action('', 'restore-record', b => revision(true, b));
  redo.append(glyph('redo')); redo.classList.add('obs-icon-button'); redo.setAttribute('aria-label', '恢复记录'); history.append(redo);
  const end = action('结束', 'end-observation', b => endDialog(b)); end.classList.add('obs-end-button');
  header.append(brand, history, end);
  const summary = element('div', { className: 'obs-summary', 'data-page-enter': '1' });
  const context = element('p', { className: 'obs-context' }), count = element('p', { testId: 'observation-summary' }); summary.append(context, count);
  const feedback = element('p', { className: 'm021-feedback', role: 'status', testId: 'observation-feedback', hidden: '' });
  const list = element('div', { className: 'obs-records', testId: 'observation-records', 'data-page-enter': '2', 'aria-label': '观察记录' });
  const live = element('p', { className: 'visually-hidden', role: 'status', 'aria-live': 'polite' });
  let state = controller.snapshot(), modal, destroyed = false, recordPhase = 'unprepared', exportOpen = false, mode = '', endRefresh, revealEdited, highlightTimer, exportClosing = false, recorderNotice = '';
  const cards = new Map();
  const recordExit = createM021RecordExit(list, () => render());
  const fadingPaint = new Set();
  const paintReviewReady = new Set();
  const paintSpace = element('div', { className: 'm021-paint-space', testId: 'paint-space', 'aria-hidden': 'true' });
  let pendingSplash, spaceFrame = 0, scrollFrame = 0, cancelSpace;
  if (paint) observation.dataset.paintFlow = 'true';
  function followSpace() {
    cancelAnimationFrame(scrollFrame); const until = performance.now() + 250;
    function follow() { if (destroyed) return; list.scrollTop = list.scrollHeight; if (performance.now() < until) scrollFrame = requestAnimationFrame(follow); }
    follow();
  }
  function paintPhaseChanged(value) {
    if (!paint) return;
    if (value === 'recording') {
      cancelSpace?.cancel(); cancelSpace = null;
      cancelAnimationFrame(spaceFrame); paintSpace.style.height = '0px'; list.append(paintSpace);
      // Match the area above the button; existing cards move up into the list.
      spaceFrame = requestAnimationFrame(() => {
        if (destroyed || recordPhase !== 'recording') return;
        const canvas = recorder.element.querySelector('canvas');
        const air = canvas.clientHeight - recorder.element.clientHeight;
        paintSpace.style.height = `${Math.max(72, air - 18)}px`; followSpace();
      });
    } else if (value === 'saving') pendingSplash = recorder.snapshotPaint();
    else if (value === 'cancelled') {
      cancelAnimationFrame(spaceFrame);
      if (paintSpace.isConnected && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const height = paintSpace.getBoundingClientRect().height, gap = parseFloat(getComputedStyle(list).rowGap) || 0;
        cancelSpace = paintSpace.animate([{ height: `${height}px`, marginBottom: '0px' }, { height: '0px', marginBottom: `${-gap}px` }],
          { duration: recorder.getState().elapsed < 800 ? 360 : 420, easing: 'cubic-bezier(.25,.7,.25,1)', fill: 'both' });
      } else paintSpace.remove();
    } else if (!['starting', 'recording'].includes(value)) { cancelAnimationFrame(spaceFrame); cancelSpace?.cancel(); cancelSpace = null; paintSpace.remove(); pendingSplash = null; }
  }
  let stopReveal, revisionResult;
  function announce(text) { setText(live, text); }
  const quietStatusNotices = new Set(['正在读取原音…', '正在播放原音', '播放已暂停', '播放结束',
    '原音已保存，等待转写；可继续录下一条', '修改已保存', '记录已撤销，原文和原音仍保留', '记录已恢复', '已确认原操作保存成功，没有重复写入。']);
  let lastQuietNotice = '';
  function updateFeedback() {
    const quietNotice = quietStatusNotices.has(state.message) ? state.message : '';
    if (quietNotice && quietNotice !== lastQuietNotice) announce(quietNotice);
    lastQuietNotice = quietNotice;
    // Playback and successful revisions have inline feedback. A status row
    // above the list would shift cards while playing or closing their dialog.
    setText(feedback, recorderNotice || (quietNotice ? '' : state.message) || '');
    feedback.hidden = !feedback.textContent;
  }
  const recorder = createM021Recorder({ adapter: controller.capture, announce, paint, onNotice: text => { recorderNotice = text; updateFeedback(); }, onState: value => { recordPhase = value; paintPhaseChanged(value); endRefresh?.(); } });
  const unInterrupt = controller.capture.subscribeInterrupt?.(() => { void recorder.interrupt(); });
  const recover = action('重新核对本机记录', 'recover-records', async () => { recorderNotice = ''; await controller.recover?.(); });
  recover.hidden = true; recover.classList.add('m021-recovery-action');
  recorder.element.dataset.pageEnter = '3'; recorder.element.setAttribute('data-page-enter-after-flight', '');
  observation.append(header, summary, feedback, recover, list, recorder.element);
  const ended = element('section', { className: 'm021-ended', testId: 'ended-page', hidden: '' });
  const endedHeading = element('h2', { text: '观察已结束', tabindex: '-1', testId: 'ended-title' });
  const endedSummary = element('p');
  const again = action('继续导出', 'continue-export', () => showExport(true), true), newClass = action('开始新课程', 'new-class', () => onNewClass?.());
  ended.append(createBrand({ compact: true }), endedHeading, endedSummary, again, newClass);
  const exports = element('section', { className: 'm021-exports', testId: 'export-page', hidden: '' });
  const exportHead = element('header', { className: 'm021-export-head' });
  const exportTitle = element('h2', { text: '导出本次观察', tabindex: '-1' });
  const closeExport = action('', 'export-close', () => showExport(false)); closeExport.append(glyph('close')); closeExport.setAttribute('aria-label', '关闭导出');
  exportHead.append(exportTitle, closeExport);
  const exportList = element('div', { className: 'm021-export-list' }); exports.append(exportHead, exportList);
  const exportCards = new Map();
  for (const [id, title] of [['ledger', '账本'], ['audio', '原音'], ['confirm', '文件确认'], ['cleanup', '本机原音']]) {
    const root = element('section', { className: 'm021-export-card', testId: `export-card-${id}` });
    root.dataset.exportKind = id;
    const status = element('p', { className: 'm021-export-status', role: 'status' }), detail = element('p', { className: 'm021-export-detail' });
    const button = action('', `export-${id}`, b => id === 'cleanup' && state.exports.cleanup.phase === 'ready' ? cleanupDialog(b) : void runExport(id), true);
    const heading = element('h3');
    if (id !== 'cleanup') heading.append(glyph({ ledger: 'file', audio: 'mic', confirm: 'check' }[id]));
    heading.append(element('span', { text: title }));
    root.append(heading, status, detail, button); exportList.append(root); exportCards.set(id, { root, status, detail, button });
  }
  const boundary = element('p', { className: 'm021-export-boundary', text: '原音保留在本机，清理需要再次确认。' }); exportList.append(boundary);
  shell.append(observation, ended, exports, live);

  function open(trigger, title, build, variant = 'standard') {
    if (modal) return;
    stopReveal?.();
    modal = createM021Dialog({ shell, trigger, title, build, variant, onClose: () => {
      modal = null; endRefresh = null;
      recordExit.flush();
      if (revisionResult && !destroyed) {
        const { id, restoring, sequence } = revisionResult; revisionResult = null;
        if (restoring) { const v = cards.get(id); if (v && !v.root.hidden) stopReveal = revealEditedCard(v.root, list); }
        else redo.focus({ preventScroll: true });
        // Counts and the card transition show the result. Inserting a feedback
        // row here would shift the entire list at the first exit frame.
        announce(`已${restoring ? '恢复' : '撤销'}第 ${sequence} 条${restoring ? '' : '，可从恢复找回'}`);
      }
      if (revealEdited && !destroyed) {
        clearTimeout(highlightTimer);
        for (const v of cards.values()) v.root.classList.remove('m021-just-edited');
        const v = cards.get(revealEdited); revealEdited = null;
        if (v) { v.root.classList.add('m021-just-edited'); stopReveal = revealEditedCard(v.root, list); announce(`${v.info.textContent}，文字已修改`); highlightTimer = setTimeout(() => v.root.classList.remove('m021-just-edited'), 6000); }
      }
    } });
  }
  function recordDetails(id, trigger) {
    const r = state.records.find(r => r.id === id); if (!r) return;
    open(trigger, `第 ${r.sequence} 条 · 原文与历史`, ({ body, head, submit }) => {
      head.classList.add('m021-record-detail-head');
      const revoke = action('', `revoke-${id}`, () => submit(async () => {
        const result = await controller.revise(id, r.version, false);
        if (result !== false && !result?.error) revisionResult = { id, restoring: false, sequence: r.sequence };
        return result;
      }));
      revoke.append(glyph('trash')); revoke.setAttribute('aria-label', `撤销第 ${r.sequence} 条记录，可恢复`);
      revoke.classList.add('m021-revoke-current'); revoke.disabled = state.busy || r.revoked;
      head.prepend(revoke);
      body.append(element('h3', { text: '首次原文' }), element('p', { className: 'm021-original', text: r.rawText }));
      if (r.editedText !== null) body.append(element('h3', { text: '当前文字' }), element('p', { className: 'm021-original', text: r.editedText }));
      body.append(element('h3', { text: '修订历史' }));
      if (!r.history.length) body.append(element('p', { text: '尚无修改、撤销或恢复。' }));
      for (const h of r.history) body.append(element('p', { className: 'm021-history-entry', text: `${clock(h.at)} · ${h.text}` }));
    });
  }
  function editor(item, trigger, manual = false) {
    open(trigger, manual ? '手动输入首次原文' : `修改第 ${item.sequence} 条`, ({ body, head, close, submit }) => {
      if (manual) body.append(element('p', { text: '按观察原意输入，保留原有录音尝试。' }));
      const input = element('textarea', { className: 'obs-text-editor', 'aria-label': manual ? '首次原始文字' : '修改记录文字', maxlength: '2000', testId: 'record-text-input' });
      input.value = manual ? '' : item.editedText ?? item.rawText;
      let check;
      body.append(input);
      if (manual && !item.hasAudio) { const label = element('label', { className: 'obs-acknowledge' }); check = element('input', { type: 'checkbox', testId: 'missing-audio-confirm' }); label.append(check, element('span', { text: '此条没有可播放原音，仍按手动输入记录' })); body.append(label); }
      const save = action(manual ? '保存首次原文' : '保存修改', 'save-record-text', () => submit(async () => {
        const result = await (manual ? controller.manual(item.id, input.value, !!check?.checked) : controller.edit(item.id, item.version, input.value));
        if (!manual && result !== false && !result?.error) revealEdited = item.id;
        return result;
      }), manual);
      if (!manual) { save.textContent = ''; save.append(glyph('check')); save.setAttribute('aria-label', '保存修改'); save.classList.add('m021-save-edit'); head.append(save); }
      const ready = () => { save.disabled = !input.value.trim() || (!!check && !check.checked); }; input.addEventListener('input', ready); check?.addEventListener('change', ready); ready();
      if (manual) body.append(save, action('取消', 'editor-cancel', () => close()));
      else { body.append(element('p', { id: 'm021-edit-note', className: 'm021-edit-note', text: '首次原文会保留' })); input.setAttribute('aria-describedby', 'm021-edit-note'); }
      return input;
    }, manual ? 'standard' : 'edit');
  }
  function revision(restoring, trigger) {
    const choices = state.records.filter(r => r.revoked === restoring).slice().reverse();
    if (!choices.length) return;
    open(trigger, `选择要${restoring ? '恢复' : '撤销'}的记录`, ({ body, submit }) => {
      const options = element('div', { className: 'm021-choices' });
      for (const r of choices) {
        const b = action('', `choose-${restoring ? 'restore' : 'undo'}-${r.id}`, () => submit(async () => {
          const result = await controller.revise(r.id, r.version, restoring);
          if (result !== false && !result?.error) revisionResult = { id: r.id, sequence: r.sequence, restoring };
          return result;
        })); b.classList.add('m021-choice');
        b.append(element('strong', { text: `第 ${r.sequence} 条 · ${clock(r.at)}` }), element('span', { text: r.editedText ?? r.rawText })); options.append(b);
      }
      body.append(options);
    });
  }
  function endReason() {
    if (['starting', 'recording', 'saving', 'cancelled', 'cancel-error'].includes(recordPhase)) return '录音或保存尚未完成，请先处理。';
    if (state.busy) return '文字操作尚未完成，请稍候。';
    if (state.pending.length) return `还有 ${state.pending.length} 条待处理，处理完才能结束。`;
    if (state.endReason) return state.endReason;
    return '';
  }
  function endDialog(trigger) {
    open(trigger, '结束本次观察？', ({ body, close, submit }) => {
      const reason = element('p', { testId: 'end-reason', role: 'status' }), pending = element('div', { className: 'm021-end-pending' });
      const confirm = action('确认结束观察', 'confirm-end', () => submit(async () => {
        const reason = endReason(); if (reason) return { error: reason };
        return controller.end();
      }), true);
      endRefresh = () => {
        reason.textContent = endReason() || '结束后将进入导出，课堂记录将封存。'; confirm.disabled = !!endReason(); pending.replaceChildren();
        for (const p of state.pending) pending.append(action(`处理第 ${p.sequence} 条 · ${p.reason}`, `end-pending-${p.id}`, () => { close(true); list.querySelector(`[data-pending-id="${p.id}"]`)?.scrollIntoView({ block: 'nearest' }); list.querySelector(`[data-testid="manual-${p.id}"]`)?.focus({ preventScroll: true }); }));
      };
      endRefresh(); body.append(reason, pending, confirm, action('取消结束观察', 'cancel-end', () => close()));
    });
  }
  function cleanupDialog(trigger) {
    if (controller.prepareCleanup && !controller.prepareCleanup()) return;
    open(trigger, '确认清理本节课本机原音？', ({ body, close, submit }) => {
      body.append(element('p', { text: `${state.context.observer} · ${state.context.target}` }), element('p', { text: '只清理本节课在此浏览器的原音及原音ZIP副本，保留账本、索引与历史。请先保存完整导出文件；本机清理无法撤销。' }));
      const cancel = action('取消清理', 'cleanup-cancel', () => close()); body.append(cancel, action('确认清理本机原音', 'cleanup-confirm', () => submit(() => controller.exportAction('cleanup')), true)); return cancel;
    });
  }
  async function runExport(id) { if (state.exports[id].disabled) return; try { await controller.exportAction(id); } catch { announce('操作未完成，请重试。'); } }
  async function showExport(value) {
    if (exportClosing) return;
    if (!value && exportOpen && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      exportClosing = true; exports.inert = true;
      try { await exports.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(24px)' }], { duration: 200 }).finished; } catch {}
      exportClosing = false; exports.inert = false; if (destroyed) return;
    }
    exportOpen = value; render();
    (value ? exportTitle : endedHeading).focus({ preventScroll: true });
  }
  function createCard(item, pending = false) {
    const root = element('article', { className: pending ? 'obs-pending-card m021-card' : 'obs-record-card m021-card', tabindex: '-1' });
    const meta = element('div', { className: 'm021-card-meta' }), info = element('span');
    const sequence = element('span', { className: 'm021-sequence' }), collectedAt = element('span'); info.append(sequence, collectedAt); meta.append(info);
    const text = element('p', { className: 'obs-record-text-content' }), words = element('span'); text.append(words);
    const status = element('p', { className: 'm021-record-status' });
    const updated = element('span', { className: 'm021-edited-marker', text: '刚刚修改' }); root.append(meta, updated, text);
    let details, edit, manual, retry, rerecord;
    if (!pending) {
      details = action('', `details-${item.id}`, b => recordDetails(item.id, b)); details.append(glyph('more')); details.classList.add('m021-icon'); details.setAttribute('aria-label', `第 ${item.sequence} 条原文与历史`); meta.append(details);
      edit = action('', `edit-${item.id}`, b => { const r = state.records.find(r => r.id === item.id); if (r) editor(r, b); }); edit.append(glyph('pencil')); edit.classList.add('m021-pencil'); edit.setAttribute('aria-label', `修改第 ${item.sequence} 条文字`); text.append(edit);
    } else {
      root.dataset.pendingId = item.id;
      manual = action('手动输入', `manual-${item.id}`, b => { const p = state.pending.find(p => p.id === item.id); if (p) editor(p, b, true); });
      retry = action('重试识别', `retry-${item.id}`, b => {
        if (state.pending.find(p => p.id === item.id)?.query) { void controller.retryRecognition(item.id); return; }
        open(b, '确认重新识别？', ({ body, close, submit }) => {
        body.append(element('p', { text: '上次请求可能已计费，重新识别可能再次计费。原音仍保留。' }), action('确认重新识别', 'retry-confirm', () => submit(() => controller.retryRecognition(item.id)), true), action('取消', 'retry-cancel', () => close()));
      }); });
      rerecord = action('重新录音', `rerecord-${item.id}`, () => { controller.selectRerecord(item.id); recorder.button.focus({ preventScroll: true }); });
      retry.disabled = !item.hasAudio;
      const actions = element('div', { className: 'obs-pending-actions' }); actions.append(manual, retry, rerecord); root.append(actions);
    }
    const player = element('div', { className: 'obs-player' });
    const play = action('', `play-${item.id}`, () => controller.play(item.id)); play.classList.add('obs-play-button'); play.append(glyph('play'));
    const track = element('div', { className: 'obs-play-track', role: 'progressbar', 'aria-label': `第 ${item.sequence} 条原音播放进度`, 'aria-valuemin': '0', 'aria-valuemax': '100' });
    const fill = element('span', { className: 'obs-play-fill' }); track.append(fill);
    const time = element('span', { className: 'obs-duration' }); player.append(play, track, time); root.append(player, status);
    return { root, meta, info, sequence, collectedAt, words, status, details, edit, manual, retry, rerecord, player, play, track, fill, time, playing: false };
  }
  function render(next = state) {
    // Snapshot before removing a pending card: removal can clamp scrollTop to
    // the shorter list, losing the bottom anchor before its replacement exists.
    const keepLatest = !modal && list.scrollHeight - list.clientHeight - list.scrollTop <= 32;
    let changedCards = false;
    state = next; if (destroyed) return;
    if (state.ended && mode !== 'ended') { mode = 'ended'; exportOpen = true; modal?.destroy(); recorder.setLocked(true); }
    else if (!state.ended) mode = 'observation';
    shell.dataset.page = !state.ended ? 'observation' : exportOpen ? 'export' : 'ended';
    observation.hidden = state.ended; ended.hidden = !state.ended || exportOpen; exports.hidden = !state.ended || !exportOpen;
    setText(context, `${state.context.observer} · ${state.context.target}`);
    setText(count, `有效 ${state.records.filter(r => !r.revoked).length} 条 · 待处理 ${state.pending.length} 条 · 已撤销 ${state.records.filter(r => r.revoked).length} 条`);
    updateFeedback();
    redo.disabled = state.busy || !state.records.some(r => r.revoked);
    recover.hidden = !state.recoveryNeeded; recover.disabled = state.busy && !state.recoveryNeeded;
    recorder.setLocked(state.busy || state.ended || state.recordingBlocked, { preparationLocked: state.busy || state.ended || state.preparationBlocked });
    recorder.setAvailability(state.microphonePrepared); endRefresh?.();
    const all = [...state.records.map(r => ({ ...r, pending: false })), ...state.pending.map(p => ({ ...p, paintPhase:paintReviewReady.has(p.id)?null:p.paintPhase, pending: true }))].sort((a, b) => (a.order ?? a.sequence) - (b.order ?? b.sequence));
    const completing = new Map();
    const reviewing = new Map();
    for (const [id, view] of cards) if (!all.some(r => r.id === id && r.pending === view.pending && !!r.paintPhase === !!view.paintView)) {
      if(view.reviewView){view.reviewView.destroy();fadingPaint.delete(view.reviewView);}
      const completedRecord = all.find(r => !r.pending && (r.id === id || r.paintSourceId === id));
      if (view.paintView && completedRecord) completing.set(completedRecord.id, view.paintView);
      else if(view.paintView && paintReviewReady.has(id) && all.some(r=>r.id===id&&r.pending))reviewing.set(id,view.paintView);
      else view.paintView?.destroy();
      view.root.remove(); cards.delete(id); changedCards = true;
    }
    const hasVisible = all.some(r => r.pending || !r.revoked || recordExit.has(cards.get(r.id)?.root));
    if (hasVisible) list.querySelector('.obs-empty')?.remove();
    let last;
    for (const r of all) {
      let v = cards.get(r.id); if (!v) {
        changedCards = true;
        if (paint && r.paintPhase) {
          const paintView = createM021PaintCard(r, pendingSplash, { onReviewReady:()=>{if(!destroyed&&state.pending.some(p=>p.id===r.id&&p.paintPhase==='review')){paintReviewReady.add(r.id);render();}} }); pendingSplash = null;
          v = { root: paintView.root, paintView, pending: true };
          if (paintSpace.isConnected) { v.root.style.height = paintSpace.style.height; paintSpace.replaceWith(v.root); }
          followSpace();
        } else v = { ...createCard(r, r.pending), pending: r.pending };
        cards.set(r.id, v);
      }
      const expected = last ? last.nextElementSibling : list.firstElementChild;
      if (v.root !== expected) list.insertBefore(v.root, expected); last = v.root;
      if (v.paintView) { v.paintView.update(r); continue; }
      if (completing.has(r.id)) { const p = completing.get(r.id); p.completeInto(v.root); fadingPaint.add(p); }
      if(reviewing.has(r.id)){const p=reviewing.get(r.id);p.reviewInto(v.root);v.reviewView=p;fadingPaint.add(p);followSpace();}
      const newlyRevoked = !r.pending && r.revoked && v.wasRevoked === false && !v.root.hidden;
      v.wasRevoked = !!r.revoked;
      if (newlyRevoked) recordExit.queue(v.root, !!modal);
      if (!r.revoked && recordExit.has(v.root)) recordExit.cancel(v.root);
      const exiting = recordExit.has(v.root);
      v.root.dataset.recordId = r.id; v.root.dataset.revoked = String(!!r.revoked); v.root.classList.toggle('m021-revoked', !!r.revoked && !exiting);
      // Keep revoked records and their evidence in the controller; filter presentation only.
      v.root.hidden = !r.pending && !!r.revoked && !exiting;
      setText(v.sequence, `第 ${r.sequence} 条`); setText(v.collectedAt, ` · ${clock(r.at)}`);
      setText(v.words, r.pending ? r.reason : r.editedText ?? r.rawText);
      v.player.hidden = !r.hasAudio; setText(v.time, duration(r.durationMs));
      if (!exiting) setText(v.status, r.pending ? '原音和处理过程仍保留' : r.revoked ? '已撤销 · 原文与原音仍保留' : r.editedText !== null ? '已修改' : r.source === 'manual' ? '手动输入' : '');
      v.status.hidden = !v.status.textContent;
      const playing = state.playback?.id === r.id && state.playback.playing;
      if (playing !== v.playing) { v.play.replaceChildren(glyph(playing ? 'pause' : 'play')); v.playing = playing; }
      v.play.setAttribute('aria-label', `${playing ? '暂停' : '播放'}第 ${r.sequence} 条原音`); v.play.setAttribute('aria-pressed', String(playing));
      const value = state.playback?.id === r.id ? state.playback.progress : 0;
      const progress = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      v.fill.style.transform = `scaleX(${progress})`; v.track.style.setProperty('--m021-play-position', `${progress * 100}%`); v.track.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
      if (v.edit) v.edit.disabled = state.busy || r.revoked && !exiting; if (v.manual) v.manual.disabled = state.busy || r.canManual === false;
      if (v.retry) { v.retry.disabled = state.busy || r.canRetry === false || (!r.hasAudio && !r.query); v.retry.textContent = r.query ? '核对原操作' : '重试识别'; }
      if (v.rerecord) v.rerecord.disabled = state.busy || r.canRerecord === false;
    }
    if (!hasVisible && ![...cards.values()].some(v => recordExit.has(v.root))) {
      let empty = list.querySelector('.obs-empty');
      if (!empty) { empty = element('div', { className: 'obs-empty', testId: 'observation-empty' }); empty.append(element('h2'), element('p')); list.append(empty); }
      empty.querySelector('h2').textContent = state.records.length ? '当前没有有效观察' : '等待第一条观察';
      empty.querySelector('p').textContent = state.records.length ? '可从上方恢复已撤销记录，或继续录音。' : '准备好后，按住下方按钮记录一条观察。';
    }
    if (changedCards && keepLatest && !state.ended) followSpace();
    endedSummary.textContent = `${state.context.observer} · ${state.context.target} · ${state.records.length} 条记录`;
    for (const [id, v] of exportCards) { const e = state.exports[id]; v.root.dataset.phase = e.phase; v.status.textContent = e.status; v.detail.textContent = e.detail; v.button.textContent = e.label; v.button.disabled = e.disabled; }
    boundary.textContent = state.exports.cleanup.phase === 'done' ? '本机原音已清理，账本、索引与历史仍保留。' : '原音仍保留，七天只提醒，不会自动删除。';
  }
  const unsubscribe = controller.subscribe(render);
  return { element: shell, recorder, showExport, destroy() { destroyed = true; recordExit.destroy(); cancelSpace?.cancel(); cancelAnimationFrame(spaceFrame); cancelAnimationFrame(scrollFrame); for (const v of cards.values()) v.paintView?.destroy(); for (const v of fadingPaint) v.destroy(); stopReveal?.(); clearTimeout(highlightTimer); unsubscribe(); unInterrupt?.(); modal?.destroy(); recorder.destroy(); shell.remove(); } };
}
