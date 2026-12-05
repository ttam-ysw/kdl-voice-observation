import { element } from './components.js';
import { createDirectionSlider } from './fusion-direction.js';
import { digest } from '../data/value.mjs';
import { createFusionApi } from '../fusion/api-client.mjs';
import { openFusionStore } from '../fusion/derived-store.mjs';
import { createFusionSync } from '../fusion/sync-coordinator.mjs';
import { resultMatches } from '../fusion/source-event.mjs';

const stateText = {
  awaiting_history: '正在补齐原文修订历史', revoked: '这条已撤销，旧分析不参与当前判断',
  awaiting_model_route: '原文已同步，分析服务尚未获准调用模型',
  analyzing: '模型正在处理这条原文；可以继续录音',
  analysis_failed: '模型分析失败；原始记录已保存，请查看服务状态',
  analysis_outcome_unknown: '模型调用结果不明；为避免重复收费，未自动重试',
  needs_review: '分析候选已返回，等待教师复核',
};
const directionText = { support: '正向', reverse: '反向', neutral: '中性',
  not_evaluable: '无法评价' };
const evidenceText = { determinable: '事实可判定', insufficient: '事实不足',
  not_recorded: '未记录', not_applicable: '不适用' };
const factorText = { limits_attribution: '限制归因',
  present_without_established_limit: '有外因但限制未证实', not_recorded: '未记录外因',
  uncertain: '外因范围不明' };
const involvementText = value => value === true ? '涉及' : value === false ? '不涉及' : '待核对';

