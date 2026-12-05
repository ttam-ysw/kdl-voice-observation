import { element } from './components.js';
import { openInterviewStore } from '../storage/interview-store.mjs';
import { createInterviewSession } from '../fusion/interview-session.mjs';
import { createInterviewRecorder } from './interview-recorder.js';
import { emptyInterviewDocument, interviewOutline, manualInterviewTurn, appendInterviewTurn, bindInterviewSpeaker,
  pendingInterviewSpeakers, saveInterviewEvidence, interviewAudioSlices, interviewDerivedTurn } from '../fusion/interview-document.mjs';
import { prepareInterviewTextRevision, applyInterviewTextRevision } from '../fusion/interview-document.mjs';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { utf16ToCodePoint } from '../fusion/online-evidence.mjs';
import { createStoredZip } from '../data/zip-archive.mjs';
import { mountInterviewMotion } from './interview-motion.js';

const names = { observer_description: '观察员描述', student_self_report: '学生自述', peer_report: '同伴转述', interviewer_question: '采访问题', unknown: '来源待确认' };
const clock = ms => `${Math.floor((ms || 0) / 60000)}:${String(Math.floor((ms || 0) / 1000) % 60).padStart(2, '0')}`;
const ext = mime => /mp4|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : 'webm';

/** This editor never starts a cloud request. Saved audio, identities and quotes
 * remain useful while providers are disabled. Online transport is injected. */
