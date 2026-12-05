import { element } from './components.js';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { openOnlineMaterials } from './online-materials.js';
import { installPressMotion } from './interaction-motion.js';
import { createOnlineStudentDeck } from './online-student-deck.js';
import { revealTask, mountTaskSurface, transitionTask } from './screen-motion.js';
import { createHandoffStage } from './online-handoff.js';

const protocol = 'kdl.online.v1';
const names = new Map(guidanceCatalog.indicators.map(item => [item.id, item.name]));
const stateNames = { open: '开放中', closing: '收尾中', closed: '已结束', joined: '未开始', observing: '观察中', paused: '暂时退出', completed: '已完成' };
const phaseNames = new Map(guidanceCatalog.phases.map(item => [item.id, item.name]));
const asTime = value => value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '尚未设置';
const localDate = value => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/** Authenticated online management. Local classroom metadata is never uploaded here. */
export function createOnlineClassroomHub({ mount, localHost, onStartObservation, onSyncMaterials, onWorkspaceChange = () => {}, onBeforeSwitch = () => {}, fetcher = globalThis.fetch }) {
  const root = element('section', { className: 'online-classroom-hub', testId: 'online-hub' });
  const brand = element('header', { className: 'online-brand', testId: 'online-brand' });
  brand.append(element('img', { src: './assets/kdl-logo-hd.png', alt: 'KDL' }), element('strong', { text: '智能工作台' }));
  const localSwitch = element('button', { type: 'button', className: 'online-button online-local-switch online-back', text: '‹', testId: 'online-local-switch', 'aria-label': '返回课堂工作台' });
  localSwitch.addEventListener('click', () => transitionTask(localHost, () => localHost.querySelector('[data-action="toggle-class-list"]')?.click(), -1));
  brand.prepend(localSwitch);
  const messages = element('button', { type: 'button', className: 'online-button online-message-toggle', testId: 'online-tab-notifications', 'aria-label': '消息', 'aria-expanded': 'false' });
  messages.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></svg><span class="online-message-count" hidden></span>';
  messages.addEventListener('click', () => void showMessages(messages)); brand.append(messages);
  const nav = element('nav', { className: 'online-main-nav', 'aria-label': '工作台分类' });
  const panel = element('main', { className: 'online-main', testId: 'online-main' });
  const live = element('p', { className: 'online-feedback', role: 'status', 'aria-live': 'polite' });
  root.append(brand, nav, panel, live); mount.prepend(root);
  const navPress = installPressMotion(nav), panelPress = installPressMotion(panel);
  const dialogPress = new Map();
  let retainedFocus = null, renderedContext = '', retainedScroll = 0;
  const expandedSections = new Map();
  const surfaceDecks = new Set(), dialogDecks = new Map(), deckStates = new Map(), seenDecks = new Map();
  const surfaceDeckCache = new Map();
  let tab = 'local', workspace = null, detail = null, selectedId = null, csrfToken = '', revision = null;
  let busy = false, alive = true, dialog = null, error = '', notice = '', opening = 0;
  const pendingWrites = new Map();
  let materialView = null;
  let handoffStage = null, messagePanel = null, noticeTimer;
  const messageClasses = new Map();
  let classReturnTab = 'local';
  const classViews = new Map(), listPages = new Map();
  const classView = id => { if (!classViews.has(id)) classViews.set(id, { section: 'observe', students: 'mine', info: 'home' }); return classViews.get(id); };
  const member = () => workspace?.member;
  const admin = () => member()?.role === 'admin';
  const memberName = id => workspace?.members?.find(item => item.id === id)?.displayName || id || '未知成员';
  const me = classroom => classroom?.members?.find(item => item.memberId === member()?.id);
  const caption = text => element('p', { className: 'online-caption', text });
  const button = (text, id, callback, kind = '') => {
    const node = element('button', { type: 'button', className: 'online-button ' + kind, testId: id, text });
    node.dataset.motion = 'press'; node.dataset.press = 'soft';
    node.addEventListener('click', () => { if (!busy) void Promise.resolve(callback(node)).catch(showError); });
    return node;
  };
  function showError(cause) { error = cause?.message || '操作未完成，请重新检查。'; render(); }
  async function request(path, body) {
    let response; const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12000);
    try {
      response = await fetcher(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        signal: controller.signal,
        headers: { 'x-kdl-request': '1', ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-csrf-token': csrfToken }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw Object.assign(Error('暂时连接不上在线课堂，请联网后刷新。已保存在本机的原始记录不会因此删除。'), { uncertain: true }); }
    finally { clearTimeout(timer); }
    let value;
    try { value = await response.json(); } catch { throw Object.assign(Error('在线课堂服务尚未配置或暂时不可用，请稍后刷新。'), { uncertain: true }); }
    if (!response.ok) {
      const failure = Error(value?.error?.message || (response.status === 401 ? '登录已失效，请重新进入系统。' : '在线课堂暂时不可用，请刷新后重试。'));
      failure.code = value?.error?.code; failure.status = response.status; failure.uncertain = response.status >= 500; throw failure;
    }
    if (value?.protocol !== protocol) throw Object.assign(Error('在线课堂服务返回了无法识别的结果，请刷新重试。'), { uncertain: true });
    return value;
  }
  async function readWorkspace() {
    const next = await request('/api/online/workspace');
    if (!alive) return;
    workspace = next; revision = next.revision;
    for (const id of messageClasses.keys()) if (!next.classes?.some(item => item.id === id && (item.joined || admin()))) messageClasses.delete(id);
    if (!admin() && (['rosters', 'accounts'].includes(tab) || tab === 'classes' && !selectedId)) tab = 'local';
  }
  async function readDetail(id) {
    const next = await request('/api/online/classes/' + encodeURIComponent(id));
    if (!alive) return null;
    revision = next.revision; detail = next.classroom; selectedId = id; messageClasses.set(id, detail); return detail;
  }
  async function readSelected() {
    if (!selectedId) return;
    const summary = workspace?.classes?.find(item => item.id === selectedId);
    if (!summary) { detail = null; selectedId = null; tab = admin() ? 'classes' : 'local'; return; }
    // Public/invited summaries never grant access to the roster, audio or full detail.
    if (!summary.joined && !admin()) { detail = null; return; }
    await readDetail(selectedId);
  }
  async function refresh() {
    if (busy) return;
    busy = true; error = ''; render();
    try {
      const session = await request('/api/online/session'); csrfToken = session.csrfToken;
      await readWorkspace();
      await readSelected();
      await refreshMessages();
    } catch (cause) { error = cause.message; }
    finally { busy = false; render(); }
  }
  async function command(commandName, payload, { operationId } = {}) {
    if (!csrfToken || !Number.isSafeInteger(revision)) throw Error('请先刷新在线课堂，再进行操作。');
    const key = operationId || JSON.stringify([commandName, payload]);
    const input = pendingWrites.get(key) || { operationId: operationId || crypto.randomUUID(), expectedRevision: revision, command: commandName, payload };
    pendingWrites.set(key, input);
    try {
      const next = await request('/api/online/commands', input);
      pendingWrites.delete(key); revision = Math.max(revision, next.revision); return next.result;
    } catch (cause) {
      if (!cause.uncertain) pendingWrites.delete(key);
      if (cause.code === 'ONLINE_CONFLICT') {
        await readWorkspace(); await readSelected();
        cause.message = '课堂资料刚刚发生变化，已为你刷新。请核对最新状态，再执行一次。';
      }
      throw cause;
    }
  }
  async function act(commandName, payload, message, after) {
    if (busy) return;
    busy = true; error = ''; render();
    try {
      const result = await command(commandName, payload);
      await readWorkspace(); await readSelected();
      notice = message || '已保存。';
      clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { notice = ''; live.hidden = !error; }, 3200);
      if (after) await after(result);
      return result;
    } catch (cause) { error = cause.message; throw cause; }
    finally { busy = false; render(); }
  }
  async function changeTab(next) {
    if (next === 'notifications') { await showMessages(messages); return; }
    if (!admin() && ['classes', 'rosters', 'accounts'].includes(next)) next = 'local';
    if (next !== 'local') await onBeforeSwitch();
    const returning = !!selectedId || ['rosters', 'accounts'].includes(tab);
    transitionTask(panel.hidden ? localHost : panel, () => { tab = next; selectedId = null; detail = null; error = ''; notice = ''; render(); }, returning ? -1 : 1);
    if (next !== 'local') await refresh();
  }
  async function openClass(id) {
    if (busy) return;
    classReturnTab = tab === 'classes' && !selectedId && admin() ? 'classes' : 'local';
    const ticket = ++opening; busy = true; error = ''; notice = ''; detail = null; selectedId = id; tab = 'classes'; render();
    try { await onBeforeSwitch(); await readSelected(); }
    catch (cause) { error = cause.message; }
    finally { if (ticket === opening) { busy = false; render(); if (me(detail)) void syncSavedMaterials().catch(() => {}); } }
  }
  const materialControls = () => ({ getMember: member, memberName, getCsrfToken: () => csrfToken, command, getClass: readDetail, onMessages: showMessages });
  async function syncSavedMaterials() {
    if (detail && me(detail) && onSyncMaterials) return onSyncMaterials(detail, materialControls());
    return null;
  }
  function showMaterials(trigger, classroom, options = {}) {
    materialView?.destroy();
    materialView = openOnlineMaterials({ mount: root, classroom, member: member(), memberName, getClass: readDetail,
      getCsrfToken: () => csrfToken, syncLocal: syncSavedMaterials, trigger, fetcher, ...options, onMessages: showMessages,
      onClose: () => { materialView = null; dialog = null; } });
    dialog = materialView.element;
  }
  function field(label, id, type = 'text', value = '', required = true) {
    const wrap = element('label', { className: 'online-field', text: label });
    const input = element('input', { type, testId: id, maxlength: '120' });
    input.required = required; input.value = value; wrap.append(input); return { wrap, input };
  }
  function select(label, id, options, current) {
    const wrap = element('label', { className: 'online-field', text: label }), input = element('select', { testId: id });
    for (const [value, text] of options) input.append(element('option', { value, text }));
    if (current !== undefined) input.value = current; wrap.append(input); return { wrap, input };
  }
  function checks(title, id, options, checked = []) {
    const box = element('fieldset', { className: 'online-checks', testId: id }); box.append(element('legend', { text: title }));
    const list = element('div', { className: 'online-check-items' }); box.append(list);
    for (const [value, text] of options) {
      const label = element('label'), input = element('input', { type: 'checkbox', value });
      input.checked = checked.includes(value); label.append(input, element('span', { text })); list.append(label);
    }
    paginate(list, 'checks:' + id, 3);
    return { box, values: () => [...box.querySelectorAll('input:checked')].map(node => node.value) };
  }
  function studentDeck(cards, key, testId, onSelect, owner) {
    const pageState = deckStates.get(key) || { index: 0, selectedId: null }; deckStates.set(key, pageState);
    const signature = JSON.stringify(cards.map(card => [card.id, card.name, card.number, card.tone, card.caption, card.disabled]));
    const cached = !owner && surfaceDeckCache.get(key);
    if (cached && cached.signature === signature) { cached.onSelect = onSelect; surfaceDecks.add(cached.deck); return cached.deck; }
    if (cached) { cached.deck.destroy(); surfaceDeckCache.delete(key); }
    const entry = { onSelect, signature, deck: null };
    const deck = createOnlineStudentDeck({ cards, pageState, label: '学生', animateEntrance: seenDecks.get(key) !== signature,
      onSelect: (card, trigger) => { if (!busy) void Promise.resolve(entry.onSelect?.(card, trigger)).catch(showError); } });
    seenDecks.set(key, signature); deck.element.dataset.testid = testId;
    if (owner) {
      if (!dialogDecks.has(owner)) dialogDecks.set(owner, new Set()); dialogDecks.get(owner).add(deck);
    } else { entry.deck = deck; surfaceDeckCache.set(key, entry); surfaceDecks.add(deck); }
    return deck;
  }
  function destroyDialogDecks(node) {
    for (const deck of dialogDecks.get(node) || []) deck.destroy(); dialogDecks.delete(node);
  }
  function studentChoices(title, id, students, owner, checked = []) {
    const box = element('fieldset', { className: 'online-card-choices', testId: id }); box.append(element('legend', { text: title }));
    const inputs = new Map(), cards = students.map((student, index) => ({ id: student.id, name: student.name, number: student.number,
      tone: ['green', 'blue', 'red'][index % 3], caption: checked.includes(student.id) ? '✓ 已选择' : '点按选择', selected: checked.includes(student.id), testId: id + '-card-' + student.id }));
    for (const card of cards) {
      const input = element('input', { type: 'checkbox', value: card.id, hidden: true }); input.checked = card.selected;
      inputs.set(card.id, input); box.append(input);
    }
    const deck = studentDeck(cards, 'choice:' + id + ':' + selectedId, id === 'online-claim-students' ? 'online-claim-deck' : id + '-deck', card => {
      card.selected = !card.selected; card.caption = card.selected ? '✓ 已选择' : '点按选择';
      inputs.get(card.id).checked = card.selected;
    }, owner);
    box.append(deck.element);
    return { box, values: () => [...inputs.values()].filter(input => input.checked).map(input => input.value) };
  }
  function openDialog(title, trigger, build) {
    if (dialogPress.has(dialog)) { dialogPress.get(dialog).destroy(); dialogPress.delete(dialog); }
    destroyDialogDecks(dialog);
    dialog?.remove();
    const node = element('dialog', { className: 'online-dialog', 'aria-label': title, testId: 'online-dialog' });
    const form = element('form'), body = element('fieldset', { className: 'online-dialog-fields' });
    const heading = element('h2', { text: title }), fault = element('p', { className: 'online-error', role: 'alert' });
    const actions = element('div', { className: 'online-actions' });
    let motion, closing;
    const close = () => closing ||= (async () => { await motion?.close(); node.close(); })();
    const cancel = button('×', 'online-dialog-cancel', close, 'online-dialog-x'); cancel.setAttribute('aria-label', '关闭');
    const submit = element('button', { type: 'submit', className: 'online-button is-primary', text: '保存', testId: 'online-dialog-save' });
    const dialogHeader = element('header', { className: 'online-dialog-heading' }); dialogHeader.append(heading, cancel);
    actions.append(submit); form.append(dialogHeader, body, fault, actions); node.append(form); root.append(node); dialog = node;
    submit.dataset.press = 'soft'; dialogPress.set(node, installPressMotion(node));
    let running = false, steps = [], step = 0, stepNavigation, previous;
    const setSteps = definitions => {
      steps = definitions.map(([label, nodes]) => { const surface = element('section', { className: 'online-dialog-step' }); surface.append(...nodes); body.append(surface); return { label, surface }; });
    };
    const spec = build({ body, submit, cancel, fault, node, setSteps });
    const finalLabel = submit.textContent;
    function drawStep(animate = false, direction = 1) {
      if (animate) fault.textContent = '';
      steps.forEach((item, index) => { item.surface.hidden = index !== step; });
      if (!steps.length) return;
      submit.textContent = step < steps.length - 1 ? '下一步' : finalLabel;
      stepNavigation.textContent = `${step + 1} / ${steps.length} · ${steps[step].label}`;
      previous.disabled = step === 0;
      if (animate) revealTask(steps[step].surface, direction);
      requestAnimationFrame(() => { for (const deck of dialogDecks.get(node) || []) if (!deck.element.closest('[hidden]')) deck.updateLayout(); });
    }
    if (steps.length > 1) {
      stepNavigation = element('p', { className: 'online-step-navigation', role: 'status', 'aria-label': '编辑步骤' });
      previous = button('上一步', 'online-step-previous', () => { if (running || step === 0) return; transitionTask(steps[step].surface, () => { step--; drawStep(); }, -1); });
      actions.prepend(previous); dialogHeader.after(stepNavigation); drawStep();
    } else if (steps.length === 1) steps[0].surface.hidden = false;
    form.noValidate = true;
    form.addEventListener('input', () => { fault.textContent = ''; });
    form.addEventListener('change', () => { fault.textContent = ''; });
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (running || busy) return;
      const active = steps.length ? steps[step].surface : body;
      const invalid = [...active.querySelectorAll('input,select,textarea')].find(input => !input.checkValidity());
      if (invalid) { invalid.dispatchEvent(new Event('reveal-field')); invalid.reportValidity(); return; }
      if (steps.length > 1 && step < steps.length - 1) { step++; drawStep(true); return; }
      const anyInvalid = [...body.querySelectorAll('input,select,textarea')].find(input => !input.checkValidity());
      if (anyInvalid) { const index = steps.findIndex(item => item.surface.contains(anyInvalid)); if (index >= 0) { step = index; drawStep(); } anyInvalid.dispatchEvent(new Event('reveal-field')); anyInvalid.reportValidity(); return; }
      running = true; body.disabled = true; submit.disabled = cancel.disabled = true; if (previous) previous.disabled = true; fault.textContent = '';
      try { const result = await spec(); if (result !== false) await close(); }
      catch (cause) { fault.textContent = cause.message || '保存未完成，请重试。'; }
      finally { running = false; body.disabled = false; submit.disabled = cancel.disabled = false; if (previous) previous.disabled = step === 0; }
    });
    node.addEventListener('cancel', event => { event.preventDefault(); if (!running) void close(); });
    node.addEventListener('close', () => {
      motion?.destroy(); dialogPress.get(node)?.destroy(); dialogPress.delete(node);
      destroyDialogDecks(node);
      node.remove(); if (dialog === node) dialog = null;
      const replacement = [...root.querySelectorAll('button')].find(item => item.dataset.testid === trigger?.dataset.testid);
      (replacement || trigger)?.focus?.({ preventScroll: true });
    });
    node.showModal(); motion = mountTaskSurface(node, trigger); body.querySelector('input:not([hidden]),select,textarea,button')?.focus({ preventScroll: true });
  }
  function render() {
    if (!alive) return;
    const context = tab + ':' + (selectedId || '');
    if (handoffStage && renderedContext === context && tab === 'classes' && detail && classView(detail.id).section === 'students' && !(classReturnTab === 'classes' && admin())) {
      handoffStage.update(detail); messages.disabled = busy; updateMessageCount();
      live.hidden = !error && !notice; live.textContent = error || notice; return;
    }
    handoffStage?.destroy(); handoffStage = null;
    const focused = document.activeElement;
    if (context === renderedContext) {
      retainedScroll = panel.scrollTop;
      if ((panel.contains(focused) || nav.contains(focused)) && focused?.dataset.testid) retainedFocus = focused.dataset.testid;
      for (const section of panel.querySelectorAll('details[data-testid]')) expandedSections.set(section.dataset.testid, section.open);
    } else { retainedFocus = null; retainedScroll = 0; expandedSections.clear(); seenDecks.clear(); }
    renderedContext = context; navPress.clear(); panelPress.clear();
    surfaceDecks.clear();
    onWorkspaceChange({ classes: workspace?.classes || [], loading: busy, error });
    root.dataset.tab = tab; root.dataset.detail = String(tab === 'classes' && !!selectedId);
    localHost.hidden = tab !== 'local'; panel.hidden = tab === 'local';
    brand.hidden = tab !== 'local' && !!selectedId;
    localSwitch.hidden = tab !== 'local' || localHost.querySelector('.m027-card-portal')?.dataset.workbenchMode !== 'classroom';
    nav.hidden = !admin() || !!selectedId || ['rosters', 'accounts'].includes(tab) || tab === 'local' && !localSwitch.hidden;
    brand.append(messages);
    messages.disabled = busy;
    nav.replaceChildren();
    const pending = workspace?.invitations?.filter(item => item.status === 'pending' && item.toMemberId === member()?.id).length || 0;
    for (const [id, label] of (admin() ? [['local', '课堂工作台'], ['classes', '在线课堂管理']] : [])) {
      const active = id === tab || id === 'classes' && ['rosters', 'accounts'].includes(tab);
      const item = button(label, 'online-tab-' + id, () => changeTab(id)); item.setAttribute('aria-current', active ? 'page' : 'false'); item.disabled = busy; nav.append(item);
    }
    live.hidden = tab === 'local' || (!error && !notice); live.textContent = error || notice; live.classList.toggle('is-error', !!error);
    updateMessageCount();
    if (tab === 'local') { panel.replaceChildren(); restoreRenderedContext(); return; }
    panel.replaceChildren();
    const top = element('header', { className: 'online-heading' }), title = element('div');
    const summary = workspace?.classes?.find(item => item.id === selectedId);
    title.append(element('h1', { text: tab === 'notifications' ? '课堂邀请' : tab === 'rosters' ? '学生名单' : tab === 'accounts' ? '账号管理' : detail?.title || summary?.title || '在线课堂管理' }));
    if (member()) title.append(caption(detail ? `${stateNames[detail.status]} · ${stateNames[me(detail)?.observation?.state] || '尚未加入'}` : `${member().displayName} · ${admin() ? '管理员' : '观察员'}`));
    top.append(title, button(busy ? '更新中…' : '刷新', 'online-refresh', refresh)); if (brand.hidden) top.append(messages); panel.append(top);
    if (!workspace) { panel.append(caption(busy ? '正在读取在线课堂…' : '连接后可查看公开课堂和邀请。')); restoreRenderedContext(); return; }
    if (admin() && !selectedId && tab !== 'notifications') {
      const management = element('div', { className: 'online-actions online-management-tools' });
      if (tab === 'classes') {
        management.append(button('＋ 创建课堂', 'online-create-class', trigger => classEditor(trigger), 'is-primary'),
          button('课堂名单', 'online-rosters', () => changeTab('rosters')));
        panel.append(management, button('账号管理', 'online-accounts', () => changeTab('accounts'), 'online-management-secondary'));
      } else {
        const back = button('‹', 'online-management', async () => {
          const previous = tab; await changeTab('classes');
          panel.querySelector(`[data-testid="${previous === 'rosters' ? 'online-rosters' : 'online-accounts'}"]`)?.focus({ preventScroll: true });
        }, 'online-back'); back.setAttribute('aria-label', '返回在线课堂管理'); brand.hidden = true; top.prepend(back); top.append(messages);
      }
    }
    if (tab === 'rosters' && admin()) renderRosters();
    else if (tab === 'accounts' && admin()) renderAccounts();
    else if (detail) renderClass(detail);
    else if (selectedId && summary) renderClassSummary(summary);
    else if (admin()) renderClasses();
    for (const item of panel.querySelectorAll('button')) if (busy) item.disabled = true;
    restoreRenderedContext();
  }
  function restoreRenderedContext() {
    for (const deck of surfaceDecks) deck.updateLayout();
    if (busy) for (const node of panel.querySelectorAll('button')) node.disabled = true;
    for (const [key, entry] of surfaceDeckCache) if (!surfaceDecks.has(entry.deck)) { entry.deck.destroy(); surfaceDeckCache.delete(key); }
    for (const section of panel.querySelectorAll('details[data-testid]')) if (expandedSections.has(section.dataset.testid)) section.open = expandedSections.get(section.dataset.testid);
    panel.scrollTop = retainedScroll;
    if (!busy && !dialog?.open && retainedFocus) {
      const target = [...root.querySelectorAll('[data-testid]')].find(node => node.dataset.testid === retainedFocus && !node.disabled && !node.closest('[hidden]'));
      if (target) { target.focus({ preventScroll: true }); retainedFocus = null; }
    }
  }
  function tile(title, subtitle) {
    const card = element('article', { className: 'online-card' }); card.append(element('h2', { text: title }));
    if (subtitle) card.append(caption(subtitle)); return card;
  }
  function paginate(host, key, size = 1) {
    const items = [...host.children];
    if (!items.length) return;
    const region = element('section', { className: 'online-paged-region' });
    host.before(region); region.append(host); host.classList.add('online-page-items');
    host.classList.add('online-scroll-list'); host.tabIndex = 0;
    items.forEach(item => { item.hidden = false; });
    host.addEventListener('scroll', () => listPages.set(key, host.scrollTop), { passive: true });
    requestAnimationFrame(() => { host.scrollTop = listPages.get(key) || 0;
      for (const deck of surfaceDecks) if (deck.element.isConnected && !deck.element.closest('[hidden]')) deck.updateLayout(); });
  }
  function renderClasses() {
    if (!workspace.classes?.length) panel.append(caption(admin() ? '先准备学校、班级名单，再创建课堂。' : '目前没有可加入的公开课堂。受邀课堂请到通知中查看。'));
    const list = element('div', { className: 'online-management-classes' });
    for (const classroom of workspace.classes || []) {
      const card = tile(classroom.title, `${stateNames[classroom.status] || classroom.status} · ${classroom.visibility === 'public' ? '公开' : '仅受邀'} · ${classroom.memberCount} 位成员`);
      const source = element('span', { className: 'online-management-source' });
      source.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 17a4 4 0 0 1 6 0"/><circle cx="12" cy="20" r=".7"/></svg><span>在线课堂</span>';
      card.prepend(source);
      card.append(caption(`${asTime(classroom.plannedStartAt)} — ${asTime(classroom.plannedEndAt)}`));
      const actions = element('div', { className: 'online-actions' });
      if (admin()) actions.append(button('管理课堂', 'online-open-' + classroom.id, () => openClass(classroom.id), 'is-primary'));
      actions.classList.add('online-management-class-action');
      card.append(actions); list.append(card);
    }
    panel.append(list); paginate(list, 'classes');
  }
  async function openAfterCommand(id) { await readDetail(id); tab = 'classes'; }
  function classNavigation() {
    const navigation = element('div', { className: 'online-class-navigation' });
    navigation.append(button(classReturnTab === 'classes' && admin() ? '‹ 在线课堂管理' : '‹ 课堂工作台', 'online-back-list', async () => {
      const id = selectedId, target = classReturnTab === 'classes' && admin() ? 'classes' : 'local';
      await changeTab(target);
      (target === 'local' ? localHost.querySelector(`[data-online-class="${CSS.escape(id || '')}"]`)
        : panel.querySelector(`[data-testid="online-open-${CSS.escape(id || '')}"]`))?.focus({ preventScroll: target === 'local' });
    }));
    const back = navigation.firstElementChild; back.textContent = '‹'; back.setAttribute('aria-label', classReturnTab === 'classes' && admin() ? '返回在线课堂管理' : '返回课堂工作台');
    panel.querySelector('.online-heading')?.prepend(back);
  }
  function renderClassSummary(classroom) {
    classNavigation();
    const card = tile('加入这节课堂', `${stateNames[classroom.status] || classroom.status} · ${classroom.visibility === 'public' ? '公开' : '仅受邀'}`);
    card.dataset.testid = 'online-class-preview';
    card.append(caption(`${asTime(classroom.plannedStartAt)} — ${asTime(classroom.plannedEndAt)}`),
      caption(`${classroom.studentCount} 位观察对象 · ${classroom.memberCount} 位成员`));
    if (classroom.canJoin) card.append(button('加入课堂', 'online-join-' + classroom.id,
      () => act('joinClass', { classId: classroom.id }, '已加入课堂。', () => openAfterCommand(classroom.id)), 'is-primary'));
    else if (classroom.status === 'open') card.append(caption('请先在通知中接受课堂邀请。'), button('查看邀请', 'online-preview-invitations', () => changeTab('notifications')));
    else card.append(caption('课堂已停止新成员加入。'));
    card.append(caption('加入后可查看课堂名单与同课资料。')); panel.append(card);
  }
  async function refreshMessages() {
    if (!workspace) return;
    const joined = (workspace.classes || []).filter(item => item.joined);
    await Promise.all(joined.map(async summary => {
      try { const next = await request('/api/online/classes/' + encodeURIComponent(summary.id));
        if (alive && next.classroom?.id === summary.id) { messageClasses.set(summary.id, next.classroom); revision = Math.max(revision, next.revision); }
      } catch (cause) { if ([401, 403, 404].includes(cause.status)) messageClasses.delete(summary.id); }
    }));
    updateMessageCount(); messagePanel?.render();
  }
  function updateMessageCount() {
    const invitations = workspace?.invitations?.filter(item => item.status === 'pending' && item.toMemberId === member()?.id).length || 0;
    const pending = [...messageClasses.values()].reduce((count, classroom) => count
      + classroom.handoffs.filter(item => item.status === 'pending' && item.toMemberId === member()?.id).length
      + Number(classroom.status !== 'open' && me(classroom)?.observation.state !== 'completed' && !!me(classroom)), invitations);
    const badge = messages.querySelector('.online-message-count'); badge.hidden = !pending; badge.textContent = pending > 99 ? '99+' : String(pending);
    messages.setAttribute('aria-label', pending ? `消息，${pending}条待处理` : '消息'); messagePanel?.render();
  }
  async function showMessages(trigger = messages, { beforeNavigate } = {}) {
    if (messagePanel) { await messagePanel.close(); return; }
    const node = element('dialog', { className: 'online-message-panel', testId: 'online-message-panel', 'aria-label': '消息' });
    const header = element('header', { className: 'online-dialog-heading' }), list = element('div', { className: 'online-message-list', tabindex: '0' });
    const feedback = element('p', { className: 'online-error', role: 'alert' });
    const closeButton = element('button', { type: 'button', className: 'online-button online-dialog-x', text: '×', testId: 'online-message-close', 'aria-label': '关闭消息' });
    header.append(element('h2', { text: '消息' }), closeButton); node.append(header, list, feedback); mount.append(node); node.showModal();
    const motion = mountTaskSurface(node, trigger), press = installPressMotion(node); let closing;
    const close = () => closing ||= (async () => { await motion.close(); node.close(); })();
    closeButton.addEventListener('click', close); node.addEventListener('cancel', event => { event.preventDefault(); void close(); });
    node.addEventListener('close', () => { motion.destroy(); press.destroy(); node.remove(); messagePanel = null; messages.setAttribute('aria-expanded', 'false'); trigger?.focus({ preventScroll: true }); });
    const renderMessages = () => {
      const position = list.scrollTop; list.replaceChildren();
      for (const invitation of workspace?.invitations || []) {
        if (invitation.toMemberId !== member()?.id || invitation.status !== 'pending') continue;
        const card = tile(invitation.classTitle, memberName(invitation.fromMemberId) + ' 邀请你加入课堂'); card.dataset.kind = 'invitation';
        const actions = element('div', { className: 'online-actions' });
        for (const [action, label] of [['accept', '接受并加入'], ['decline', '拒绝']]) actions.append(button(label, 'online-' + action + '-' + invitation.id, async () => {
          try { await act('respondInvitation', { invitationId: invitation.id, action }, action === 'accept' ? '已加入课堂。' : '已拒绝邀请。');
            await refreshMessages(); renderMessages(); }
          catch (cause) { feedback.textContent = cause.message; }
        }, action === 'accept' ? 'is-primary' : ''));
        card.append(actions); list.append(card);
      }
      for (const classroom of messageClasses.values()) {
        const handoffs = classroom.handoffs.filter(item => item.status === 'pending' && (item.toMemberId === member()?.id || item.fromMemberId === member()?.id));
        for (const handoff of handoffs) {
          const receiving = handoff.toMemberId === member()?.id;
          const names = handoff.studentIds.map(id => classroom.students.find(item => item.id === id)?.name || id).join('、');
          const card = tile(receiving ? memberName(handoff.fromMemberId) + ' 发来学生卡' : '交接等待接受', classroom.title + ' · ' + names);
          card.dataset.kind = 'handoff'; card.append(button('查看交接 →', 'online-message-handoff-' + handoff.id, async () => {
            if (beforeNavigate && await beforeNavigate() === false) { feedback.textContent = '请先完成当前记录的保存核对，再进入交接。'; return; }
            await close(); materialView?.destroy(); classView(classroom.id).section = 'students'; await openClass(classroom.id);
          }, 'is-blue')); list.append(card);
        }
        if (classroom.status !== 'open' && me(classroom)) {
          const completed = me(classroom).observation.state === 'completed';
          const card = tile(classroom.title, completed ? '本次观察已完成，可查看课堂资料' : '课堂正在收尾，未完成的观察可以继续'); card.dataset.kind = 'closing';
          card.append(button(completed ? '查看资料' : '返回课堂', 'online-message-closing-' + classroom.id, async node => {
            if (beforeNavigate && await beforeNavigate() === false) { feedback.textContent = '请先完成当前记录的保存核对，再返回课堂。'; return; }
            await close(); materialView?.destroy(); classView(classroom.id).section = 'observe'; await openClass(classroom.id);
            if (completed) showMaterials(node, classroom);
          })); list.append(card);
        }
      }
      if (!list.childElementCount) list.append(element('p', { className: 'online-message-empty', text: '暂无待处理消息' }));
      list.scrollTop = position;
    };
    messagePanel = { close, render: renderMessages }; messages.setAttribute('aria-expanded', 'true'); renderMessages();
    await refreshMessages();
  }
  function renderRosters() {
    panel.append(button('＋ 新建班级名单', 'online-new-roster', trigger => rosterEditor(trigger), 'is-primary'));
    const list = element('div'); panel.append(list);
    for (const roster of workspace.rosters || []) {
      const card = tile(`${roster.schoolName} · ${roster.className}`, `${roster.students.length} 位学生 · 名单版本 ${roster.version}`);
      card.append(button('查看与编辑', 'online-roster-' + roster.id, trigger => rosterEditor(trigger, roster))); list.append(card);
    }
    paginate(list, 'rosters');
  }
  function rosterEditor(trigger, roster) {
    openDialog(roster ? '编辑班级名单' : '新建班级名单', trigger, ({ body, submit }) => {
      const school = field('学校', 'online-school', 'text', roster?.schoolName || ''), group = field('班级', 'online-class-name', 'text', roster?.className || '');
      body.classList.add('online-roster-fields');
      const context = element('div', { className: 'online-roster-context' }); context.append(school.wrap, group.wrap);
      const students = element('div', { className: 'online-roster-editor', testId: 'online-roster-rows', 'aria-label': '学生名单' });
      const note = caption('同班号码长期沿用。已有课堂保留原名单。');
      body.append(context, note, students);
      const rows = [];
      function add(student = {}, focus = false) {
        const row = element('div', { className: 'online-roster-row' });
        const number = field('号码', 'online-student-number', 'text', student.number || ''), name = field('真实姓名', 'online-student-name', 'text', student.name || '');
        number.input.maxLength = 20; name.input.maxLength = 40;
        const item = { id: student.id, number: number.input, name: name.input, row };
        for (const input of [number.input, name.input]) input.addEventListener('reveal-field', () => { row.scrollIntoView({ block: 'nearest' }); });
        const remove = button('移除', 'online-remove-student', () => { row.remove(); rows.splice(rows.indexOf(item), 1); });
        row.append(number.wrap, name.wrap, remove); students.append(row); rows.push(item);
        if (focus) { number.input.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' }); }
      }
      (roster?.students?.length ? roster.students : [{}]).forEach(student => add(student));
      const addButton = button('＋ 添加学生', 'online-add-student', () => add({}, true)); body.append(addButton); submit.textContent = '保存名单';
      return async () => {
        if (!rows.length) throw Error('请至少添加一位学生。');
        const payload = { ...(roster ? { rosterId: roster.id } : {}), schoolName: school.input.value.trim(), className: group.input.value.trim(),
          students: rows.map(item => ({ ...(item.id ? { id: item.id } : {}), name: item.name.value.trim(), number: item.number.value.trim() })) };
        await act('saveRoster', payload, '班级名单已保存。');
      };
    });
  }
  function classEditor(trigger, classroom) {
    if (!classroom && !workspace.rosters?.length) { tab = 'rosters'; notice = '请先新建一份班级名单。'; render(); return; }
    openDialog(classroom ? '课堂设置' : '创建在线课堂', trigger, ({ body, submit, setSteps }) => {
      const title = field('课堂名称', 'online-class-title', 'text', classroom?.title || '');
      const visibility = select('课堂可见性', 'online-visibility', [['public', '公开 · KDL成员可加入'], ['private', '仅邀请加入']], classroom?.visibility || 'public');
      const start = field('计划开始时间', 'online-planned-start', 'datetime-local', localDate(classroom?.plannedStartAt || new Date(Date.now() + 3600000))),
        end = field('计划结束时间', 'online-planned-end', 'datetime-local', localDate(classroom?.plannedEndAt || new Date(Date.now() + 6300000)));
      const frozen = classroom && Date.now() >= Date.parse(classroom.plannedStartAt);
      start.input.disabled = end.input.disabled = !!frozen;
      body.append(title.wrap, visibility.wrap, start.wrap, end.wrap);
      if (frozen) body.append(caption('计划开始时间已到，计分时间和指标已固定。'));
      const steps = [['课堂信息', [title.wrap, visibility.wrap]], ['计划时间', [start.wrap, end.wrap]]];
      let rosterChoice, studentChoice;
      if (!classroom) {
        rosterChoice = select('使用班级名单', 'online-roster-select', workspace.rosters.map(roster => [roster.id, `${roster.schoolName} · ${roster.className}`]));
        const slot = element('div'); body.append(rosterChoice.wrap, slot);
        const show = () => {
          const roster = workspace.rosters.find(item => item.id === rosterChoice.input.value);
          studentChoice = checks('本课所有可能被观察的学生', 'online-students-select', roster.students.map(item => [item.id, `${item.number}号 · ${item.name}`]), roster.students.map(item => item.id)); slot.replaceChildren(studentChoice.box);
        };
        rosterChoice.input.addEventListener('change', show); show();
        steps.push(['本课学生', [rosterChoice.wrap, slot]]);
      }
      const indicators = checks('本课计划指标', 'online-indicators', (workspace.indicators || []).map(item => [item.id, `${item.id} · ${names.get(item.id) || item.label}`]), classroom ? classroom.indicatorIds : (workspace.indicators || []).map(item => item.id));
      indicators.box.disabled = !!frozen; body.append(indicators.box); submit.textContent = classroom ? '保存设置' : '创建并开放';
      steps.push(['计划指标', [indicators.box]]); setSteps(steps);
      return async () => {
        const payload = { title: title.input.value.trim(), visibility: visibility.input.value };
        if (!frozen) {
          payload.plannedStartAt = new Date(start.input.value).toISOString(); payload.plannedEndAt = new Date(end.input.value).toISOString(); payload.indicatorIds = indicators.values();
          if (payload.plannedEndAt <= payload.plannedStartAt) throw Error('结束时间需要晚于开始时间。');
          if (!payload.indicatorIds.length) throw Error('请至少选择一项计划指标。');
        }
        if (classroom) { payload.classId = classroom.id; await act('updateClass', payload, '课堂设置已保存。'); }
        else {
          payload.rosterId = rosterChoice.input.value; payload.studentIds = studentChoice.values();
          if (!payload.studentIds.length) throw Error('请至少选择一位本课学生。');
          await act('createClass', payload, '在线课堂已创建并开放。', result => { classReturnTab = 'classes'; return openAfterCommand(result.id); });
        }
      };
    });
  }
  function renderAccounts() {
    panel.append(caption('只有管理员和观察员两类账号。修改会保留操作记录。'));
    const list = element('div'); panel.append(list);
    for (const account of workspace.members || []) {
      const card = tile(account.displayName, account.role === 'admin' ? '管理员' : '观察员');
      card.append(button('编辑账号', 'online-edit-account-' + account.id, trigger => openDialog('编辑账号', trigger, ({ body }) => {
        const name = field('显示姓名', 'online-account-name', 'text', account.displayName), role = select('账号权限', 'online-account-role', [['observer', '观察员'], ['admin', '管理员']], account.role);
        body.append(name.wrap, role.wrap); return () => act('setRole', { memberId: account.id, role: role.input.value, displayName: name.input.value.trim() }, '账号已更新。');
      }))); list.append(card);
    }
    paginate(list, 'accounts');
  }
  function renderClass(classroom) {
    classNavigation();
    const view = classView(classroom.id), observation = me(classroom)?.observation;
    if (classReturnTab === 'classes' && admin()) {
      root.dataset.section = 'manage';
      const stage = element('section', { className: 'online-class-primary online-management-detail', testId: 'online-management-detail' }); panel.append(stage);
      renderClassInfo(classroom, stage, view); return;
    }
    const assigned = classroom.assignments.some(item => item.memberId === member().id);
    root.dataset.section = view.section;
    const tabs = element('nav', { className: 'online-task-tabs', 'aria-label': '课堂任务' });
    for (const [id, label, tone] of [['observe', '观察', 'green'], ['students', '交接', 'blue'], ['info', '资料', 'red']]) {
      const item = button(label, 'online-section-' + id, trigger => {
        if (id === 'info') { showMaterials(trigger, classroom); return; }
        transitionTask(panel.querySelector('.online-class-layout'), () => { view.section = id; render(); });
      });
      item.dataset.tone = tone; item.setAttribute('aria-pressed', String(view.section === id)); tabs.append(item);
    }
    panel.append(tabs);
    const layout = element('div', { className: 'online-class-layout' }); layout.dataset.section = view.section;
    const stage = element('section', { className: 'online-class-primary', testId: 'online-class-primary' });
    layout.append(stage); panel.append(layout);
    if (view.section === 'observe') {
      const objectArea = element('div', { className: 'online-my-objects', testId: 'online-my-objects' });
      const objectActions = element('div', { className: 'online-actions online-object-actions' });
      const footer = element('footer', { className: 'online-observe-footer' });
      stage.append(objectArea, footer);
      const auxiliary = element('div', { className: 'online-observe-auxiliary' });
      if (!observation && classroom.status === 'open') footer.append(button('加入课堂', 'online-detail-join', () => act('joinClass', { classId: classroom.id }, '已加入本课。'), 'is-primary'));
      if (observation && observation.state !== 'completed' && (classroom.status === 'open' || observation.startedAt)) {
        const label = observation.state === 'observing' ? '进入观察' : observation.state === 'paused' ? '继续观察' : '开始观察';
        const go = button('GO!', 'online-go', () => startObservation(classroom), 'is-primary online-go');
        go.setAttribute('aria-label', label); go.setAttribute('aria-describedby', 'online-go-caption'); go.disabled = !assigned;
        footer.append(go); auxiliary.append(element('strong', { id: 'online-go-caption', text: label }));
        if (observation.state === 'observing') auxiliary.append(button('暂时退出', 'online-pause', () => act('observationAction', { classId: classroom.id, action: 'pause' }, '已暂时退出自己的观察，可返回继续。')));
        if (classroom.status !== 'open') auxiliary.append(button('完成本次观察', 'online-complete', trigger => confirmPersonalCompletion(trigger, classroom)));
      }
      if (observation?.state === 'completed' || observation?.startedAt && !assigned)
        auxiliary.append(button('查看本机记录', 'online-view-records', () => openObservation(classroom), 'is-primary'));
      renderStudents(classroom, stage, { objectArea, objectActions, assigned, mode: 'mine' });
      if (!objectArea.childElementCount) objectArea.append(element('div', { className: 'online-empty-stage', text: observation ? '领取学生卡牌，准备开始观察' : '加入后选择你负责的学生' }));
      auxiliary.append(objectActions);
      const pending = classroom.handoffs.filter(h => h.status === 'pending' && (h.toMemberId === member().id || h.fromMemberId === member().id));
      if (pending.length) auxiliary.append(button('交接 · ' + pending.length, 'online-pending-handoffs', () => { view.section = 'students'; view.students = 'handoffs'; render(); revealTask(panel.querySelector('.online-class-layout')); }, 'is-blue'));
      if (classroom.status !== 'open') auxiliary.append(caption(classroom.status === 'closed' ? '本课已结束' : '课堂收尾中 · 未完成可继续'));
      footer.append(auxiliary);
    } else if (view.section === 'students') {
      renderHandoffs(classroom, stage);
    } else {
      renderClassInfo(classroom, stage, view);
    }
  }
  function renderClassInfo(classroom, host, view) {
    if (view.info !== 'home') {
      const back = panel.querySelector('[data-testid="online-back-list"]');
      const infoBack = button('‹', 'online-info-back', () => transitionTask(panel, () => { view.info = 'home'; render(); }, -1), 'online-back');
      infoBack.setAttribute('aria-label', '返回课堂管理'); back?.replaceWith(infoBack);
      const list = element('div', { className: 'online-info-list', testId: 'online-info-list' }); host.append(list);
      if (view.info === 'members') {
        for (const item of classroom.members) list.append(tile(memberName(item.memberId), (stateNames[item.observation.state] || item.observation.state) + ' · ' + (phaseNames.get(item.stage) || '阶段尚未报告')));
      } else if (view.info === 'indicators') {
        for (const id of classroom.indicatorIds) list.append(tile(id, names.get(id) || id));
      } else renderSentInvitations(classroom, list);
      if (list.childElementCount) paginate(list, classroom.id + ':' + view.info, view.info === 'invitations' ? 1 : 2);
      else list.append(caption('暂无待接受邀请。'));
      return;
    }
    const summary = element('div', { className: 'online-info-summary' });
    summary.append(element('span', { className: 'online-class-badge', text: stateNames[classroom.status] }), caption(asTime(classroom.plannedStartAt) + ' — ' + asTime(classroom.plannedEndAt))); host.append(summary);
    const actions = element('div', { className: 'online-info-grid' }); host.append(actions);
    const openInfo = value => { view.info = value; render(); revealTask(panel.querySelector('.online-class-primary')); };
    actions.append(button('观察员 · ' + classroom.members.length, 'online-class-members-toggle', () => openInfo('members')),
      button('计划指标 · ' + classroom.indicatorIds.length, 'online-class-indicators-toggle', () => openInfo('indicators')));
    if (admin() && classroom.status === 'open') {
      const management = element('section', { className: 'online-info-management', testId: 'online-class-admin' });
      management.append(element('h2', { text: '管理本课' }));
      const tools = element('div', { className: 'online-info-grid' });
      tools.append(button('课堂设置', 'online-class-settings', trigger => classEditor(trigger, classroom), 'is-blue'),
        button('邀请观察员', 'online-invite', trigger => inviteEditor(trigger, classroom)),
        button('待接受邀请', 'online-sent-invitations', () => openInfo('invitations')),
        button('结束课堂', 'online-close-class', trigger => closeEditor(trigger, classroom), 'is-danger'));
      const available = classroom.students.filter(student => !classroom.assignments.some(item => item.studentId === student.id));
      if (available.length && classroom.members.some(item => item.observation.state !== 'completed')) tools.append(button('分配给观察员', 'online-assign', trigger => openDialog('分配观察对象', trigger, ({ body, node }) => {
        const target = select('负责观察员', 'online-assign-member', classroom.members.filter(item => item.observation.state !== 'completed').map(item => [item.memberId, memberName(item.memberId)]));
        const chosen = studentChoices('点按选择尚未分配的学生', 'online-assign-students', available, node); body.append(target.wrap, chosen.box);
        return async () => { if (!target.input.value || !chosen.values().length) throw Error('请选择观察员和学生。'); await act('claimStudents', { classId: classroom.id, studentIds: chosen.values(), memberId: target.input.value }, '分配已保存。'); };
      })));
      if (classroom.assignments.some(item => item.memberId !== member().id)) tools.append(button('代为交接', 'online-delegated-open', trigger => delegatedEditor(trigger, classroom)));
      management.append(tools); host.append(management);
    }
  }
  async function startObservation(classroom) {
    if (typeof onStartObservation !== 'function') throw Error('观察入口暂未连接，请稍后刷新。');
    await act('observationAction', { classId: classroom.id, action: 'start' }, '已开始本次观察。');
    await openObservation(detail);
  }
  async function openObservation(classroom) {
    if (typeof onStartObservation !== 'function') throw Error('观察入口暂未连接，请稍后刷新。');
    await onStartObservation(classroom, { onReturn: async () => {
      tab = 'classes'; root.hidden = false; notice = ''; await refresh();
      (panel.querySelector('[data-testid="online-go"]:not(:disabled)') || panel.querySelector('[data-testid="online-view-records"]') || panel.querySelector('[data-testid="online-back-list"]'))?.focus();
    }, refresh, ...materialControls() });
  }
  function renderStudents(classroom, host = panel, { objectArea, objectActions, assigned, mode } = {}) {
    const section = element('section', { className: 'online-student-section' });
    section.classList.add('online-class-roster');
    const own = me(classroom), active = own && own.observation.state !== 'completed';
    const available = classroom.students.filter(student => !classroom.assignments.some(item => item.studentId === student.id));
    if (available.length && active && classroom.status === 'open') {
      (objectActions || section).append(button(assigned ? '领取更多对象' : '领取观察对象', 'online-claim', trigger => openDialog('领取观察对象', trigger, ({ body, submit, node }) => {
        const selected = studentChoices('点按选择可领取的学生', 'online-claim-students', available, node); body.append(selected.box); submit.textContent = '确认领取';
        return async () => { if (!selected.values().length) throw Error('请至少选择一位学生。'); await act('claimStudents', { classId: classroom.id, studentIds: selected.values() }, '观察对象已领取。'); };
      }), assigned ? '' : 'is-primary'));
    }
    const mineCards = [];
    for (const student of classroom.students) {
      const assignment = classroom.assignments.find(item => item.studentId === student.id), mine = assignment?.memberId === member().id;
      const card = { id: student.id, name: student.name, number: student.number, tone: ['green', 'blue', 'red'][classroom.students.indexOf(student) % 3],
        caption: '记录与指标', actionOnly: true, testId: 'online-student-' + student.id };
      if (mine && objectArea) mineCards.push(card);
    }
    const selectCard = (card, trigger) => {
      showMaterials(trigger, classroom, { initialStudentId: card.id });
    };
    if (objectArea && mineCards.length) {
      objectArea.append(studentDeck(mineCards, classroom.id + ':mine', 'online-own-deck', selectCard).element);
    }
    if (section.childElementCount) host.append(section);
  }
  function handoffEditor(trigger, classroom, student, assignment) {
    openDialog('发送观察对象', trigger, ({ body, submit, node, setSteps }) => {
      const targets = classroom.members.filter(item => item.memberId !== assignment.memberId && item.observation.state !== 'completed' && (classroom.status === 'open' || item.observation.startedAt));
      const target = select('接手观察员', 'online-handoff-target', targets.map(item => [item.memberId, memberName(item.memberId)]));
      const deck = studentDeck([{ id: student.id, name: student.name, number: student.number, tone: ['green', 'blue', 'red'][classroom.students.findIndex(item => item.id === student.id) % 3], caption: '等待对方接受' }],
        'send:' + classroom.id + ':' + student.id, 'online-send-deck', null, node);
      node.classList.add('online-handoff-dialog');
      const owner = caption(`当前负责人：${memberName(assignment.memberId)}`), note = caption('对方接受后才交接。请先结束该生的录音。');
      body.append(deck.element, owner, target.wrap, note);
      const delegated = assignment.memberId !== member().id;
      const confirmation = checks('现场确认', 'online-handoff-confirmation', [['stopped', '我已在现场确认原观察员停止观察该学生']]);
      if (delegated) body.append(confirmation.box);
      if (delegated) setSteps([['对象与接手者', [deck.element, owner, target.wrap]], ['现场确认', [confirmation.box, note]]]);
      submit.textContent = '发送交接';
      return async () => {
        if (!target.input.value) throw Error('本课暂时没有其他可接手的观察员。');
        if (delegated && !confirmation.values().includes('stopped')) throw Error('代发前需要先在现场确认原观察员已经停止观察。');
        await act('sendHandoff', { classId: classroom.id, studentIds: [student.id], toMemberId: target.input.value, ...(delegated ? { administratorConfirmedStopped: true } : {}) }, '交接已发送，等待对方接受。');
      };
    });
  }
  function renderHandoffs(classroom, host = panel) {
    const key = classroom.id + ':handoff-compose';
    if (!deckStates.has(key)) deckStates.set(key, {});
    handoffStage = createHandoffStage({ classroom, member: member(), memberName, pageState: deckStates.get(key),
      command: async (name, payload) => {
        if (busy) throw Error('正在更新课堂，请稍后再试。'); busy = true;
        try { const result = await command(name, payload); await readWorkspace(); await readSelected(); return { result, classroom: detail }; }
        finally { busy = false; }
      }, onChanged: () => { updateMessageCount(); onWorkspaceChange({ classes: workspace?.classes || [], loading: false, error }); },
      onDelegated: admin() && classroom.assignments.some(item => item.memberId !== member().id) ? trigger => delegatedEditor(trigger, classroom) : null });
    host.append(handoffStage.element);
  }
  function delegatedEditor(trigger, classroom) {
    const assignments = classroom.assignments.filter(item => item.memberId !== member().id);
    openDialog('选择代交接的学生', trigger, ({ body, submit }) => {
      const choice = select('学生', 'online-delegated-student', assignments.map(item => {
        const student = classroom.students.find(student => student.id === item.studentId);
        return [item.studentId, `${student?.number || ''}号 · ${student?.name || item.studentId}`];
      })); body.append(choice.wrap); submit.textContent = '选择接手者';
      return () => {
        const assignment = assignments.find(item => item.studentId === choice.input.value), student = classroom.students.find(item => item.id === assignment?.studentId);
        if (student) { queueMicrotask(() => handoffEditor(trigger, classroom, student, assignment)); return false; }
      };
    });
  }
  function renderMembers(classroom, host = panel) {
    const card = element('details', { className: 'online-card', testId: 'online-class-members' });
    card.append(element('summary', { text: `同课观察员 · ${classroom.members.length} 人`, testId: 'online-class-members-toggle' }));
    for (const item of classroom.members) {
      const line = element('div', { className: 'online-member' });
      line.append(element('strong', { text: memberName(item.memberId) }), element('span', { text: stateNames[item.observation.state] || item.observation.state }), element('small', { text: phaseNames.get(item.stage) || '阶段尚未报告' })); card.append(line);
    }
    host.append(card);
  }
  function inviteEditor(trigger, classroom) {
    openDialog('邀请观察员', trigger, ({ body, submit }) => {
      const joined = new Set(classroom.members.map(item => item.memberId));
      const target = select('选择KDL成员', 'online-invite-member', workspace.members.filter(item => !joined.has(item.id)).map(item => [item.id, item.displayName]));
      body.append(target.wrap); submit.textContent = '发送邀请';
      return async () => { if (!target.input.value) throw Error('当前所有成员都已加入本课。'); await act('invite', { classId: classroom.id, memberId: target.input.value }, '课堂邀请已发送。'); };
    });
  }
  function renderSentInvitations(classroom, host = panel) {
    const invitations = (workspace.invitations || []).filter(item => item.classId === classroom.id && item.status === 'pending');
    if (!invitations.length) return;
    const card = tile('待接受邀请');
    for (const item of invitations) {
      const row = element('div', { className: 'online-member' }); row.append(element('span', { text: memberName(item.toMemberId) }), button('撤回邀请', 'online-withdraw-' + item.id, () => act('withdrawInvitation', { invitationId: item.id }, '邀请已撤回。'))); card.append(row);
    }
    host.append(card);
  }
  async function closeEditor(trigger, classroom) {
    classroom = await readDetail(classroom.id);
    openDialog('结束课堂', trigger, ({ body, submit, setSteps }) => {
      const note = caption('发出通知后停止新加入，不能重新开放。未完成的个人观察可以继续，完成后各自退出。');
      const members = element('div'); body.append(members, note);
      for (const item of classroom.members) {
        const state = item.reportedState, fresh = state && Number.isFinite(Date.parse(state.reportedAt)) && Date.now() - Date.parse(state.reportedAt) <= 60000;
        const activeCapture = classroom.captureLeases?.some(lease => lease.memberId === item.memberId && lease.active);
        const recording = activeCapture ? '录音进行中（尚未收到结束回执）' : fresh ? `录音 ${state.recording === true ? '进行中' : state.recording === false ? '未录音' : '未知'}` : '录音状态未知';
        const connection = fresh ? '最近有连接回报' : state ? '连接回报已超过1分钟' : '联网状态未知';
        const uploads = fresh && Number.isInteger(state.pendingUploads) ? state.pendingUploads + '条' : '未知';
        members.append(tile(memberName(item.memberId), `${stateNames[item.observation.state] || item.observation.state}；${recording}，${connection}，待同步 ${uploads}`));
      }
      paginate(members, classroom.id + ':close-members', 1);
      setSteps([['现场状态', [members.parentElement]], ['收尾说明', [note]]]);
      let confirmed = false; submit.textContent = '继续确认';
      return async () => {
        if (!confirmed) {
          confirmed = true; body.append(caption('最后确认：通知全体成员开始收尾，之后不能重新开放这节课。')); submit.textContent = '确认结束课堂'; submit.classList.add('is-danger'); return false;
        }
        await act('closeClass', { classId: classroom.id, confirmation: 'END_CLASS' }, '已发出课堂收尾通知。未完成的个人观察可继续。');
      };
    });
  }
  function confirmPersonalCompletion(trigger, classroom) {
    openDialog('完成自己的观察', trigger, ({ body, submit }) => {
      body.append(caption('完成后不能再为本次观察新增记录。已经保存的材料仍可继续上传和处理，其他观察员不受影响。')); submit.textContent = '确认完成';
      return () => act('observationAction', { classId: classroom.id, action: 'complete' }, '本次个人观察已完成。');
    });
  }
  render();
  // Reconnection refreshes read-only state; it never retries commands or paid processing.
  const reconnect = () => { if (!root.hidden && !dialog && !busy) void refresh().then(syncSavedMaterials).catch(() => {}); };
  window.addEventListener('online', reconnect);
  const updates = setInterval(async () => {
    if (!alive || !workspace || root.hidden || document.hidden || dialog || busy || handoffStage?.working) return;
    const previous = revision, previousError = error; busy = true;
    try { await readWorkspace(); await readSelected(); if (previous !== revision) await refreshMessages(); error = ''; }
    catch (cause) { error = cause.message; }
    finally { busy = false; if (previous !== revision || previousError !== error) render(); }
  }, 10000);
  const ready = refresh();
  const localNavigation = new MutationObserver(() => {
    if (tab !== 'local') return;
    const inside = localHost.querySelector('.m027-card-portal')?.dataset.workbenchMode === 'classroom';
    localSwitch.hidden = !inside; nav.hidden = inside || !admin();
  });
  localNavigation.observe(localHost, { subtree: true, attributes: true, attributeFilter: ['data-workbench-mode'] });
  return { ready, refresh, command, getClass: readDetail, getMember: member, showMessages,
    showOnline: id => id ? openClass(id) : changeTab(admin() ? 'classes' : 'local'),
    setLocalObservationActive(value) { root.hidden = value; },
    setObservationActive(value) { root.hidden = value; if (value) localHost.hidden = true; },
    destroy() { alive = false; opening++; clearInterval(updates); clearTimeout(noticeTimer); localNavigation.disconnect(); handoffStage?.destroy(); messagePanel?.close(); navPress.destroy(); panelPress.destroy(); for (const press of dialogPress.values()) press.destroy(); dialogPress.clear(); for (const entry of surfaceDeckCache.values()) entry.deck.destroy(); surfaceDeckCache.clear(); surfaceDecks.clear(); for (const node of [...dialogDecks.keys()]) destroyDialogDecks(node); materialView?.destroy(); dialog?.remove(); root.remove(); window.removeEventListener('online', reconnect); }
  };
}