/** Optional fictional-only bridge on the real recording page. It never owns the microphone. */
export function createFusionLivePanel({ shell, data, capture, sessionId, target }) {
  const toggle = element('button', { type: 'button', className: 'obs-button fusion-live-toggle',
    text: '逐条分析', 'aria-expanded': 'false', 'aria-controls': 'fusion-live-panel',
    testId: 'fusion-live-toggle' });
  const panel = element('section', { id: 'fusion-live-panel', className: 'fusion-live-panel fusion-dialog',
    'aria-label': '逐条分析与教师复核', testId: 'fusion-live-panel' });
  panel.hidden = true;
  const head = element('div', { className: 'fusion-live-head' });
  head.append(element('h2', { text: '逐条分析与复核' }));
  const close = element('button', { type: 'button', text: '关闭', className: 'fusion-live-button' });
  head.append(close);
  const status = element('p', { className: 'fusion-live-status', role: 'status' });
  const setup = element('div', { className: 'fusion-live-setup' });
  const note = element('p', { text: '此入口目前只处理虚构测试内容；模型路线尚未启用。原音与首次转写仍保存在原课堂账本。' });
  const boundary = element('select', { 'aria-label': '本条课堂的对象边界', testId: 'fusion-boundary' });
  boundary.append(element('option', { value: 'clear', text: '观察对象明确' }),
    element('option', { value: 'unclear', text: '涉及多人或对象边界不清' }));
  const consent = element('label', { className: 'fusion-live-consent' });
  const checkbox = element('input', { type: 'checkbox', testId: 'fusion-fictional-confirm' });
  consent.append(checkbox, element('span', { text: '我确认本课只使用虚构测试内容' }));
  const start = element('button', { type: 'button', className: 'fusion-live-button is-primary',
    text: '启用本课试点', testId: 'fusion-enable' });
  const memberLine = element('p', { className: 'fusion-live-muted', testId: 'fusion-member-id' });
  const joinLabel = element('label', { className: 'fusion-live-field', text: '加入已授权的共享课堂' });
  const joinId = element('input', { type: 'text', autocomplete: 'off',
    placeholder: '输入教师给出的课堂编号', testId: 'fusion-join-class-id' });
  joinLabel.append(joinId);
  const join = element('button', { type: 'button', className: 'fusion-live-button',
    text: '加入本课', testId: 'fusion-join' });
  setup.append(note, memberLine, element('p', { text: `当前观察对象：${target}` }),
    boundary, consent, start, joinLabel, join);
  const sharing = element('div', { className: 'fusion-live-sharing' });
  const classLine = element('p', { className: 'fusion-live-muted', testId: 'fusion-class-id' });
  const copyClass = element('button', { type: 'button', className: 'fusion-live-button',
    text: '复制课堂编号', testId: 'fusion-copy-class-id' });
  const grantLabel = element('label', { className: 'fusion-live-field', text: '允许另一位观察员加入' });
  const grantId = element('input', { type: 'text', autocomplete: 'off',
    placeholder: '输入对方的成员代号', testId: 'fusion-grant-member-id' });
  grantLabel.append(grantId);
  const grant = element('button', { type: 'button', className: 'fusion-live-button',
    text: '授权观察员', testId: 'fusion-grant' });
  sharing.append(classLine, copyClass, grantLabel, grant);
  const refresh = element('button', { type: 'button', className: 'fusion-live-button',
    text: '同步并刷新', testId: 'fusion-refresh' });
  const records = element('div', { className: 'fusion-live-records', testId: 'fusion-live-records' });
  panel.append(head, status, setup, sharing, refresh, records);
  shell.querySelector('.obs-summary')?.append(toggle);
  shell.append(panel);

  let alive = true, api, store, sync, binding, csrf = '', memberId = '', role = '',
    cursor = 0, timer = null, poller = null;
  let running = Promise.resolve();
  const results = new Map();
  const drafts = new Map();
  const report = message => { if (alive) status.textContent = message; };
  const enqueue = work => { running = running.then(work, work).catch(error => {
    report(error?.code === 'FUSION_AUTH_REQUIRED' ? '团队登录已失效，请重新进入团队入口。'
      : error?.code === 'FUSION_CONFLICT' ? '原文或教师复核已变化，请刷新后再确认。'
      : error?.code === 'FUSION_EXPIRED' ? '本课分析数据已到期；本机原始记录仍保留。'
      : '分析同步暂不可用；本机原始记录仍可继续保存。');
  }); return running; };
  const currentRecords = () => capture.snapshot().records ?? [];
  let sourceSignatures = new Map(currentRecords().map(record => [record.recordId,
    JSON.stringify([record.editedText, record.revoked, record.revisionHistory.length])]));
  const cardStatus = record => {
    if (record.revoked) return stateText.revoked;
    const result = results.get(record.recordId);
    return result ? stateText[result.analysis_state] ?? '待处理' : '原文尚未同步或等待结果';
  };
  function paintCards() {
    if (!binding) return;
    for (const record of currentRecords()) {
      const card = shell.querySelector(`.obs-records [data-record-id="${record.recordId}"]`);
      if (!card) continue;
      let line = card.querySelector('.fusion-live-inline');
      if (!line) { line = element('p', { className: 'fusion-live-inline' }); card.append(line); }
      const next = cardStatus(record);
      if (line.textContent !== next) line.textContent = next;
    }
  }
  function paint() {
    if (!alive) return;
    setup.hidden = Boolean(binding);
    sharing.hidden = !binding;
    grantLabel.hidden = grant.hidden = role !== 'teacher';
    classLine.textContent = binding ? `共享课堂编号：${binding.classId}${role === 'observer' ? ' · 观察员只提交原文，复核由教师完成' : ''}` : '';
    refresh.hidden = !binding;
    records.replaceChildren();
    if (!binding) return;
    const localRecords = currentRecords();
    const localIds = new Set(localRecords.map(record => record.recordId));
    const allRecords = [...localRecords, ...[...results.values()]
      .filter(value => !localIds.has(value.record_id)).map(value => ({
        id: value.source?.capture_order ?? '—', recordId: value.record_id,
        rawText: value.source?.effective_text ?? '', editedText: null,
        revoked: Boolean(value.source?.revoked), remote: true,
      }))];
    if (!allRecords.length) {
      records.append(element('p', { className: 'fusion-live-empty',
        text: '本课尚无已入账原文。按住下方按钮录一条虚构观察，松开后继续采集；识别完成再来查看同步状态。' }));
    }
    for (const record of allRecords) {
      const state = results.get(record.recordId);
      const card = element('article', { className: 'fusion-live-record' });
      card.append(element('h3', { text: `第 ${record.id} 条 · ${record.remote ? '同课其他成员' : '本机'} · ${record.revoked ? '已撤销' : '有效'}` }),
        element('p', { text: record.editedText ?? record.rawText }),
        element('p', { className: 'fusion-live-muted', text: state
          ? stateText[state.analysis_state] ?? '待处理' : cardStatus(record) }));
      if (state?.judgments?.length && !record.revoked) {
        for (const judgment of state.judgments) {
          const part = element('div', { className: 'fusion-live-judgment' });
          part.append(element('h4', { text: `${judgment.indicator_id} ${judgment.indicator_id === 'U031' ? '比赛中坚持不懈' : ''} · ${judgment.evaluation_use === 'context_only' ? '仅情境事实' : '候选判断'}` }),
            element('p', { text: `${judgment.metadata?.provider === 'offline-fixture' ? '离线测试答案' : '模型原答案'}：涉及 ${involvementText(judgment.answers.q1)} · 证据 ${evidenceText[judgment.answers.q2] ?? '待核对'} · 方向 ${directionText[judgment.answers.q3] ?? '待核对'} · 外因 ${factorText[judgment.answers.q4] ?? '待核对'}` }),
            element('p', { className: 'fusion-live-muted', text: `来源版本 ${state.source_revision} · ${judgment.review ? `教师已${judgment.review.decision === 'accept' ? '采纳' : judgment.review.decision === 'reject' ? '排除' : '暂缓'}` : '待复核'}` }));
          const draft = drafts.get(judgment.judgment_id);
          let chosen = draft?.reviewVersion === judgment.review_version
            ? draft.value : judgment.review?.teacher_direction ?? judgment.direction;
          const slider = createDirectionSlider({ id: `fusion-live-${judgment.judgment_id}`,
            title: judgment.indicator_id, value: chosen, onChange: value => {
              chosen = value;
              drafts.set(judgment.judgment_id, { reviewVersion: judgment.review_version, value });
            } });
          if (role !== 'teacher') slider.querySelectorAll('input').forEach(input => { input.disabled = true; });
          part.append(slider);
          const actions = element('div', { className: 'fusion-live-actions' });
          for (const [decision, label] of role === 'teacher'
            ? [['accept', '采纳'], ['reject', '排除'], ['defer', '暂缓']] : []) {
            const button = element('button', { type: 'button', className: 'fusion-live-button', text: label });
            button.addEventListener('click', () => enqueue(async () => {
              button.disabled = true;
              await api.review({ classId: binding.classId, judgmentId: judgment.judgment_id,
                expectedEventId: state.event_id, expectedReviewVersion: judgment.review_version,
                decision, teacherDirection: chosen });
              drafts.delete(judgment.judgment_id);
              results.set(record.recordId, await api.record({ classId: binding.classId,
                recordId: record.recordId }));
              report('教师复核已保存到本课，原始模型答案仍保留。'); paint();
            }));
            actions.append(button);
          }
          if (role === 'teacher') part.append(actions);
          else part.append(element('p', { className: 'fusion-live-muted', text: '此项由教师复核。' }));
          card.append(part);
        }
      }
      records.append(card);
    }
    paintCards();
  }
  async function connect() {
    store = await openFusionStore();
    binding = await store.readBinding(sessionId);
    if (binding && !binding.enabled) { report('本课试点已暂停。'); paint(); return; }
    api = createFusionApi({ csrfToken: () => csrf });
    const session = await api.session(); csrf = session.csrfToken; memberId = session.memberId;
    memberLine.textContent = `我的成员代号：${memberId}。加入共享课堂前，请先让教师授权这个代号。`;
    const config = await api.config();
    if (binding && binding.ruleHash !== config.ruleHash) {
      report('本课规则版本与服务端不同，已暂停同步。'); paint(); return;
    }
    if (binding) {
      const details = await api.classDetails({ classId: binding.classId });
      if (details.localSessionId !== sessionId) throw Error('FUSION_CLASS_BINDING_MISMATCH');
      role = details.role;
      sync = createFusionSync({ observation: data, derived: store, transport: api });
      report('已连接虚构课堂试点。分析不会阻止继续录音。');
      await runSync();
      poller = setInterval(() => { if (!document.hidden) schedule(); }, 15000);
    } else report('试点未启用。只允许在本课第一条记录前开启虚构测试。');
    paint();
  }
  async function runSync() {
    if (!alive || !binding?.enabled || !sync || !api) return;
    const sent = await sync.flush(sessionId);
    const local = new Map((await sync.currentSource(sessionId)).map(event => [event.record_id, event]));
    let changed = Boolean(sent.delivered);
    let page;
    do {
      page = await api.changes({ classId: binding.classId, after: cursor });
      cursor = page.next_cursor;
      changed ||= page.changes.length > 0;
      for (const recordId of new Set(page.changes.map(change => change.record_id))) {
        const value = await api.record({ classId: binding.classId, recordId });
        const localEvent = local.get(recordId);
        if (!localEvent || value.event_id === localEvent.event_id) {
          value.judgments = localEvent
            ? value.judgments.filter(result => resultMatches(localEvent, result))
            : value.judgments;
          results.set(recordId, value);
        } else results.delete(recordId);
      }
    } while (page.has_more);
    if (sent.delivered) report(`已同步 ${sent.delivered} 个原文版本。模型路线尚未启用。`);
    // An idle background poll must not discard a teacher's unsaved slider choice.
    if (changed) paint();
  }
  function schedule() {
    if (!binding?.enabled || timer) return;
    timer = setTimeout(() => { timer = null; void enqueue(runSync); }, 250);
  }
  toggle.addEventListener('click', () => {
    const opening = panel.hidden;
    if (opening && capture.snapshot().captures.some(item =>
      item.attempts.at(-1)?.status === 'recording')) {
      report('请先松开录音按钮再打开分析。'); return;
    }
    panel.hidden = !opening; toggle.hidden = opening;
    toggle.setAttribute('aria-expanded', String(opening));
    if (opening) { close.focus({ preventScroll: true }); schedule(); }
    else toggle.focus({ preventScroll: true });
  });
  close.addEventListener('click', () => { panel.hidden = true; toggle.hidden = false;
    toggle.setAttribute('aria-expanded', 'false'); toggle.focus({ preventScroll: true }); });
  start.addEventListener('click', () => enqueue(async () => {
    if (!checkbox.checked) { report('请先确认只使用虚构测试内容。'); return; }
    if (currentRecords().length || capture.snapshot().pendingCount) {
      report('只能在本课第一条记录前开启试点。'); return;
    }
    if (!api || !store) { report('分析服务尚未连接。'); return; }
    start.disabled = true;
    try {
      const subject = await subjectId();
      const config = await api.config();
      const next = await api.createClass({ localSessionId: sessionId,
        context: { subject_ids: [subject], boundary_status: boundary.value }, ruleHash: config.ruleHash });
      sync = createFusionSync({ observation: data, derived: store, transport: api });
      await sync.enable(next); binding = next;
      role = 'teacher';
      report('虚构试点已绑定本课，录音和原始账本继续独立运行。'); paint();
      poller = setInterval(() => { if (!document.hidden) schedule(); }, 15000);
    } finally { start.disabled = false; }
  }));
  const subjectId = async () => 'sub-' + (await digest(
    new TextEncoder().encode(target.trim()))).value.slice(0, 32);
  join.addEventListener('click', () => enqueue(async () => {
    if (!checkbox.checked) { report('请先确认只使用虚构测试内容。'); return; }
    if (currentRecords().length || capture.snapshot().pendingCount) {
      report('只能在本课第一条记录前加入共享课堂。'); return;
    }
    if (!api || !store) { report('分析服务尚未连接。'); return; }
    join.disabled = true;
    try {
      const next = await api.joinClass({ classId: joinId.value.trim(),
        localSessionId: sessionId, subjectId: await subjectId() });
      sync = createFusionSync({ observation: data, derived: store, transport: api });
      await sync.enable(next); binding = next; role = 'observer';
      report('已加入获准的共享课堂；原文仍保存在本机，教师负责复核。');
      await runSync(); paint();
      poller = setInterval(() => { if (!document.hidden) schedule(); }, 15000);
    } finally { join.disabled = false; }
  }));
  grant.addEventListener('click', () => enqueue(async () => {
    if (role !== 'teacher' || !binding || !api) return;
    grant.disabled = true;
    try {
      await api.grantObserver({ classId: binding.classId, memberId: grantId.value.trim() });
      grantId.value = '';
      report('观察员已获准加入本课；请把共享课堂编号告知对方。');
    } finally { grant.disabled = false; }
  }));
  copyClass.addEventListener('click', () => enqueue(async () => {
    if (!binding) return;
    try {
      if (!navigator.clipboard?.writeText) throw Error('CLIPBOARD_UNAVAILABLE');
      await navigator.clipboard.writeText(binding.classId);
      report('课堂编号已复制。对方仍须先获得成员授权才能加入。');
    } catch { report('无法自动复制；可手动抄录页面上的课堂编号。'); }
  }));
  refresh.addEventListener('click', () => enqueue(runSync));
  const unsubscribe = capture.subscribe(() => {
    const next = new Map(currentRecords().map(record => [record.recordId,
      JSON.stringify([record.editedText, record.revoked, record.revisionHistory.length])]));
    const changed = [...new Set([...sourceSignatures.keys(), ...next.keys()])]
      .filter(recordId => sourceSignatures.get(recordId) !== next.get(recordId));
    if (changed.length) {
      sourceSignatures = next;
      if (binding) {
        for (const recordId of changed) {
          for (const judgment of results.get(recordId)?.judgments ?? []) drafts.delete(judgment.judgment_id);
          results.delete(recordId);
        }
        paint(); schedule();
      }
    }
    paintCards();
  });
  const observer = new MutationObserver(paintCards);
  observer.observe(shell.querySelector('.obs-records'), { childList: true, subtree: true });
  void enqueue(connect);
  return { destroy() { alive = false; clearTimeout(timer); clearInterval(poller);
    unsubscribe(); observer.disconnect(); store?.close(); toggle.remove(); panel.remove(); } };
}