export function createInterviewPanel({ shell, context, lock = () => {}, onOpenChange = () => {} }) {
  const storeFactory = context.openInterviewStore || openInterviewStore, recorderFactory = context.createInterviewRecorder || createInterviewRecorder;
  let captureSurface = null;
  let store, session, recorder, off, dialog, active = false, busy = false, destroyed = false, ticker;
  let status, timerLabel, saveLabel, content, motion, errorBox, controls, recordings, transcript, pending, sessionsSelect, outline, entryPhase = null;
  let derivedInterview = null, derivedTimer = null, derivedReading = false, followupCard = null, followupSignature = '';
  let creating = false, playbackGeneration = 0, audioUrls = [], handles = [], docsVersion = '', selectedSessionId, contentSessionId;
  const captureActions = new Map();
  const sessionScroll = new Map(), sessionDetails = new Map(), sessionViews = new Map();
  let panes, taskTabs, activeTask = 'questions', turnScroll = 0, audioScroll = 0, resizeReaders = [];
  const surfaceMotions = new Map();
  function reveal(node, reverse = false) {
    surfaceMotions.get(node)?.cancel();
    if (!node || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = node.animate([{ opacity: .15, transform: `translateY(${reverse ? -6 : 8}px) scale(.985)` }, { opacity: 1, transform: 'none' }],
      { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' });
    surfaceMotions.set(node, animation); animation.finished.catch(() => {}).finally(() => { if (surfaceMotions.get(node) === animation) surfaceMotions.delete(node); });
  }
  async function swap(node, change) {
    surfaceMotions.get(node)?.cancel();
    if (!node?.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return; }
    const animation = node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-5px) scale(.99)' }], { duration: 95, easing: 'ease-out' });
    surfaceMotions.set(node, animation);
    try { await animation.finished; } catch { return; }
    if (surfaceMotions.get(node) !== animation) return;
    surfaceMotions.delete(node); change(); if (node.isConnected) reveal(node);
  }
  const root = element('section', { className: 'interview-entry', testId: 'interview-entry' });
  const main = button('开始访谈', 'interview-open', open);
  const more = element('details', { className: 'interview-more' });
  more.append(element('summary', { text: '更多' }), button('访谈与原音', 'interview-more-open', open));
  root.append(main, more);
  const classId = context.classId, observerId = context.observerId || 'local-observer';
  function button(text, id, run) {
    const node = element('button', { type: 'button', className: 'interview-button', text, testId: id });
    if (['interview-start','interview-resume','interview-pause','interview-stop','interview-retry-save','interview-export-pending'].includes(id)) captureActions.set(id, run);
    node.dataset.motion = 'press'; node.dataset.press = 'soft';
    if (['interview-start', 'interview-resume'].includes(id)) node.classList.add('interview-record-button');
    if (id === 'interview-pause') node.classList.add('interview-pause-button');
    if (id === 'interview-stop') node.classList.add('interview-stop-button');
    node.addEventListener('click', () => {
      if (/^interview-(task|step)-/.test(id) || /-pages-(previous|next)$/.test(id)) {
        void Promise.resolve(run(node)).catch(error => { if (errorBox) errorBox.textContent = error.message; });
      } else void perform(() => run(node));
    }); return node;
  }
  async function perform(run) {
    if (busy || destroyed) return;
    busy = true; if (errorBox) errorBox.textContent = ''; updateControls();
    try { await run(); }
    catch (error) { if (errorBox) errorBox.textContent = error.message || '操作未完成，已保存的原音保留。'; }
    finally { busy = false; updateControls(); }
  }
  function canRecord() { return context.canRecord?.() !== false; }
  function phase() { return recorder?.snapshot().phase || session?.status || 'ready'; }
  function isRecording() { return ['starting', 'recording', 'saving', 'pausing', 'stopping'].includes(phase()); }
  function document() { return session?.document || emptyInterviewDocument(); }
  function openSections() { return [...(content?.querySelectorAll('details[data-testid][open]') || [])].map(node => node.dataset.testid); }
  function restoreSections(ids = []) { for (const node of content?.querySelectorAll('details[data-testid]') || []) node.open = ids.includes(node.dataset.testid); }
  function rememberReading() {
    if (!session || contentSessionId !== session.id) return;
    sessionScroll.set(session.id, content.scrollTop); sessionDetails.set(session.id, openSections());
    sessionViews.set(session.id, { task: activeTask, turnScroll, audioScroll });
  }
  function showTask(name, animated = false) {
    if (animated && name !== activeTask) return swap(panes, () => showTask(name));
    if (animated) { surfaceMotions.get(panes)?.cancel(); surfaceMotions.delete(panes); reveal(panes); }
    dismissEditor(); activeTask = name;
    for (const pane of panes?.children || []) pane.hidden = pane.dataset.task !== name;
    for (const tab of taskTabs?.children || []) tab.setAttribute('aria-selected', String(tab.dataset.task === name));
    content.dataset.task = name;
  }
  function dismissEditor() {
    const editor = content?.querySelector(':scope > .interview-editor');
    if (editor) {
      for (const [node, animation] of surfaceMotions) if (editor.contains(node)) { animation.cancel(); surfaceMotions.delete(node); }
      for (const audio of editor.querySelectorAll('audio')) audio.pause();
      resizeReaders = resizeReaders.filter(observer => { if (editor.contains(observer.interviewTarget)) { observer.disconnect(); return false; } return true; }); editor.remove();
    }
    if (content) delete content.dataset.editing;
  }
  function openEditor(editor, steps = []) {
    surfaceMotions.get(panes)?.cancel(); surfaceMotions.delete(panes);
    dismissEditor();
    const actions = element('footer', { className: 'interview-editor-actions' });
    for (const action of [...editor.children].filter(node => node.matches('button'))) actions.append(action);
    const stage = element('div', { className: 'interview-editor-stage' });
    if (steps.length) {
      const tabs = element('nav', { className: 'interview-step-tabs', 'aria-label': '编辑步骤' });
      const setStep = index => {
        for (const [i, step] of steps.entries()) step.node.hidden = i !== index;
        for (const [i, tab] of [...tabs.children].entries()) tab.setAttribute('aria-selected', String(i === index));
        editor.dataset.step = String(index + 1);
      };
      steps.forEach((step, index) => {
        const tab = button(step.label, 'interview-step-' + step.id, () => swap(stage, () => setStep(index)));
        tab.setAttribute('role', 'tab'); tabs.append(tab); stage.append(step.node);
      });
      editor.append(tabs); setStep(0);
    } else {
      for (const node of [...editor.children]) if (!node.matches('h3')) stage.append(node);
    }
    editor.append(stage, actions); content.append(editor); content.dataset.editing = 'true';
    reveal(editor);
    editor.querySelector('textarea,select,input,button')?.focus({ preventScroll: true });
  }
  function pager(id, count, index, select) {
    const nav = element('nav', { className: 'interview-pager', 'aria-label': '分页', testId: id });
    const prev = button('上一页', id + '-previous', () => select(index - 1)), next = button('下一页', id + '-next', () => select(index + 1));
    prev.disabled = index <= 0; next.disabled = index >= count - 1;
    nav.append(prev, element('span', { text: `${Math.min(index + 1, count)} / ${count}`, 'aria-live': 'polite' }), next); return nav;
  }
  // Page long source text by measured available space. Every character remains
  // reachable; a fixed-height wrapper never silently cuts off the remainder.
  function reader(text, id, renderRange, anchor = 0) {
    const wrap = element('div', { className: 'interview-reader', testId: id });
    const page = element('div', { className: 'interview-reader-text' }), nav = element('div');
    wrap.append(page, nav); const points = [...text]; let slices = [[0, points.length]], index = 0, positioned = false;
    const paint = (start, end) => { page.replaceChildren(); if (renderRange) renderRange(page, start, end); else page.textContent = points.slice(start, end).join(''); };
    const show = () => { paint(...slices[index]); nav.replaceChildren(pager(id + '-pages', slices.length, index, value => { index = value; show(); reveal(page); })); nav.style.visibility = slices.length < 2 ? 'hidden' : 'visible'; };
    const layout = () => {
      if (!wrap.isConnected || !page.clientHeight || !page.clientWidth) return;
      const previousStart = positioned ? slices[index]?.[0] || 0 : anchor;
      slices = []; let start = 0;
      do {
        let low = start + 1, high = points.length, fit = low;
        while (low <= high) { const middle = Math.floor((low + high) / 2); paint(start, middle);
          if (page.scrollHeight <= page.clientHeight + 1) { fit = middle; low = middle + 1; } else high = middle - 1; }
        slices.push([start, Math.min(fit, points.length)]); start = fit;
      } while (start < points.length);
      index = Math.max(0, slices.findIndex(([start, end]) => previousStart >= start && previousStart < end)); positioned = true; show();
    };
    const observer = new ResizeObserver(layout); observer.interviewTarget = wrap; observer.observe(page); resizeReaders.push(observer); show(); return wrap;
  }
  async function refresh() {
    if (session) session = await store.get(session.id);
    renderDocument(); updateControls();
  }
  function returnTo(id) {
    const target = [...(dialog?.querySelectorAll('[data-testid]') || [])].find(node => node.dataset.testid === id);
    (target || transcript?.querySelector('.interview-turn:not([hidden]) [data-testid^="interview-more-turn-"]'))?.focus({ preventScroll: true });
  }
  async function cancelEditor(editor, id) {
    if (editor.querySelector('audio')) { playbackGeneration++; for (const audio of editor.querySelectorAll('audio')) audio.pause(); }
    await swap(editor, () => { dismissEditor(); editor.remove(); reveal(panes, true); returnTo(id); });
  }
  async function changeDocument(transform, focusId) {
    const scroll = content?.scrollTop, sections = openSections();
    session = await store.updateSession(session.id, current => ({ ...current, document: transform(current.document || emptyInterviewDocument()) }));
    dismissEditor(); renderFollowup(); renderDocument(); restoreSections(sections); reveal(panes, true);
    if (content && scroll !== undefined) content.scrollTop = scroll;
    if (focusId) returnTo(focusId);
    acceptDerived(await context.afterEdit?.(session, store));
  }
  const derivedLabel = status => ({ human: '已保存人工修订', human_stale: '原话或身份已变化，请人工核对旧关联', queued: '指标候选等待提取', running: '正在提取指标候选', completed: '指标候选已更新',
    failed: '本次提取失败，可手动重试', unknown: '上次提取结果待核对，请刷新查看', waiting_source: '先保存原音与原话，再提取指标候选',
    unavailable: '指标提取暂未启用', idle: '等待下一段已保存原话', stale: '原话或上下文已变化' })[status] || '状态待核对';
  function acceptDerived(result) {
    const remote = result?.interview;
    if (destroyed || !active || !session || !remote || remote.id !== session.id || remote.classId !== classId) return;
    derivedInterview = remote; renderFollowup();
    if (!content?.dataset.editing) renderDocument();
  }
  async function readDerived() {
    if (!context.getDerived || !session || !active || derivedReading || destroyed) return;
    derivedReading = true; const id = session.id;
    try { const result = await context.getDerived(session, store); if (session?.id === id) acceptDerived(result); }
    catch { /* Read-only refresh is silent; it never retries a paid request. */ }
    finally { derivedReading = false; }
  }
  function renderFollowup() {
    if (!followupCard) return;
    const state = derivedInterview?.followup;
    const dependencies = state?.current?.contextTurns || state?.current?.source_refs?.map(ref => ({ turnId: ref.record_id })) || [];
    const localMatches = dependencies.every(item => {
      const local = document().turns.find(turn => turn.id === item.turnId), shared = derivedInterview?.turns.find(turn => turn.id === item.turnId);
      return interviewDerivedTurn(local, shared) && (!local.evidence || local.evidence.stale || JSON.stringify(local.evidence.units) === JSON.stringify(shared.evidence?.current?.units));
    });
    const current = state?.current && localMatches && (!derivedInterview.outline || JSON.stringify(document().outline) === JSON.stringify(derivedInterview.outline)) && state.current.source_refs.every(ref => {
      const local = document().turns.find(turn => turn.id === ref.record_id), shared = derivedInterview.turns.find(turn => turn.id === ref.record_id);
      return interviewDerivedTurn(local, shared) && local.source.version === ref.raw_revision && local.source.sha256 === ref.text_sha256;
    }) ? state.current : null;
    const question = current?.question || '当时具体发生了什么，你又是怎么做的？';
    const label = state?.status === 'failed' ? '本次更新失败 · 可手动重试'
      : state?.status === 'unknown' ? '上次结果待核对 · 不会重复请求'
      : ['queued', 'running'].includes(state?.status) ? '正在更新 · 可继续访谈'
      : current ? '根据已保存原话 · 自行决定是否提问' : '基础提示 · 自行决定是否提问';
    const signature = JSON.stringify([question, label, state?.status === 'failed']);
    if (signature === followupSignature) return; followupSignature = signature;
    resizeReaders = resizeReaders.filter(observer => { if (followupCard.contains(observer.interviewTarget)) { observer.disconnect(); return false; } return true; });
    followupCard.replaceChildren(element('strong', { text: '可选追问' }), reader(question, 'interview-followup-question'), element('small', { text: label, testId: 'interview-followup-status' }));
    if (state?.status === 'failed' && context.retryFollowup) followupCard.append(button('重试追问', 'interview-followup-retry', async () => {
      acceptDerived(await context.retryFollowup(session, store));
    }));
  }
  function derivedEditor(turn, selected = 0) {
    const derived = interviewDerivedTurn(turn, derivedInterview?.turns.find(item => item.id === turn.id));
    if (!derived) throw Error('原话或身份已经更新，请等待共享状态核对。');
    const editor = element('section', { className: 'interview-editor', testId: 'interview-derived-editor' });
    const units = derived.evidence?.units || [], unit = units[selected];
    const info = [derivedLabel(derived.status), derived.status.startsWith('human') ? '共享人工修订' : '模型候选，核对后再保存人工判断'];
    if (unit) info.push('被描述学生：' + (unit.subjectIds.map(id => context.students.find(item => item.id === id)?.name || id).join('、') || '待确认'),
      '关联指标：' + (unit.indicatorIds.map(id => id + ' ' + (guidanceCatalog.indicators.find(item => item.id === id)?.name || '')).join('、') || '无'),
      '来源：' + (names[unit.sourceType] || '待确认'), ...unit.source_refs.map(ref => '原句：' + ref.quote));
    else info.push(derived.status === 'completed' ? '当前未提取到可关联的指标，原话完整保留。' : '原话与原音不受派生状态影响。');
    if (derived.history.length) info.push('已有 ' + derived.history.length + ' 个历史版本，可在同课访谈查看精确来源。');
    editor.append(element('h3', { text: '指标候选与来源' }), reader(info.join('\n\n'), 'interview-derived-text'));
    if (units.length > 1) editor.append(pager('interview-derived-pages', units.length, selected, index => derivedEditor(turn, index)));
    if (unit) {
      const projected = { ...turn, evidence: { ...derived.evidence, units: [unit] } };
      editor.append(button('定位原句', 'interview-derived-source', () => showSource(projected, unit, transcript)),
        button('核对并修改', 'interview-derived-review', () => evidenceEditor(projected, transcript)));
    }
    if (derived.status === 'failed' && context.retryClassification) editor.append(button('重试提取', 'interview-derived-retry', async () => {
      acceptDerived(await context.retryClassification(session, turn.id, store)); derivedEditor(turn, selected);
    }));
    editor.append(button('返回原话', 'interview-derived-close', () => cancelEditor(editor, 'interview-more-turn-' + turn.id))); openEditor(editor);
  }
  function identityName(identity) {
    if (!identity) return '发言人待确认';
    if (identity.kind === 'unrelated') return '无关人员（仅本次）';
    return (identity.kind === 'student' ? context.students : context.members)?.find(item => item.id === identity.id)?.name || identity.name || identity.id;
  }
  async function choose(id) {
    rememberReading();
    for (const animation of surfaceMotions.values()) animation.cancel(); surfaceMotions.clear();
    off?.(); await recorder?.dispose(); recorder = null; disposeAudio(); docsVersion = '';
    session = await store.get(id); selectedSessionId = id; contentSessionId = id; derivedInterview = null; followupSignature = ''; renderFollowup();
    const savedView = sessionViews.get(id); turnScroll = savedView?.turnScroll || 0; audioScroll = savedView?.audioScroll || 0;
    showTask(savedView?.task || 'questions');
    recorder = recorderFactory({ store, sessionId: id });
    await recorder.recover(); session = await store.get(id);
    try { const recovery = recorder.snapshot(); if (!recovery.canRetrySave && !recovery.pendingCount && recovery.error !== 'INTERVIEW_LOCKS_UNAVAILABLE') acceptDerived(await context.afterRecovery?.(session, store)); }
    catch (error) { if (errorBox) errorBox.textContent = '本机原音已恢复；共享状态待联网核对。' + error.message; }
    off = recorder.subscribe(() => { updateControls(); });
    outline.value = document().outline.join('\n'); await renderAudio(); renderDocument(); updateControls();
    restoreSections(sessionDetails.get(id)); content.scrollTop = sessionScroll.get(id) || 0; await readDerived();
  }
  async function newSession() {
    if (!canRecord()) throw Error('本次观察已完成，可查看已有访谈。');
    const id = 'interview-' + crypto.randomUUID();
    const record = createInterviewSession({ id, classId, observerId });
    let base;
    if (context.getOutline) try { base = await context.getOutline(); }
    catch { if (errorBox) errorBox.textContent = '暂未取得公共提纲，本次使用内置基础问题，可自行调整。'; }
    record.document = emptyInterviewDocument(interviewOutline(context.indicatorIds || [], base));
    await store.saveSession(record, { expectedRevision: 0 });
    await reloadSessions(id); await choose(id);
  }
  async function reloadSessions(selected = session?.id) {
    const items = await store.list(); sessionsSelect.replaceChildren();
    for (const item of items.filter(item => item.classId === classId)) sessionsSelect.append(element('option', {
      value: item.id, text: `访谈 ${new Date(item.startedAt || item.createdAt || Date.now()).toLocaleString('zh-CN')} · ${clock(item.durationMs)}` }));
    if (selected) sessionsSelect.value = selected;
  }
  async function open(trigger) {
    if (active || destroyed) return;
    active = true; lock(true); onOpenChange(true);
    try {
      store ||= await storeFactory({ scope: context.scope || 'local:' + classId });
      dialog = element('dialog', { className: 'interview-dialog', testId: 'interview-dialog', 'aria-label': '课堂访谈' });
      const body = element('div', { className: 'interview-body' });
      content = element('div', { className: 'interview-content' });
      contentSessionId = null;
      const head = element('header', { className: 'interview-heading' });
      const title = element('div'); title.append(element('small', { text: '课堂观察 · 交流记录' }), element('h2', { text: '课堂访谈' }));
      head.append(title, button('返回观察', 'interview-close', () => close(trigger)));
      status = element('p', { className: 'interview-status', role: 'status', testId: 'interview-status' });
      timerLabel = element('p', { className: 'interview-timer', text: '0:00', testId: 'interview-timer', 'aria-label': '录音时长' });
      saveLabel = element('p', { className: 'interview-muted interview-save-state', text: '点击开始，原音会保存在本机。' });
      errorBox = element('p', { className: 'interview-error', role: 'alert' });
      const service = element('p', { className: 'interview-service', text: '转写未启用 · 原音保存在本机' });
      sessionsSelect = element('select', { 'aria-label': '已保存访谈', testId: 'interview-sessions' });
      sessionsSelect.addEventListener('change', () => { void perform(() => choose(sessionsSelect.value)); });
      const sessionsBar = element('div', { className: 'interview-row interview-sessions-row' });
      sessionsBar.append(sessionsSelect, button('新访谈', 'interview-new', newSession));
      controls = element('div', { className: 'interview-controls' });
      controls.append(button('开始', 'interview-start', () => begin(false)), button('暂停', 'interview-pause', () => finish(false)),
        button('继续', 'interview-resume', () => begin(true)), button('停止并保存', 'interview-stop', () => finish(true)),
        button('重试保存', 'interview-retry-save', async () => { await recorder.retrySave();
          if (recorder.snapshot().disposed && !recorder.snapshot().canRetrySave && !recorder.snapshot().pendingCount) { off?.(); recorder = recorderFactory({ store, sessionId: session.id }); await recorder.recover(); off = recorder.subscribe(updateControls); }
          await refresh(); await renderAudio();
          if (!recorder.snapshot().canRetrySave) acceptDerived(await context.afterRecord?.(session, store)); }),
        button('导出尚未保存原音', 'interview-export-pending', async () => {
          const chunks = await recorder.exportPending();
          const files = [{ name: '未保存原音清单.json', bytes: new TextEncoder().encode(JSON.stringify({ interviewId: session.id,
            note: '这些是同一编码段中的原始块，不能保证单块可播放；按segmentId、segmentSequence与本机已保存块组合。',
            chunks: chunks.map(({ blob, ...meta }) => meta) }, null, 2)) }];
          for (const chunk of chunks) files.push({ name: `${chunk.id}.${ext(chunk.mimeType)}`, bytes: new Uint8Array(await chunk.blob.arrayBuffer()) });
          download(new Blob([createStoredZip(files, { timestamp: new Date().toISOString() })], { type: 'application/zip' }), `待保存原音-${session.id}.zip`);
        }));
      const recorderCard = element('section', { className: 'interview-recorder-card', 'aria-label': '访谈录音', testId: 'interview-recorder' });
      const recorderSummary = element('div', { className: 'interview-recorder-summary' });
      recorderSummary.append(status, timerLabel); recorderCard.append(recorderSummary, controls, saveLabel, errorBox);
      if (context.createCaptureSurface) {
        captureSurface = context.createCaptureSurface({ view: { capture: recorder?.snapshot() || null, session: session || null, busy, canRecord: canRecord() },
          action(name) { const run = captureActions.get('interview-' + ({ retrySave:'retry-save', exportPending:'export-pending' }[name] || name)); if (run) void perform(run); } });
      }
      outline = element('textarea', { rows: 3, 'aria-label': '本次访谈提纲', testId: 'interview-outline' });
      const outlineButton = button('查看与调整提纲', 'interview-outline-section', () => {
        const editor = element('section', { className: 'interview-editor' });
        editor.append(element('h3', { text: '本次访谈提纲' }), outline,
          button('保存本次提纲', 'interview-outline-save', () => changeDocument(doc => ({ ...doc, outline: outline.value.split('\n').filter(Boolean) }))),
          button('返回提问', 'interview-outline-cancel', () => cancelEditor(editor, 'interview-outline-section')));
        openEditor(editor);
      });
      followupCard = element('aside', { className: 'interview-followup', 'aria-label': '可选追问', 'aria-live': 'off', testId: 'interview-followup' });
      followupSignature = ''; renderFollowup();
      recordings = element('div', { className: 'interview-recordings', testId: 'interview-recordings' });
      transcript = element('div', { className: 'interview-turns', testId: 'interview-turns' });
      const tools = element('div', { className: 'interview-row interview-tools' });
      tools.append(button('整理原话', 'interview-add-turn', showAddTurn));
      const exportBlock = button('导出访谈资料', 'interview-export-section', () => {
        const editor = element('section', { className: 'interview-editor interview-export-section' });
        editor.append(element('h3', { text: '导出本次访谈' }),
          element('p', { className: 'interview-muted', text: '导出当前本机已有内容；未齐的原音、文字会注明范围。' }),
          button('文字、索引与原音', 'interview-export', () => exportInterview(true)),
          button('仅文字与索引', 'interview-export-text', () => exportInterview(false)),
          button('返回原音', 'interview-export-cancel', () => cancelEditor(editor, 'interview-export-section')));
        openEditor(editor);
      });
      pending = element('div', { className: 'interview-pending', testId: 'interview-pending' });
      taskTabs = element('nav', { className: 'interview-task-tabs', 'aria-label': '访谈任务', role: 'tablist' });
      panes = element('div', { className: 'interview-task-pages' });
      for (const [name, label] of [['questions', '提问'], ['words', '原话'], ['audio', '原音']]) {
        const tab = button(label, 'interview-task-' + name, () => showTask(name, true)); tab.dataset.task = name; tab.setAttribute('role', 'tab'); taskTabs.append(tab);
        const pane = element('section', { className: 'interview-task-page', role: 'tabpanel' }); pane.dataset.task = name; panes.append(pane);
      }
      panes.children[0].append(followupCard, outlineButton, service);
      tools.prepend(pending); panes.children[1].append(tools, transcript);
      panes.children[2].append(recordings, exportBlock);
      content.append(taskTabs, panes);
      body.append(head, sessionsBar, captureSurface?.element || recorderCard, content); dialog.append(body); showTask(activeTask);
      dialog.addEventListener('cancel', event => { event.preventDefault(); void perform(() => close(trigger)); });
      // Native top-layer dialog lives outside the workbench's card-specific tag
      // rules, so its timer and scroll body keep their own measured dimensions.
      shell.ownerDocument.body.append(dialog); motion = mountInterviewMotion({ dialog, body, trigger, shell });
      await reloadSessions(selectedSessionId);
      if (sessionsSelect.options.length) await choose(sessionsSelect.value || sessionsSelect.options[0].value);
      else if (canRecord()) await newSession();
      else { status.textContent = '本机暂无访谈。'; controls.hidden = true; }
      ticker = setInterval(updateControls, 500);
      if (context.getDerived) derivedTimer = setInterval(() => { void readDerived(); }, 1800);
    } catch (error) { captureSurface?.destroy(); captureSurface = null; motion?.destroy(); motion = null; active = false; lock(false); onOpenChange(false); await recorder?.dispose(); store?.close(); store = null; dialog?.remove(); throw error; }
  }
  async function begin(resume) {
    if (!canRecord()) throw Error('请先进入正在进行的个人观察。');
    const segmentId = 'segment-' + crypto.randomUUID();
    await context.beforeRecord?.(session, segmentId, store);
    try { await recorder[resume ? 'resume' : 'start']({ segmentId }); }
    catch (error) { await context.afterRecord?.(await store.get(session.id), store).catch(() => {}); throw error; }
    await refresh();
  }
  async function finish(complete) {
    await recorder[complete ? 'stop' : 'pause'](); await refresh(); await renderAudio();
    if (recorder.snapshot().pendingCount || recorder.snapshot().phase === 'save_failed') throw Error('有原音尚未保存，请重试保存或先导出尚未保存的原音。');
    acceptDerived(await context.afterRecord?.(session, store)); await reloadSessions();
  }
  function updateControls() {
    if (!dialog?.isConnected || !controls) return;
    const view = recorder?.snapshot(), p = view?.phase || 'ready';
    const recorded = ['recording', 'starting'].includes(p), settling = ['saving', 'pausing', 'stopping'].includes(p);
    const ended = ['completed', 'stopped'].includes(p) || session?.status === 'stopped';
    const label = ({ ready: '准备访谈', idle: '准备访谈', starting: '正在准备麦克风', recording: '正在录音', paused: '已暂停',
      interrupted: '中断待恢复', saving: '正在保存', pausing: '正在暂停', stopping: '正在保存', completed: '已保存', stopped: '已保存', error: '保存待处理', save_failed: '保存待处理' })[p] || p;
    const labelWithError = label + (view?.error ? ' · ' + (view.error.message || view.error) : '');
    if (status.textContent !== labelWithError) status.textContent = labelWithError;
    status.dataset.savedChunks = String(view?.savedChunkCount ?? 0);
    timerLabel.textContent = clock(view?.durationMs || session?.durationMs);
    saveLabel.textContent = view?.pendingCount ? '有原音等待保存，请保留此页面并重试保存。'
      : settling ? '正在保存原音，请稍候。'
      : p === 'recording' ? '原音持续保存到本机；暂停后可继续同一次访谈。'
      : p === 'interrupted' ? '已恢复保存部分；中断尾音待核对，继续录音需主动点击。'
      : p === 'paused' ? '已保存当前原音；继续录音仍属于同一次访谈。'
      : ended ? '本次访谈已保存；可回听或新建访谈。'
      : !canRecord() ? '本次观察已完成，可回听与整理已有访谈。'
      : (view?.savedChunkCount || session?.segments?.length) ? '已保存部分原音，可继续录音或停止并保存。' : '点击开始录音；暂停和续录属于同一次访谈。';
    dialog.dataset.recording = String(p === 'recording');
    dialog.dataset.recordingPhase = p;
    const visible = { 'interview-start': !recorded && !settling && !ended && !session?.segments?.length,
      'interview-resume': !recorded && !settling && !ended && !!session?.segments?.length,
      'interview-pause': recorded, 'interview-stop': !ended && (!!session?.segments?.length || recorded),
      'interview-retry-save': !!view?.canRetrySave || p === 'save_failed', 'interview-export-pending': !!view?.pendingCount };
    for (const node of controls.querySelectorAll('button')) { node.hidden = !visible[node.dataset.testid]; node.disabled = busy || settling || ((!canRecord() || !!view?.pendingCount) && ['interview-start', 'interview-resume'].includes(node.dataset.testid)); }
    captureSurface?.update({ capture: view || null, session: session || null, busy, canRecord: canRecord(), error: errorBox.textContent });
    sessionsSelect.disabled = busy || recorded || settling || !!view?.canRetrySave;
    dialog.querySelector('[data-testid="interview-new"]').disabled = busy || recorded || settling || !!view?.canRetrySave || !canRecord();
  }
  async function close(trigger) {
    if (isRecording() || recorder?.snapshot().canRetrySave || phase() === 'save_failed') {
      let warning = dialog.querySelector('.interview-close-warning');
      if (!warning) {
        warning = element('section', { className: 'interview-editor interview-close-warning', role: 'alert' });
        warning.append(element('h3', { text: '访谈还在进行' }), element('p', { text: '停止并保存后返回，或继续当前访谈。' }),
          button('停止保存后返回', 'interview-save-close', async () => { await finish(true); await close(trigger); }),
          button('继续访谈', 'interview-stay', () => { dismissEditor(); returnTo(phase() === 'recording' ? 'interview-pause' : 'interview-resume'); })); openEditor(warning);
      }
      return;
    }
    rememberReading();
    clearInterval(ticker); clearInterval(derivedTimer); off?.(); await recorder?.dispose(); recorder = null; disposeAudio();
    for (const animation of surfaceMotions.values()) animation.cancel(); surfaceMotions.clear();
    await motion?.close(); motion = null;
    for (const observer of resizeReaders) observer.disconnect(); resizeReaders = [];
    captureSurface?.destroy(); captureSurface = null;
    dialog.close(); dialog.remove(); dialog = null; active = false; lock(false); onOpenChange(false); trigger?.focus();
  }
  function disposeAudio() { playbackGeneration++; for (const audio of handles) { void context.releaseAudio?.(audio); audio.pause(); audio.removeAttribute('src'); audio.load(); } handles = []; for (const url of audioUrls) URL.revokeObjectURL(url); audioUrls = []; }
  async function renderAudio() {
    disposeAudio(); recordings.replaceChildren();
    const segments = await recorder.getSegments();
    for (const segment of segments) {
      const card = element('section', { className: 'interview-audio' });
      card.append(element('p', { text: `${clock(segment.startMs)}–${clock(segment.endMs)} · ${segment.complete ? '已保存原音' : '已保存部分 · 尾段完整性待核对'}` }));
      const audio = element('audio', { controls: '', preload: 'metadata', 'aria-label': '访谈原音' });
      const url = URL.createObjectURL(segment.blob); audioUrls.push(url); audio.src = url; handles.push(audio); context.bindAudio?.(audio);
      card.append(audio, button('导出这一段', 'interview-audio-' + segment.id, () => download(segment.blob, `${session.id}-${segment.id}.${ext(segment.mimeType)}`)));
      recordings.append(card);
    }
    if (!segments.length) recordings.append(element('p', { className: 'interview-empty', text: '录音暂停或保存后，可在这里逐段回听。' }));
    recordings.classList.add('interview-scroll-list');
    recordings.onscroll = () => { audioScroll = recordings.scrollTop; };
    requestAnimationFrame(() => { recordings.scrollTop = audioScroll; });
  }
  function download(blob, filename) {
    const url = URL.createObjectURL(blob), link = element('a', { href: url, download: filename });
    shell.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function exportInterview(includeAudio = true) {
    await refresh();
    const chunks = await store.getChunks(session.id), total = chunks.reduce((sum, chunk) => sum + chunk.blob.size, 0);
    if (includeAudio && total > 128 * 1024 * 1024) throw Error('原音较大，请分别使用“导出这一段”，或选择“仅导出文字与索引”。');
    const files = [{ name: '访谈资料.json', bytes: new TextEncoder().encode(JSON.stringify({ schema: 'kdl.interview.export.v1', exportedAt: new Date().toISOString(), completeness: 'partial_or_unknown', note: '包含当前本机已有材料；转写服务未启用，不代表全部内容已整理。', session, chunks: chunks.map(({ blob, ...meta }) => meta) }, null, 2)) }];
    if (includeAudio) for (const chunk of chunks) files.push({ name: `${chunk.id}.${ext(chunk.mimeType)}`, bytes: new Uint8Array(await chunk.blob.arrayBuffer()) });
    download(new Blob([createStoredZip(files, { timestamp: new Date().toISOString() })], { type: 'application/zip' }), `${session.id}-${Date.now()}.zip`);
  }
  function showAddTurn() {
    if (!session) return;
    if (dialog.querySelector('[data-testid="interview-turn-editor"]')) return;
    const editor = element('section', { className: 'interview-editor', testId: 'interview-turn-editor' });
    const text = element('textarea', { rows: 3, placeholder: '回听后记录原话，不确定的地方如实标记', 'aria-label': '人工整理原话', testId: 'interview-turn-text' });
    const speaker = element('input', { value: '声音 A', 'aria-label': '本次声音标签', maxlength: 80 });
    editor.append(element('h3', { text: '人工整理原话' }), text, element('label', { text: '本次声音标签（不代表已识别身份）' }), speaker,
      button('保存这段原话', 'interview-turn-save', async () => {
        const chunks = await store.getChunks(session.id);
        const turn = await manualInterviewTurn({ id: 'turn-' + crypto.randomUUID(), text: text.value, speakerLabel: speaker.value.trim() || '待确认声音', chunkIds: chunks.map(chunk => chunk.id) });
        turnScroll = Number.MAX_SAFE_INTEGER; await changeDocument(doc => appendInterviewTurn(doc, turn)); cancelEditor(editor, 'interview-add-turn');
      }), button('取消', 'interview-turn-cancel', () => cancelEditor(editor, 'interview-add-turn')));
    const words = element('div', { className: 'interview-form-page' }); words.append(text);
    const voice = element('div', { className: 'interview-form-page' });
    for (const node of [...editor.children]) if (node.matches('label,input')) voice.append(node);
    openEditor(editor, [{ label: '原话', id: 'text', node: words }, { label: '声音标签', id: 'voice', node: voice }]);
  }
  function renderDocument() {
    if (!transcript || !session) return;
    const doc = document(), signature = JSON.stringify([doc, ['completed', 'stopped'].includes(phase()), derivedInterview?.turns.map(turn => [turn.id, turn.source, turn.identity, turn.classificationStatus, turn.evidence])]);
    if (signature === docsVersion) return; docsVersion = signature;
    resizeReaders = resizeReaders.filter(observer => { if (transcript.contains(observer.interviewTarget)) { observer.disconnect(); return false; } return true; });
    transcript.replaceChildren();
    if (!doc.turns.length) {
      const empty = element('div', { className: 'interview-empty' });
      empty.append(element('strong', { text: '访谈原话' }), element('p', { text: '尚无整理文字。录音后，可回听并整理其中的一段原话。' }));
      transcript.append(empty);
    }
    for (const [index, turn] of doc.turns.entries()) {
      const card = element('article', { className: 'interview-turn', testId: 'interview-turn-' + turn.id });
      card.append(element('small', { className: 'interview-speaker-label', text: '发言人：' + identityName(turn.identity) + ' · ' + turn.speakerLabel }), reader(turn.effectiveText, 'interview-text-' + turn.id));
      const actions = element('div', { className: 'interview-turn-actions' });
      actions.append(button('发言人', 'interview-speaker-' + turn.id, () => speakerEditor(turn, card)),
        button('关联证据', 'interview-evidence-' + turn.id, () => evidenceEditor(turn, card)),
        button('修订文字', 'interview-revise-' + turn.id, () => {
          card.querySelector('.interview-editor')?.remove(); const editor = element('section', { className: 'interview-editor' });
          const text = element('textarea', { rows: 3, 'aria-label': '修订发言文字' }); text.value = turn.effectiveText;
          editor.append(element('h3', { text: '修订这段文字' }), text, button('保存修订', 'interview-revise-save', async () => {
            const revision = await prepareInterviewTextRevision(turn, text.value);
            await changeDocument(doc => applyInterviewTextRevision(doc, revision, observerId), 'interview-revise-' + turn.id);
          }), button('取消', 'interview-revise-cancel', () => cancelEditor(editor, 'interview-revise-' + turn.id))); openEditor(editor);
        }));
      const derived = interviewDerivedTurn(turn, derivedInterview?.turns.find(item => item.id === turn.id));
      if (derived) actions.append(button(derived.evidence?.origin === 'model' ? '查看指标候选' : '提取状态与记录', 'interview-derived-' + turn.id, () => derivedEditor(turn)));
      if (turn.evidence) {
        for (const unit of turn.evidence.units) actions.append(button(turn.evidence.stale ? '来源待更新' : '查看来源', 'interview-quote-' + turn.id, () => showSource(turn, unit, card)));
      }
      actions.append(button('原文记录', 'interview-history-' + turn.id, () => {
        const editor = element('section', { className: 'interview-editor' });
        const history = [turn.firstFinal ? '首次确定转写' : '首次人工整理', turn.firstFinal?.text || turn.manualOriginal?.text || '',
          ...turn.history.map(item => `${new Date(item.at).toLocaleString('zh-CN')} · ${item.type} · ${item.actor || observerId}`)].join('\n\n');
        editor.append(element('h3', { text: '原文与修订记录' }), reader(history, 'interview-history-text'), button('返回原话', 'interview-history-close', () => cancelEditor(editor, 'interview-history-' + turn.id))); openEditor(editor);
      }));
      const otherActions = [...actions.children].slice(2);
      for (const action of otherActions) action.remove();
      actions.append(button('更多', 'interview-more-turn-' + turn.id, () => {
        const editor = element('section', { className: 'interview-editor interview-turn-menu' });
        editor.append(element('h3', { text: '这段原话' }));
        const list = element('div', { className: 'interview-form-page' });
        list.classList.add('interview-scroll-list'); list.append(...otherActions);
        editor.append(list, button('返回原话', 'interview-more-close', () => cancelEditor(editor, 'interview-more-turn-' + turn.id))); openEditor(editor);
      }));
      card.append(actions); transcript.append(card);
    }
    transcript.classList.add('interview-scroll-list');
    transcript.onscroll = () => { turnScroll = transcript.scrollTop; };
    requestAnimationFrame(() => { transcript.scrollTop = turnScroll; });
    const queue = pendingInterviewSpeakers(doc, { ended: ['completed', 'stopped'].includes(phase()) });
    pending.replaceChildren(); const prompted = queue.filter(item => item.prompt);
    if (prompted.length) {
      const first = prompted[0]; pending.append(button(`${queue.length} 个声音待确认`, 'interview-confirm-pending', () => {
        speakerEditor(first.turns[0], pending, 'interview-confirm-pending');
        const actions = content.querySelector('.interview-editor-actions');
        actions?.insertBefore(button('暂不处理', 'interview-defer', () => changeDocument(current => ({ ...current, deferredSpeakerKeys: [...new Set([...current.deferredSpeakerKeys, first.speakerLabel])] }))), actions.lastChild);
      }));
    }
  }
  function speakerEditor(turn, host, focusId = 'interview-speaker-' + turn.id) {
    host.querySelector('.interview-editor')?.remove();
    const editor = element('section', { className: 'interview-editor' }), select = element('select', { 'aria-label': '发言人身份', testId: 'interview-speaker-select' });
    select.append(element('option', { value: '', text: '暂未确认' }));
    for (const member of context.members || [{ id: observerId, name: '观察员自己' }]) select.append(element('option', { value: 'member:' + member.id, text: member.id === observerId ? '观察员自己' : '同课观察员 · ' + member.name }));
    for (const student of context.students || []) select.append(element('option', { value: 'student:' + student.id,
      text: (context.ownedStudentIds?.includes(student.id) ? '本人负责 · ' : '同课学生 · ') + student.name }));
    select.append(element('option', { value: 'unrelated', text: '无关人员（仅本次记住，不登记长期声纹）' }));
    select.value = turn.identity ? turn.identity.kind === 'unrelated' ? 'unrelated' : turn.identity.kind + ':' + turn.identity.id : '';
    const relatedTurns = document().turns.filter(item => item.id !== turn.id && item.speakerLabel === turn.speakerLabel);
    const related = choices('同时修改的其他发言', 'interview-speaker-related', relatedTurns.map(item => ({ id: item.id, name: item.effectiveText })));
    const future = element('input', { type: 'checkbox' }), futureLabel = element('label');
    futureLabel.append(future, element('span', { text: '首次确认：本次访谈以后出现的同一声音沿用此身份' })); futureLabel.hidden = !!turn.identity;
    const identityPage = element('div', { className: 'interview-form-page' });
    identityPage.append(element('p', { className: 'interview-muted', text: '默认仅改本段；发言人与被描述学生分开保存。' }), select, futureLabel);
    editor.append(element('h3', { text: '谁说了这段话？' }), button('保存发言身份', 'interview-speaker-save', async () => {
      const [kind, id] = select.value.split(':'), identity = kind === 'unrelated' ? { kind } : kind ? { kind, id } : null;
      await changeDocument(doc => bindInterviewSpeaker(doc, { turnIds: [turn.id, ...related.values()], identity,
        actor: observerId, futureLabel: !turn.identity && future.checked ? turn.speakerLabel : null }), focusId === 'interview-confirm-pending' ? 'interview-speaker-' + turn.id : focusId);
    }), button('取消', 'interview-speaker-cancel', () => cancelEditor(editor, focusId)));
    openEditor(editor, [{ label: '当前发言', id: 'identity', node: identityPage }, ...(relatedTurns.length ? [{ label: '其他发言', id: 'related', node: related.field }] : [])]);
  }
  function choices(label, id, items, selected = []) {
    const field = element('fieldset', { className: 'interview-choice-group', testId: id });
    field.append(element('legend', { text: label }));
    const list = element('div', { className: 'interview-choice-list' }), inputs = [];
    for (const item of items) {
      const row = element('label', { className: 'interview-choice' });
      const input = element('input', { type: 'checkbox', value: item.id }); input.checked = selected.includes(item.id); inputs.push(input);
      if ([...item.name].length > 100) { row.classList.add('interview-long-choice'); row.append(input, reader(item.name, id + '-text-' + item.id)); }
      else row.append(input, element('span', { text: item.name }));
      list.append(row);
    }
    if (!items.length) list.append(element('p', { className: 'interview-muted', text: '当前没有可选项目。' }));
    list.classList.add('interview-scroll-list'); list.tabIndex = 0; field.append(list);
    return { field, values: () => inputs.filter(input => input.checked).map(input => input.value) };
  }
  function evidenceEditor(turn, host) {
    host.querySelector('.interview-editor')?.remove();
    const editor = element('section', { className: 'interview-editor' });
    const quote = element('textarea', { rows: 3, readonly: '', 'aria-label': '选择引用原话', testId: 'interview-evidence-quote' }); quote.value = turn.effectiveText;
    quote.setSelectionRange(0, quote.value.length);
    const existing = turn.evidence?.units?.[0];
    const subjects = choices('被描述学生 · 可多选', 'interview-evidence-subjects', context.students || [], existing?.subjectIds);
    const indicators = choices('关联指标 · 可多选', 'interview-evidence-indicators', guidanceCatalog.indicators.map(item => ({ id: item.id, name: item.id + ' ' + item.name })), existing?.indicatorIds);
    const type = element('select', { 'aria-label': '来源类型' }); for (const [value, text] of Object.entries(names)) type.append(element('option', { value, text })); type.value = 'unknown';
    if (existing) {
      type.value = existing.sourceType;
      const ref = existing.source_refs[0];
      if (ref && turn.evidence.sourceVersion === turn.version) quote.setSelectionRange([...quote.value].slice(0, ref.start).join('').length, [...quote.value].slice(0, ref.end).join('').length);
    }
    const from = element('input', { type: 'number', min: 0, step: .1, placeholder: '起始秒', 'aria-label': '人工核对起始秒' });
    const to = element('input', { type: 'number', min: 0, step: .1, placeholder: '结束秒', 'aria-label': '人工核对结束秒' });
    if (existing?.audio) { from.value = existing.audio.startMs / 1000; to.value = existing.audio.endMs / 1000; }
    const sourceLabel = element('label', { text: '来源类型' }); sourceLabel.append(type);
    const audioRange = element('div', { className: 'interview-audio-range' });
    audioRange.append(element('p', { className: 'interview-muted', text: '原音起止秒 · 核对后填写，不确定请留空' }), from, to);
    const sourcePage = element('div', { className: 'interview-form-page' });
    sourcePage.append(sourceLabel, audioRange);
    const quotePage = element('div', { className: 'interview-form-page' });
    quotePage.append(element('p', { className: 'interview-muted', text: '选取依据原话，默认整段；采访问题只作上下文，不关联学生和指标。' }), quote);
    editor.append(element('h3', { text: '关联证据' }),
      button('保存关联与来源', 'interview-evidence-save', () => changeDocument(doc => saveInterviewEvidence(doc, { turnId: turn.id,
        start: utf16ToCodePoint(quote.value, quote.selectionStart), end: utf16ToCodePoint(quote.value, quote.selectionEnd),
        subjectIds: subjects.values(), indicatorIds: indicators.values(),
        sourceType: type.value, students: context.students || [], durationMs: session.durationMs, actor: observerId,
        audio: from.value !== '' && to.value !== '' ? { startMs: Math.round(+from.value * 1000), endMs: Math.round(+to.value * 1000), method: 'manual' } : null }), 'interview-evidence-' + turn.id)),
      button('取消', 'interview-evidence-cancel', () => cancelEditor(editor, 'interview-evidence-' + turn.id)));
    openEditor(editor, [{ label: '原话', id: 'quote', node: quotePage }, { label: '学生', id: 'students', node: subjects.field },
      { label: '指标', id: 'indicators', node: indicators.field }, { label: '来源', id: 'source', node: sourcePage }]);
  }
  function showSource(turn, unit, host) {
    host.querySelector('.interview-editor')?.remove(); const editor = element('section', { className: 'interview-editor' });
    const source = turn.evidence?.source || turn.source, points = [...source.text];
    const quoteView = reader(source.text, 'interview-source-text', (page, start, end) => {
      let offset = start;
      for (const ref of [...unit.source_refs].sort((a, b) => a.start - b.start)) {
        if (ref.end <= start || ref.start >= end) continue;
        const left = Math.max(start, ref.start), right = Math.min(end, ref.end);
        page.append(element('span', { text: points.slice(offset, left).join('') }), element('mark', { text: points.slice(left, right).join('') })); offset = right;
      }
      page.append(element('span', { text: points.slice(offset, end).join('') }));
    }, Math.min(...unit.source_refs.map(ref => ref.start)));
    const sourceInfo = element('div', { className: 'interview-form-page' });
    sourceInfo.append(element('p', { text: `分类时发言人：${identityName(turn.evidence && Object.hasOwn(turn.evidence, 'identity') ? turn.evidence.identity : turn.identity)}；描述对象：${unit.subjectIds.map(id => context.students.find(item => item.id === id)?.name || id).join('、') || '待确认'}；${names[unit.sourceType]}` }),
      element('small', { text: `来源版本 ${source.version} · ${unit.audio ? '人工定位，播放前后各3秒' : '片段待定位，请从原音页回听整段'}` }));
    editor.append(element('h3', { text: '证据与来源' }));
    if (unit.audio) editor.append(button('播放引用片段', 'interview-play-quote', async () => {
      const ticket = ++playbackGeneration, segments = await recorder.getSegments(), slices = interviewAudioSlices(segments, unit.audio);
      for (const slice of slices) {
        if (ticket !== playbackGeneration) break;
        const segment = segments.find(item => item.id === slice.segmentId), audio = element('audio', { controls: '' }), url = URL.createObjectURL(segment.blob);
        audioUrls.push(url); handles.push(audio); context.bindAudio?.(audio); audio.src = url; sourceInfo.querySelector('audio')?.remove(); sourceInfo.append(audio);
        await new Promise((resolve, reject) => { audio.onloadedmetadata = resolve; audio.onerror = () => reject(Error('这段原音暂时无法播放。')); });
        if (ticket !== playbackGeneration) break;
        audio.currentTime = slice.startMs / 1000; await (context.playAudio ? context.playAudio(audio) : audio.play());
        await new Promise(resolve => { audio.onended = resolve; audio.onpause = resolve; audio.ontimeupdate = () => { if (audio.currentTime * 1000 >= slice.endMs || ticket !== playbackGeneration) { audio.pause(); resolve(); } }; });
        await context.stopAudio?.(audio);
      }
    }));
    editor.append(button('收起来源', 'interview-source-close', () => cancelEditor(editor, 'interview-quote-' + turn.id)));
    openEditor(editor, [{ label: '引用原话', id: 'citation', node: quoteView }, { label: '来源信息', id: 'metadata', node: sourceInfo }]);
  }
  return { element: root, setPhase(value) { entryPhase = value; main.hidden = !['P4', 'P5', 'P6'].includes(entryPhase); },
    setLocked(value) { main.disabled = value; more.querySelector('button').disabled = value; },
    isOpen: () => active, isRecording, async destroy() {
      destroyed = true; captureSurface?.destroy(); captureSurface = null; clearInterval(ticker); clearInterval(derivedTimer); off?.(); motion?.destroy(); motion = null; disposeAudio(); for (const animation of surfaceMotions.values()) animation.cancel(); surfaceMotions.clear(); for (const observer of resizeReaders) observer.disconnect(); resizeReaders = []; await recorder?.dispose(); dialog?.remove(); store?.close(); active = false;
    } };
}
