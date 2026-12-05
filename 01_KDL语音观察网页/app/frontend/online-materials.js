import { element } from './components.js';
import { exportOnlineMaterials, materialAvailability, materialAvailabilityText, verifyMaterialAudio } from '../fusion/online-material-export.mjs';
import { createOnlineEvidence } from './online-evidence.js';
import { createOnlineInterviews, durationLabel, audioStatusLabel } from './online-interviews.js';
import { installPressMotion } from './interaction-motion.js';
import { pagedItems, readingPages, taskPanels, animateReadingSurface } from './online-reading-layout.js';
import { mountTaskSurface, transitionTask } from './screen-motion.js';
import { validateSourceRef } from '../fusion/online-evidence.mjs';
import { mountStudentCardSurface } from './student-card-surface.js';

export function openOnlineMaterials({ mount, classroom: initial, member, memberName = id => id, getClass, getCsrfToken,
  syncLocal, trigger, onClose = () => {}, onMessages, initialStudentId = '', initialMaterialId = '', repository, fetcher = globalThis.fetch }) {
  const dialog = element('dialog', { className: 'online-dialog online-material-dialog', testId: 'online-materials-dialog', 'aria-label': '课堂资料' });
  let surfaceMotion;
  const press = installPressMotion(dialog);
  const heading = element('h2', { text: '课堂资料' });
  const status = element('div', { className: 'online-material-status-reading', role: 'status', testId: 'online-materials-status' });
  const errorBox = element('p', { className: 'online-error', role: 'alert' });
  const header = element('header', { className: 'online-material-header' });
  const headingGroup = element('div');
  headingGroup.append(heading, element('p', { className: 'online-caption', text: initial.title }));
  const toolbar = element('div', { className: 'online-material-utilities' });
  const toolActions = element('div', { className: 'online-material-tool-actions' });
  const statePanel = element('details', { className: 'online-material-state' });
  const stateSummary = element('summary', { text: '正在读取共享资料…', testId: 'online-material-state-summary' });
  statePanel.append(stateSummary, status);
  const recovery = element('div', { className: 'online-material-recovery', testId: 'online-material-recovery' });
  const recoveryText = element('p', { className: 'online-caption' });
  const list = element('div', { className: 'online-material-list', testId: 'online-material-list' });
  const workspace = element('div', { className: 'online-material-workspace' });
  const utilityPanel = element('section', { className: 'online-material-overlay', testId: 'online-material-utility-panel' }); utilityPanel.hidden = true;
  const materialPage = { index: 0 };
  const filter = { student: initialStudentId ? 'responsible:' + initialStudentId : '', type: '', author: '' };
  const filters = element('div', { className: 'online-record-filters', testId: 'online-record-filters' });
  let selectedMaterialId = initialMaterialId || null, selectedRecordId = null, interviewError = '', interviewOrigin = 'materials', interviewTrigger;
  let classroom = initial, materials = [], evidenceBundles = [], alive = true, busy = false, editor = null, requests = new Set();
  let view = 'materials', pollTimer, accessGeneration = 0, audioGeneration = 0;
  let evidenceReading = false;
  const tabs = element('div', { className: 'online-actions online-material-tabs', role: 'group', 'aria-label': '资料视图' });
  const urls = new Set();
  function setStatus(message) { status.replaceChildren(readingPages(message, { key: 'online-material-status-pages', chars: 90 })); }
  function disposeAudio() {
    audioGeneration++;
    for (const audio of list.querySelectorAll('audio')) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    for (const url of urls) URL.revokeObjectURL(url); urls.clear();
  }
  function assertAccess(generation) {
    if (!alive || generation !== accessGeneration) throw Object.assign(Error('资料访问已结束或发生变化。'), { name: 'AbortError', staleView: true });
  }
  async function request(path, { body, method = 'GET', binary = false } = {}) {
    const generation = accessGeneration; assertAccess(generation);
    const abort = new AbortController(), timeout = setTimeout(() => abort.abort(), binary ? 30000 : 15000); requests.add(abort);
    try {
      const response = await fetcher(path, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: abort.signal,
        headers: { 'x-kdl-request': '1', ...(body ? { 'content-type': 'application/json', 'x-csrf-token': getCsrfToken() } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      assertAccess(generation);
      if (!response.ok) {
        const value = await response.json().catch(() => null);
        assertAccess(generation);
        if ([401, 403, 404].includes(response.status)) clearProtectedViews();
        throw Object.assign(Error(value?.error?.message || '无法取得课堂资料，请刷新后重试。'), { status: response.status, code: value?.error?.code });
      }
      if (binary) { const bytes = new Uint8Array(await response.arrayBuffer()); assertAccess(generation); return bytes; }
      const value = await response.json();
      assertAccess(generation);
      const interviewResponse = path.startsWith('/api/online/interviews');
      const expectedProtocol = interviewResponse ? 'kdl.interview.v1' : /\/(?:evidence(?:-revisions)?|classification)$/.test(path) ? 'kdl.evidence.v1' : 'kdl.shared.v1';
      if ((interviewResponse ? value.schema : value.protocol) !== expectedProtocol) throw Error('共享资料服务返回了无法识别的结果。');
      return value;
    } catch (error) {
      if (![401, 403, 404].includes(error.status)) assertAccess(generation);
      throw error;
    } finally { clearTimeout(timeout); requests.delete(abort); }
  }
  function button(text, id, run, kind = '') {
    const node = element('button', { type: 'button', className: 'online-button ' + kind, text, testId: id });
    node.dataset.press = 'soft';
    node.addEventListener('click', () => {
      if (busy) return;
      const generation = accessGeneration;
      busy = true; node.disabled = true; errorBox.textContent = '';
      Promise.resolve().then(() => { assertAccess(generation); return run(node); }).catch(error => {
        if (alive && !error.staleView) errorBox.textContent = error.name === 'AbortError' ? '连接未完成，请稍后重试。' : error.message;
        if (generation === accessGeneration && [401, 403, 404].includes(error.status)) clearProtectedViews();
      }).finally(() => { busy = false; if (alive) node.disabled = false; });
    }); return node;
  }
  async function load(options = {}) {
    const generation = accessGeneration; assertAccess(generation);
    let nextClass, sharedSnapshot;
    try { sharedSnapshot = repository ? await repository.load(initial.id) : null; nextClass = sharedSnapshot?.classroom ?? await getClass(initial.id); }
    catch (error) { assertAccess(generation); if ([401, 403, 404].includes(error.status)) clearProtectedViews(); throw error; }
    assertAccess(generation);
    const next = sharedSnapshot ? { classId: initial.id, materials: sharedSnapshot.materials }
      : await request('/api/online/classes/' + encodeURIComponent(initial.id) + '/materials');
    assertAccess(generation);
    if (next.classId !== initial.id || !Array.isArray(next.materials) || next.materials.some(item => item.classId !== initial.id)) throw Error('课堂资料来源不一致。');
    let nextEvidenceBundles, serviceNotice = '';
    try {
      const evidence = sharedSnapshot ? { classId: initial.id, bundles: sharedSnapshot.bundles }
        : await request('/api/online/classes/' + encodeURIComponent(initial.id) + '/evidence');
      if (sharedSnapshot) serviceNotice = sharedSnapshot.serviceNotice || '';
      assertAccess(generation);
      if (evidence.classId !== initial.id || !Array.isArray(evidence.bundles)
        || evidence.bundles.some(bundle => !next.materials.some(material => material.id === bundle.materialId))) throw Error('证据来源与本课堂不一致。');
      nextEvidenceBundles = evidence.bundles;
    } catch (error) {
      if (error.status !== 503 || error.code !== 'ONLINE_EVIDENCE_UNAVAILABLE') throw error;
      nextEvidenceBundles = []; serviceNotice = '分类服务尚未启用，原始材料仍可查看。';
    }
    assertAccess(generation);
    // A source view or playback may have opened while this background request was in flight.
    if (options.background === true && autoRefreshBlocked()) { pollTimer = setTimeout(poll, 1500); return; }
    classroom = nextClass; materials = next.materials; evidenceBundles = nextEvidenceBundles;
    errorBox.textContent = '';
    const availability = materialAvailability(classroom, materials, Date.now(), evidenceBundles);
    setStatus(materialAvailabilityText(availability) + (serviceNotice ? '\n' + serviceNotice : ''));
    stateSummary.textContent = '已共享 ' + availability.materialCount + ' 份 · ' + availability.missingAudioCount + ' 份原音待传 · 查看完整状态';
    const ownReport = availability.memberReports.find(item => item.memberId === member.id);
    const needsSync = availability.missingAudioCount > 0 || availability.waitingTranscriptCount > 0
      || (ownReport?.pendingUploads ?? 0) > 0 || ownReport?.pendingUploads == null;
    recovery.hidden = !needsSync;
    recoveryText.textContent = ownReport?.pendingUploads > 0 ? '本机最近报告有 ' + ownReport.pendingUploads + ' 份待同步。'
      : '如有尚未共享的本机记录，可在此补传；其他设备的资料须由原设备同步。';
    const syncHome = needsSync ? recovery : toolActions;
    syncHome.append(syncButton);
    evidenceView.update({ classroom, materials, bundles: evidenceBundles });
    if (!options.background) {
      try { await interviewView.activate(classroom); interviewError = ''; }
      catch (cause) { if (cause.staleView || [401, 403, 404].includes(cause.status)) throw cause; interviewError = '访谈暂未载入，可刷新重试。'; }
    }
    render();
    clearTimeout(pollTimer);
    if (evidenceBundles.some(bundle => ['queued', 'running'].includes(bundle.status))) pollTimer = setTimeout(poll, 1500);
  }
  async function poll() {
    if (!alive) return;
    if (autoRefreshBlocked()) { pollTimer = setTimeout(poll, 1500); return; }
    try { await load({ background: true }); } catch (error) { if (alive && !error.staleView) errorBox.textContent = error.message; }
  }
  function autoRefreshBlocked() {
    return busy || editor || evidenceView.autoRefreshBlocked || interviewView.autoRefreshBlocked
      || [...list.querySelectorAll('audio')].some(audio => !audio.paused && !audio.ended);
  }
  const fetchAudio = material => request('/api/online/materials/' + encodeURIComponent(material.id) + '/audio', { binary: true });
  function readingLayout() {
    const reading = view === 'evidence' && evidenceReading || view === 'interviews' || !!selectedMaterialId;
    dialog.dataset.reading = String(reading);
    filters.hidden = view !== 'materials' || !!selectedMaterialId;
    heading.textContent = view === 'interviews' ? '访谈记录' : selectedMaterialId ? '观察记录' : '课堂资料';
  }
  const evidenceView = createOnlineEvidence({ member, request, fetchAudio, onChanged: load, scroller: dialog,
    onOpenInterview: (id, extra, trigger) => { interviewOrigin = 'evidence'; interviewTrigger = trigger; switchView('interviews'); interviewView.open(id, trigger, extra); },
    onNavigate: reading => { evidenceReading = reading; readingLayout(); } });
  evidenceView.filterStudent(initialStudentId);
  const interviewView = createOnlineInterviews({ member, memberName, request, scroller: dialog, embedded: true,
    onNavigate: page => {
      if (!page && view === 'interviews') { switchView(interviewOrigin); if (view === 'materials') render(); else requestAnimationFrame(() => interviewTrigger?.focus({ preventScroll: true })); }
      readingLayout();
    }, onRecords: records => { evidenceView.updateInterviews(records); if (view === 'materials' && !selectedMaterialId) render(); } });
  function clearProtectedViews() {
    repository?.clear();
    accessGeneration++; for (const request of requests) request.abort();
    clearTimeout(pollTimer); disposeAudio(); list.replaceChildren(); filters.replaceChildren(); editor = null; selectedMaterialId = null; materials = []; evidenceBundles = []; evidenceView.clear(); interviewView.clear();
    setStatus('资料访问状态已变化，请返回课堂重新核对。');
    stateSummary.textContent = '资料访问状态已变化';
    statePanel.open = true; recovery.hidden = true; utilityPanel.hidden = false;
  }
  function switchView(next) {
    if (next !== view && (editor || evidenceView.editing)) {
      errorBox.textContent = '请先保存修订，或返回列表放弃本次输入，再切换资料视图。'; return;
    }
    view = next; list.hidden = view !== 'materials'; evidenceView.element.hidden = view !== 'evidence';
    dialog.dataset.view = view;
    readingLayout();
    interviewView.element.hidden = view !== 'interviews';
    if (view !== 'materials') disposeAudio();
    if (view !== 'evidence') evidenceView.deactivate();
    if (view !== 'interviews') interviewView.deactivate();
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.view === (view === 'interviews' ? 'materials' : view)));
  }
  for (const [name, text] of [['materials', '课堂记录'], ['evidence', '指标与证据']]) {
    const tab = element('button', { type: 'button', className: 'online-button', text, testId: 'online-view-' + name, 'data-view': name });
    tab.dataset.press = 'soft';
    tab.addEventListener('click', () => { if (!editor && !evidenceView.editing) selectedMaterialId = null; switchView(name); if (name === 'materials') render(); }); tabs.append(tab);
  }
  switchView(view);
  function render() {
    disposeAudio(); list.replaceChildren(); editor = null;
    readingLayout();
    if (!selectedMaterialId) { renderTimeline(); return; }
    if (!materials.some(item => item.id === selectedMaterialId)) { selectedMaterialId = null; renderTimeline(); return; }
    const cards = [];
    for (const item of materials.filter(item => item.id === selectedMaterialId)) {
      const card = element('article', { className: 'online-card online-material-card', testId: 'online-material-' + item.id });
      card.append(element('h3', { text: `${memberName(item.authorId)} · 第${item.source.sequence}次采集` }),
        element('p', { className: 'online-caption', text: new Date(item.source.capturedAt).toLocaleString('zh-CN') }));
      const textPane = element('div');
      textPane.append(readingPages(item.effectiveText ?? item.firstTranscript?.text ?? '该份原音尚无首次文字。', { key: 'online-material-reading-' + item.id, testId: 'online-material-text-' + item.id, chars: 80 }));
      const source = element('section', { testId: 'online-material-source-' + item.id });
      source.append(readingPages(`采集时负责：${item.studentIds.map(id => classroom.students.find(student => student.id === id)?.name ?? id).join('、')}。这不是证据归属判断。\n首次文字：${item.firstTranscript?.text ?? '尚无'}${item.firstTranscript?.textSource === 'manual' ? '（人工输入）' : ''}\n原始来源：${item.id}；本机记录：${item.source.draftId}；原音 SHA-256：${item.source.audio.sha256}\n`
        + (item.revisions || []).map(revision => `${memberName(revision.actor)} · ${new Date(revision.at).toLocaleString('zh-CN')}\n${revision.text}`).join('\n'), { key: 'online-material-history-' + item.id }));
      const audio = element('audio', { controls: true, preload: 'none', testId: 'online-material-audio-' + item.id }); audio.hidden = true;
      const actions = element('div', { className: 'online-actions' });
      const play = button(item.audioReady ? '回听原音' : '原音待上传', 'online-material-play-' + item.id, async () => {
        const access = accessGeneration, playback = audioGeneration;
        const bytes = await verifyMaterialAudio(item, await fetchAudio(item));
        assertAccess(access);
        if (playback !== audioGeneration || view !== 'materials' || !audio.isConnected) return;
        if (audio.src) { urls.delete(audio.src); URL.revokeObjectURL(audio.src); }
        const url = URL.createObjectURL(new Blob([bytes], { type: item.source.audio.mimeType })); urls.add(url);
        audio.src = url; audio.hidden = false; await audio.play().catch(() => {
          if (alive && access === accessGeneration && playback === audioGeneration) setStatus('原音已载入，点击播放器播放。');
        });
      }); play.disabled = !item.audioReady; actions.append(play);
      if (item.firstTranscript && (item.authorId === member.id || member.role === 'admin')) actions.append(button('修订文字', 'online-material-edit-' + item.id, () => edit(card, item)));
      textPane.append(actions, audio);
      card.append(taskPanels([{ label: '当前文字', node: textPane }, { label: '来源与历史', node: source }], { key: 'online-material-faces-' + item.id }).element);
      cards.push(card);
    }
    list.append(...cards); list.dataset.detail = 'true';
  }
  function renderTimeline() {
    list.dataset.detail = 'false'; filters.replaceChildren();
    const selector = (label, key, options) => {
      const wrap = element('label', { className: 'online-field', text: label }), select = element('select', { testId: 'online-record-' + key });
      for (const [value, text] of options) select.append(element('option', { value, text })); select.value = filter[key];
      select.addEventListener('change', () => { filter[key] = select.value; materialPage.scrollTop = 0; render(); filters.querySelector(`[data-testid="online-record-${key}"]`)?.focus({ preventScroll: true }); });
      wrap.append(select); filters.append(wrap);
    };
    selector('学生关系', 'student', [['', '全部学生'], ...classroom.students.map(item => ['responsible:' + item.id, '负责·' + item.name]), ...classroom.students.map(item => ['evidence:' + item.id, '证据·' + item.name])]);
    selector('记录类型', 'type', [['', '全部类型'], ['observation', '短观察'], ['interview', '访谈']]);
    const records = [...materials.map(item => ({ type: 'observation', id: item.id, author: item.authorId, time: item.source.capturedAt, item })),
      ...interviewView.records.map(item => ({ type: 'interview', id: item.id, author: item.authorId, time: item.createdAt, item }))]
      .sort((a, b) => b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
    const authors = [...new Set(records.map(item => item.author))];
    selector('采集者', 'author', [['', '全部人员'], ...authors.map(id => [id, memberName(id)])]);
    const [relation, studentId] = filter.student.split(':');
    const currentSubjects = record => {
      const entries = record.type === 'observation' ? [{ item: record.item, batch: evidenceBundles.find(bundle => bundle.materialId === record.id)?.current }]
        : record.item.turns.map(turn => ({ item: turn, batch: turn.evidence.current }));
      return entries.filter(({ item, batch }) => batch && !batch.stale && batch.source.version === item.version
        && (record.type !== 'interview' || batch.identityVersion === item.identityVersion))
        .flatMap(({ batch }) => batch.units.filter(unit => unit.status !== 'rejected' && unit.source_refs.every(ref => validateSourceRef(batch.source, ref))).flatMap(unit => unit.subjectIds));
    };
    const cards = [];
    for (const record of records) {
      if (filter.type && record.type !== filter.type || filter.author && record.author !== filter.author) continue;
      const item = record.item;
      if (studentId) {
        const ids = relation === 'evidence' ? currentSubjects(record) : record.type === 'interview' ? item.segments.flatMap(segment => segment.studentIds || []) : item.studentIds || [];
        if (!ids.includes(studentId)) continue;
      }
      const card = element('article', { className: 'online-record-row', testId: 'online-record-' + record.id, 'data-kind': record.type });
      const open = element('button', { type: 'button', className: 'online-record-open', testId: record.type === 'interview' ? 'online-interview-open-' + record.id : 'online-material-open-' + record.id });
      const title = element('div', { className: 'online-record-meta' });
      title.append(element('span', { className: 'online-record-type', text: record.type === 'interview' ? '访谈' : '短观察' }),
        element('strong', { text: memberName(record.author) }), element('time', { text: new Date(record.time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) }));
      const excerpt = record.type === 'interview' ? item.turns.map(turn => turn.effectiveText).join(' ') : item.effectiveText ?? item.firstTranscript?.text;
      const preview = element('p', { className: 'online-record-excerpt', text: excerpt || (record.type === 'interview' ? '尚无共享文字' : '等待首次文字') });
      open.append(title, preview);
      const state = record.type === 'interview' ? `${durationLabel(item.durationMs)} · ${audioStatusLabel(item)} · ${item.turns.length}段原话`
        : !item.audioReady ? '原音待传' : evidenceBundles.find(bundle => bundle.materialId === item.id)?.status === 'failed' ? '分类未完成' : '';
      if (state) open.append(element('small', { className: 'online-record-state', text: state }));
      open.append(element('span', { className: 'online-record-chevron', text: '›', 'aria-hidden': 'true' }));
      open.addEventListener('click', () => {
        materialPage.scrollTop = list.querySelector('.online-scroll-list')?.scrollTop || 0; selectedRecordId = record.id;
        if (record.type === 'interview') { interviewOrigin = 'materials'; switchView('interviews'); interviewView.open(record.id, open); }
        else transitionTask(list, () => { selectedMaterialId = record.id; render(); });
      }); card.append(open); cards.push(card);
    }
    if (interviewError) list.append(element('p', { className: 'online-error', text: interviewError }));
    if (!cards.length) list.append(element('p', { className: 'online-record-empty', text: records.length ? '当前筛选下没有记录' : '还没有共享记录' }));
    else pagedItems(list, cards, { key: 'online-material-pages', state: materialPage, label: '课堂记录' });
    if (selectedRecordId) requestAnimationFrame(() => list.querySelector(`[data-testid="online-record-${CSS.escape(selectedRecordId)}"] button`)?.focus({ preventScroll: true }));
  }
  function edit(card, material) {
    editor?.remove();
    const form = element('form', { className: 'online-material-editor' }); editor = form;
    const label = element('label', { className: 'online-field', text: '修订后的文字（保留首次文字和旧版本）' });
    const input = element('textarea', { rows: 5, maxlength: '20000', required: true, testId: 'online-material-edit-text' });
    input.value = material.effectiveText ?? material.firstTranscript.text; label.append(input);
    const submit = element('button', { type: 'submit', className: 'online-button is-primary', text: '保存修订', testId: 'online-material-edit-save' });
    const cancel = button('取消修订', 'online-material-edit-cancel', () => { form.remove(); editor = null; });
    const faces = card.querySelector('.online-task-panels'); faces.hidden = true;
    const navigationControls = [...list.querySelectorAll(':scope > .online-page-controls :is(button,select)')];
    const navigationDisabled = navigationControls.map(node => node.disabled); navigationControls.forEach(node => { node.disabled = true; });
    const actions = element('div', { className: 'online-actions' }); actions.append(cancel, submit); form.append(label, actions); card.append(form); animateReadingSurface(form); input.focus();
    cancel.addEventListener('click', () => { faces.hidden = false; navigationControls.forEach((node, index) => { node.disabled = navigationDisabled[index]; }); animateReadingSurface(faces, -1); card.querySelector('[data-testid="online-material-edit-' + CSS.escape(material.id) + '"]')?.focus({ preventScroll: true }); });
    let pending = null;
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (busy || !form.reportValidity()) return;
      const generation = accessGeneration;
      const proposed = input.value.trim(); if (!proposed) return;
      if (!pending || pending.text !== proposed) pending = { operationId: crypto.randomUUID(), expectedVersion: material.version, text: proposed };
      busy = true; input.disabled = submit.disabled = cancel.disabled = true; errorBox.textContent = '';
      try {
        await request('/api/online/materials/' + encodeURIComponent(material.id) + '/revisions', { method: 'POST', body: pending });
        assertAccess(generation); await load();
      } catch (error) {
        if (!error.staleView) errorBox.textContent = error.status === 409 ? '其他人已修订这条文字。你的输入仍保留，请复制后刷新查看最新版本，再决定如何修订。' : error.message;
        if (error.status && error.status < 500) pending = null;
      } finally { busy = false; input.disabled = submit.disabled = cancel.disabled = false; }
    });
  }
  async function download(includeAudio) {
    const generation = accessGeneration; assertAccess(generation);
    // Refresh before freezing an export; do not assemble cached data after membership expires.
    await load();
    assertAccess(generation);
    const result = await exportOnlineMaterials({ classroom, materials, evidenceBundles, includeAudio,
      fetchAudio: material => { assertAccess(generation); return fetchAudio(material); } });
    assertAccess(generation);
    const url = URL.createObjectURL(new Blob([result.bytes], { type: 'application/zip' }));
    const link = element('a', { href: url, download: result.filename }); mount.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setStatus('已导出当前可取得的短观察材料；访谈资料请从访谈页导出。包内保留缺料、待处理与未知状态，每次导出均为独立版本。');
  }
  const pageAction = run => async () => {
    if (editor || evidenceView.editing) throw Error('请先保存修订，或返回列表放弃本次输入，再使用资料工具。');
    return run();
  };
  const syncButton = button('补传本机材料', 'online-materials-sync', pageAction(async () => {
    const generation = accessGeneration;
    const state = await syncLocal(); assertAccess(generation); await load(); assertAccess(generation);
    if (state?.error) errorBox.textContent = state.error;
  }));
  toolActions.append(button('导出短观察文字', 'online-export-text', pageAction(() => download(false))),
    button('导出短观察原音资料包', 'online-export-audio', pageAction(() => download(true))), syncButton);
  toolbar.append(button('刷新资料', 'online-materials-refresh', pageAction(load)));
  recovery.append(recoveryText); recovery.hidden = true;
  const close = element('button', { type: 'button', className: 'online-button online-back', text: '‹', testId: 'online-materials-close', 'aria-label': '返回' });
  const closeDialog = async () => { await surfaceMotion?.close(); if (alive) dialog.close(); };
  const goBack = () => {
    if (!utilityPanel.hidden) { utilityClose.click(); return; }
    if (view === 'interviews' && interviewView.back()) return;
    if (view === 'evidence' && evidenceView.back()) return;
    if (selectedMaterialId) { transitionTask(list, () => { selectedMaterialId = null; editor = null; render(); }, -1); return; }
    void closeDialog();
  };
  close.addEventListener('click', goBack);
  header.append(close, headingGroup);
  if (onMessages) {
    const messages = element('button', { type: 'button', className: 'online-button online-message-toggle', testId: 'online-material-messages', 'aria-label': '消息' });
    messages.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></svg>';
    messages.addEventListener('click', () => void onMessages(messages)); header.append(messages);
  }
  const navigation = element('div', { className: 'online-material-navigation' }); navigation.append(tabs);
  const footer = element('footer', { className: 'online-material-footer' });
  const utilityOpen = element('button', { type: 'button', className: 'online-button', text: '状态与导出', testId: 'online-material-tools-toggle' });
  utilityOpen.addEventListener('click', () => { utilityPanel.hidden = !utilityPanel.hidden; utilityOpen.setAttribute('aria-expanded', String(!utilityPanel.hidden)); animateReadingSurface(utilityPanel.hidden ? workspace : utilityPanel, utilityPanel.hidden ? -1 : 1); });
  const utilityClose = element('button', { type: 'button', className: 'online-button', text: '返回资料', testId: 'online-material-tools-back' });
  utilityClose.addEventListener('click', () => { utilityPanel.hidden = true; utilityOpen.setAttribute('aria-expanded', 'false'); animateReadingSurface(workspace, -1); utilityOpen.focus({ preventScroll: true }); });
  for (const [kind, label] of [['voiceprints', '团队声纹档案'], ...(member.role === 'admin' ? [['baseOutline', '访谈基础提纲']] : [])]) {
    toolActions.append(button(label, 'online-record-tool-' + kind, trigger => { utilityPanel.hidden = true; interviewOrigin = 'materials'; switchView('interviews'); interviewView.openTools(kind, trigger); }));
  }
  statePanel.open = true;
  const statusPane = element('div'); statusPane.append(statePanel, recovery);
  utilityPanel.append(utilityClose, element('h3', { text: '共享状态与资料导出' }), taskPanels([{ label: '同步状态', node: statusPane }, { label: '导出资料', node: toolActions, tone: 'blue' }], { key: 'online-material-utility-faces' }).element);
  footer.append(toolbar, utilityOpen);
  workspace.append(filters, list, evidenceView.element, interviewView.element, utilityPanel);
  dialog.append(header, navigation, errorBox, workspace, footer); mount.append(dialog);
  const cleanup = () => {
    if (!alive) return; alive = false; accessGeneration++; clearTimeout(pollTimer); surfaceMotion?.destroy(); press.destroy(); evidenceView.destroy(); interviewView.destroy(); disposeAudio(); for (const request of requests) request.abort(); requests.clear();
    dialog.remove(); if (trigger?.isConnected) trigger.focus(); onClose();
  };
  dialog.addEventListener('close', cleanup); dialog.showModal();
  surfaceMotion = initialStudentId && trigger?.matches('.candidate-card')
    ? mountStudentCardSurface(dialog, trigger)
    : mountTaskSurface(dialog, trigger, { navigation: true });
  dialog.addEventListener('cancel', event => { event.preventDefault(); goBack(); });
  void load().catch(error => { if (alive && !error.staleView) errorBox.textContent = error.message; });
  return { element: dialog, destroy: cleanup };
}
