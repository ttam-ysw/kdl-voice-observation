import { element } from './components.js';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { digest } from '../data/value.mjs';
import { validateSourceRef, utf16ToCodePoint, codePointToUtf16, playbackRange } from '../fusion/online-evidence.mjs';
import { verifyMaterialAudio } from '../fusion/online-material-export.mjs';
import { pagedItems, readingPages, taskPanels, pagedChoices, animateReadingSurface } from './online-reading-layout.js';
import { transitionTask } from './screen-motion.js';

const label = unit => ({ candidate: '模型关联', human_modified: '人工修订', rejected: '已否定关联' })[unit.status] || '关联待定';
const statusLabel = status => ({ idle: '尚无分类结果', queued: '分类排队中', running: '正在分类', failed: '分类未完成，请核对当前重试状态',
  unknown: '上次分类结果尚未核对，暂不能重新发起请求；原文与人工修订仍可使用', stale: '原文已更新，旧引用仍可查看', complete: '分类结果已保存', unavailable: '分类模型尚未配置' })[status] || '分类状态待核对';
const nameOf = (students, id) => students.find(student => student.id === id)?.name ?? id;
const titleOf = id => guidanceCatalog.indicators.find(item => item.id === id)?.name ?? id;

export function createOnlineEvidence({ member, request, fetchAudio, onChanged, scroller, onNavigate = () => {}, onOpenInterview }) {
  const root = element('section', { className: 'online-evidence', testId: 'online-evidence-view' });
  let classroom, materials = [], bundles = [], page = null, selection = { student: '', indicator: '' }, scroll = 0;
  let selected = null, listScroll = 0;
  let interviews = [];
  const materialPage = { index: 0 }, unitPages = new Map();
  const classificationIntents = new Map();
  const classificationKey = material => JSON.stringify([material.classId, material.id]);
  const latestClassification = (material, bundle) => bundle?.jobs?.filter(job => job.materialId === material.id && job.sourceVersion === material.version).at(-1);
  const unknownClassification = (material, bundle) => ['unknown','outcome_unknown'].includes(bundle?.status)
    || ['unknown','outcome_unknown'].includes(latestClassification(material,bundle)?.status);
  const allowsClassificationRetry = (material,bundle) => bundle?.status === 'failed' && bundle.available === true
    && (bundle.retryAllowed === undefined || bundle.retryAllowed === true)
    && latestClassification(material,bundle)?.status === 'failed'
    && (latestClassification(material,bundle).retryAllowed === undefined || latestClassification(material,bundle).retryAllowed === true);
  const unknownFailure = error => error?.uncertain || error?.outcomeUnknown || !error?.status || error.status >= 500
    || ['unknown','outcome_unknown','result_unknown'].includes(error.outcome) || /(?:OUTCOME|RESULT)_UNKNOWN/.test(error.code || '');
  function classificationReceipt(value,material) {
    if (!value || value.protocol !== 'kdl.evidence.v1' || value.materialId !== material.id || !Number.isSafeInteger(value.revision)
      || !Array.isArray(value.jobs) || !Array.isArray(value.history) || typeof value.status !== 'string')
      throw Object.assign(Error('分类状态的来源无法核对，请先读取当前状态。'),{uncertain:true});
    return value;
  }
  let live = true, editing = false, pending = false, playback = null, renderGeneration = 0, lifecycleGeneration = 0, audioGeneration = 0;
  const releaseAudio = () => {
    audioGeneration++;
    if (!playback) return; playback.audio.pause(); playback.audio.removeAttribute('src'); playback.audio.load();
    URL.revokeObjectURL(playback.url); playback = null;
  };
  function button(text, testId, run) {
    const node = element('button', { type: 'button', className: 'online-button', testId, text });
    node.dataset.press = 'soft';
    let invoking = false;
    node.addEventListener('click', () => {
      if (pending || invoking || !live) return;
      invoking = true; node.disabled = true;
      void Promise.resolve().then(() => { if (live && !pending && node.isConnected) return run(node); }).catch(error => {
        if (!live || error.staleView) return;
        let note = root.querySelector('[data-testid="online-evidence-error"]');
        if (!note) { note = element('p', { role: 'alert', className: 'online-error', testId: 'online-evidence-error' }); root.append(note); }
        errorMessage(note, error);
      }).finally(() => { invoking = false; if (node.isConnected) node.disabled = false; });
    }); return node;
  }
  const canWrite = material => material.authorId === member.id || member.role === 'admin';
  const bundleFor = material => bundles.find(bundle => bundle.materialId === material.id);
  const stale = (material, batch) => batch?.stale === true || batch?.source?.version !== material.version;
  function errorMessage(host, error) {
    if (error?.staleView) return;
    host.textContent = error?.status === 409 ? '原文或证据已被更新。你的输入仍保留，请复制需要保留的内容后返回刷新，再决定如何修订。'
      : error?.name === 'AbortError' ? '连接未完成，输入与原始材料均已保留。' : error?.message || '操作未完成，请稍后重试。';
  }
  async function play(material, unit, target, feedback) {
    try {
      releaseAudio();
      const generation = audioGeneration;
      const bytes = await verifyMaterialAudio(material, await fetchAudio(material));
      if (!live || generation !== audioGeneration || !target.isConnected) return;
      const audio = element('audio', { controls: true, preload: 'metadata', testId: 'online-evidence-audio' });
      const url = URL.createObjectURL(new Blob([bytes], { type: material.source.audio.mimeType }));
      playback = { audio, url }; audio.src = url; target.replaceChildren(audio);
      const range = playbackRange(unit, material.source.durationMs, 3000);
      if (range) {
        await new Promise((resolve, reject) => {
          if (audio.readyState >= 1) { resolve(); return; }
          audio.addEventListener('loadedmetadata', resolve, { once: true });
          audio.addEventListener('error', () => reject(Error('原音暂不能播放，请重试。')), { once: true });
        });
        if (!live || generation !== audioGeneration || playback?.audio !== audio) return;
        const end = Math.min(range.endMs / 1000, Number.isFinite(audio.duration) ? audio.duration : Infinity);
        const start = Math.min(range.startMs / 1000, end);
        audio.dataset.rangeStartMs = String(Math.round(start * 1000)); audio.dataset.rangeEndMs = String(Math.round(end * 1000));
        audio.currentTime = start;
        audio.addEventListener('timeupdate', () => { if (audio.currentTime >= end) audio.pause(); });
        audio.addEventListener('play', () => { if (audio.currentTime < start || audio.currentTime >= end) audio.currentTime = start; });
        feedback.textContent = `回听 ${start.toFixed(1)}–${end.toFixed(1)} 秒（含前后最多各3秒上下文，引用范围不变）。`;
      } else feedback.textContent = '片段时间待定位，当前回听整条原音。';
      await audio.play().catch(() => { feedback.textContent += ' 点击播放器继续。'; });
    } catch (error) { if (live) errorMessage(feedback, error); }
  }
  function navigate(next) {
    releaseAudio(); if (!page) scroll = scroller.scrollTop;
    listScroll = root.querySelector('[data-testid="online-evidence-list"]')?.scrollTop ?? listScroll;
    if (next?.unitId) selected = { ...next };
    transitionTask(root, () => { page = next; editing = next?.kind === 'edit'; render(); }, next ? 1 : -1);
    scroller.scrollTop = page ? 0 : scroll;
    if (page) root.querySelector('[data-testid="online-evidence-detail"]')?.focus({ preventScroll: true });
    else focusSelection();
  }
  function focusSelection() {
    const target = selected && root.querySelector('[data-testid="online-evidence-source-' + CSS.escape(selected.unitId) + '"]');
    target?.focus({ preventScroll: true });
  }
  function matches(unit) {
    return (!selection.student || (selection.student === 'unknown' ? !unit.subjectIds.length : unit.subjectIds.includes(selection.student)))
      && (!selection.indicator || unit.indicatorIds.includes(selection.indicator));
  }
  function changeFilter(key, value) {
    selection[key] = value; page = null; selected = null; listScroll = 0; materialPage.index = 0; materialPage.scrollTop = 0; render();
    root.querySelector('[data-testid="online-evidence-' + key + '"]')?.focus({ preventScroll: true });
  }
  function selectField(title, testId, value, choices, change) {
    const wrapper = element('label', { className: 'online-field', text: title });
    const input = element('select', { testId });
    for (const [key, text] of choices) input.append(element('option', { value: key, text }));
    input.value = value; input.addEventListener('change', () => change(input.value)); wrapper.append(input); return wrapper;
  }
  async function classify(material, bundle, feedback, node) {
    material = materials.find(row=>row.id===material.id) || material; bundle = bundleFor(material) || bundle;
    const generation = lifecycleGeneration, key = classificationKey(material), base = '/api/online/materials/' + encodeURIComponent(material.id);
    let intent = classificationIntents.get(key), submitted = false;
    pending = true; node.disabled = true;
    try {
      if (intent || unknownClassification(material,bundle)) {
        const current = classificationReceipt(await request(base + '/evidence'),material);
        if (!live || generation !== lifecycleGeneration) return;
        const job = latestClassification(material,current);
        if (intent && job && job.sourceHash === intent.sourceHash && !intent.beforeIds.includes(job.id)
          && (!intent.beforeJobId || job.retryOf === intent.beforeJobId) && !['unknown','outcome_unknown'].includes(job.status)) intent.confirmed = true;
        bundles = bundles.map(row => row.materialId === material.id ? current : row);
        await onChanged();
        if (!live || generation !== lifecycleGeneration) return;
        if (intent?.confirmed && !unknownClassification(material,current)) classificationIntents.delete(key);
        render(); return;
      }
      if (!canWrite(material) || !bundle?.available || !material.firstTranscript || !material.audioReady
        || ['queued','running','complete','unavailable'].includes(bundle.status)) throw Error('当前材料不能发起分类，请先刷新核对。');
      const retry = bundle?.status === 'failed';
      const sourceHash = (await digest(new TextEncoder().encode(material.effectiveText ?? material.firstTranscript.text))).value;
      if (!live || generation !== lifecycleGeneration) return;
      const job = latestClassification(material,bundle);
      if (retry && (!allowsClassificationRetry(material,bundle) || job.sourceHash !== sourceHash)) throw Error('当前任务不允许重试，请先刷新核对。');
      intent = { sourceHash, beforeJobId: job?.id, beforeIds: (bundle.jobs || []).map(row=>row.id), confirmed:false,
        body: { operationId: crypto.randomUUID(), expectedSourceVersion: material.version, expectedRevision: bundle.revision, ...(retry ? { retry:true } : {}) } };
      classificationIntents.set(key,intent); submitted = true;
      const current = classificationReceipt(await request(base + '/classification', { method:'POST', body:intent.body }),material);
      if (!live || generation !== lifecycleGeneration) return;
      const received = latestClassification(material,current);
      if (!received || received.sourceHash !== sourceHash || intent.beforeIds.includes(received.id)
        || intent.beforeJobId && received.retryOf !== intent.beforeJobId) throw Object.assign(Error('分类受理结果尚待核对，暂不重新提交。'),{uncertain:true});
      intent.confirmed = true; bundles = bundles.map(row => row.materialId === material.id ? current : row);
      await onChanged();
      if (live && generation === lifecycleGeneration && !unknownClassification(material,current)) { classificationIntents.delete(key); render(); }
    } catch (error) {
      if (!live || generation !== lifecycleGeneration) return;
      if (submitted && !intent?.confirmed && !unknownFailure(error)) classificationIntents.delete(key);
      errorMessage(feedback,error);
    }
    finally { pending = false; if (live && generation === lifecycleGeneration && classificationIntents.has(key)) node.textContent = '核对分类状态'; node.disabled = false; }
  }
  function controls(material, bundle, container, hasUnits) {
    const checking = classificationIntents.has(classificationKey(material)) || unknownClassification(material,bundle);
    const note = element('p', { className: 'online-caption', text: checking ? '上次分类结果待核对，只读取状态，不重复提交。' : bundle ? statusLabel(bundle.status) : '分类服务状态暂未取得。' });
    if (!canWrite(material)) { container.append(note); return; }
    const actions = element('div', { className: 'online-actions' });
    const analyze = button(checking ? '核对分类状态' : bundle?.status === 'failed' ? '手动重试分类' : '分类到指标', 'online-evidence-classify-' + material.id,
      node => classify(material, bundle, note, node));
    analyze.disabled = !checking && (!bundle?.available || !material.firstTranscript || !material.audioReady || ['queued', 'running', 'complete'].includes(bundle?.status)
      || bundle?.status === 'failed' && !allowsClassificationRetry(material,bundle));
    actions.append(analyze, button('添加人工证据', 'online-evidence-new-' + material.id, () => navigate({ kind: 'edit', materialId: material.id })));
    actions.lastChild.disabled = !material.firstTranscript || !bundle;
    container.append(note, actions);
    if (bundle && !bundle.available && !hasUnits) container.append(element('p', { className: 'online-caption', text: '分类模型尚未配置，暂不能开始模型分析；可以添加或修订人工证据。' }));
  }
  function renderList(filterHost, listHost) {
    const filters = element('div', { className: 'online-evidence-filters' });
    filters.append(selectField('被描述学生', 'online-evidence-student', selection.student,
      [['', '全部学生'], ['unknown', '对象待定'], ...classroom.students.map(student => [student.id, `${student.number}号 ${student.name}`])], value => changeFilter('student', value)),
    selectField('关联指标', 'online-evidence-indicator', selection.indicator,
      [['', '全部指标'], ...guidanceCatalog.indicators.map(indicator => [indicator.id, `${indicator.id} ${indicator.name}`])], value => changeFilter('indicator', value)));
    filterHost.append(element('h3', { text: '筛选证据' }), filters,
      element('p', { className: 'online-caption', text: '分类用于定位证据，不代表学生评价或证据充分。' }));
    let shown = 0; const cards = [];
    for (const material of [...materials].sort((a, b) => a.source.capturedAt.localeCompare(b.source.capturedAt) || a.id.localeCompare(b.id))) {
      const bundle = bundleFor(material), batch = bundle?.current ?? bundle?.history?.at(-1);
      const units = (batch?.units ?? []).filter(matches);
      if (!units.length && (selection.student || selection.indicator)) continue;
      shown++;
      const section = element('section', { className: 'online-card online-evidence-material', testId: 'online-evidence-material-' + material.id });
      section.append(element('h3', { text: `${new Date(material.source.capturedAt).toLocaleTimeString('zh-CN', { hour12: false })} · 第${material.source.sequence}次采集` }));
      const unitHost = element('div'), toolsHost = element('div'), unitCards = [];
      controls(material, bundle, toolsHost, units.length > 0);
      if (!units.length) unitHost.append(element('p', { className: 'online-caption', text: '暂无证据片段，原文与原音仍完整保留。可在材料操作中添加人工证据。' }));
      for (const unit of units) {
        const card = element('article', { className: 'online-evidence-unit', testId: 'online-evidence-unit-' + unit.id });
        const invalid = stale(material, batch) || !unit.source_refs.every(ref => validateSourceRef(batch.source, ref));
        card.dataset.selected = String(selected?.unitId === unit.id && selected.materialId === material.id);
        card.append(element('strong', { text: unit.subjectIds.length ? unit.subjectIds.map(id => nameOf(classroom.students, id)).join('、') : '被描述学生待定' }),
          readingPages(unit.source_refs.map(ref => ref.quote).join(' … '), { key: 'online-evidence-quote-' + unit.id, chars: 40 }),
          element('p', { className: 'online-caption', text: `${label(unit)} · ${unit.indicatorIds.length ? unit.indicatorIds.length + '项关联指标' : '指标待定'}` }));
        if (invalid) card.append(element('p', { className: 'online-evidence-source-warning', text: '来源待核对 · 历史可查看' }));
        const open = button('查看原文与依据 →', 'online-evidence-source-' + unit.id,
          () => navigate({ kind: 'source', materialId: material.id, batchId: batch.id, unitId: unit.id }));
        open.classList.add('online-evidence-open'); open.setAttribute('aria-pressed', card.dataset.selected);
        card.append(open); unitCards.push(card);
      }
      if (unitCards.length) {
        if (!unitPages.has(material.id)) unitPages.set(material.id, { index: 0 });
        if (unitCards.length === 1) unitHost.append(unitCards[0]);
        else pagedItems(unitHost, unitCards, { key: 'online-evidence-units-' + material.id, state: unitPages.get(material.id), label: '条证据' });
      }
      const history = (bundle?.history ?? []).filter(item => item.id !== batch?.id);
      if (history.length) {
        const details = element('div', { className: 'online-evidence-history' }), historyButtons = [];
        for (const old of history) for (const unit of old.units) historyButtons.push(button(`版本${old.revision} · ${unit.indicatorIds.join('、') || '指标待定'}`,
          'online-evidence-history-' + old.id + '-' + unit.id, () => navigate({ kind: 'source', materialId: material.id, batchId: old.id, unitId: unit.id })));
        pagedItems(details, historyButtons, { key: 'online-evidence-history-pages-' + material.id, size: 2, label: '组历史' }); toolsHost.append(details);
      }
      section.append(taskPanels([{ label: '证据卡', node: unitHost, tone: 'blue' }, { label: '材料操作', node: toolsHost, tone: 'red' }], { key: 'online-evidence-faces-' + material.id }).element);
      cards.push(section);
    }
    for (const interview of interviews) {
      for (const turn of interview.turns) for (const unit of turn.evidence.current?.units || []) {
        if (!matches(unit)) continue;
        const card = element('article', { className: 'online-card online-evidence-material online-interview-evidence-card', testId: 'online-interview-evidence-summary-' + unit.id });
        card.append(element('h3', { text: '访谈 · ' + (unit.subjectIds.map(id => nameOf(classroom.students, id)).join('、') || '对象待定') }),
          element('p', { className: 'online-record-excerpt', text: unit.source_refs.map(ref => ref.quote).join(' … ') }),
          element('p', { className: 'online-caption', text: unit.indicatorIds.map(id => titleOf(id)).join(' · ') + ' · ' + label(unit) }));
        if (turn.evidence.current.stale) card.append(element('p', { className: 'online-evidence-source-warning', text: '来源待核对 · 历史可查看' }));
        card.append(button('查看原话与依据 →', 'online-interview-evidence-open-' + unit.id,
          trigger => onOpenInterview?.(interview.id, { kind: 'source', turnId: turn.id, unitId: unit.id }, trigger)));
        cards.push(card); shown++;
      }
    }
    const head = element('div', { className: 'online-evidence-list-heading' });
    head.append(element('h3', { text: '指标与证据' }), element('span', { className: 'online-caption', text: shown + ' 项资料' }));
    listHost.append(head);
    if (cards.length) pagedItems(listHost, cards, { key: 'online-evidence-pages', state: materialPage, label: '份材料' });
    if (!shown) listHost.append(element('p', { className: 'online-evidence-empty', text: '当前筛选下暂无证据；待处理或对象未定不表示没有观察。' }));
  }
  function currentPage() {
    const material = materials.find(item => item.id === page.materialId), bundle = material && bundleFor(material);
    const batch = [bundle?.current, ...(bundle?.history ?? [])].find(item => item?.id === page.batchId);
    return { material, bundle, batch, unit: batch?.units.find(item => item.id === page.unitId) };
  }
  function highlight(source, refs) {
    return readingPages(source.text, { key: 'online-evidence-source-reading', testId: 'online-evidence-source-version-text', refs, markTestId: 'online-evidence-mark', className: 'online-evidence-source-text' });
  }
  function renderSource(host) {
    const { material, batch, unit } = currentPage();
    if (!material || !batch || !unit) { host.append(element('p', { text: '该历史来源暂未取得，请返回刷新。' })); return; }
    const valid = unit.source_refs.every(ref => validateSourceRef(batch.source, ref));
    host.append(element('h3', { text: '分类依据与来源' }));
    const sourcePane = element('div'), relationPane = element('div'), historyPane = element('div');
    sourcePane.append(element('p', { className: 'online-caption', text: `文本版本 ${batch.source.version} · 分类版本 ${batch.revision} · ${label(unit)}` }));
    if (stale(material, batch)) sourcePane.append(element('p', { className: 'online-evidence-source-warning', role: 'status',
      text: '原文或分类已更新。这里展示历史分类使用的文字，不将旧引用套用到新结果。' }));
    if (valid) sourcePane.append(highlight(batch.source, unit.source_refs));
    else sourcePane.append(element('p', { role: 'alert', text: '引用与来源文字不一致，暂不高亮；请核对来源。' }), readingPages(batch.source.text, { key: 'online-evidence-invalid-source' }));
    relationPane.append(readingPages(`被描述学生：${unit.subjectIds.map(id => nameOf(classroom.students, id)).join('、') || '待定'}；来源：${unit.sourceType === 'observer_description' ? '观察员描述' : '未确定'}；发言人：未确定。\n关联指标：${unit.indicatorIds.map(id => id + ' ' + titleOf(id)).join('；') || '待定'}`, { key: 'online-evidence-relations' }));
    historyPane.append(readingPages(`首次文字：${material.firstTranscript?.text || '尚无首次文字'}\n`
      + (material.revisions ?? []).map(revision => `${revision.actor} · ${new Date(revision.at).toLocaleString('zh-CN')}\n${revision.text}`).join('\n')
      + `\n来源 ${material.id}；文本校验 ${batch.source.sha256}`, { key: 'online-evidence-history-reading' }));
    const player = element('div'), note = element('p', { className: 'online-caption', text: unit.audio ? '片段时间由人工核对，点击后回听。' : '片段时间待定位，可回听整条原音。' });
    const playButton = button(unit.audio ? '播放引用片段' : '回听整条原音', 'online-evidence-play', () => play(material, valid ? unit : { audio: null }, player, note));
    playButton.disabled = !material.audioReady;
    const actions = element('div', { className: 'online-actions online-evidence-detail-actions' }); actions.append(playButton);
    if (canWrite(material)) actions.append(button('修订证据', 'online-evidence-edit-' + unit.id,
      () => navigate({ kind: 'edit', materialId: material.id, batchId: batch.id, unitId: unit.id })));
    sourcePane.append(note, player);
    host.append(taskPanels([{ label: '引用原文', node: sourcePane, tone: 'blue' }, { label: '学生与指标', node: relationPane }, { label: '版本历史', node: historyPane, tone: 'red' }], { key: 'online-evidence-source-faces' }).element, actions);
  }
  function checks(title, values, selected, testPrefix) {
    const field = element('fieldset', { className: 'online-checks' }), inputs = [];
    field.append(element('legend', { text: title }));
    for (const [id, text] of values) {
      const wrapper = element('label'), input = element('input', { type: 'checkbox', value: id, testId: testPrefix + id }); input.checked = selected.includes(id);
      wrapper.append(input, element('span', { text })); field.append(wrapper); inputs.push(input);
    }
    pagedChoices(field, { key: testPrefix + 'choices', size: 2 });
    return { element: field, values: () => inputs.filter(input => input.checked).map(input => input.value) };
  }
  async function renderEditor(generation, host) {
    const { material, bundle, batch, unit } = currentPage();
    if (!material || !bundle || !canWrite(material)) { host.append(element('p', { text: '本课采集者或已加入的管理员可以修订。' })); return; }
    const text = material.effectiveText ?? material.firstTranscript?.text;
    if (!text) { host.append(element('p', { text: '请先保存首次文字。' })); return; }
    const version = material.version, revision = bundle.revision;
    const source = { materialId: material.id, version, text, sha256: (await digest(new TextEncoder().encode(text))).value };
    if (!live || generation !== renderGeneration || page?.kind !== 'edit' || page.materialId !== material.id) return;
    const sameSource = batch?.source?.version === version && batch.source.sha256 === source.sha256;
    let refs = sameSource && unit?.source_refs?.every(ref => validateSourceRef(source, ref)) ? structuredClone(unit.source_refs) : [];
    const form = element('form', { className: 'online-evidence-editor' }), error = element('p', { className: 'online-error', role: 'alert' });
    const sourceStep = element('div'), audioStep = element('div');
    form.append(element('h3', { text: unit ? '修订证据' : '添加人工证据' }), element('p', { className: 'online-caption', text: '选中原文中的依据，再选择它描述的学生及相关指标；原文与原音保持保存。' }));
    if (unit && !sameSource) form.append(element('p', { role: 'status', text: '原文已变化，请在当前文字中重新选择依据，旧引用仍保留。' }));
    const sourceLabel = element('label', { className: 'online-field', text: '当前原文（选中文字，不在这里改写）' });
    const sourceText = element('textarea', { rows: 3, readonly: '', testId: 'online-evidence-source-text' }); sourceText.value = text; sourceLabel.append(sourceText); sourceStep.append(sourceLabel);
    if (refs.length) sourceText.setSelectionRange(codePointToUtf16(text, refs[0].start), codePointToUtf16(text, refs[0].end));
    const selectedQuote = element('p', { className: 'online-caption', testId: 'online-evidence-selected-quote', text: refs.length ? `已引用 ${refs.reduce((sum, ref) => sum + ref.end - ref.start, 0)} 字 · 可重新选择` : '尚未选择引用文字' });
    sourceStep.append(button('使用选中的文字', 'online-evidence-use-selection', () => {
      const start = utf16ToCodePoint(text, sourceText.selectionStart), end = utf16ToCodePoint(text, sourceText.selectionEnd);
      if (end <= start) { error.textContent = '请先在原文中选中一段文字。'; return; }
      refs = [{ record_id: material.id, raw_revision: version, start, end, quote: [...text].slice(start, end).join(''), text_sha256: source.sha256, offset_unit: 'unicode_code_points' }];
      selectedQuote.textContent = `已引用 ${end - start} 字 · 原文范围已保留`; error.textContent = '';
    }), selectedQuote);
    const students = checks('被描述学生（可多选；不明确可留空）', classroom.students.map(student => [student.id, `${student.number}号 ${student.name}`]), unit?.subjectIds ?? [], 'online-evidence-student-');
    const indicators = checks('相关指标（可多选）', guidanceCatalog.indicators.map(indicator => [indicator.id, `${indicator.id} ${indicator.name}`]), unit?.indicatorIds ?? [], 'online-evidence-indicator-');
    const audioFields = element('div', { className: 'online-evidence-filters' });
    const rangeInput = (title, id, value) => {
      const wrapper = element('label', { className: 'online-field', text: title }), input = element('input', { type: 'number', min: '0', step: '0.1', inputmode: 'decimal', testId: id });
      input.value = value ?? ''; wrapper.append(input); audioFields.append(wrapper); return input;
    };
    const from = rangeInput('原音起点（秒，可留空）', 'online-evidence-audio-start', sameSource && unit?.audio ? unit.audio.startMs / 1000 : '');
    const to = rangeInput('原音终点（秒，可留空）', 'online-evidence-audio-end', sameSource && unit?.audio ? unit.audio.endMs / 1000 : '');
    audioStep.append(audioFields);
    const audioRange = () => {
      if (from.value === '' && to.value === '') return null;
      const startMs = Number(from.value) * 1000, endMs = Number(to.value) * 1000;
      if (from.value === '' || to.value === '' || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs || endMs > material.source.durationMs)
        throw Error('请填写有效的起止秒数，终点不能超过原音时长。');
      return { startMs: Math.round(startMs), endMs: Math.round(endMs), method: 'manual' };
    };
    const player = element('div'), audioNote = element('p', { className: 'online-caption', text: '只有回听核对过的范围才填写；留空时保留整条原音，片段时间待定位。' });
    audioStep.append(button('回听核对范围', 'online-evidence-preview', async () => {
      try { await play(material, { audio: audioRange() }, player, audioNote); } catch (error) { errorMessage(audioNote, error); }
    }), audioNote, player);
    const rejected = element('input', { type: 'checkbox', testId: 'online-evidence-rejected' }); rejected.checked = unit?.status === 'rejected';
    const rejectLabel = element('label', { className: 'online-evidence-reject' }); rejectLabel.append(rejected, document.createTextNode('否定这条关联（保留历史）')); audioStep.append(rejectLabel);
    form.append(taskPanels([{ label: '1 原文', node: sourceStep, tone: 'blue' }, { label: '2 学生', node: students.element }, { label: '3 指标', node: indicators.element, tone: 'red' }, { label: '4 回听', node: audioStep, tone: 'blue' }], { key: 'online-evidence-edit-steps' }).element, error);
    const submit = element('button', { type: 'submit', className: 'online-button is-primary', testId: 'online-evidence-save', text: '保存证据修订' }); form.append(submit); host.append(form);
    let intent = null;
    const unitId = unit?.id ?? 'evidence-' + crypto.randomUUID();
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (pending || !form.reportValidity()) return;
      const generation = lifecycleGeneration;
      try {
        if (!refs.length || !refs.every(ref => validateSourceRef(source, ref))) throw Error('请先选择有效的原文依据。');
        if (!indicators.values().length) throw Error('请至少选择一项相关指标。');
        const updated = { id: unitId, subjectIds: students.values(), indicatorIds: indicators.values(),
          sourceType: unit?.sourceType ?? 'observer_description', source_refs: structuredClone(refs), audio: audioRange(), status: rejected.checked ? 'rejected' : 'human_modified' };
        const base = bundle.current?.source?.version === version && bundle.current.source.sha256 === source.sha256 ? structuredClone(bundle.current.units) : [];
        const position = base.findIndex(item => item.id === updated.id); if (position < 0) base.push(updated); else base[position] = updated;
        const next = { expectedSourceVersion: version, expectedRevision: revision, units: base };
        const fingerprint = JSON.stringify(next);
        if (!intent || intent.fingerprint !== fingerprint) intent = { fingerprint, body: { operationId: crypto.randomUUID(), ...next } };
        pending = true; submit.disabled = true; error.textContent = '';
        await request('/api/online/materials/' + encodeURIComponent(material.id) + '/evidence-revisions', { method: 'POST', body: intent.body });
        if (!live || generation !== lifecycleGeneration) return;
        editing = false; page = null; await onChanged();
        if (!live || generation !== lifecycleGeneration) return;
        render(); scroller.scrollTop = scroll; focusSelection();
      } catch (cause) { errorMessage(error, cause); }
      finally { pending = false; submit.disabled = false; }
    });
  }
  function render() {
    if (!live || !classroom) return; const generation = ++renderGeneration; releaseAudio(); root.replaceChildren();
    root.dataset.detail = String(!!page);
    onNavigate(!!page);
    const filters = element('aside', { className: 'online-evidence-sidebar', 'aria-label': '筛选证据' });
    const list = element('section', { className: 'online-evidence-list', testId: 'online-evidence-list', 'aria-label': '证据时间线' });
    const detail = element('section', { className: 'online-evidence-detail', testId: 'online-evidence-detail', tabindex: '-1', 'aria-label': '证据来源详情' });
    root.append(filters, list, detail); renderList(filters, list); list.scrollTop = listScroll;
    filters.inert = list.inert = editing;
    if (page) { const back = button('‹', 'online-evidence-back', () => navigate(null)); back.setAttribute('aria-label', '返回证据列表'); back.classList.add('online-back'); detail.append(back); }
    if (page?.kind === 'source') renderSource(detail);
    else if (page?.kind === 'edit') void renderEditor(generation, detail).catch(error => {
      if (live && generation === renderGeneration) detail.append(element('p', { className: 'online-error', role: 'alert', text: error.message }));
    });
    else detail.append(element('h3', { text: '查看分类依据' }), element('p', { className: 'online-evidence-empty', text: '从时间线选择一条证据，在这里查看对应原文、关联指标与来源。原音只在点击回听后播放。' }));
  }
  return { element: root, get editing() { return editing; },
    filterStudent(id) { selection.student = id || ''; if (classroom) render(); },
    updateInterviews(next) { interviews = next; if (classroom && !page) render(); },
    back() { if (!page) return false; navigate(null); return true; },
    get autoRefreshBlocked() { return editing || page?.kind === 'source' || Boolean(playback && !playback.audio.paused); },
    update(next) {
      classroom = next.classroom; materials = next.materials; bundles = next.bundles;
      if (editing) return;
      if (page?.kind === 'source') {
        const { material, unit } = currentPage();
        if (!material || !unit || !matches(unit)) { page = null; selected = null; }
      }
      render();
    },
    clear() { lifecycleGeneration++; editing = false; page = null; selected = null; renderGeneration++; materials = []; bundles = []; interviews = []; releaseAudio(); root.replaceChildren(element('p', { role: 'status', text: '资料访问状态已变化，请返回课堂重新核对。' })); },
    deactivate() { releaseAudio(); }, destroy() { live = false; lifecycleGeneration++; releaseAudio(); root.remove(); } };
}
